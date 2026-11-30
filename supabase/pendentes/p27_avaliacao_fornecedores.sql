-- p27 - Avaliação de fornecedores, fase 1 (dados e ranking só leitura). Pedido do Carlos em 30/11/2026.
-- Traz para o app o "Painel de Fornecedores" que rodava num servidor local (T:\painel_fornecedores).
-- Robo: robo-sync-erp/src/sync_avaliacao_fornecedores.py grava as tabelas forn_* (conexão direta), com uma janela
-- de 25 meses do ERP e o recebimento do BeeStock. App: tela Suprimentos > Fornecedores, que calcula a nota no
-- navegador (src/fornecedores/calculoAvaliacao.ts, mesma regra do avaliacao.py).
-- Leitura: logística, admin e coordenador (os mesmos da tela Compras). Escrita: só o robô (e forn_parametros,
-- que nasce com os pesos em uso hoje no painel local; a edição pelo app fica para a fase 2).
-- Aditivo (tabelas novas): pode entrar a qualquer hora; o app e o robô atuais não usam.
-- Teste: robo-sync-erp/tests/test_avaliacao_fornecedores_banco.py (só passa depois de aplicado).
-- Desfazer: drop table das sete tabelas abaixo.

-- Datas em AAAAMMDD (inteiro), como no ERP: o app trata 0 e data inválida, igual ao painel local.

create table if not exists public.forn_itens (
    sc              integer primary key,          -- nº da solicitação de compra (sc_nr_solico)
    pedido          integer not null,
    cod_fornec      integer not null,
    material        text,
    descricao       text,
    sit_pedido      integer,                      -- 0 aberto, 2 encerrado (1 cancelado não vem)
    tipo_compra     integer,                      -- 3 = serviço
    tipo_item       integer,                      -- 9 = serviço
    projeto         text,
    dt_pedido       integer,
    dt_orig         integer,                      -- entrega original (sc_entrega_orig)
    dt_atual        integer,                      -- entrega atual (sc_aaaammdd_entr)
    dt_compromisso  integer,                      -- original quando gravada, senão a atual
    qtd_pedida      numeric(16,4),
    qtd_cancelada   numeric(16,4),
    qtd_recebida    numeric(16,4),
    preco_unit      numeric(18,6),
    un              text,
    prim_entrada    integer,                      -- 1º lançamento de NF do item
    prim_emissao    integer,                      -- 1ª emissão de NF do item
    ads             text,
    nfs             text,
    atualizado_em   timestamp with time zone not null default now()
);
create index if not exists forn_itens_fornec_idx on public.forn_itens (cod_fornec);

create table if not exists public.forn_nfs (
    ad              integer primary key,
    cod_fornec      integer not null,
    nf              bigint,
    dt_emissao      integer,
    dt_entrada      integer,
    vlr_nota        numeric(16,2),
    pedidos         text,                         -- nulo = NF sem pedido de compra no Prosyst
    atualizado_em   timestamp with time zone not null default now()
);
create index if not exists forn_nfs_fornec_idx on public.forn_nfs (cod_fornec);

create table if not exists public.forn_divergencias (
    ad              integer not null,
    linha           integer not null,
    tipo            integer,                      -- 1 qtd a menor, 2 qtd a maior, 3 valor a menor, 4 valor a maior
    descricao       text,
    no_pedido       text,
    na_nf           text,
    variacao        text,
    dt_entrada      integer,
    pedido          integer,
    usuario         text,
    cod_fornec      integer,
    nf              bigint,
    atualizado_em   timestamp with time zone not null default now(),
    primary key (ad, linha)
);
create index if not exists forn_divergencias_fornec_idx on public.forn_divergencias (cod_fornec);

create table if not exists public.forn_rnc (
    dt              integer not null,
    cod_fornec      integer not null,
    cod_mater       bigint not null,
    sequencial      integer not null,
    ad              integer,
    severidade      integer,
    qtd             numeric(16,4),
    observacao      text,
    usuario         text,
    material        text,
    descricao       text,
    nf              bigint,
    atualizado_em   timestamp with time zone not null default now(),
    primary key (dt, cod_fornec, cod_mater, sequencial)
);

create table if not exists public.forn_bee_nfs (
    doc_id              text primary key,         -- id do documento de entrada no BeeStock
    cod_fornec          integer,                  -- do nome do parceiro ("510 - NOME")
    nf                  text,
    serie               text,
    status              text,
    cancelada           boolean not null default false,
    integrada           timestamp with time zone,
    inicio_conf         timestamp with time zone,
    fim_conf            timestamp with time zone,
    fim_armaz           timestamp with time zone,
    conferente          text,
    horas_ate_conferir  numeric(10,1),
    horas_ate_armazenar numeric(10,1),
    itens               integer,
    itens_sem_pedido    integer,
    qtd_avaria          numeric(16,4) not null default 0,
    qtd_divergencia     numeric(16,4) not null default 0,
    itens_avaria        text[] not null default '{}',
    itens_divergencia   text[] not null default '{}',
    divergencia_doc     boolean not null default false,
    observacao          text,
    atualizado_em       timestamp with time zone not null default now()
);
create index if not exists forn_bee_nfs_fornec_idx on public.forn_bee_nfs (cod_fornec, nf);

create table if not exists public.forn_fornecedores (
    cod             integer primary key,
    nome            text,
    cidade          text,
    uf              text,
    inativo         boolean not null default false,  -- fn_sit_fornec = 9
    atualizado_em   timestamp with time zone not null default now()
);

create table if not exists public.forn_parametros (
    chave           text primary key,
    valor           jsonb not null,
    alterado_por    text,
    alterado_em     timestamp with time zone not null default now()
);
insert into public.forn_parametros (chave, valor, alterado_por, alterado_em)
values ('pesos', '{"prazo": 30, "quantidade": 15, "qualidade": 40, "preco": 15}', 'painel local (17/11/2026)', now())
on conflict (chave) do nothing;

comment on table public.forn_itens is 'Avaliação de fornecedores: itens de pedido de compra do ERP (janela de 25 meses). Gravado só pelo robô (sync_avaliacao_fornecedores).';
comment on table public.forn_nfs is 'Avaliação de fornecedores: NF-e de compra do ERP (tipo 55). Gravado só pelo robô.';
comment on table public.forn_divergencias is 'Avaliação de fornecedores: divergências no lançamento da NF (DIVLANNF). Gravado só pelo robô.';
comment on table public.forn_rnc is 'Avaliação de fornecedores: não conformidades (REGRNC). Gravado só pelo robô.';
comment on table public.forn_bee_nfs is 'Avaliação de fornecedores: NFs de compra recebidas no BeeStock (avaria, divergência, horários). Gravado só pelo robô (só GET no BeeStock).';
comment on table public.forn_fornecedores is 'Avaliação de fornecedores: nome e situação dos fornecedores citados nas tabelas forn_*. Gravado só pelo robô.';
comment on table public.forn_parametros is 'Avaliação de fornecedores: parâmetros (pesos da nota). Fase 1: só leitura no app.';

-- Leitura: logística, admin e coordenador. Ninguém grava pelo app nesta fase.
do $$
declare t text;
begin
  foreach t in array array['forn_itens', 'forn_nfs', 'forn_divergencias', 'forn_rnc', 'forn_bee_nfs',
                           'forn_fornecedores', 'forn_parametros'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated '
                   'using (public.eh_logistica() or public.eh_admin_ou_coordenador())', t || '_select', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
