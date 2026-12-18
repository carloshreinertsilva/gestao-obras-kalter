-- p50 - Orçamento interno (fase 1: dados do painel oficial). Pedido do Carlos em 18/12/2026.
-- O orçamento 2027 foi gravado no ERP em 18/12/2026 (plano 06233797: 79 projetos <CC>.<categoria>, 188 previsões).
-- APLICADA no Supabase em 18/12/2026 (OK do Carlos), depois do teste com desfazer. Acesso: Carlos (1), Alisson Souza (2), Daniel Palma (4), João Leoncio (8).
-- Aqui fica a versão oficial congelada (orçado por projeto, item e mês) e o que o robô lê do ERP todo dia:
--   realizado    = títulos PAGOS no mês, pelo projeto (decisão do Carlos em 18/12/2026: conta quando é paga);
--   comprometido = títulos, pedidos e previsões em aberto do projeto (o que ainda vai sair).
-- Acesso (decisão do Carlos em 18/12/2026): admin vê tudo; o gestor vê só os centros de custo dele (orc_acesso)
-- e nunca as linhas "sensíveis" (folha, PJ, PLR, rescisões, pró-labore e distribuição: valores por pessoa).
-- Escrita: só o robô (conexão direta) e a carga inicial. Revisões pelo app ficam para a fase 4.
-- Aditivo (tabelas novas): pode entrar a qualquer hora; o app e o robô atuais não usam.
-- Desfazer: drop function public.orc_meus_ccs(); drop table das seis tabelas orc_* abaixo (cascade).

create table if not exists public.orc_versoes (
    id              serial primary key,
    ano             integer not null,
    nome            text not null,                -- "Versão 1 - 18/12/2026"
    situacao        text not null default 'oficial' check (situacao in ('oficial', 'substituida', 'rascunho')),
    origem          text,                         -- arquivo/plano de onde veio (ex.: plano 06233797)
    criada_por      text,
    criada_em       timestamp with time zone not null default now(),
    observacao      text
);
create unique index if not exists orc_versoes_uma_oficial on public.orc_versoes (ano) where situacao = 'oficial';

create table if not exists public.orc_projetos (
    versao_id       integer not null references public.orc_versoes (id) on delete cascade,
    projeto         text not null,                -- código do ERP, ex. 9.207
    cc              integer not null,             -- 1 ADM, 2 COM, 3 IND, 4 ENG, 5 RH, 6 DIR, 8 LOG, 9 EST
    categoria       integer not null,             -- sufixo: 101 folha CLT ... 303 benfeitorias
    nome            text not null,                -- nome da categoria (ex.: Serviços de limpeza)
    tipo            text not null,                -- Fixo, Variável, Investimento
    sensivel        boolean not null default false,
    orcado          numeric(14,2) not null,
    primary key (versao_id, projeto)
);

create table if not exists public.orc_itens (
    id              bigserial primary key,
    versao_id       integer not null references public.orc_versoes (id) on delete cascade,
    projeto         text not null,
    cc              integer not null,
    sensivel        boolean not null default false,
    conta           integer,                      -- conta reduzida do ERP
    conta_nome      text,
    fornecedor      integer,
    fornecedor_nome text,
    item            text not null,                -- ex.: Gases de solda, Animais - vacinas
    regra           text,                         -- como foi distribuído nos meses
    meses           numeric(14,2)[] not null check (array_length(meses, 1) = 12),
    total           numeric(14,2) not null,
    foreign key (versao_id, projeto) references public.orc_projetos (versao_id, projeto) on delete cascade
);
create index if not exists orc_itens_projeto_idx on public.orc_itens (versao_id, projeto);

create table if not exists public.orc_realizado (
    chave           text primary key,             -- origem|documento|parcela|sequência da baixa
    ano             integer not null,
    mes             integer not null check (mes between 1 and 12),
    dt_pagamento    integer not null,             -- AAAAMMDD
    projeto         text not null,
    cc              integer not null,
    sensivel        boolean not null default false,
    conta           integer,
    conta_nome      text,
    fornecedor      integer,
    fornecedor_nome text,
    documento       text,
    historico       text,
    valor           numeric(14,2) not null,
    atualizado_em   timestamp with time zone not null default now()
);
create index if not exists orc_realizado_projeto_idx on public.orc_realizado (ano, projeto, mes);

create table if not exists public.orc_comprometido (
    chave           text primary key,             -- origem|documento|parcela
    origem          text not null check (origem in ('titulo', 'pedido', 'previsao')),
    ano             integer not null,
    mes             integer not null check (mes between 1 and 12),
    vencimento      integer not null,             -- AAAAMMDD
    projeto         text not null,
    cc              integer not null,
    sensivel        boolean not null default false,
    conta           integer,
    conta_nome      text,
    fornecedor      integer,
    fornecedor_nome text,
    documento       text,
    historico       text,
    valor           numeric(14,2) not null,
    atualizado_em   timestamp with time zone not null default now()
);
create index if not exists orc_comprometido_projeto_idx on public.orc_comprometido (ano, projeto, mes);

create table if not exists public.orc_acesso (
    usuario_id      uuid not null references public.usuarios (id) on delete cascade,
    cc              integer not null,
    concedido_por   text,
    concedido_em    timestamp with time zone not null default now(),
    primary key (usuario_id, cc)
);

comment on table public.orc_versoes is 'Orçamento interno: versões (uma oficial por ano). Escrita só pela carga/robô.';
comment on table public.orc_projetos is 'Orçamento interno: projetos <CC>.<categoria> do ERP e o orçado de cada um na versão.';
comment on table public.orc_itens is 'Orçamento interno: itens do orçado, mês a mês (o que foi gravado nas previsões do ERP mais o que já estava lançado).';
comment on table public.orc_realizado is 'Orçamento interno: títulos pagos dos projetos do orçamento (realizado pelo caixa). Gravado só pelo robô.';
comment on table public.orc_comprometido is 'Orçamento interno: títulos, pedidos e previsões em aberto dos projetos do orçamento. Gravado só pelo robô.';
comment on table public.orc_acesso is 'Orçamento interno: centros de custo que cada gestor pode ver (sem as linhas sensíveis). Admin vê tudo.';

-- Quem vê a linha: admin vê tudo; gestor vê os CCs dele, menos as linhas sensíveis.
create or replace function public.orc_meus_ccs()
returns integer[]
language sql stable security definer set search_path to 'public'
as $$
  select coalesce(array_agg(a.cc), '{}') from public.orc_acesso a
  join public.usuarios u on u.id = a.usuario_id
  where lower(u.email) = lower(auth.email()) and u.ativo;
$$;

do $$
declare t text;
begin
  foreach t in array array['orc_projetos', 'orc_itens', 'orc_realizado', 'orc_comprometido'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using ('
                   '(select public.eh_admin()) or (not sensivel and cc = any ((select public.orc_meus_ccs())::integer[])))',
                   t || '_select', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

alter table public.orc_versoes enable row level security;
drop policy if exists orc_versoes_select on public.orc_versoes;
create policy orc_versoes_select on public.orc_versoes for select to authenticated
  using ((select public.eh_admin()) or cardinality((select public.orc_meus_ccs())) > 0);
revoke all on public.orc_versoes from anon, authenticated;
grant select on public.orc_versoes to authenticated;

alter table public.orc_acesso enable row level security;
drop policy if exists orc_acesso_select on public.orc_acesso;
create policy orc_acesso_select on public.orc_acesso for select to authenticated
  using ((select public.eh_admin()) or usuario_id = (select public.usuario_atual_id()));
revoke all on public.orc_acesso from anon, authenticated;
grant select on public.orc_acesso to authenticated;

revoke all on function public.orc_meus_ccs() from public, anon;
grant execute on function public.orc_meus_ccs() to authenticated;
