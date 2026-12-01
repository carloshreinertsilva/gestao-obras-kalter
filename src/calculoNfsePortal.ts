// Regras puras da lista de NFS-e do portal nacional (tela NfsePortalNacional.tsx).

export type SituacaoErpNfse = "lancada" | "sem_financeiro" | "nao_lancada" | "sem_cadastro";

export interface NfseRecebida {
  chave: string;
  numero: string;
  emitido_em: string;
  competencia: string | null;
  municipio: string | null;
  prestador_cnpj: string;
  prestador_nome: string | null;
  servico: string | null;
  valor: number | string;
  valor_liquido: number | string | null;
  iss_retido: boolean;
  cancelada: boolean;
  substituida: boolean;
  situacao_erp: SituacaoErpNfse;
  nr_ad: number | null;
  data_entrada: string | null;
}

export const SITUACAO_NFSE: Record<SituacaoErpNfse, { rotulo: string; cor: string }> = {
  nao_lancada: { rotulo: "Não lançada no ERP", cor: "bg-red-100 text-red-700" },
  sem_cadastro: { rotulo: "Prestador sem cadastro", cor: "bg-amber-100 text-amber-800" },
  sem_financeiro: { rotulo: "Entrada sem financeiro", cor: "bg-amber-100 text-amber-800" },
  lancada: { rotulo: "Lançada", cor: "bg-emerald-100 text-emerald-700" },
};

export type FiltroNfse = "pendentes" | "lancadas" | "canceladas" | "todas";

/** Filtro e busca da lista (puro, testado). Pendente = ainda sem entrada completa no ERP e nao cancelada. */
export function filtrarNfse(notas: NfseRecebida[], filtro: FiltroNfse, busca: string): NfseRecebida[] {
  const termo = busca.trim().toLowerCase();
  const digitos = termo.replace(/\D/g, "");
  return notas.filter((n) => {
    if (filtro === "pendentes" && (n.cancelada || n.situacao_erp === "lancada")) return false;
    if (filtro === "lancadas" && (n.cancelada || n.situacao_erp !== "lancada")) return false;
    if (filtro === "canceladas" && !n.cancelada) return false;
    if (!termo) return true;
    const texto = [n.numero, n.prestador_nome, n.municipio, n.servico, n.nr_ad].join(" ").toLowerCase();
    return texto.includes(termo) || (digitos.length >= 4 && n.prestador_cnpj.includes(digitos));
  });
}

// ---------------------------------------------------------------------------------------------
// Entrada da NFS-e no ERP pelo app (p30 nfse_entradas, robo lancar_nfse_erp.py). Fase 1: AD de despesa sem retencao.

export type StatusEntradaNfse = "pendente" | "aprovada" | "pronta" | "gravando" | "gravada" | "erro" | "descartada";

export interface SugestaoEntradaNfse {
  tipo?: number;
  bloqueio?: string | null;
  fonte?: string | null;
  ad_origem?: number | null;
  nr_documento?: number | null;
  serie?: string | null;
  projeto?: string | null;
  cc?: number | null;
  conta?: number | null;
  descricao?: string | null;
  prazo_dias?: number | null;
  pedidos_abertos?: number[];
}

export interface DadosEntradaNfse {
  data_entrada: string;
  vencimento: string;
  projeto: string;
  conta: string;
  descricao: string;
  serie: string;
  sem_pedido: boolean;
}

export interface EntradaNfse {
  chave: string;
  status: StatusEntradaNfse;
  sugestao: SugestaoEntradaNfse | null;
  dados: Partial<DadosEntradaNfse> | null;
  nome_fiscal: string | null;
  aprovado_em: string | null;
  plano: Record<string, unknown> | null;
  nr_ad: number | null;
  gravado_em: string | null;
  mensagem: string | null;
  motivo_descarte: string | null;
}

export const STATUS_ENTRADA_NFSE: Record<StatusEntradaNfse, { rotulo: string; cor: string }> = {
  pendente: { rotulo: "A conferir", cor: "bg-sky-100 text-sky-800" },
  aprovada: { rotulo: "Aprovada · robô conferindo", cor: "bg-indigo-100 text-indigo-800" },
  pronta: { rotulo: "Pronta para lançar", cor: "bg-indigo-100 text-indigo-800" },
  gravando: { rotulo: "Lançando no ERP", cor: "bg-indigo-100 text-indigo-800" },
  gravada: { rotulo: "Lançada pelo app", cor: "bg-emerald-100 text-emerald-700" },
  erro: { rotulo: "Recusada · corrigir", cor: "bg-red-100 text-red-700" },
  descartada: { rotulo: "Descartada", cor: "bg-slate-100 text-slate-600" },
};

/** Soma dias a uma data AAAA-MM-DD (conta em UTC, sem efeito de fuso). */
export function somarDias(data: string, dias: number): string {
  const d = new Date(`${data}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Formulario inicial: o que o fiscal ja aprovou (se voltou recusada) ou a sugestao do robo. Data de entrada = hoje
 * (decisao do Carlos, pode alterar); vencimento = entrada + prazo da ultima entrada do fornecedor (padrao 7 dias). */
export function formularioInicial(nota: NfseRecebida, entrada: EntradaNfse | null, hoje: string): DadosEntradaNfse {
  const s = entrada?.sugestao || {};
  const d = entrada?.dados || {};
  const dataEntrada = d.data_entrada || hoje;
  const prazo = s.prazo_dias ?? 7;
  return {
    data_entrada: dataEntrada,
    vencimento: d.vencimento || somarDias(dataEntrada, Math.max(0, prazo)),
    projeto: d.projeto || s.projeto || "",
    conta: String(d.conta || s.conta || ""),
    descricao: (d.descricao || s.descricao || nota.servico || "").toUpperCase().replace(/\s+/g, " ").trim().slice(0, 96),
    serie: (d.serie || s.serie || "NFS").toUpperCase().slice(0, 3),
    sem_pedido: Boolean(d.sem_pedido),
  };
}

/** Mesmas regras da nfse_aprovar (p30), para avisar antes de enviar. Lista vazia = pode aprovar. */
export function validarFormularioNfse(f: DadosEntradaNfse, nota: NfseRecebida, entrada: EntradaNfse | null, hoje: string): string[] {
  const erros: string[] = [];
  const dataOk = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (!dataOk(f.data_entrada)) erros.push("Informe a data de entrada.");
  if (!dataOk(f.vencimento)) erros.push("Informe o vencimento.");
  if (dataOk(f.data_entrada) && f.data_entrada < nota.emitido_em) erros.push("A data de entrada não pode ser antes da emissão.");
  if (dataOk(f.data_entrada) && f.data_entrada > somarDias(hoje, 1)) erros.push("A data de entrada não pode ser no futuro.");
  if (dataOk(f.data_entrada) && dataOk(f.vencimento) && f.vencimento < f.data_entrada)
    erros.push("O vencimento não pode ser antes da data de entrada.");
  if (!/^\d+\.\d+$/.test(f.projeto.trim())) erros.push("Projeto no formato CC.família (ex.: 1.100).");
  if (!/^\d{6,12}$/.test(f.conta.trim())) erros.push("Conta contábil só com números (ex.: 3051002018).");
  const desc = f.descricao.trim().replace(/\s+/g, " ");
  if (!desc) erros.push("Informe a descrição.");
  if (desc.length > 96) erros.push("Descrição até 96 caracteres (2 linhas de 48 no ERP).");
  if (!f.serie.trim() || f.serie.trim().length > 3) erros.push("Série com 1 a 3 caracteres.");
  if ((entrada?.sugestao?.pedidos_abertos || []).length > 0 && !f.sem_pedido)
    erros.push("O fornecedor tem pedido de compra aberto: confirme que a nota não é de nenhum deles.");
  return erros;
}

/** O botao "Conferir e lançar" aparece? (nota viva, sem entrada no ERP, na fila, sem bloqueio, status editavel) */
export function podeConferirNfse(nota: NfseRecebida, entrada: EntradaNfse | null): boolean {
  if (nota.cancelada || nota.situacao_erp === "lancada" || nota.situacao_erp === "sem_financeiro") return false;
  if (!entrada || entrada.sugestao?.bloqueio) return false;
  return entrada.status === "pendente" || entrada.status === "erro";
}

// ---------------------------------------------------------------------------------------------
// Busca de conta contabil e projeto na tela de conferencia (p31 erp_contas_contabeis / erp_projetos)

export interface OpcaoBusca {
  valor: string;
  rotulo: string;
  detalhe?: string;
}

export const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Filtra opcoes: cada palavra digitada tem de aparecer no codigo, rotulo ou detalhe (sem acento, sem caixa).
 * Codigo que comeca com o termo vem primeiro. */
export function buscarOpcoes(opcoes: OpcaoBusca[], termo: string, limite = 50): OpcaoBusca[] {
  const palavras = semAcento(termo).split(/\s+/).filter(Boolean);
  if (!palavras.length) return opcoes.slice(0, limite);
  const achadas = opcoes.filter((o) => {
    const texto = semAcento(`${o.valor} ${o.rotulo} ${o.detalhe || ""}`);
    return palavras.every((p) => texto.includes(p));
  });
  const prefixo = palavras[0];
  achadas.sort((a, b) => Number(!a.valor.startsWith(prefixo)) - Number(!b.valor.startsWith(prefixo)));
  return achadas.slice(0, limite);
}
