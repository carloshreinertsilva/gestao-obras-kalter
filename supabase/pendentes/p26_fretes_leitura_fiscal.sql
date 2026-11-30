-- p26 (30/11/2026, pedido do Carlos): aba Fretes liberada para o perfil fiscal, SO LEITURA, todas as obras.
-- Acrescenta eh_fiscal() nas politicas de SELECT das tabelas que a tela de Fretes le. Nenhuma politica de escrita
-- nem funcao de acao (frete_salvar, frete_cancelar, identificar CT-e, cadastros de transportadora) muda: o fiscal
-- continua sem pedir, cotar ou manter cadastros. fretes_eventos segue fretes (EXISTS na fretes).
-- Desfazer: tirar o "or public.eh_fiscal()" de cada politica (mesmos comandos sem ele).

alter policy fretes_select on public.fretes
  using (eh_logistica() or pode_gerenciar_obra(id_obra) or (id_solicitante = usuario_atual_id()) or public.eh_fiscal());

alter policy fretes_ctes_select on public.fretes_ctes
  using (eh_logistica() or pode_gerenciar_obra(id_obra) or public.eh_fiscal());

alter policy fretes_ctes_identificacao_select on public.fretes_ctes_identificacao
  using (eh_logistica() or eh_admin_ou_coordenador() or public.eh_fiscal()
         or exists (select 1 from obras o
                     where (o.codigo_externo)::text = fretes_ctes_identificacao.codigo_obra and pode_gerenciar_obra(o.id)));

alter policy fretes_ctes_sefaz_select on public.fretes_ctes_sefaz
  using (eh_logistica() or eh_admin_ou_coordenador() or public.eh_fiscal()
         or exists (select 1 from obras o
                     where (o.codigo_externo)::text = any (fretes_ctes_sefaz.codigos_obra) and pode_gerenciar_obra(o.id))
         or exists (select 1 from fretes_ctes_identificacao i join obras o on (o.codigo_externo)::text = i.codigo_obra
                     where i.chave = fretes_ctes_sefaz.chave and pode_gerenciar_obra(o.id)));
