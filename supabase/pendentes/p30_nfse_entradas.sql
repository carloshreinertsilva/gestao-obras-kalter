-- p30 - Fila de entrada de NFS-e no ERP pelo app. Pedido do Carlos em 01/12/2026.
-- Estudo e decisoes: robo-sync-erp/docs/entrada_nfse_erp.md. Robo: robo-sync-erp/src/lancar_nfse_erp.py.
-- Fluxo: o robo cria uma linha 'pendente' com a SUGESTAO para cada NFS-e de 2026 nao lancada (p29 nfse_recebidas);
-- o fiscal confere na tela "NFs de terceiros" > "Recebidas no portal nacional" e aprova (nfse_aprovar) com data de
-- entrada, vencimento, projeto, conta e descricao; o robo revalida e monta o plano ('pronta') ou devolve 'erro';
-- com a chave nfse_gravacao_ligada() (nasce DESLIGADA) o robo grava no ERP ('gravada', com o numero da AD).
-- Fase 1: AD de despesa (tipo 2), sem retencao, 1 parcela, 1 projeto. Nota com retencao/sem cadastro fica bloqueada
-- (sugestao.bloqueio) e o fiscal lanca a mao. Lancamento a mao continua valendo: o robo descarta sozinho o que
-- aparecer lancado por fora.
-- Usuario no ERP = login_erp do fiscal que aprovou (decisao do Carlos): sem login_erp nao aprova.
-- Aditivo (tabela e funcoes novas): app antigo e robo antigo nao usam. Depende da p29. Aplicar ANTES do app novo.

create table if not exists public.nfse_entradas (
    chave             text primary key references public.nfse_recebidas (chave) on delete cascade,
    status            text not null default 'pendente',
    sugestao          jsonb,
    dados             jsonb,
    id_fiscal         uuid references public.usuarios (id),
    nome_fiscal       text,
    login_erp         text,
    aprovado_em       timestamp with time zone,
    plano             jsonb,
    codigo_plano      text,
    simulado_em       timestamp with time zone,
    nr_ad             bigint,
    gravado_em        timestamp with time zone,
    resultado         jsonb,
    mensagem          text,
    tentativas        integer not null default 0,
    motivo_descarte   text,
    created_at        timestamp with time zone not null default now(),
    updated_at        timestamp with time zone not null default now(),
    constraint nfse_entradas_status_check check (status in
        ('pendente', 'aprovada', 'pronta', 'gravando', 'gravada', 'erro', 'descartada'))
);

comment on table public.nfse_entradas is
  'Fila de entrada de NFS-e no ERP: robo sugere (pendente), fiscal aprova (aprovada), robo simula (pronta/erro) e grava (gravada). Alteracao so por RPC (nfse_aprovar, nfse_devolver, nfse_descartar) e pelo robo.';
comment on column public.nfse_entradas.sugestao is
  'Robo: {tipo, bloqueio, fonte, ad_origem, nr_documento, serie, projeto, cc, conta, descricao, prazo_dias, pedidos_abertos}. bloqueio preenchido = fora da fase 1 (lancar a mao).';
comment on column public.nfse_entradas.dados is
  'Fiscal: {data_entrada, vencimento (AAAA-MM-DD), projeto, conta, descricao, serie, nr_documento, sem_pedido}.';

create index if not exists nfse_entradas_status_idx on public.nfse_entradas (status);

alter table public.nfse_entradas enable row level security;

drop policy if exists nfse_entradas_select on public.nfse_entradas;
create policy nfse_entradas_select on public.nfse_entradas
  for select to authenticated
  using (public.eh_admin_ou_coordenador() or public.eh_fiscal() or public.eh_financeiro());

revoke all on public.nfse_entradas from anon, authenticated;
grant select on public.nfse_entradas to authenticated;

create or replace function public.trg_nfse_entradas_upd()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  new.updated_at := now();
  return new;
end $function$;

drop trigger if exists trg_nfse_entradas_upd on public.nfse_entradas;
create trigger trg_nfse_entradas_upd before update on public.nfse_entradas
  for each row execute function public.trg_nfse_entradas_upd();
drop trigger if exists auditar_nfse_entradas on public.nfse_entradas;
create trigger auditar_nfse_entradas after insert or delete or update on public.nfse_entradas
  for each row execute function public.auditar();

-- chave (nasce desligada): o robo so grava no ERP com ela ligada, depois do teste desfeito e da 1a gravacao acompanhada
create or replace function public.nfse_gravacao_ligada() returns boolean language sql immutable as $$ select false $$;

create or replace function public.nfse_pode_lancar()
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select public.eh_fiscal() or public.eh_admin();
$function$;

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
  exception when others then
    raise exception 'Data de entrada ou vencimento inválido.';
  end;
  v_projeto := trim(coalesce(p_dados ->> 'projeto', ''));
  v_conta := trim(coalesce(p_dados ->> 'conta', ''));
  v_desc := upper(trim(regexp_replace(coalesce(p_dados ->> 'descricao', ''), '\s+', ' ', 'g')));
  v_serie := upper(trim(coalesce(p_dados ->> 'serie', 'NFS')));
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
  if v_projeto !~ '^[0-9]+\.[0-9]+$' then
    raise exception 'Projeto inválido (ex.: 1.100).';
  end if;
  if v_conta !~ '^[0-9]{6,12}$' then
    raise exception 'Conta contábil inválida.';
  end if;
  if length(v_desc) = 0 or length(v_desc) > 96 then
    raise exception 'Descrição obrigatória, até 96 caracteres.';
  end if;
  if length(v_serie) = 0 or length(v_serie) > 3 then
    raise exception 'Série com 1 a 3 caracteres.';
  end if;
  if jsonb_array_length(coalesce(e.sugestao -> 'pedidos_abertos', '[]'::jsonb)) > 0
     and coalesce((p_dados ->> 'sem_pedido')::boolean, false) is not true then
    raise exception 'O fornecedor tem pedido de compra aberto: confirme que a nota não é de nenhum deles.';
  end if;

  update public.nfse_entradas
     set status = 'aprovada',
         dados = jsonb_build_object('data_entrada', v_entrada, 'vencimento', v_vcto, 'projeto', v_projeto,
                                    'conta', v_conta, 'descricao', v_desc, 'serie', v_serie,
                                    'nr_documento', coalesce(p_dados -> 'nr_documento', e.sugestao -> 'nr_documento'),
                                    'sem_pedido', coalesce((p_dados ->> 'sem_pedido')::boolean, false)),
         id_fiscal = v_usuario.id, nome_fiscal = v_usuario.nome, login_erp = upper(trim(v_usuario.login_erp)),
         aprovado_em = now(), mensagem = null, plano = null, codigo_plano = null, motivo_descarte = null
   where chave = p_chave;
end $function$;

create or replace function public.nfse_devolver(p_chave text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if public.usuario_atual_id() is null or not public.nfse_pode_lancar() then
    raise exception 'Só o fiscal e a administração mexem na fila de NFS-e.';
  end if;
  update public.nfse_entradas
     set status = 'pendente', plano = null, codigo_plano = null, mensagem = null
   where chave = p_chave and status in ('aprovada', 'pronta', 'erro');
  if not found then
    raise exception 'Esta nota não pode voltar para conferência (já está sendo gravada ou foi gravada).';
  end if;
end $function$;

create or replace function public.nfse_descartar(p_chave text, p_motivo text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if public.usuario_atual_id() is null or not public.nfse_pode_lancar() then
    raise exception 'Só o fiscal e a administração mexem na fila de NFS-e.';
  end if;
  if coalesce(trim(p_motivo), '') = '' then
    raise exception 'Informe o motivo.';
  end if;
  update public.nfse_entradas
     set status = 'descartada', motivo_descarte = left(trim(p_motivo), 300), mensagem = null
   where chave = p_chave and status in ('pendente', 'aprovada', 'pronta', 'erro');
  if not found then
    raise exception 'Esta nota não pode ser descartada (já está sendo gravada ou foi gravada).';
  end if;
end $function$;

create or replace function public.nfse_reabrir(p_chave text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if public.usuario_atual_id() is null or not public.nfse_pode_lancar() then
    raise exception 'Só o fiscal e a administração mexem na fila de NFS-e.';
  end if;
  update public.nfse_entradas e
     set status = 'pendente', motivo_descarte = null
   where e.chave = p_chave and e.status = 'descartada'
     and exists (select 1 from public.nfse_recebidas n where n.chave = e.chave and not n.cancelada
                   and n.situacao_erp not in ('lancada', 'sem_financeiro'));
  if not found then
    raise exception 'Só uma nota descartada, ainda não lançada e não cancelada, pode voltar para a fila.';
  end if;
end $function$;

revoke all on function public.nfse_aprovar(text, jsonb) from public, anon;
revoke all on function public.nfse_devolver(text) from public, anon;
revoke all on function public.nfse_descartar(text, text) from public, anon;
revoke all on function public.nfse_reabrir(text) from public, anon;
grant execute on function public.nfse_aprovar(text, jsonb) to authenticated;
grant execute on function public.nfse_devolver(text) to authenticated;
grant execute on function public.nfse_descartar(text, text) to authenticated;
grant execute on function public.nfse_reabrir(text) to authenticated;
grant execute on function public.nfse_pode_lancar() to authenticated;
grant execute on function public.nfse_gravacao_ligada() to authenticated;
