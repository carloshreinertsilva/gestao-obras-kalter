// Regras puras da lista de NFS-e do portal nacional (tela NfsePortalNacional.tsx).
import { formatarMoeda } from "./utils";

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
  /** SCs abertas (nada recebido) dos pedidos abertos do fornecedor - entrada pelo pedido (tipo 1) */
  scs_abertas?: ScAberta[];
  /** A unica SC com o mesmo valor da nota, ja escolhida */
  sc_sugerida?: number | null;
  /** Retencoes que o robo lanca (nfse_retencoes.propor) e o liquido a pagar ao fornecedor */
  retencoes?: RetencaoNfse[];
  liquido?: string | null;
  /** Parcelas em aberto das previsoes do fornecedor (despesa recorrente) e a sugerida (a primeira) */
  previsoes?: ParcelaPrevisao[];
  previsao_sugerida?: { docto: number; parcela: number } | null;
}

export interface ParcelaPrevisao {
  docto: number;
  parcela: number;
  vencimento: number;
  saldo: string;
  valor_parcela: string;
  projeto: string;
  conta: number;
  parcelas: number;
}

/** Baixa da nota na parcela da previsao: so o valor da nota; nota >= saldo zera e desativa (como o robo). */
export function baixaPrevisao(p: ParcelaPrevisao, valorNota: number): { baixa: number; resta: number; desativa: boolean } {
  const saldo = Number(p.saldo);
  if (valorNota >= saldo) return { baixa: saldo, resta: 0, desativa: true };
  return { baixa: valorNota, resta: Math.round((saldo - valorNota) * 100) / 100, desativa: false };
}

export interface RetencaoNfse {
  grupo: number;
  codigo: number;
  descricao: string;
  base: string;
  valor: string;
  valor_xml?: string | null;
  aviso?: string | null;
  dia?: number;
}

/** Vencimento do imposto como o ERP calcula: mes seguinte ao da entrada, no dia do grupo, sexta se cair no fim de semana. */
export function vencimentoRetencao(dataEntrada: string, dia: number): string {
  const [a, m] = dataEntrada.split("-").map(Number);
  const d = new Date(Date.UTC(m === 12 ? a + 1 : a, m === 12 ? 0 : m, dia));
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export interface ScAberta {
  sc_nr_solico: number;
  pcd_nr_pedido: number;
  sc_cod_mater: number;
  material: string | null;
  projeto: string;
  conta: number;
  qtd: number;
  valor: number;
  cnd_descricao?: string | null;
  prazo_dias?: number | null;
  cnd_parcelas?: number | null;
  /** cadastro da SC, AAAAMMDD */
  cadastro?: number | null;
  /** ja recebido (quantidade) e saldo em R$ (medicoes parciais anteriores) */
  recebida?: number | null;
  saldo?: number | null;
}

/** Saldo em aberto da SC (R$): o informado pelo robo ou, sem ele, o valor inteiro. */
export const saldoSc = (sc: ScAberta) => Number(sc.saldo ?? sc.valor);

/** Medicao desta nota na SC: quanto fica em aberto e se a SC fecha (sobra ate R$ 1,00 fecha, como o robo). */
export function medicaoSc(sc: ScAberta, nota: NfseRecebida): { parcial: boolean; restante: number; fecha: boolean } {
  const restante = Math.round((saldoSc(sc) - Number(nota.valor)) * 100) / 100;
  const fecha = restante <= 1;
  return { parcial: !fecha, restante: fecha ? 0 : restante, fecha };
}

/** Data AAAAMMDD do ERP -> AAAA-MM-DD (ou null). */
export function dataErp(v: number | null | undefined): string | null {
  const s = String(v ?? "");
  return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null;
}

/** Aviso quando a SC foi criada mais de 31 dias depois da emissao da nota (provavel outra nota; o robo nao pre-seleciona). */
export function avisoDataSc(sc: ScAberta, nota: NfseRecebida): string | null {
  const cad = dataErp(sc.cadastro);
  if (!cad || cad <= somarDias(nota.emitido_em, 31)) return null;
  const dias = Math.round((Date.parse(cad) - Date.parse(nota.emitido_em)) / 86400000);
  return dias >= 60 ? `SC criada ${Math.round(dias / 30)} meses depois da nota` : `SC criada ${dias} dias depois da nota`;
}

export interface DadosEntradaNfse {
  /** 1 = pelo pedido de compra (SC), 2 = AD de despesa sem pedido */
  tipo: 1 | 2;
  nr_solico: number | null;
  /** Todas as SCs da nota (uma por projeto); nr_solico e a primeira */
  nr_solicos: number[];
  data_entrada: string;
  vencimento: string;
  projeto: string;
  conta: string;
  descricao: string;
  serie: string;
  sem_pedido: boolean;
  retencoes_conferidas: boolean;
  /** Despesa: parcela da previsao que a nota paga, ou sem_previsao = true */
  previsao: { docto: number; parcela: number } | null;
  sem_previsao: boolean;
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
  // Fornecedor com SC que comporta a nota (saldo >= nota): o padrao e lancar PELO PEDIDO (pedido do Carlos, 01/12/2026),
  // para o app nunca sugerir despesa quando ha pedido. SC marcada: a sugerida pelo robo ou a unica utilizavel.
  const usaveis = (s.scs_abertas || []).filter((sc) => !motivoScIndisponivel(sc, nota));
  const nrSc = d.nr_solico ?? s.sc_sugerida ?? (usaveis.length === 1 ? usaveis[0].sc_nr_solico : null);
  // Nota que cobre varias SCs do mesmo pedido (uma por projeto): ja vem com todas marcadas
  const conjunto = !d.tipo && !nrSc && !usaveis.length ? scsQueSomamNota(s.scs_abertas || [], nota) : [];
  const tipo: 1 | 2 = d.tipo ? (Number(d.tipo) === 1 ? 1 : 2) : nrSc || usaveis.length || conjunto.length ? 1 : 2;
  if (conjunto.length)
    return aplicarScs(
      { tipo: 1, nr_solico: null, nr_solicos: [], data_entrada: dataEntrada, vencimento: dataEntrada, projeto: "", conta: "", descricao: "",
        serie: (s.serie || "NFS").toUpperCase().slice(0, 3), sem_pedido: false, retencoes_conferidas: false,
        previsao: null, sem_previsao: false },
      conjunto, nota,
    );
  if (tipo === 1 && nrSc && !d.tipo) {
    const sc = (s.scs_abertas || []).find((x) => x.sc_nr_solico === nrSc);
    if (sc)
      return aplicarSc(
        { tipo: 1, nr_solico: nrSc, nr_solicos: [nrSc], data_entrada: dataEntrada, vencimento: dataEntrada, projeto: "", conta: "", descricao: "",
          serie: (s.serie || "NFS").toUpperCase().slice(0, 3), sem_pedido: false, retencoes_conferidas: false,
          previsao: null, sem_previsao: false },
        sc, nota,
      );
  }
  return {
    tipo,
    nr_solico: tipo === 1 ? nrSc : null,
    nr_solicos: tipo !== 1 ? [] : d.nr_solicos?.length ? d.nr_solicos : nrSc ? [nrSc] : [],
    data_entrada: dataEntrada,
    vencimento: d.vencimento || somarDias(dataEntrada, Math.max(0, prazo)),
    projeto: d.projeto || s.projeto || "",
    conta: String(d.conta || s.conta || ""),
    descricao: (d.descricao || s.descricao || nota.servico || "").toUpperCase().replace(/\s+/g, " ").trim().slice(0, 96),
    serie: (d.serie || s.serie || "NFS").toUpperCase().slice(0, 3),
    sem_pedido: Boolean(d.sem_pedido),
    retencoes_conferidas: false,
    previsao: d.previsao ?? s.previsao_sugerida ?? null,
    sem_previsao: Boolean(d.sem_previsao),
  };
}

/** SC escolhida: projeto e conta da SC; vencimento = emissao + prazo da condicao do pedido (nunca antes da entrada). */
export function aplicarSc(f: DadosEntradaNfse, sc: ScAberta, nota: NfseRecebida): DadosEntradaNfse {
  return aplicarScs(f, [sc], nota);
}

/** Uma ou mais SCs escolhidas. Com varias, conta e projeto de cada item sao os da propria SC (o robo rateia). */
export function aplicarScs(f: DadosEntradaNfse, scs: ScAberta[], nota: NfseRecebida): DadosEntradaNfse {
  const sc = scs[0];
  if (!sc) return { ...f, tipo: 1, nr_solico: null, nr_solicos: [] };
  const venc = somarDias(nota.emitido_em, Math.max(0, Number(sc.prazo_dias ?? 0)));
  return {
    ...f,
    tipo: 1,
    nr_solico: sc.sc_nr_solico,
    nr_solicos: scs.map((x) => x.sc_nr_solico),
    projeto: sc.projeto,
    conta: String(sc.conta),
    descricao: (sc.material || "").toUpperCase(),
    vencimento: venc < f.data_entrada ? f.data_entrada : venc,
    sem_pedido: false,
  };
}

const centavos = (v: number) => Math.round(v * 100);

/** Soma do saldo das SCs em R$. */
export const somaScs = (scs: ScAberta[]) => scs.reduce((t, sc) => t + centavos(saldoSc(sc)), 0) / 100;

/** SCs abertas de um pedido que, somadas, dao exatamente o valor da nota (so quando um unico pedido fecha assim). */
export function scsQueSomamNota(scs: ScAberta[], nota: NfseRecebida): ScAberta[] {
  const porPedido = new Map<number, ScAberta[]>();
  for (const sc of scs) porPedido.set(sc.pcd_nr_pedido, [...(porPedido.get(sc.pcd_nr_pedido) || []), sc]);
  const fecham = [...porPedido.values()].filter(
    (g) => g.length > 1 && centavos(somaScs(g)) === centavos(Number(nota.valor)) && g.every((sc) => !motivoScForaDoConjunto(sc)),
  );
  return fecham.length === 1 ? fecham[0] : [];
}

/** Clique numa SC: a que cobre a nota sozinha substitui a escolha; as menores vao somando (ou saem, se ja marcadas). */
export function alternarSc(marcadas: ScAberta[], sc: ScAberta, nota: NfseRecebida): ScAberta[] {
  if (marcadas.some((x) => x.sc_nr_solico === sc.sc_nr_solico)) return marcadas.filter((x) => x.sc_nr_solico !== sc.sc_nr_solico);
  if (!motivoScIndisponivel(sc, nota)) return [sc];
  return [...marcadas.filter((x) => motivoScIndisponivel(x, nota)), sc].sort((a, b) => a.sc_nr_solico - b.sc_nr_solico);
}

/** Motivo de a SC nao poder entrar nem junto com outras. */
export function motivoScForaDoConjunto(sc: ScAberta): string | null {
  if (Number(sc.qtd) !== 1) return "quantidade diferente de 1";
  if (Number(sc.cnd_parcelas || 1) > 1) return "pedido em mais de uma parcela";
  return null;
}

/** Nenhuma SC aberta do fornecedor pode ser marcada: aviso para lancar a mao (null se alguma pode, ou se nao ha SC). */
export function avisoNenhumaScUsavel(scs: ScAberta[]): string | null {
  if (scs.length === 0) return null;
  const motivos = scs.map(motivoScForaDoConjunto);
  if (motivos.some((m) => !m)) return null;
  const unicos = [...new Set(motivos as string[])];
  const porque = unicos.includes("quantidade diferente de 1")
    ? "o app só lança SC de serviço com quantidade 1"
    : "o app só lança pedido de 1 parcela";
  const outro = unicos.length > 1 ? " e pedido de 1 parcela" : "";
  return `Nenhuma SC deste fornecedor entra pelo app (${unicos.join("; ")}): ${porque}${outro}. Lance esta nota à mão no ERP (PR01217), pelo pedido.`;
}

/** A SC pode ser escolhida sozinha? (saldo cobre a nota, quantidade 1, 1 parcela) - motivo quando nao pode. */
export function motivoScIndisponivel(sc: ScAberta, nota: NfseRecebida): string | null {
  if (Number(nota.valor) > saldoSc(sc) + 0.01) return "nota maior que o saldo da SC (marque as outras SCs da nota; se for aditivo ou preço diferente, lance à mão)";
  return motivoScForaDoConjunto(sc);
}

/** Mesmas regras da nfse_aprovar (p30/p32), para avisar antes de enviar. Lista vazia = pode aprovar. */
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
  if (!f.serie.trim() || f.serie.trim().length > 3) erros.push("Série com 1 a 3 caracteres.");
  if ((entrada?.sugestao?.retencoes || []).length > 0 && !f.retencoes_conferidas)
    erros.push("Confira as retenções e marque que conferiu.");
  if (f.tipo === 2 && (entrada?.sugestao?.previsoes || []).length > 0) {
    const prev = f.previsao;
    const valida = prev && (entrada?.sugestao?.previsoes || []).some((p) => p.docto === prev.docto && p.parcela === prev.parcela);
    if (!valida && !f.sem_previsao) erros.push("Escolha a parcela da previsão que a nota paga ou marque que não paga previsão.");
  }
  if (f.tipo === 1) {
    const abertas = entrada?.sugestao?.scs_abertas || [];
    const sc = abertas.find((x) => x.sc_nr_solico === f.nr_solico);
    if (!sc) erros.push("Escolha a SC do pedido.");
    else if (f.nr_solicos.length > 1) {
      const marcadas = abertas.filter((x) => f.nr_solicos.includes(x.sc_nr_solico));
      const falta = (centavos(Number(nota.valor)) - centavos(somaScs(marcadas))) / 100;
      if (marcadas.length !== f.nr_solicos.length) erros.push("Uma das SCs escolhidas não está mais aberta: marque de novo.");
      else if (falta !== 0) erros.push(`As SCs marcadas precisam somar o valor da nota (${falta > 0 ? "faltam" : "sobram"} ${formatarMoeda(Math.abs(falta))}).`);
      if (new Set(marcadas.map((x) => x.cnd_descricao || "")).size > 1) erros.push("As SCs marcadas têm condições de pagamento diferentes: lance à mão.");
      if ((entrada?.sugestao?.retencoes || []).length > 0) erros.push("Nota com retenção e várias SCs: lance à mão por enquanto.");
    }
    else {
      const motivo = motivoScIndisponivel(sc, nota);
      if (motivo) erros.push(`A SC ${sc.sc_nr_solico} não pode ser usada: ${motivo}.`);
    }
    return erros;
  }
  const desc = f.descricao.trim().replace(/\s+/g, " ");
  if (!desc) erros.push("Informe a descrição.");
  if (desc.length > 96) erros.push("Descrição até 96 caracteres (2 linhas de 48 no ERP).");
  if ((entrada?.sugestao?.pedidos_abertos || []).length > 0 && !f.sem_pedido)
    erros.push("O fornecedor tem pedido de compra aberto: lance pelo pedido ou confirme que a nota não é de nenhum deles.");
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

// ---------------------------------------------------------------------------------------------
// Situacao unica da linha na lista (ERP + entrada pelo app) e as acoes possiveis

export type AcaoNfse = "conferir" | "corrigir" | "devolver" | "descartar" | "reabrir";

export interface SituacaoLinhaNfse {
  rotulo: string;
  cor: string;
  detalhe?: string;
  /** Acao principal (botao cheio) e secundarias (botao contornado), na ordem de exibicao. */
  principal?: AcaoNfse;
  secundarias: AcaoNfse[];
}

const COR = {
  verde: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  ambar: "bg-amber-50 text-amber-800 ring-amber-600/20",
  vermelho: "bg-red-50 text-red-700 ring-red-600/20",
  azul: "bg-sky-50 text-sky-700 ring-sky-600/20",
  indigo: "bg-indigo-50 text-indigo-700 ring-indigo-600/20",
  cinza: "bg-slate-100 text-slate-600 ring-slate-500/20",
};

/** Uma situacao so por nota, juntando o ERP e a fila do app. Acoes so para quem pode lancar (fiscal/admin). */
export function situacaoLinha(n: NfseRecebida, e: EntradaNfse | null, podeLancar: boolean): SituacaoLinhaNfse {
  const s = (rotulo: string, cor: string, detalhe?: string, principal?: AcaoNfse, secundarias: AcaoNfse[] = []): SituacaoLinhaNfse =>
    podeLancar ? { rotulo, cor, detalhe, principal, secundarias } : { rotulo, cor, detalhe, secundarias: [] };
  if (n.cancelada) return s(n.substituida ? "Substituída" : "Cancelada", COR.cinza);
  if (n.situacao_erp === "lancada")
    return s("Lançada", COR.verde, [n.nr_ad ? `AD ${n.nr_ad}` : "", e?.status === "gravada" ? "pelo app" : ""].filter(Boolean).join(" · "));
  if (n.situacao_erp === "sem_financeiro") return s("Entrada sem financeiro", COR.ambar, n.nr_ad ? `AD ${n.nr_ad}` : undefined);
  if (n.situacao_erp === "sem_cadastro") return s("Prestador sem cadastro", COR.ambar, "Cadastrar no ERP para lançar");
  if (!e) return s("Não lançada", COR.vermelho);
  const bloqueio = e.sugestao?.bloqueio;
  switch (e.status) {
    case "gravada":
      return s("Lançada", COR.verde, e.nr_ad ? `AD ${e.nr_ad} · pelo app` : "pelo app");
    case "gravando":
      return s("Lançando no ERP", COR.indigo, e.nome_fiscal ? `Aprovada por ${e.nome_fiscal}` : undefined);
    case "aprovada":
    case "pronta":
      return s(e.status === "pronta" ? "Pronta para lançar" : "Robô conferindo", COR.indigo,
        e.nome_fiscal ? `Aprovada por ${e.nome_fiscal}` : undefined, undefined, ["devolver", "descartar"]);
    case "erro":
      return s("Recusada pelo robô", COR.vermelho, e.mensagem || undefined, "corrigir", ["descartar"]);
    case "descartada":
      return s("Descartada", COR.cinza, e.motivo_descarte || undefined, undefined, ["reabrir"]);
    default:
      if (bloqueio) return s("Lançar à mão", COR.ambar, bloqueio.split(":")[0], undefined, ["descartar"]);
      return s("A conferir", COR.azul, undefined, "conferir", ["descartar"]);
  }
}

export const ROTULO_ACAO_NFSE: Record<AcaoNfse, string> = {
  conferir: "Conferir e lançar",
  corrigir: "Corrigir",
  devolver: "Voltar para conferência",
  descartar: "Descartar",
  reabrir: "Voltar para a fila",
};
