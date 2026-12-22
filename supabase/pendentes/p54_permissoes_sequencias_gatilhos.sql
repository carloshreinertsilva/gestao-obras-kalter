-- p54 - Fecha permissões que as migrações novas reabriram (achado pelos testes de segurança do robô em 22/12/2026).
--   1) Três sequências com UPDATE para authenticated: qualquer usuário logado com acesso SQL poderia mexer na numeração
--      (setval) do chat (p51) e do orçamento (p50). Continua valendo USAGE e SELECT: quem insere direto segue numerando.
--   2) Duas funções de gatilho executáveis por authenticated (p22 e p30). O gatilho não depende desse grant para disparar.
--   3) Causa do item 1: o padrão do schema dava UPDATE em toda sequência nova. Sequências futuras criadas pelo postgres já
--      nascem sem ele. (Função nova continua nascendo executável, porque as rpc do app precisam: função de gatilho tem de
--      ser revogada na própria migração.)
-- APLICADA no Supabase em 22/12/2026 (OK do Carlos), depois do ensaio em transação desfeita. Não muda dados nem telas.
-- Desfazer: grant update nas três sequências e grant execute nas duas funções to authenticated;
--           alter default privileges for role postgres in schema public grant update on sequences to authenticated.

revoke update on sequence public.assistente_mensagens_id_seq, public.orc_versoes_id_seq, public.orc_itens_id_seq from authenticated;

revoke execute on function public.trg_pedidos_compra_importados_upd() from public, anon, authenticated;
revoke execute on function public.trg_nfse_entradas_upd() from public, anon, authenticated;

alter default privileges for role postgres in schema public revoke update on sequences from authenticated;
