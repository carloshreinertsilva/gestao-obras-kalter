-- p51 - Assistente do ERP (chat no app). Pedido do Carlos em 21/12/2026.
-- O usuário escreve no balão de chat do app; o agente (serviço sempre ligado no servidor 192.168.1.252, pasta
-- C:\Kalter\mcp-prosyst no notebook) recebe o aviso na hora por LISTEN/NOTIFY, chama a API do Claude com as
-- ferramentas do ERP (somente leitura nesta etapa) e grava a resposta aos pedaços na mesma linha. O app mostra
-- o texto se formando pelo realtime do Supabase. O ERP nunca é exposto: só o agente fala com ele, dentro da rede.
-- Etapa 1 (decisão do Carlos em 21/12/2026): só leitura, só para quem estiver em assistente_usuarios (Carlos).
-- APLICADA no Supabase em 21/12/2026 (OK do Carlos), depois do ensaio com desfazer. Teste ponta a ponta pelo app
-- local no mesmo dia: resposta em ~9-12 s, realtime ok (canal por usuário, aberto junto com o balão).
-- Escrita: o app só cria conversa e mensagem do usuário (pendente). Resposta, status e etapas: só o agente
-- (conexão direta, que ignora a RLS).
-- Aditivo (tabelas novas): o app e o robô atuais não usam.
-- Desfazer: alter publication supabase_realtime drop table public.assistente_mensagens;
--           drop table public.assistente_mensagens, public.assistente_conversas, public.assistente_usuarios cascade;
--           drop function public.assistente_liberado(); drop function public.assistente_avisar_agente();

create table if not exists public.assistente_usuarios (
    usuario_id      uuid primary key references public.usuarios (id) on delete cascade,
    ativo           boolean not null default true,
    limite_dia      integer not null default 200 check (limite_dia > 0),  -- perguntas por dia (controle de custo)
    criado_em       timestamp with time zone not null default now(),
    observacao      text
);
comment on table public.assistente_usuarios is 'Assistente do ERP: quem pode usar o chat (etapa 1: só o Carlos).';

create table if not exists public.assistente_conversas (
    id              uuid primary key default gen_random_uuid(),
    usuario_id      uuid not null references public.usuarios (id) on delete cascade,
    titulo          text,
    criada_em       timestamp with time zone not null default now(),
    atualizada_em   timestamp with time zone not null default now()
);
create index if not exists assistente_conversas_usuario_idx on public.assistente_conversas (usuario_id, atualizada_em desc);
comment on table public.assistente_conversas is 'Assistente do ERP: conversas do chat, uma por assunto.';

create table if not exists public.assistente_mensagens (
    id              bigserial primary key,
    conversa_id     uuid not null references public.assistente_conversas (id) on delete cascade,
    usuario_id      uuid not null references public.usuarios (id) on delete cascade,  -- dono da conversa (RLS)
    papel           text not null check (papel in ('usuario', 'assistente')),
    conteudo        text not null default '',
    -- usuario: pendente -> processando -> respondida | erro
    -- assistente: gerando -> concluida | erro
    status          text not null check (status in ('pendente', 'processando', 'respondida', 'gerando', 'concluida', 'erro')),
    etapa           text,                          -- o que o agente está fazendo ("Consultando previsões da 2115…")
    erro            text,
    ferramentas     jsonb,                         -- consultas feitas (nome, parâmetros, tempo): auditoria
    uso             jsonb,                         -- tokens da API (controle de custo)
    criada_em       timestamp with time zone not null default now(),
    atualizada_em   timestamp with time zone not null default now(),
    check (length(conteudo) <= 20000)
);
create index if not exists assistente_mensagens_conversa_idx on public.assistente_mensagens (conversa_id, id);
create index if not exists assistente_mensagens_pendentes_idx on public.assistente_mensagens (id) where status = 'pendente';
comment on table public.assistente_mensagens is 'Assistente do ERP: mensagens do chat. O app grava só a pergunta (pendente); o agente grava o resto.';

-- Quem pode usar o chat agora.
create or replace function public.assistente_liberado()
returns boolean
language sql stable security definer set search_path to 'public'
as $$
  select exists (select 1 from public.assistente_usuarios a
                  where a.usuario_id = public.usuario_atual_id() and a.ativo);
$$;
revoke all on function public.assistente_liberado() from public, anon;
grant execute on function public.assistente_liberado() to authenticated;

-- Aviso imediato ao agente (LISTEN assistente) quando chega pergunta nova.
create or replace function public.assistente_avisar_agente()
returns trigger
language plpgsql security definer set search_path to 'public'
as $$
begin
  perform pg_notify('assistente', new.id::text);
  update public.assistente_conversas set atualizada_em = now() where id = new.conversa_id;
  return new;
end;
$$;
revoke all on function public.assistente_avisar_agente() from public, anon, authenticated;
drop trigger if exists assistente_mensagens_avisar on public.assistente_mensagens;
create trigger assistente_mensagens_avisar after insert on public.assistente_mensagens
  for each row when (new.papel = 'usuario' and new.status = 'pendente')
  execute function public.assistente_avisar_agente();

-- RLS: cada um vê só as próprias conversas; grava só pergunta nova, na própria conversa, se estiver liberado.
alter table public.assistente_usuarios enable row level security;
drop policy if exists assistente_usuarios_select on public.assistente_usuarios;
create policy assistente_usuarios_select on public.assistente_usuarios for select to authenticated
  using ((select public.eh_admin()) or usuario_id = (select public.usuario_atual_id()));
revoke all on public.assistente_usuarios from anon, authenticated;
grant select on public.assistente_usuarios to authenticated;

alter table public.assistente_conversas enable row level security;
drop policy if exists assistente_conversas_select on public.assistente_conversas;
create policy assistente_conversas_select on public.assistente_conversas for select to authenticated
  using (usuario_id = (select public.usuario_atual_id()));
drop policy if exists assistente_conversas_insert on public.assistente_conversas;
create policy assistente_conversas_insert on public.assistente_conversas for insert to authenticated
  with check (usuario_id = (select public.usuario_atual_id()) and (select public.assistente_liberado()));
revoke all on public.assistente_conversas from anon, authenticated;
grant select, insert on public.assistente_conversas to authenticated;

alter table public.assistente_mensagens enable row level security;
drop policy if exists assistente_mensagens_select on public.assistente_mensagens;
create policy assistente_mensagens_select on public.assistente_mensagens for select to authenticated
  using (usuario_id = (select public.usuario_atual_id()));
drop policy if exists assistente_mensagens_insert on public.assistente_mensagens;
create policy assistente_mensagens_insert on public.assistente_mensagens for insert to authenticated
  with check (usuario_id = (select public.usuario_atual_id())
              and papel = 'usuario' and status = 'pendente'
              and etapa is null and erro is null and ferramentas is null and uso is null
              and (select public.assistente_liberado())
              and exists (select 1 from public.assistente_conversas c
                           where c.id = conversa_id and c.usuario_id = (select public.usuario_atual_id())));
revoke all on public.assistente_mensagens from anon, authenticated;
grant select, insert (conversa_id, usuario_id, papel, conteudo, status) on public.assistente_mensagens to authenticated;
grant usage on sequence public.assistente_mensagens_id_seq to authenticated;

-- Realtime: o app recebe a resposta se formando (respeita a RLS acima).
do $$
begin
  if not exists (select 1 from pg_publication_tables
                  where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'assistente_mensagens') then
    alter publication supabase_realtime add table public.assistente_mensagens;
  end if;
end $$;

-- Etapa 1: só o Carlos.
insert into public.assistente_usuarios (usuario_id, observacao)
select id, 'Etapa 1 (21/12/2026): teste do Carlos'
  from public.usuarios where nome = 'Carlos Silva' and perfil::text = 'admin' and ativo
on conflict (usuario_id) do nothing;
