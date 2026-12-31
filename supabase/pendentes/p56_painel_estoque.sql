-- p56 - Painel de estoque no app (Suprimentos > Estoque). Pedido do Carlos em 31/12/2026.
-- APLICADA no Supabase em 31/12/2026 (OK do Carlos). Aditiva: duas tabelas novas, que o app e o robô atuais não usam.
--   estoque_painel           = uma linha com a posição atual do ERP (JSON lido pela tela). O robô só regrava quando muda.
--   estoque_painel_historico = valor e nº de materiais por grupo em cada dia (próprio, obras, terceiros, conferência).
-- Leitura: logística, admin e coordenador (como Compras e Fornecedores), porque mostra custo. Escrita: só o robô.
-- Desfazer: drop table public.estoque_painel, public.estoque_painel_historico.

create table if not exists public.estoque_painel (
    id       integer primary key default 1 check (id = 1),
    dados    jsonb not null,
    lido_em  timestamp with time zone not null default now()
);
create table if not exists public.estoque_painel_historico (
    data     date primary key,
    grupos   jsonb not null
);
comment on table public.estoque_painel is 'Painel de estoque: posição atual do ERP em uma linha. Gravado só pelo robô (sync_painel_estoque).';
comment on table public.estoque_painel_historico is 'Painel de estoque: total por grupo em cada dia. Gravado só pelo robô (sync_painel_estoque).';

do $$
declare t text;
begin
  foreach t in array array['estoque_painel', 'estoque_painel_historico'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using ('
                   '(select public.eh_logistica()) or (select public.eh_admin_ou_coordenador()))', t || '_select', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
