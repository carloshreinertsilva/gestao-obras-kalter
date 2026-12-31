-- p57 - Kaltinho: planilhas geradas pelo assistente (exportação para .xlsx).
-- Pedido do Carlos em 31/12/2026. O agente (mcp-prosyst/planilha.py) monta o arquivo direto do resultado da consulta,
-- com o acesso do próprio usuário, e grava aqui ligado à resposta. O chat mostra o botão de baixar (a resposta leva em
-- `anexos` o nome e o arquivo_id). Fica em tabela, e não no Storage, porque o agente só tem a conexão do banco
-- (sem chave de serviço do Supabase no servidor). Arquivo de até 5 MB.
-- APLICADA no Supabase em 31/12/2026 (OK do Carlos). Aditiva. Ordem: p57 -> app (botão de baixar) -> pacote do agente no .252. Sem a p57 o agente não oferece planilha.
-- Desfazer: drop table public.assistente_arquivos;

create table if not exists public.assistente_arquivos (
  id uuid primary key default gen_random_uuid(),
  mensagem_id bigint not null references public.assistente_mensagens(id) on delete cascade,
  usuario_id uuid not null references public.usuarios(id) on delete cascade,
  nome text not null check (length(nome) between 1 and 150),
  tipo text not null check (tipo = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
  tamanho integer not null,
  dados bytea not null check (octet_length(dados) <= 5242880),
  criado_em timestamptz not null default now()
);
comment on table public.assistente_arquivos is 'Planilhas geradas pelo Kaltinho. Só o agente grava (conexão do servidor); cada usuário lê as suas.';
create index if not exists assistente_arquivos_mensagem_idx on public.assistente_arquivos (mensagem_id);
create index if not exists assistente_arquivos_usuario_idx on public.assistente_arquivos (usuario_id);

alter table public.assistente_arquivos enable row level security;
revoke all on public.assistente_arquivos from anon, authenticated;
grant select on public.assistente_arquivos to authenticated;

drop policy if exists assistente_arquivos_select on public.assistente_arquivos;
create policy assistente_arquivos_select on public.assistente_arquivos for select to authenticated
  using (usuario_id = (select public.usuario_atual_id()));
