# SQL pendente (NAO aplicado)

Arquivos que so podem entrar depois que o app novo estiver publicado e/ou depois de decisao do Carlos.
Aplicar um por vez, com ensaio em transacao desfeita antes, e regenerar `supabase/schema` depois.

- `p4_d3_email_fase2.sql` - e-mail montado no banco (`email_enviar_tarefa`, `email_enviar_ata`) e fechamento de
  `enfileirar_email` para o app. Parte A pode entrar antes; parte B (revoke) so com o app ja usando as funcoes novas
  (trocar as chamadas em `src/App.tsx` e `src/telas/TelaReunioes.tsx`).
- `p4_mfa_obrigatorio.sql` - liga a obrigatoriedade da verificacao em duas etapas para admin/aprovadores e passa a
  exigi-la nas funcoes de aprovacao. So depois de o Carlos decidir, avisar as pessoas e dar prazo.
- `p11_ligar_faturamento_direto_erp.sql` - liga o envio do Valor de Faturamento Direto ao ERP
  (`CADPROJ.cpj_vlr_hora_proj`, robo `src/sync_faturamento_direto_erp.py`). So na 1a gravacao real acompanhada com o
  Carlos, depois do robo novo no servidor e do app novo publicado. Conferir a fila 'pendente' antes (consulta no arquivo).
- `p14_anexos_material.sql` - anexos (varios arquivos/imagens) na solicitacao de cadastro de material: bucket privado
  `material-anexos`, tabela `solicitacoes_material_anexos`, funcoes `mat_anexo_registrar`/`mat_anexo_excluir` e
  politicas do Storage. So acrescenta (app antigo nao usa). Aplicar ANTES de publicar o app novo (a tela de
  Materiais nova chama as funcoes); `supabase/schema` ja esta com o resultado. Teste:
  `robo-sync-erp/tests/test_anexos_material_banco.py` (so passa depois de aplicado).
- `p17_aviso_material_destinatarios.sql` - e-mail/aviso "Material cadastrado no ERP" (status `concluida`) passa a ir
  tambem para o fiscal de material (ativos com `revisa_fiscal_material`) e para o Carlos (id fixo, so se ativo). Texto e
  demais avisos de material iguais. Independe do app/robo (pode entrar a qualquer hora); `supabase/schema` ja esta com o
  resultado. Teste: `robo-sync-erp/tests/test_aviso_material_banco.py` (so passa depois de aplicado).
- `p18_mat_correcao_erp_ligada.sql` - chave `mat_correcao_erp_ligada()` (com `false`) da etapa "Correcao de materiais
  criados (ERP)" do robo (`src/corrigir_materiais_erp.py`: completa CONVUM/INFISCMT/DPMPPROD2, PIS/COFINS e validade EPI
  dos itens criados pelo robo antes do ajuste de 18/11). Pode entrar a qualquer hora (sem a funcao o robo trata como
  desligada); `supabase/schema` ja esta com o resultado. Ligar (`select true`) so depois do 1o `--apply` acompanhado.
- `p19_romaneio_erp_intencao.sql` - romaneio sem marca do app no ERP: coluna
  `solicitacoes_faturamento_romaneios.erp_intencao` (intencao de gravacao do robo, anotada antes do commit no ERP) e
  `sf_descartar_romaneios` manda para `cancelar` (nao `descartado`) a fila que ja tem intencao. Aditivo; aplicar ANTES
  de publicar o robo novo (`src/sync_romaneios.py` sem a coluna so adia a criacao de romaneios e avisa).
  `supabase/schema` ja esta com o resultado. Teste: `robo-sync-erp/tests/test_romaneio_intencao_banco.py` (so passa
  depois de aplicado).
- `p20_fretes_ctes_sefaz.sql` - fretes em transito: tabela `fretes_ctes_sefaz` (CT-es em que a Kalter e a tomadora, capturados
  na SEFAZ pelo robo `src/sync_cte_sefaz.py` e ligados a pedido/projeto), so leitura para o app (logistica, admin e
  coordenador veem tudo; gestor/assistente so os da obra que gerenciam). Aditivo (tabela nova). **APLICADO em 24/11/2026**
  (migracao `p20_fretes_ctes_sefaz`), antes do robo novo e do app novo (a tabela fica vazia ate o robo novo rodar no
  servidor com o certificado). `supabase/schema` ainda NAO esta com o resultado: regenerar numa maquina com o `.env` do
  robo (`src/exportar_schema_app.py`) e commitar junto. Teste: `robo-sync-erp/tests/test_cte_sefaz_banco.py` (ainda nao
  rodou; as mesmas checagens foram feitas a mao em transacao desfeita em 24/11).
- `p21_fretes_ctes_identificacao.sql` - identificacao manual dos CT-es em transito: tabela `fretes_ctes_identificacao`
  (tipo do frete, pedido, obra ou "nao e de obra"), funcoes `frete_cte_identificar` / `frete_cte_desfazer_identificacao`
  (so logistica, admin e coordenador) e politica de leitura de `fretes_ctes_sefaz` passando a considerar a obra
  identificada a mao. Depende do p20. Aditivo; o robo nao usa. **APLICADO em 24/11/2026** (migracao
  `p21_fretes_ctes_identificacao`), antes do app novo (sem a tabela a aba "Em transito" segue funcionando, so sem o botao
  Identificar). `supabase/schema` ainda NAO esta com o resultado (regenerar junto com o p20). Teste:
  `robo-sync-erp/tests/test_cte_sefaz_banco.py` (ainda nao rodou; mesmas checagens feitas a mao em transacao desfeita).
- `p22_pedidos_compra_importados.sql` - pedido de compra a partir do MD da cotacao (Painel BeeStock): tabela
  `pedidos_compra_importados`, `pc_importar` / `pc_cancelar` / `pc_reenviar` (logistica e admin), leitura para quem
  importou, logistica, admin/coordenador e gestor/assistente das obras do pedido, e `pc_avisar_sem_previsao` (aviso
  diario ao gestor e assistentes, chamado pelo robo `src/sync_pedidos_compra.py`). Chaves `pc_avisos_ligados()` e
  `pc_gravacao_ligada()` nascem `false`. Aditivo. **APLICADO em 24/11/2026** (migracao `p22_pedidos_compra_importados`,
  com OK do Carlos), antes do app e do robo novos (sem o app novo ninguem importa; sem o robo novo a cotacao fica em
  "Conferindo no ERP"). Ensaio em transacao desfeita antes, pelo conector: tudo conferido (importar, duplicado, update
  direto recusado, visibilidade do gestor, aviso so com a chave e 1 por dia, cancelar/reenviar). Depois de aplicado:
  RLS ligado, authenticated so le, anon sem acesso, chaves false.
  `supabase/schema` NAO esta com o resultado (regenerar depois de aplicar). Teste:
  `robo-sync-erp/tests/test_pedidos_compra_banco.py` (so roda com o `.env` do servidor).
- `p23_pc_avisos_ligados.sql` - liga `pc_avisos_ligados()` (aviso diario de pedido de compra aguardando previsao).
  **APLICADO em 24/11/2026**, depois de o Carlos aprovar o e-mail de exemplo. `pc_gravacao_ligada()` segue false.
- `p9_valores_venda_final.sql` - passo final de "fechar valores por obra": `obra_valores_venda_salvar` grava direto
  em `obras_valores_venda`, sai o espelho de update (o de insert passa a criar a linha com 0), auditoria de `obras`
  volta ao normal e saem `obras.valor_produto`/`valor_servico`. So depois de: app novo publicado (grava pela funcao,
  desde 17/11) e ninguem com o app antigo aberto; robo do servidor gravando os valores em `obras_valores_venda`;
  nada mais lendo as colunas em `obras` (lista completa no cabecalho do arquivo). Depois: ajustar no robo os testes de
  `tests/test_valores_obra_fechados_banco.py` que leem/gravam `obras.valor_*` (espelho, carga, app antigo e o helper
  `_valores` da fase 3) e regenerar `database.types.ts`.
- `p26_fretes_leitura_fiscal.sql` - aba Fretes para o perfil fiscal, so consulta e todas as obras (o fiscal da entrada
  nos CT-es e acompanha a aba "Em transito"): `or eh_fiscal()` nas politicas de SELECT de `fretes`, `fretes_ctes`,
  `fretes_ctes_identificacao` e `fretes_ctes_sefaz`. Nada de escrita muda. **APLICADO em 30/11/2026** (migracao
  `p26_fretes_leitura_fiscal`; conferido como usuario fiscal em transacao desfeita). `supabase/schema` ainda NAO esta
  com o resultado: regenerar com `src/exportar_schema_app.py` numa maquina com o `.env` do robo.
- `p27_avaliacao_fornecedores.sql` - avaliacao de fornecedores, fase 1 (traz o painel local T:\painel_fornecedores para o
  app): tabelas `forn_itens`, `forn_nfs`, `forn_divergencias`, `forn_rnc`, `forn_bee_nfs`, `forn_fornecedores` (gravadas so
  pelo robo `src/sync_avaliacao_fornecedores.py`) e `forn_parametros` (pesos 30/15/40/15, os do painel local). Leitura:
  logistica, admin e coordenador; ninguem grava pelo app. Aditivo; aplicar ANTES do robo novo (sem as tabelas a etapa nao
  faz nada) e do app novo (sem dados a tela Fornecedores avisa que nao ha dados). Ensaio em transacao desfeita pelo
  conector em 30/11/2026: RLS ligado nas 7, authenticated so le, anon sem acesso, pesos gravados. **APLICADO em
  30/11/2026** (migracao `p27_avaliacao_fornecedores`, com OK do Carlos); conferido depois, em transacao desfeita, como um
  usuario de cada perfil: admin/logistica/coordenador leem, engenheiro/assistente/fiscal nao, ninguem grava, anon sem
  acesso. `supabase/schema` ainda NAO esta com o resultado (regenerar com `src/exportar_schema_app.py`).
- `p28_fornecedores_rls_rapido.sql` - corrige a p27: a tela Fornecedores dava erro 500 (statement timeout) porque a politica
  de leitura chamava `eh_logistica()`/`eh_admin_ou_coordenador()` uma vez por linha; com `(select ...)` e uma vez por
  consulta (count(*) em forn_itens: 1,46 s -> 0,002 s). Quem le nao muda. **APLICADO em 01/12/2026** (migracao
  `p28_fornecedores_rls_rapido`) e conferido na tela com o Carlos logado.
  Teste: `robo-sync-erp/tests/test_avaliacao_fornecedores_banco.py` (so roda com o `.env` do servidor).
- `p29_nfse_recebidas.sql` - NFS-e emitidas contra a Kalter, capturadas no Portal Nacional (ADN) pelo robo
  (`src/sync_nfse_adn.py`): tabela `nfse_recebidas`, so leitura para admin, coordenador, fiscal e financeiro. App: tela
  "NFs de terceiros" > "Recebidas no portal nacional". Aditivo. **APLICADO em 01/12/2026** (migracao `p29_nfse_recebidas`).
  `supabase/schema` ainda NAO esta com o resultado: regenerar com `src/exportar_schema_app.py` numa maquina com o `.env`.
- `p41_nf_pedido_correcoes.sql` - botao "Corrigir no ERP" no aviso do robo "NF com cabecalho sem pedido": fila
  `nf_pedido_correcoes` e funcao `nf_pedido_corrigir_solicitar` (so admin). Robo: `src/corrigir_nf_sem_pedido.py`.
  Aditivo. **APLICADO em 04/12/2026** (migracao `p41_nf_pedido_correcoes`), ensaiado antes em transacao desfeita.
  `supabase/schema` ainda NAO esta com o resultado (regenerar com `src/exportar_schema_app.py`).
- `p42_nfse_varias_scs.sql` - NFS-e pelo pedido com varias SCs (uma por projeto): `nfse_aprovar` aceita `nr_solicos`. Com uma
  SC nada muda. Aplicar depois do robo novo (`lancar_nfse_pedido.py`); o antigo recusa a nota. Ensaiado em transacao desfeita
  em 04/12/2026 com a nota 7 da Technorall. **Aplicada em 04/12/2026.**
- `p48_sf_pendente_previsao.sql` - SF de produto sem verba de frete fica com o status `aguardando_previsao` ("Pendente:
  aguardando previsão"): a conferencia da logistica fica salva, a SF sai da fila dela e `pendencia_previsao` guarda quem foi
  avisado e quando. Quando a verba entra, `sf_concluir_pendentes` (gatilho em `sync_status`, a cada leitura do estoque)
  confere o estoque e manda ao fiscal; sem estoque volta para a logistica com o motivo. Aplicar ANTES do app novo. Robo
  nao muda. Ensaiado em transacao desfeita em 16/12/2026 (obra 2231). **Aplicada em 16/12/2026** (migracao `p48_sf_pendente_previsao`); `supabase/schema` ainda NAO regenerado.
  Teste: `robo-sync-erp/tests/test_faturamento_banco.py` (so roda com o `.env` do servidor).
- `p49_obra_finalizada_so_consulta.sql` - **APLICADA em 17/12/2026** (migracao `p49_obra_finalizada_so_consulta`). Obra finalizada so
  consulta tambem no banco: gatilho recusa a escrita vinda do app; o robo (sem JWT) segue gravando. Antes a trava era so na
  tela. Garantia e documentos pendentes seguem liberados (decisao do Carlos). Ensaiada em transacao desfeita em 17/12/2026; `supabase/schema` ainda NAO regenerado.
- `p54_permissoes_sequencias_gatilhos.sql` - tira de `authenticated` o UPDATE (setval) de tres sequencias (chat da p51 e
  orcamento da p50) e o EXECUTE de duas funcoes de gatilho (p22 e p30); sequencia nova passa a nascer sem UPDATE. Nao muda
  dados nem telas; app e robo nao mudam. Ensaiada em transacao desfeita em 22/12/2026 (97 testes de banco com ela aplicada).
  **Aplicada em 22/12/2026** (migracao `p54_permissoes_sequencias_gatilhos`). Testes: `test_seguranca_pacote1_banco.py` e `test_seguranca_pacote4_banco.py`.
- `p55_rls_leitura_rapida.sql` - regras de leitura (RLS) mais rapidas em 62 tabelas: a permissao passa a ser calculada uma
  vez por consulta, e nao por linha (mesma correcao da p28). Quem ve o que nao muda: ensaiado em transacao desfeita em
  31/12/2026 com os 18 usuarios, um login desconhecido e o anonimo. Independe do app e do robo; nao muda nenhum
  dos dois. **Aplicada em 31/12/2026** (migracao `p55_rls_leitura_rapida`); `supabase/schema` ainda NAO regenerado.
  Desfazer: `p55_rls_leitura_rapida_desfazer.sql`.
