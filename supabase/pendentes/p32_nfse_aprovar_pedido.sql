-- p32 - Entrada de NFS-e pelo app: aprovar PELO PEDIDO DE COMPRA (tipo 1, tela PR01217). Pedido do Carlos em 01/12/2026.
-- Robo: robo-sync-erp/src/lancar_nfse_pedido.py. Substitui public.nfse_aprovar (p30) mantendo o caminho da AD de despesa.
-- Pelo pedido: p_dados.tipo = 1 e p_dados.nr_solico = uma das SCs abertas da sugestao (sugestao.scs_abertas), com o
-- mesmo valor da nota (medicao parcial = lancar a mao). Projeto e conta: os da SC, a menos que o fiscal informe outros.
-- Sem descricao (a tela do ERP nao grava APDIR nessa entrada) e sem a confirmacao "nao e de pedido".

create or replace function public.nfse_aprovar(p_chave text, p_dados jsonb)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_usuario public.usuarios;
  e public.nfse_entradas;
  n public.nfse_recebidas;
  v_entrada date; v_vcto date; v_projeto text; v_conta text; v_desc text; v_serie text;
  v_tipo int; v_sc jsonb; v_nr_solico bigint;
begin
  select * into v_usuario from public.usuarios where id = public.usuario_atual_id();
  if v_usuario.id is null or not public.nfse_pode_lancar() then
    raise exception 'Só o fiscal e a administração aprovam entradas de NFS-e.';
  end if;
  if coalesce(trim(v_usuario.login_erp), '') = '' then
    raise exception 'Seu usuário não tem login do ERP cadastrado; peça ao administrador.';
  end if;
  select * into e from public.nfse_entradas where chave = p_chave for update;
  if not found then
    raise exception 'Nota não está na fila de entrada.';
  end if;
  if e.status not in ('pendente', 'erro') then
    raise exception 'Esta nota não pode mais ser aprovada (situação: %).', e.status;
  end if;
  if coalesce(e.sugestao ->> 'bloqueio', '') <> '' then
    raise exception 'Fora da entrada automática: %', e.sugestao ->> 'bloqueio';
  end if;
  select * into n from public.nfse_recebidas where chave = p_chave;
  if n.cancelada then
    raise exception 'NFS-e cancelada no Portal Nacional.';
  end if;
  if n.situacao_erp in ('lancada', 'sem_financeiro') then
    raise exception 'Nota já lançada no ERP (AD %).', n.nr_ad;
  end if;

  begin
    v_entrada := (p_dados ->> 'data_entrada')::date;
    v_vcto := (p_dados ->> 'vencimento')::date;
    v_tipo := coalesce((p_dados ->> 'tipo')::int, 2);
    v_nr_solico := nullif(p_dados ->> 'nr_solico', '')::bigint;
  exception when others then
    raise exception 'Data de entrada, vencimento ou SC inválidos.';
  end;
  v_projeto := trim(coalesce(p_dados ->> 'projeto', ''));
  v_conta := trim(coalesce(p_dados ->> 'conta', ''));
  v_desc := upper(trim(regexp_replace(coalesce(p_dados ->> 'descricao', ''), '\s+', ' ', 'g')));
  v_serie := upper(trim(coalesce(p_dados ->> 'serie', 'NFS')));
  if v_tipo not in (1, 2) then
    raise exception 'Tipo de entrada inválido.';
  end if;
  if v_entrada is null or v_vcto is null then
    raise exception 'Informe a data de entrada e o vencimento.';
  end if;
  if v_entrada < n.emitido_em then
    raise exception 'A data de entrada não pode ser antes da emissão (%).', to_char(n.emitido_em, 'DD/MM/YYYY');
  end if;
  if v_entrada > (now() at time zone 'America/Sao_Paulo')::date + 1 then
    raise exception 'A data de entrada não pode ser no futuro.';
  end if;
  if v_vcto < v_entrada then
    raise exception 'O vencimento não pode ser antes da data de entrada.';
  end if;
  if length(v_serie) = 0 or length(v_serie) > 3 then
    raise exception 'Série com 1 a 3 caracteres.';
  end if;

  if v_tipo = 1 then
    select s into v_sc from jsonb_array_elements(coalesce(e.sugestao -> 'scs_abertas', '[]'::jsonb)) s
     where (s ->> 'sc_nr_solico')::bigint = v_nr_solico;
    if v_sc is null then
      raise exception 'Escolha uma das SCs abertas do pedido deste fornecedor.';
    end if;
    if abs((v_sc ->> 'valor')::numeric - n.valor) >= 0.01 then
      raise exception 'O valor da nota (%) é diferente do valor da SC % (%): medição parcial, lance à mão.',
        n.valor, v_nr_solico, (v_sc ->> 'valor')::numeric;
    end if;
    if coalesce((v_sc ->> 'qtd')::numeric, 1) <> 1 then
      raise exception 'Só SC de serviço (quantidade 1) entra pelo app; lance à mão.';
    end if;
    if v_projeto = '' then v_projeto := v_sc ->> 'projeto'; end if;
    if v_conta = '' then v_conta := v_sc ->> 'conta'; end if;
    v_desc := upper(coalesce(v_sc ->> 'material', ''));
  end if;

  if v_projeto !~ '^[0-9]+\.[0-9]+$' then
    raise exception 'Projeto inválido (ex.: 1.100).';
  end if;
  if v_conta !~ '^[0-9]{6,12}$' then
    raise exception 'Conta contábil inválida.';
  end if;
  if v_tipo = 2 then
    if length(v_desc) = 0 or length(v_desc) > 96 then
      raise exception 'Descrição obrigatória, até 96 caracteres.';
    end if;
    if jsonb_array_length(coalesce(e.sugestao -> 'pedidos_abertos', '[]'::jsonb)) > 0
       and coalesce((p_dados ->> 'sem_pedido')::boolean, false) is not true then
      raise exception 'O fornecedor tem pedido de compra aberto: lance pelo pedido ou confirme que a nota não é de nenhum deles.';
    end if;
  end if;

  update public.nfse_entradas
     set status = 'aprovada',
         dados = jsonb_build_object('tipo', v_tipo, 'data_entrada', v_entrada, 'vencimento', v_vcto, 'projeto', v_projeto,
                                    'conta', v_conta, 'descricao', left(v_desc, 96), 'serie', v_serie,
                                    'nr_documento', coalesce(p_dados -> 'nr_documento', e.sugestao -> 'nr_documento'),
                                    'nr_solico', case when v_tipo = 1 then v_nr_solico end,
                                    'nr_pedido', case when v_tipo = 1 then (v_sc ->> 'pcd_nr_pedido')::bigint end,
                                    'sem_pedido', v_tipo = 2 and coalesce((p_dados ->> 'sem_pedido')::boolean, false)),
         id_fiscal = v_usuario.id, nome_fiscal = v_usuario.nome, login_erp = upper(trim(v_usuario.login_erp)),
         aprovado_em = now(), mensagem = null, plano = null, codigo_plano = null, motivo_descarte = null
   where chave = p_chave;
end $function$;

revoke all on function public.nfse_aprovar(text, jsonb) from public, anon;
grant execute on function public.nfse_aprovar(text, jsonb) to authenticated;
