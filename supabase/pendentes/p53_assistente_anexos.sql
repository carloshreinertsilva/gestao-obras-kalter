-- p53 - Assistente do ERP: anexo no chat (PDF ou foto), para a cotação do fornecedor virar pedido de compra.
-- Pedido do Carlos em 22/12/2026. O app guarda o arquivo no bucket assistente-anexos, na pasta do próprio usuário, e grava
-- na mensagem o caminho e um link assinado (24 horas). O agente só baixa link deste projeto, deste bucket e da pasta de quem
-- perguntou (mcp-prosyst/anexos.py).
-- APLICADA no Supabase em 22/12/2026 (OK do Carlos), depois do ensaio com desfazer. Aditivo. Ordem: p52, p53, app, agente no servidor.
-- Desfazer: alter table public.assistente_mensagens drop column anexos; drop policy assistente_anexos_insert on storage.objects;
--           drop policy assistente_anexos_select on storage.objects; e apagar o bucket pela tela do Supabase.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('assistente-anexos', 'assistente-anexos', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists assistente_anexos_insert on storage.objects;
create policy assistente_anexos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'assistente-anexos' and (select public.assistente_liberado())
              and (storage.foldername(name))[1] = (select public.usuario_atual_id())::text);
drop policy if exists assistente_anexos_select on storage.objects;
create policy assistente_anexos_select on storage.objects for select to authenticated
  using (bucket_id = 'assistente-anexos' and (storage.foldername(name))[1] = (select public.usuario_atual_id())::text);

-- [{"nome", "caminho", "url"}], até 3 por mensagem
alter table public.assistente_mensagens add column if not exists anexos jsonb;
alter table public.assistente_mensagens drop constraint if exists assistente_mensagens_anexos_check;
alter table public.assistente_mensagens add constraint assistente_mensagens_anexos_check
  check (anexos is null or (jsonb_typeof(anexos) = 'array' and jsonb_array_length(anexos) between 1 and 3
                            and length(anexos::text) <= 6000));
comment on column public.assistente_mensagens.anexos is 'Arquivos que o usuário mandou com a pergunta: nome, caminho no bucket assistente-anexos e link assinado.';
grant insert (anexos) on public.assistente_mensagens to authenticated;
