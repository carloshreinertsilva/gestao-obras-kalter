-- p45 - NFS-e pelo app com varias parcelas ou livre de debito (07/12/2026, pedido do Carlos).
-- So a nfse_aprovar muda: aceita p_dados.pagamento = {modo: unica|parcelas|livre, parcelas: [{vencimento, valor}], motivo}.
--   parcelas: 2 a 12, em ordem, nenhuma antes da entrada, somando o liquido (nota - retencoes); vencimento = o da 1a.
--   livre de debito (nota ja paga, ex.: fatura do cartao): motivo obrigatorio, sem retencao e sem baixa de previsao.
--   SC de pedido com condicao em varias parcelas deixa de ser recusada: o fiscal informa as parcelas.
-- Aplicar DEPOIS do robo novo (nfse_pagamento.py): o antigo ignora 'pagamento' e gravaria 1 parcela.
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
  v_tipo int; v_sc jsonb; v_nr_solico bigint; v_prev jsonb;
  v_solicos bigint[]; v_qtd int; v_soma numeric;
  -- p45: forma de pagamento
  v_modo text; v_parcelas jsonb := '[]'::jsonb; v_motivo text; v_liquido numeric; v_ret numeric; v_np int;
  v_cnd_parc int;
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
    if jsonb_typeof(p_dados -> 'nr_solicos') = 'array' then
      select array_agg(distinct x::bigint order by x::bigint) into v_solicos from jsonb_array_elements_text(p_dados -> 'nr_solicos') x;
    end if;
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

  if v_tipo = 1 and cardinality(v_solicos) > 1 then
    -- nota que cobre varias SCs (uma por projeto): todas inteiras e somando o valor da nota; conta e projeto sao os da SC
    v_nr_solico := v_solicos[1];
    select count(*), sum(coalesce((s ->> 'saldo')::numeric, (s ->> 'valor')::numeric)) into v_qtd, v_soma
      from jsonb_array_elements(coalesce(e.sugestao -> 'scs_abertas', '[]'::jsonb)) s
     where (s ->> 'sc_nr_solico')::bigint = any(v_solicos)
       and coalesce((s ->> 'qtd')::numeric, 1) = 1;
    if v_qtd <> cardinality(v_solicos) then
      raise exception 'Uma das SCs escolhidas não está aberta ou não é de serviço (quantidade 1).';
    end if;
    if round(v_soma, 2) <> round(n.valor, 2) then
      raise exception 'A soma das SCs (%) é diferente do valor da nota (%).', round(v_soma, 2), n.valor;
    end if;
    if jsonb_array_length(coalesce(e.sugestao -> 'retencoes', '[]'::jsonb)) > 0 then
      raise exception 'Nota com retenção e várias SCs: lance à mão por enquanto.';
    end if;
    select s into v_sc from jsonb_array_elements(e.sugestao -> 'scs_abertas') s where (s ->> 'sc_nr_solico')::bigint = v_nr_solico;
    v_projeto := v_sc ->> 'projeto';
    v_conta := v_sc ->> 'conta';
    v_desc := upper(coalesce(v_sc ->> 'material', ''));
  elsif v_tipo = 1 then
    select s into v_sc from jsonb_array_elements(coalesce(e.sugestao -> 'scs_abertas', '[]'::jsonb)) s
     where (s ->> 'sc_nr_solico')::bigint = v_nr_solico;
    if v_sc is null then
      raise exception 'Escolha uma das SCs abertas do pedido deste fornecedor.';
    end if;
    -- p34: medicao proporcional - a nota pode ser menor que o saldo da SC (o robo baixa a fracao valor / preco)
    if n.valor > coalesce((v_sc ->> 'saldo')::numeric, (v_sc ->> 'valor')::numeric) + 0.01 then
      raise exception 'O valor da nota (%) é maior que o saldo da SC % (%): aditivo ou preço diferente, lance à mão.',
        n.valor, v_nr_solico, coalesce((v_sc ->> 'saldo')::numeric, (v_sc ->> 'valor')::numeric);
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
    -- p35: previsao de pagamento do fornecedor - escolher a parcela que a nota paga ou dizer que nao paga
    if jsonb_array_length(coalesce(e.sugestao -> 'previsoes', '[]'::jsonb)) > 0 then
      if p_dados -> 'previsao' is not null and jsonb_typeof(p_dados -> 'previsao') = 'object' then
        select x into v_prev from jsonb_array_elements(e.sugestao -> 'previsoes') x
         where (x ->> 'docto')::bigint = (p_dados -> 'previsao' ->> 'docto')::bigint
           and (x ->> 'parcela')::int = (p_dados -> 'previsao' ->> 'parcela')::int;
        if v_prev is null then
          raise exception 'Escolha uma das parcelas em aberto da previsão deste fornecedor.';
        end if;
      elsif coalesce((p_dados ->> 'sem_previsao')::boolean, false) is not true then
        raise exception 'O fornecedor tem previsão de pagamento em aberto: escolha a parcela que a nota paga ou marque que não paga previsão.';
      end if;
    end if;
  end if;

  -- p45 (07/12/2026): forma de pagamento - uma parcela (padrao), varias parcelas ou livre de debito (nota ja paga,
  -- ex.: fatura passada do cartao). O robo (nfse_pagamento.py) grava como a tela do ERP.
  v_modo := coalesce(nullif(p_dados -> 'pagamento' ->> 'modo', ''), 'unica');
  if v_modo not in ('unica', 'parcelas', 'livre') then
    raise exception 'Forma de pagamento inválida.';
  end if;
  select coalesce(sum((r ->> 'valor')::numeric), 0) into v_ret
    from jsonb_array_elements(coalesce(e.sugestao -> 'retencoes', '[]'::jsonb)) r;
  v_liquido := round(n.valor - v_ret, 2);
  if v_tipo = 1 then
    v_cnd_parc := coalesce((v_sc ->> 'cnd_parcelas')::int, 1);
    if v_cnd_parc > 1 and v_modo = 'unica' then
      raise exception 'O pedido paga em % parcelas (%): informe as parcelas.', v_cnd_parc, coalesce(v_sc ->> 'cnd_descricao', '');
    end if;
  end if;
  if v_modo = 'parcelas' then
    if jsonb_typeof(p_dados -> 'pagamento' -> 'parcelas') <> 'array' then
      raise exception 'Informe as parcelas.';
    end if;
    begin
      select coalesce(jsonb_agg(jsonb_build_object('vencimento', (x ->> 'vencimento')::date,
                                                   'valor', round((x ->> 'valor')::numeric, 2)) order by o), '[]'::jsonb)
        into v_parcelas
        from jsonb_array_elements(p_dados -> 'pagamento' -> 'parcelas') with ordinality t(x, o);
    exception when others then
      raise exception 'Parcelas com data ou valor inválido.';
    end;
    v_np := jsonb_array_length(v_parcelas);
    if v_np < 2 or v_np > 12 then
      raise exception 'Informe de 2 a 12 parcelas.';
    end if;
    if exists (select 1 from jsonb_array_elements(v_parcelas) x where (x ->> 'valor')::numeric <= 0
                  or (x ->> 'valor')::numeric <> round((x ->> 'valor')::numeric, 2)) then
      raise exception 'Toda parcela precisa de valor (em centavos).';
    end if;
    if exists (select 1 from jsonb_array_elements(v_parcelas) x where (x ->> 'vencimento')::date < v_entrada) then
      raise exception 'Nenhuma parcela pode vencer antes da data de entrada.';
    end if;
    if exists (select 1 from jsonb_array_elements(v_parcelas) with ordinality a(x, i)
                 join jsonb_array_elements(v_parcelas) with ordinality b(y, k) on k = i + 1
                where (y ->> 'vencimento')::date < (x ->> 'vencimento')::date) then
      raise exception 'As parcelas precisam estar em ordem de vencimento.';
    end if;
    select sum((x ->> 'valor')::numeric) into v_soma from jsonb_array_elements(v_parcelas) x;
    if v_soma <> v_liquido then
      raise exception 'As parcelas somam % e o líquido da nota é %.', v_soma, v_liquido;
    end if;
    v_vcto := (v_parcelas -> 0 ->> 'vencimento')::date;
  elsif v_modo = 'livre' then
    v_motivo := trim(regexp_replace(coalesce(p_dados -> 'pagamento' ->> 'motivo', ''), '\s+', ' ', 'g'));
    if length(v_motivo) < 5 then
      raise exception 'Livre de débito: informe o motivo (ex.: paga na fatura do cartão de outubro).';
    end if;
    if v_ret > 0 then
      raise exception 'Livre de débito com retenção: lance à mão.';
    end if;
    if v_prev is not null then
      raise exception 'Livre de débito não baixa previsão: marque que a nota não paga previsão.';
    end if;
    v_vcto := v_entrada;
  end if;

  -- p33: retencoes propostas pelo robo (sugestao.retencoes) - o fiscal confirma que conferiu
  if jsonb_array_length(coalesce(e.sugestao -> 'retencoes', '[]'::jsonb)) > 0
     and coalesce((p_dados ->> 'retencoes_conferidas')::boolean, false) is not true then
    raise exception 'Confira as retenções (ISS/IRRF/CSRF/INSS) e marque que conferiu.';
  end if;

  update public.nfse_entradas
     set status = 'aprovada',
         dados = jsonb_build_object('tipo', v_tipo, 'data_entrada', v_entrada, 'vencimento', v_vcto, 'projeto', v_projeto,
                                    'conta', v_conta, 'descricao', left(v_desc, 96), 'serie', v_serie,
                                    'nr_documento', coalesce(p_dados -> 'nr_documento', e.sugestao -> 'nr_documento'),
                                    'nr_solico', case when v_tipo = 1 then v_nr_solico end,
                                    'nr_solicos', case when v_tipo = 1 and cardinality(v_solicos) > 1 then to_jsonb(v_solicos) end,
                                    'nr_pedido', case when v_tipo = 1 then (v_sc ->> 'pcd_nr_pedido')::bigint end,
                                    'sem_pedido', v_tipo = 2 and coalesce((p_dados ->> 'sem_pedido')::boolean, false),
                                    'retencoes', coalesce(e.sugestao -> 'retencoes', '[]'::jsonb),
                                    'previsao', case when v_prev is not null then jsonb_build_object('docto', (v_prev ->> 'docto')::bigint,
                                                                                                    'parcela', (v_prev ->> 'parcela')::int) end,
                                    'sem_previsao', v_tipo = 2 and v_prev is null and coalesce((p_dados ->> 'sem_previsao')::boolean, false),
                                    'pagamento', case v_modo when 'parcelas' then jsonb_build_object('modo', 'parcelas', 'parcelas', v_parcelas)
                                                             when 'livre' then jsonb_build_object('modo', 'livre', 'motivo', left(v_motivo, 200))
                                                             else jsonb_build_object('modo', 'unica') end),
         id_fiscal = v_usuario.id, nome_fiscal = v_usuario.nome, login_erp = upper(trim(v_usuario.login_erp)),
         aprovado_em = now(), mensagem = null, plano = null, codigo_plano = null, motivo_descarte = null
   where chave = p_chave;
end $function$;

revoke all on function public.nfse_aprovar(text, jsonb) from public, anon;
grant execute on function public.nfse_aprovar(text, jsonb) to authenticated;
