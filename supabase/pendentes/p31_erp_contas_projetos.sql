-- p31 - Plano de contas (analiticas) e projetos (CC.familia) do ERP espelhados no app, para a busca da tela
-- "Conferir e lançar NFS-e" (pedido do Carlos em 01/12/2026: digitar 'MED' e achar as contas com esse texto).
-- Robo: robo-sync-erp/src/lancar_nfse_erp.py (sincronizar_cadastros: so grava o que mudou). So leitura para o app.
-- Aditivo (tabelas novas): app antigo e robo antigo nao usam. Aplicar ANTES do app novo.

create table if not exists public.erp_contas_contabeis (
    conta          bigint primary key,
    reduzida       integer,
    descricao      text not null,
    atualizado_em  timestamp with time zone not null default now()
);
comment on table public.erp_contas_contabeis is
  'Contas analiticas do plano de contas do ERP (PLCONTA, pc_tipo_conta = A). Gravado so pelo robo (lancar_nfse_erp).';

create table if not exists public.erp_projetos (
    codigo         text primary key,
    descricao      text not null,
    cc             integer not null,
    nome_cc        text,
    atualizado_em  timestamp with time zone not null default now()
);
comment on table public.erp_projetos is
  'Projetos abertos do ERP no nivel CC.familia (CADPROJ, situacao A, codigo com ponto), com o nome do CC (projeto sem familia). Gravado so pelo robo (lancar_nfse_erp).';

alter table public.erp_contas_contabeis enable row level security;
alter table public.erp_projetos enable row level security;

drop policy if exists erp_contas_contabeis_select on public.erp_contas_contabeis;
create policy erp_contas_contabeis_select on public.erp_contas_contabeis
  for select to authenticated
  using (public.eh_admin_ou_coordenador() or public.eh_fiscal() or public.eh_financeiro());

drop policy if exists erp_projetos_select on public.erp_projetos;
create policy erp_projetos_select on public.erp_projetos
  for select to authenticated
  using (public.eh_admin_ou_coordenador() or public.eh_fiscal() or public.eh_financeiro());

revoke all on public.erp_contas_contabeis from anon, authenticated;
revoke all on public.erp_projetos from anon, authenticated;
grant select on public.erp_contas_contabeis to authenticated;
grant select on public.erp_projetos to authenticated;
