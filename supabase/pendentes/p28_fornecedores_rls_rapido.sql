-- p28 (01/12/2026) - corrige a lentidão da p27: a tela Fornecedores dava "canceling statement due to statement timeout"
-- (erro 500) porque a política de leitura chamava eh_logistica() / eh_admin_ou_coordenador() uma vez por LINHA
-- (14 mil itens). Com (select ...) o Postgres calcula uma vez por consulta: count(*) em forn_itens como admin caiu de
-- 1,46 s para 0,002 s (medido em transação desfeita). Quem lê não muda: logística, admin e coordenador.
-- Desfazer: mesmas políticas sem o (select ...).
do $$
declare t text;
begin
  foreach t in array array['forn_itens', 'forn_nfs', 'forn_divergencias', 'forn_rnc', 'forn_bee_nfs',
                           'forn_fornecedores', 'forn_parametros'] loop
    execute format('alter policy %I on public.%I using ((select public.eh_logistica()) or (select public.eh_admin_ou_coordenador()))',
                   t || '_select', t);
  end loop;
end $$;
