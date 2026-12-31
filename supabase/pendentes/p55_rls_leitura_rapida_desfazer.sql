-- Desfaz a p55: regras de leitura como estavam em 31/12/2026.
set local lock_timeout = '3s';

alter policy auditoria_select_admin on public.auditoria using (public.eh_admin());
alter policy comentarios_tarefa_select_authenticated on public.comentarios_tarefa using (public.eh_usuario_ativo());
alter policy cronograma_obra_select_authenticated on public.cronograma_obra using (public.eh_usuario_ativo());
alter policy diario_obra_select_authenticated on public.diario_obra using (public.eh_usuario_ativo());
alter policy documentos_projeto_select_authenticated on public.documentos_projeto using (public.eh_usuario_ativo());
alter policy documentos_arquivos_select_authenticated on public.documentos_projeto_arquivos using (public.eh_usuario_ativo());
alter policy erp_contas_contabeis_select on public.erp_contas_contabeis using (public.eh_admin_ou_coordenador() or public.eh_fiscal() or public.eh_financeiro());
alter policy erp_projetos_select on public.erp_projetos using (public.eh_admin_ou_coordenador() or public.eh_fiscal() or public.eh_financeiro());
alter policy exportacao_config_select on public.exportacao_config using (public.pode_ver_exportacao());
alter policy exportacao_estimativas_select on public.exportacao_estimativas using (public.pode_ver_exportacao());
alter policy exportacao_ncm_select on public.exportacao_ncm using (public.pode_ver_exportacao());
alter policy familias_faturamento_padrao_select_authenticated on public.familias_faturamento_padrao using (public.eh_usuario_ativo());
alter policy fila_email_select_proprios on public.fila_email using (criado_por = public.usuario_atual_id());
alter policy fornecedores_erp_select on public.fornecedores_erp using (public.eh_usuario_ativo());
alter policy fretes_select on public.fretes using (public.eh_logistica() or public.pode_gerenciar_obra(id_obra) or id_solicitante = public.usuario_atual_id() or public.eh_fiscal());
alter policy fretes_ctes_select on public.fretes_ctes using (public.eh_logistica() or public.pode_gerenciar_obra(id_obra) or public.eh_fiscal());
alter policy fretes_ctes_identificacao_select on public.fretes_ctes_identificacao using (public.eh_logistica() or public.eh_admin_ou_coordenador() or public.eh_fiscal()
  or exists (select 1 from public.obras o
              where o.codigo_externo::text = fretes_ctes_identificacao.codigo_obra and public.pode_gerenciar_obra(o.id)));
alter policy fretes_ctes_sefaz_select on public.fretes_ctes_sefaz using (public.eh_logistica() or public.eh_admin_ou_coordenador() or public.eh_fiscal()
  or exists (select 1 from public.obras o
              where o.codigo_externo::text = any (fretes_ctes_sefaz.codigos_obra) and public.pode_gerenciar_obra(o.id))
  or exists (select 1 from public.fretes_ctes_identificacao i join public.obras o on o.codigo_externo::text = i.codigo_obra
              where i.chave = fretes_ctes_sefaz.chave and public.pode_gerenciar_obra(o.id)));
alter policy fretes_rotas_select on public.fretes_rotas using (public.eh_usuario_ativo());
alter policy fretes_transp_ufs_select on public.fretes_transp_ufs using (public.eh_usuario_ativo());
alter policy historico_tarefas_select_authenticated on public.historico_tarefas using (public.eh_usuario_ativo());
alter policy materiais_erp_select on public.materiais_erp using (public.eh_usuario_ativo());
alter policy materiais_erp_classes_select on public.materiais_erp_classes using (public.eh_usuario_ativo());
alter policy materiais_erp_ncm_select on public.materiais_erp_ncm using (public.eh_usuario_ativo());
alter policy materiais_erp_unidades_select on public.materiais_erp_unidades using (public.eh_usuario_ativo());
alter policy municipios_select on public.municipios using (public.eh_usuario_ativo());
alter policy nf_pedido_correcoes_admin_le on public.nf_pedido_correcoes using (public.eh_admin());
alter policy nft_select on public.nfs_terceiros using (public.pode_ver_nf_terceiros(id_obra));
alter policy nfte_select on public.nfs_terceiros_eventos using (exists (select 1 from public.nfs_terceiros n
              where n.id = nfs_terceiros_eventos.id_nf and public.pode_ver_nf_terceiros(n.id_obra)));
alter policy nfse_entradas_select on public.nfse_entradas using (public.eh_admin_ou_coordenador() or public.eh_fiscal() or public.eh_financeiro());
alter policy nfse_recebidas_select on public.nfse_recebidas using (public.eh_admin_ou_coordenador() or public.eh_fiscal() or public.eh_financeiro());
alter policy notificacoes_select_proprias on public.notificacoes using (id_usuario_destino = public.usuario_atual_id());
alter policy obra_alertas_select on public.obra_alertas using (public.eh_usuario_ativo());
alter policy obra_anexos_select_authenticated on public.obra_anexos using (public.eh_usuario_ativo());
alter policy obra_avancos_select_authenticated on public.obra_avancos using (public.eh_usuario_ativo());
alter policy obra_compras_abertas_select on public.obra_compras_abertas using (public.eh_usuario_ativo());
alter policy obra_familia_alerta_select on public.obra_familia_alerta using (public.eh_admin_ou_coordenador() or (public.perfil_atual() = 'engenheiro' and public.pode_gerenciar_obra(id_obra)));
alter policy obra_rentabilidade_familias_select_authenticated on public.obra_rentabilidade_familias using (public.eh_admin_ou_coordenador() or (public.perfil_atual() = 'engenheiro' and public.pode_gerenciar_obra(id_obra)));
alter policy obra_rentabilidade_historico_select on public.obra_rentabilidade_historico using (public.eh_admin_ou_coordenador() or (public.perfil_atual() = 'engenheiro' and public.pode_gerenciar_obra(id_obra)));
alter policy osp_select on public.obra_servicos_parcelas using (public.pode_ver_nf_terceiros(id_obra));
alter policy obra_sma_materiais_select_authenticated on public.obra_sma_materiais using (public.eh_usuario_ativo());
alter policy obra_sma_projecao_select on public.obra_sma_projecao using (public.eh_admin_ou_coordenador() or (public.perfil_atual() = 'engenheiro' and public.pode_gerenciar_obra(id_obra)));
alter policy obras_select_authenticated on public.obras using (public.eh_usuario_ativo());
alter policy obras_valores_erp_admin_le on public.obras_valores_erp using (public.eh_admin());
alter policy obras_valores_restritos_select on public.obras_valores_restritos using (public.eh_admin_ou_coordenador() or (public.perfil_atual() = 'engenheiro' and public.pode_gerenciar_obra(id_obra)));
alter policy ocorrencias_select_authenticated on public.ocorrencias using (public.eh_usuario_ativo());
alter policy parcelas_cliente_select_authenticated on public.parcelas_cliente using (public.pode_gerenciar_obra(id_obra));
alter policy pedidos_compra_importados_select on public.pedidos_compra_importados using (public.eh_logistica() or public.eh_admin_ou_coordenador() or id_importador = public.usuario_atual_id()
  or exists (select 1 from unnest(pedidos_compra_importados.id_obras) o(id) where public.pode_gerenciar_obra(o.id)));
alter policy projetos_erp_select on public.projetos_erp using (public.perfil_atual() = any (array['admin', 'coordenador', 'engenheiro', 'assistente']));
alter policy push_inscricoes_select_propria on public.push_inscricoes using (id_usuario = public.usuario_atual_id());
alter policy reunioes_select_authenticated on public.reunioes using (public.eh_usuario_ativo());
alter policy reunioes_sessoes_select_authenticated on public.reunioes_sessoes using (public.eh_usuario_ativo());
alter policy sistema_alertas_select on public.sistema_alertas using (public.eh_admin_ou_coordenador());
alter policy solicitacoes_material_select on public.solicitacoes_material using (public.eh_usuario_ativo());
alter policy solicitacoes_material_anexos_select on public.solicitacoes_material_anexos using (public.eh_usuario_ativo());
alter policy solicitacoes_material_eventos_select on public.solicitacoes_material_eventos using (public.eh_usuario_ativo());
alter policy solicitacoes_previsao_select on public.solicitacoes_previsao using (id_solicitante = public.usuario_atual_id() or public.pode_gerenciar_obra(id_obra) or public.eh_aprovador_previsao() or public.eh_logistica());
alter policy sync_status_select_authenticated on public.sync_status using (public.eh_usuario_ativo());
alter policy tarefas_select_authenticated on public.tarefas using (public.eh_usuario_ativo());
alter policy transportadoras_select on public.transportadoras using (public.eh_usuario_ativo());
alter policy usuarios_select_authenticated on public.usuarios using (public.eh_usuario_ativo() or lower(email::text) = lower(auth.email()));
alter policy usuarios_erp_select on public.usuarios_erp using (public.eh_usuario_ativo());
