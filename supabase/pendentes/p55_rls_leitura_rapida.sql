-- p55 (31/12/2026) - regras de LEITURA (RLS) mais rapidas: mesma correcao da p28 nas 62 tabelas que faltavam.
-- A regra chamava eh_usuario_ativo() / eh_admin_ou_coordenador() / ... uma vez por LINHA; com (select ...) o Postgres
-- calcula uma vez por consulta. As funcoes sao STABLE: dentro da consulta o resultado e o mesmo.
-- QUEM VE O QUE NAO MUDA. Atalhos por obra (id_obra e obrigatorio e tem FK para obras):
--   parcelas_cliente, solicitacoes_previsao: admin/coordenador ja passavam por pode_gerenciar_obra em toda obra;
--   nfs_terceiros(_eventos), obra_servicos_parcelas: pode_ver_nf_terceiros(null) = parte da regra que nao depende da obra.
--   E pode_gerenciar_obra passa a ser conferida uma vez por OBRA (id_obra in ...), nao uma vez por linha.
-- Fora daqui: regras de gravacao (poucas linhas por vez) e do Storage.
-- Aplicar com o robo parado entre rodadas (trava cada tabela por um instante). Desfazer: p55_rls_leitura_rapida_desfazer.sql
set local lock_timeout = '3s';

alter policy auditoria_select_admin on public.auditoria using ((select public.eh_admin()));
alter policy comentarios_tarefa_select_authenticated on public.comentarios_tarefa using ((select public.eh_usuario_ativo()));
alter policy cronograma_obra_select_authenticated on public.cronograma_obra using ((select public.eh_usuario_ativo()));
alter policy diario_obra_select_authenticated on public.diario_obra using ((select public.eh_usuario_ativo()));
alter policy documentos_projeto_select_authenticated on public.documentos_projeto using ((select public.eh_usuario_ativo()));
alter policy documentos_arquivos_select_authenticated on public.documentos_projeto_arquivos using ((select public.eh_usuario_ativo()));
alter policy erp_contas_contabeis_select on public.erp_contas_contabeis using ((select public.eh_admin_ou_coordenador()) or (select public.eh_fiscal()) or (select public.eh_financeiro()));
alter policy erp_projetos_select on public.erp_projetos using ((select public.eh_admin_ou_coordenador()) or (select public.eh_fiscal()) or (select public.eh_financeiro()));
alter policy exportacao_config_select on public.exportacao_config using ((select public.pode_ver_exportacao()));
alter policy exportacao_estimativas_select on public.exportacao_estimativas using ((select public.pode_ver_exportacao()));
alter policy exportacao_ncm_select on public.exportacao_ncm using ((select public.pode_ver_exportacao()));
alter policy familias_faturamento_padrao_select_authenticated on public.familias_faturamento_padrao using ((select public.eh_usuario_ativo()));
alter policy fila_email_select_proprios on public.fila_email using (criado_por = (select public.usuario_atual_id()));
alter policy fornecedores_erp_select on public.fornecedores_erp using ((select public.eh_usuario_ativo()));
alter policy fretes_select on public.fretes using ((select public.eh_logistica()) or (select public.eh_fiscal()) or id_solicitante = (select public.usuario_atual_id()) or public.pode_gerenciar_obra(id_obra));
alter policy fretes_ctes_select on public.fretes_ctes using ((select public.eh_logistica()) or (select public.eh_fiscal()) or public.pode_gerenciar_obra(id_obra));
alter policy fretes_ctes_identificacao_select on public.fretes_ctes_identificacao using ((select public.eh_logistica()) or (select public.eh_admin_ou_coordenador()) or (select public.eh_fiscal())
  or exists (select 1 from public.obras o
              where o.codigo_externo::text = fretes_ctes_identificacao.codigo_obra and public.pode_gerenciar_obra(o.id)));
alter policy fretes_ctes_sefaz_select on public.fretes_ctes_sefaz using ((select public.eh_logistica()) or (select public.eh_admin_ou_coordenador()) or (select public.eh_fiscal())
  or exists (select 1 from public.obras o
              where o.codigo_externo::text = any (fretes_ctes_sefaz.codigos_obra) and public.pode_gerenciar_obra(o.id))
  or exists (select 1 from public.fretes_ctes_identificacao i join public.obras o on o.codigo_externo::text = i.codigo_obra
              where i.chave = fretes_ctes_sefaz.chave and public.pode_gerenciar_obra(o.id)));
alter policy fretes_rotas_select on public.fretes_rotas using ((select public.eh_usuario_ativo()));
alter policy fretes_transp_ufs_select on public.fretes_transp_ufs using ((select public.eh_usuario_ativo()));
alter policy historico_tarefas_select_authenticated on public.historico_tarefas using ((select public.eh_usuario_ativo()));
alter policy materiais_erp_select on public.materiais_erp using ((select public.eh_usuario_ativo()));
alter policy materiais_erp_classes_select on public.materiais_erp_classes using ((select public.eh_usuario_ativo()));
alter policy materiais_erp_ncm_select on public.materiais_erp_ncm using ((select public.eh_usuario_ativo()));
alter policy materiais_erp_unidades_select on public.materiais_erp_unidades using ((select public.eh_usuario_ativo()));
alter policy municipios_select on public.municipios using ((select public.eh_usuario_ativo()));
alter policy nf_pedido_correcoes_admin_le on public.nf_pedido_correcoes using ((select public.eh_admin()));
alter policy nft_select on public.nfs_terceiros using ((select public.pode_ver_nf_terceiros(null::uuid)) or 
  id_obra in (select o.id from public.obras o where public.pode_gerenciar_obra(o.id)));
alter policy nfte_select on public.nfs_terceiros_eventos using (exists (select 1 from public.nfs_terceiros n
              where n.id = nfs_terceiros_eventos.id_nf and ((select public.pode_ver_nf_terceiros(null::uuid)) or n.id_obra in (select o.id from public.obras o where public.pode_gerenciar_obra(o.id)))));
alter policy nfse_entradas_select on public.nfse_entradas using ((select public.eh_admin_ou_coordenador()) or (select public.eh_fiscal()) or (select public.eh_financeiro()));
alter policy nfse_recebidas_select on public.nfse_recebidas using ((select public.eh_admin_ou_coordenador()) or (select public.eh_fiscal()) or (select public.eh_financeiro()));
alter policy notificacoes_select_proprias on public.notificacoes using (id_usuario_destino = (select public.usuario_atual_id()));
alter policy obra_alertas_select on public.obra_alertas using ((select public.eh_usuario_ativo()));
alter policy obra_anexos_select_authenticated on public.obra_anexos using ((select public.eh_usuario_ativo()));
alter policy obra_avancos_select_authenticated on public.obra_avancos using ((select public.eh_usuario_ativo()));
alter policy obra_compras_abertas_select on public.obra_compras_abertas using ((select public.eh_usuario_ativo()));
alter policy obra_familia_alerta_select on public.obra_familia_alerta using ((select public.eh_admin_ou_coordenador()) or ((select public.perfil_atual()) = 'engenheiro' and public.pode_gerenciar_obra(id_obra)));
alter policy obra_rentabilidade_familias_select_authenticated on public.obra_rentabilidade_familias using ((select public.eh_admin_ou_coordenador()) or ((select public.perfil_atual()) = 'engenheiro' and public.pode_gerenciar_obra(id_obra)));
alter policy obra_rentabilidade_historico_select on public.obra_rentabilidade_historico using ((select public.eh_admin_ou_coordenador()) or ((select public.perfil_atual()) = 'engenheiro' and public.pode_gerenciar_obra(id_obra)));
alter policy osp_select on public.obra_servicos_parcelas using ((select public.pode_ver_nf_terceiros(null::uuid)) or 
  id_obra in (select o.id from public.obras o where public.pode_gerenciar_obra(o.id)));
alter policy obra_sma_materiais_select_authenticated on public.obra_sma_materiais using ((select public.eh_usuario_ativo()));
alter policy obra_sma_projecao_select on public.obra_sma_projecao using ((select public.eh_admin_ou_coordenador()) or ((select public.perfil_atual()) = 'engenheiro' and public.pode_gerenciar_obra(id_obra)));
alter policy obras_select_authenticated on public.obras using ((select public.eh_usuario_ativo()));
alter policy obras_valores_erp_admin_le on public.obras_valores_erp using ((select public.eh_admin()));
alter policy obras_valores_restritos_select on public.obras_valores_restritos using ((select public.eh_admin_ou_coordenador()) or ((select public.perfil_atual()) = 'engenheiro' and public.pode_gerenciar_obra(id_obra)));
alter policy ocorrencias_select_authenticated on public.ocorrencias using ((select public.eh_usuario_ativo()));
alter policy parcelas_cliente_select_authenticated on public.parcelas_cliente using ((select public.eh_admin_ou_coordenador()) or public.pode_gerenciar_obra(id_obra));
alter policy pedidos_compra_importados_select on public.pedidos_compra_importados using ((select public.eh_logistica()) or (select public.eh_admin_ou_coordenador()) or id_importador = (select public.usuario_atual_id())
  or exists (select 1 from unnest(pedidos_compra_importados.id_obras) o(id) where public.pode_gerenciar_obra(o.id)));
alter policy projetos_erp_select on public.projetos_erp using ((select public.perfil_atual()) = any (array['admin', 'coordenador', 'engenheiro', 'assistente']));
alter policy push_inscricoes_select_propria on public.push_inscricoes using (id_usuario = (select public.usuario_atual_id()));
alter policy reunioes_select_authenticated on public.reunioes using ((select public.eh_usuario_ativo()));
alter policy reunioes_sessoes_select_authenticated on public.reunioes_sessoes using ((select public.eh_usuario_ativo()));
alter policy sistema_alertas_select on public.sistema_alertas using ((select public.eh_admin_ou_coordenador()));
alter policy solicitacoes_material_select on public.solicitacoes_material using ((select public.eh_usuario_ativo()));
alter policy solicitacoes_material_anexos_select on public.solicitacoes_material_anexos using ((select public.eh_usuario_ativo()));
alter policy solicitacoes_material_eventos_select on public.solicitacoes_material_eventos using ((select public.eh_usuario_ativo()));
alter policy solicitacoes_previsao_select on public.solicitacoes_previsao using ((select public.eh_admin_ou_coordenador()) or (select public.eh_aprovador_previsao()) or (select public.eh_logistica())
  or id_solicitante = (select public.usuario_atual_id()) or public.pode_gerenciar_obra(id_obra));
alter policy sync_status_select_authenticated on public.sync_status using ((select public.eh_usuario_ativo()));
alter policy tarefas_select_authenticated on public.tarefas using ((select public.eh_usuario_ativo()));
alter policy transportadoras_select on public.transportadoras using ((select public.eh_usuario_ativo()));
alter policy usuarios_select_authenticated on public.usuarios using ((select public.eh_usuario_ativo()) or lower(email::text) = lower((select auth.email())));
alter policy usuarios_erp_select on public.usuarios_erp using ((select public.eh_usuario_ativo()));
