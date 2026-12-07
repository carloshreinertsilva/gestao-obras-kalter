// Tipos das entidades principais, espelhando as tabelas do Supabase.
// Cobre os estados de listagem/detalhe mais usados no app.
//
// Só `id` é obrigatório: o app usa muitos .select() parciais (nem toda
// consulta traz todas as colunas), e o cliente Supabase não usa tipos
// gerados aqui, então relações aninhadas (ex: usuarios(nome)) ora vêm
// como objeto, ora como array, dependendo da consulta — por isso ficam
// como `any`. Formulários de rascunho (novaObra, novoUsuario, etc.)
// continuam soltos por enquanto, já que representam entradas parciais/em
// edição, não linhas reais do banco.

export type PerfilUsuario =
  | "admin"
  | "coordenador"
  | "fiscal"
  | "financeiro"
  | "engenheiro"
  | "assistente"
  | "logistica"
  | "gestor"
  | "cliente";

export interface Usuario {
  id: string;
  nome?: string;
  email?: string;
  perfil?: PerfilUsuario;
  ativo?: boolean;
  id_engenheiro_vinculado?: string | null;
  aprova_previsao?: boolean;
  recebe_copia_previsao?: boolean;
  aprova_faturamento?: boolean;
  recebe_copia_faturamento?: boolean;
  // login do usuario no ERP (gravado no romaneio gerado pela aprovacao da logistica)
  login_erp?: string | null;
  // recebe as NFs de terceiros encaminhadas pelos gestores (fiscal/financeiro)
  recebe_nf_terceiros?: boolean;
  // recebe os alertas de robo parado / backup / fila de e-mail (verificar_saude_robo no banco)
  recebe_alerta_sistema?: boolean;
  // solicitacao de material (04/11): revisa descricao/unidade/classe (Andre) e revisa NCM/tipo/IPI (Daniela)
  cadastra_materiais?: boolean;
  revisa_fiscal_material?: boolean;
  recebe_copia_material?: boolean;
  created_at?: string;
}

export type StatusSolicitacaoPrevisao =
  | "simulando"
  | "aguardando_aprovacao"
  | "aprovada"
  | "executada"
  | "recusada"
  | "erro"
  | "cancelada"
  | "desfeita";

export interface SolicitacaoPrevisao {
  anexos?: { nome: string; caminho: string; tamanho: number }[];
  id: string;
  id_obra: string;
  codigo_obra: string;
  tipo: "aumento" | "transferencia";
  familia_destino: string;
  origens: { familia: string; valor: string | number }[];
  valor: number | string;
  disponivel_informado?: number | string | null;
  necessario_informado?: number | string | null;
  justificativa: string;
  id_solicitante?: string | null;
  nome_solicitante: string;
  solicitante_erp?: string | null;
  status: StatusSolicitacaoPrevisao;
  mensagem?: string | null;
  plano?: any;
  codigo_plano?: string | null;
  vencimento?: number | null;
  simulado_em?: string | null;
  nome_aprovador?: string | null;
  decidido_em?: string | null;
  motivo_recusa?: string | null;
  resultado?: any;
  executado_em?: string | null;
  desfazer_status?: "simulando" | "aguardando_confirmacao" | "confirmado" | "erro" | null;
  desfazer_plano?: any;
  desfazer_codigo?: string | null;
  desfazer_mensagem?: string | null;
  desfeito_em?: string | null;
  created_at: string;
  updated_at?: string;
}

export type StatusObra =
  | "em_andamento"
  | "concluida"
  | "paralisada"
  | "finalizada"
  | "cancelada"
  | "pausada";

export type FaseObra =
  | "processo_inicial"
  | "engenharia"
  | "compras"
  | "fabricacao"
  | "montagem"
  | "comissionamento"
  | "start_up"
  | "garantia";

export interface Obra {
  id: string;
  codigo_externo?: string;
  nome?: string;
  descricao?: string | null;
  fase_atual?: FaseObra | string;
  status?: StatusObra;
  data_inicio?: string | null;
  data_previsao_fim?: string | null;
  id_responsavel?: string | null;
  valor_produto?: number | null;
  valor_servico?: number | null;
  observacoes?: string | null;
  data_finalizacao?: string | null;
  observacao_finalizacao?: string | null;
  data_cancelamento?: string | null;
  motivo_cancelamento?: string | null;
  observacao_cancelamento?: string | null;
  exportacao?: boolean | null;
  created_at?: string;
  updated_at?: string;
  usuarios?: any;
}

export type StatusTarefa = "pendente" | "em_andamento" | "concluida" | "cancelada";
export type PrioridadeTarefa = "baixa" | "normal" | "alta" | "critica";

export interface Tarefa {
  id: string;
  id_obra?: string;
  id_reuniao_origem?: string | null;
  titulo?: string;
  descricao?: string | null;
  id_responsavel?: string | null;
  data_vencimento?: string | null;
  status?: StatusTarefa;
  origem?: "avulsa" | "reuniao" | "sistema";
  prioridade?: PrioridadeTarefa;
  observacao_conclusao?: string | null;
  data_conclusao?: string | null;
  created_at?: string;
  updated_at?: string;
  obras?: any;
  usuarios?: any;
}

export interface Reuniao {
  id: string;
  id_obra?: string;
  id_sessao?: string | null;
  data_reuniao?: string;
  clima_semana?: "ensolarado" | "chuvoso" | "misto" | null;
  resumo_geral?: string | null;
  id_criador?: string | null;
  created_at?: string;
}

export interface ReuniaoSessao {
  id: string;
  data_reuniao?: string;
  status?: "em_andamento" | "fechada";
  id_criador?: string | null;
  created_at?: string;
  fechada_at?: string | null;
  resumo_gravacao?: string | null;
  gravacao_plaud_id?: string | null;
  gravacao_duracao_seg?: number | null;
  resumo_gravacao_em?: string | null;
}

export type TipoOcorrencia =
  | "avanco"
  | "atraso"
  | "fornecedor"
  | "financeiro"
  | "acidente"
  | "outros";

export interface Ocorrencia {
  id: string;
  id_reuniao?: string;
  tipo?: TipoOcorrencia;
  descricao?: string;
  impacta_prazo?: boolean;
  created_at?: string;
}

export type StatusParcela = "a_vencer" | "vencido" | "pago_parcial" | "pago" | "cancelado";

export interface ParcelaCliente {
  id: string;
  id_obra?: string;
  descricao?: string;
  data_prevista?: string;
  valor_previsto?: number;
  data_realizada?: string | null;
  valor_realizado?: number;
  status?: StatusParcela;
  observacao?: string | null;
  created_at?: string;
  updated_at?: string;
}

export type StatusDocumento = "nao_elaborado" | "em_andamento" | "concluido" | "nao_aplicavel";
export type IndicadorDocumento = "verde" | "amarelo" | "vermelho";

export interface DocumentoProjeto {
  id: string;
  id_obra?: string;
  item?: string;
  detalhes?: string | null;
  status?: StatusDocumento;
  indicador?: IndicadorDocumento;
  data_prevista?: string | null;
  data_conclusao?: string | null;
  observacao?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface DocumentoProjetoArquivo {
  id: string;
  id_documento?: string;
  id_obra?: string;
  id_usuario?: string | null;
  nome_arquivo?: string;
  caminho_storage?: string;
  tipo_arquivo?: string | null;
  tamanho_bytes?: number | null;
  observacao?: string | null;
  created_at?: string;
}

export type StatusCronograma =
  | "nao_iniciado"
  | "em_andamento"
  | "concluido"
  | "atrasado"
  | "cancelado";

export interface CronogramaObra {
  id: string;
  id_obra?: string;
  fase?: string;
  ordem?: number;
  inicio_previsto?: string | null;
  fim_previsto?: string | null;
  inicio_real?: string | null;
  fim_real?: string | null;
  status?: StatusCronograma;
  observacao?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface DiarioObra {
  id: number;
  id_obra?: string;
  id_usuario?: string | null;
  texto?: string;
  data_registro?: string;
  created_at?: string;
  usuarios?: any;
}

export interface ComentarioTarefa {
  id: number;
  id_tarefa?: string;
  id_usuario?: string | null;
  texto?: string;
  created_at?: string;
  usuarios?: any;
}

export interface Faturamento {
  id: number;
  id_obra?: string;
  id_usuario?: string | null;
  numero_nf?: string;
  tipo?: "produto" | "servico";
  valor?: number;
  id_parcela_cliente?: string | null;
  created_at?: string;
  usuarios?: any;
}

export interface ObraFaturamentoGrupo {
  id: string;
  id_obra?: string;
  codigo?: string;
  descricao?: string;
  valor_total_grupo?: number;
  ativo?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface ObraFaturamentoFamilia {
  id: string;
  id_obra?: string;
  id_familia_padrao?: string | null;
  codigo_familia?: string;
  descricao_familia?: string;
  ordem?: number;
  grupo_faturamento?: string | null;
  id_grupo_faturamento?: string | null;
  valor_total_escopo?: number;
  observacao?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ObraFaturamentoPrevisao {
  id: string;
  id_obra?: string;
  id_obra_faturamento_familia?: string;
  competencia?: string;
  grupo_faturamento?: string | null;
  valor_previsto?: number;
  observacao?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ObraFaturamentoRealizado {
  id: string;
  id_obra?: string;
  id_obra_faturamento_familia?: string;
  id_previsao?: string | null;
  competencia?: string;
  data_faturamento?: string;
  grupo_faturamento?: string | null;
  numero_nf?: string | null;
  valor_realizado?: number;
  observacao?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface SyncStatus {
  iniciou_em?: string | null;
  terminou_em?: string | null;
  ok: boolean;
  etapas_com_erro: string[];
  avisos?: AvisoRobo[] | null; // 06/11: itens que o robo nao conseguiu processar
}

export interface AvisoRobo {
  etapa: string;
  texto: string;
  /** Correcao que o admin pode pedir pelo proprio aviso (04/12: pedido no cabecalho da NF). */
  acao?: { tipo: "nf_pedido"; nota: number; serie: string; pedido: number };
}

export type TipoNotificacao =
  | "tarefa_atribuida"
  | "tarefa_comentario"
  | "ata_rascunho"
  | "obra_nova"
  | "fase_alterada"
  | "ocorrencia_nova"
  | "nf_nova"
  | "recebimento_novo"
  | "previsao_aprovacao"
  | "previsao_resultado"
  | "familia_alerta"
  | "faturamento"
  | "nf_terceiros"
  | "frete"
  | "alerta_sistema";

export interface Notificacao {
  id: string;
  tipo: TipoNotificacao | string;
  titulo: string;
  detalhe?: string | null;
  id_obra?: string | null;
  id_tarefa?: string | null;
  financeira?: boolean;
  chave?: string | null;
  lida_em?: string | null;
  created_at: string;
}

export type SituacaoSma = "A" | "E" | "C";

export interface ObraSmaMaterial {
  id: string;
  id_obra?: string;
  nr_sma?: number;
  cod_mater?: number;
  sequencia?: number;
  codigo_material?: string | null;
  descricao_material?: string | null;
  quantidade_solicitada?: number | null;
  quantidade_atendida?: number | null;
  projeto_sma?: string | null;
  tipo_movimento_codigo?: number | null;
  tipo_movimento_descricao?: string | null;
  solicitante?: string | null;
  situacao?: SituacaoSma | string;
  urgente?: boolean;
  data_cadastro?: string | null;
  data_necessidade?: string | null;
  observacao?: string | null;
  ordens_producao?: string | null; // OPs do ERP: item vai ser produzido, nao comprado
  created_at?: string;
  updated_at?: string;
}

export interface ObraRentabilidadeFamilia {
  id: string;
  id_obra?: string;
  codigo_projeto?: string;
  descricao?: string | null;
  eh_obra?: boolean;
  custo_previsto?: number;
  pedidos_em_aberto?: number;
  pedidos_encerrados?: number;
  requisicoes?: number;
  lancamentos_avulsos?: number;
  previsoes_em_aberto?: number;
  previsoes_numeros?: string | null;
  custo_realizado?: number;
  saldo_projetado?: number;
  created_at?: string;
  updated_at?: string;
}
