-- p29 - NFS-e emitidas contra a Kalter, capturadas no Portal Nacional (ADN). Pedido do Carlos em 01/12/2026.
-- Robo: robo-sync-erp/src/sync_nfse_adn.py (distribuicao de DF-e do ADN com o certificado A1; grava aqui as NFS-e em
-- que a Kalter e a TOMADORA e cruza com as entradas do ERP). App: tela "NFs de terceiros", aba "Recebidas no portal".
-- Objetivo: ver as notas de servico que chegaram contra a Kalter e ainda nao deram entrada no ERP.
-- So leitura para o app: quem grava e o robo (conexao direta). Nao mexe em nfs_terceiros nem no ERP.
-- Aditivo (tabela nova): pode entrar a qualquer hora; o app antigo e o robo antigo nao usam.

create table if not exists public.nfse_recebidas (
    chave            text primary key,
    nsu              bigint,
    numero           text not null,
    emitido_em       date not null,
    competencia      date,
    municipio        text,
    prestador_cnpj   text not null,
    prestador_nome   text,
    cod_fornecedor   integer,
    servico          text,
    valor            numeric(14,2) not null default 0,
    valor_liquido    numeric(14,2),
    iss_retido       boolean not null default false,
    cancelada        boolean not null default false,
    substituida      boolean not null default false,
    situacao_erp     text not null default 'nao_lancada',
    nr_ad            bigint,
    data_entrada     date,
    created_at       timestamp with time zone not null default now(),
    updated_at       timestamp with time zone not null default now(),
    constraint nfse_recebidas_chave_check check (chave ~ '^[0-9]{50}$'),
    constraint nfse_recebidas_situacao_check
        check (situacao_erp in ('lancada', 'sem_financeiro', 'nao_lancada', 'sem_cadastro'))
);

comment on table public.nfse_recebidas is
  'NFS-e em que a Kalter e a tomadora, capturadas no Portal Nacional (ADN) pelo robo (sync_nfse_adn). Gravado so pelo robo.';
comment on column public.nfse_recebidas.situacao_erp is
  'lancada = entrada (TOTENTR) com financeiro (PAGAR); sem_financeiro = entrada sem PAGAR; nao_lancada = prestador cadastrado e nota nao achada; sem_cadastro = CNPJ do prestador nao esta no FORNEC.';
comment on column public.nfse_recebidas.substituida is
  'Cancelada por substituicao (evento 105102): outra NFS-e tomou o lugar desta.';

create index if not exists nfse_recebidas_emitido_idx on public.nfse_recebidas (emitido_em desc);
create index if not exists nfse_recebidas_pendentes_idx on public.nfse_recebidas (emitido_em desc)
  where situacao_erp <> 'lancada' and not cancelada;

alter table public.nfse_recebidas enable row level security;

-- Admin, coordenador, fiscal e financeiro veem tudo (quem confere e lanca as notas de servico).
drop policy if exists nfse_recebidas_select on public.nfse_recebidas;
create policy nfse_recebidas_select on public.nfse_recebidas
  for select to authenticated
  using (public.eh_admin_ou_coordenador() or public.eh_fiscal() or public.eh_financeiro());

grant select on public.nfse_recebidas to authenticated;
