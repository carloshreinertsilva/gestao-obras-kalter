-- p47 - Chave de acesso da NFS-e com letras (14/12/2026).
-- Desde 09/12/2026 o emissor web do Portal Nacional (leiaute 1.02) gera a chave com letras no final, ex.:
-- 420910222467965220001420000000000080261270000JL3C1. A trava antiga so aceitava 50 digitos.
-- Aplicar ANTES de publicar o robo novo: com a trava antiga, a gravacao das notas com letras falha e a etapa para.
-- So amplia o que a coluna aceita: as linhas atuais continuam validas e o robo antigo nao e afetado.

alter table public.nfse_recebidas drop constraint if exists nfse_recebidas_chave_check;
alter table public.nfse_recebidas add constraint nfse_recebidas_chave_check check (chave ~ '^[0-9A-Z]{50}$');
