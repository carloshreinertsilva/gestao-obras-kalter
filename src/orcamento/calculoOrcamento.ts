// Orçamento interno (fase 3, 18/12/2026): cálculo da tela Orçamento a partir das tabelas orc_* (p50).
// Orçado = itens da versão oficial, mês a mês. Realizado = títulos pagos (mês do pagamento). Em aberto (orc_comprometido,
// pelo vencimento) se divide em CONTRATADO (pedidos de compra e títulos a pagar: compromisso firme) e PREVISÃO (o próprio
// orçamento gravado nas previsões do ERP, ainda não virou pedido) - o robô (sync_orcamento) grava de hora em hora.
// Quem vê o quê é decidido no banco (RLS): admin tudo; gestor só os setores dele, sem as linhas sensíveis.

export const SETORES: Record<number, string> = {
  1: "Administrativo",
  2: "Comercial",
  3: "Industrial",
  4: "Engenharia",
  5: "RH",
  6: "Diretoria",
  8: "Logística",
  9: "Estrutural",
};
export const nomeSetor = (cc: number) => SETORES[cc] ?? `Setor ${cc}`;
export const MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

export interface ProjetoOrc {
  projeto: string;
  cc: number;
  categoria: number;
  nome: string;
  tipo: string;
  sensivel: boolean;
  orcado: number;
}

export interface ItemOrc {
  projeto: string;
  item: string;
  conta_nome: string | null;
  fornecedor_nome: string | null;
  regra: string | null;
  meses: number[];
  total: number;
}

export type TipoLancamento = "realizado" | "comprometido";

export interface Lancamento {
  tipo: TipoLancamento;
  origem: string; // pago | titulo | pedido | previsao
  mes: number;
  data: number; // AAAAMMDD (pagamento ou vencimento)
  projeto: string;
  cc: number;
  sensivel: boolean;
  conta_nome: string | null;
  fornecedor_nome: string | null;
  documento: string | null;
  historico: string | null;
  valor: number;
}

/** Classe do lançamento na tela: pago, contratado (pedido/título em aberto) ou previsão (orçamento ainda não usado). */
export type Classe = "pago" | "contratado" | "previsao";
export const classe = (l: Lancamento): Classe => (l.tipo === "realizado" ? "pago" : l.origem === "previsao" ? "previsao" : "contratado");

export interface Totais {
  orcadoAno: number;
  orcadoAte: number;
  realizadoAte: number;
  realizadoAno: number;
  /** pedidos de compra e títulos a pagar em aberto (compromisso firme) */
  contratado: number;
  /** previsões em aberto no ERP: o orçamento que ainda não virou pedido */
  previsao: number;
  /** orçado do ano - pago no ano - contratado: o que ainda está livre */
  saldo: number;
  /** pago + contratado + previsão acima do orçado (previsão aumentada no ERP ou gasto sem previsão); 0 se não passou */
  acima: number;
  /** orçado até o mês de corte (mês escolhido, limitado ao mês corrente) */
  orcadoCorte: number;
  /** pago + contratado vencido até o mês de corte */
  gastoCorte: number;
}

export interface LinhaProjeto extends Totais {
  projeto: string;
  cc: number;
  nome: string;
  tipo: string;
  sensivel: boolean;
}

export interface LinhaSetor extends Totais {
  cc: number;
  nome: string;
  projetos: LinhaProjeto[];
}

export interface Mensal {
  mes: number;
  rotulo: string;
  orcado: number;
  realizado: number;
  contratado: number;
  previsao: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

const CAMPOS = ["orcadoAno", "orcadoAte", "realizadoAte", "realizadoAno", "contratado", "previsao", "saldo", "acima", "orcadoCorte", "gastoCorte"] as const;

const vazio = (): Totais => ({ orcadoAno: 0, orcadoAte: 0, realizadoAte: 0, realizadoAno: 0, contratado: 0, previsao: 0, saldo: 0, acima: 0, orcadoCorte: 0, gastoCorte: 0 });

function somar(a: Totais, b: Totais): Totais {
  const s = vazio();
  for (const c of CAMPOS) s[c] = r2(a[c] + b[c]);
  return s;
}

/** Mês de referência padrão: ano corrente = mês de hoje; ano que ainda não começou ou já acabou = o ano todo. */
export function mesPadrao(ano: number, hoje: Date = new Date()): number {
  return hoje.getFullYear() === ano ? hoje.getMonth() + 1 : 12;
}

/**
 * Mês de corte do desvio: o mês escolhido, mas nunca depois do mês corrente. Ano que ainda não começou = 0 (sem desvio).
 */
export function mesCorte(ano: number, ate: number, hoje: Date = new Date()): number {
  if (hoje.getFullYear() < ano) return 0;
  if (hoje.getFullYear() > ano) return ate;
  return Math.min(ate, hoje.getMonth() + 1);
}

export const dataInt = (d: Date) => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();

/** Orçado de cada projeto mês a mês (soma dos itens). */
export function orcadoMensalPorProjeto(itens: ItemOrc[]): Map<string, number[]> {
  const m = new Map<string, number[]>();
  for (const i of itens) {
    const atual = m.get(i.projeto) ?? Array(12).fill(0);
    i.meses.forEach((v, k) => (atual[k] = r2(atual[k] + (Number(v) || 0))));
    m.set(i.projeto, atual);
  }
  return m;
}

function totaisProjeto(orcMes: number[], orcadoAno: number, lanc: Lancamento[], ate: number, corte: number, hoje: number): Totais {
  const t = vazio();
  t.orcadoAno = r2(orcadoAno);
  t.orcadoAte = r2(orcMes.slice(0, ate).reduce((s, v) => s + v, 0));
  t.orcadoCorte = r2(orcMes.slice(0, corte).reduce((s, v) => s + v, 0));
  for (const l of lanc) {
    const c = classe(l);
    if (c === "pago") {
      t.realizadoAno = r2(t.realizadoAno + l.valor);
      if (l.mes <= ate) t.realizadoAte = r2(t.realizadoAte + l.valor);
      if (l.mes <= corte) t.gastoCorte = r2(t.gastoCorte + l.valor);
    } else if (c === "contratado") {
      t.contratado = r2(t.contratado + l.valor);
      if (l.mes <= corte && l.data < hoje) t.gastoCorte = r2(t.gastoCorte + l.valor);
    } else t.previsao = r2(t.previsao + l.valor);
  }
  t.saldo = r2(t.orcadoAno - t.realizadoAno - t.contratado);
  t.acima = r2(Math.max(0, t.realizadoAno + t.contratado + t.previsao - t.orcadoAno));
  return t;
}

/** Desvio até o mês de corte: (pago + contratado vencido) - orçado. null quando não há mês de corte (ano não começou). */
export function desvio(t: Totais, corte: number): number | null {
  return corte > 0 ? r2(t.gastoCorte - t.orcadoCorte) : null;
}

export interface Resumo {
  setores: LinhaSetor[];
  total: Totais;
  corte: number;
  /** lançamentos em projeto que não é do orçamento (projeto antigo ou sem projeto) */
  fora: Lancamento[];
  totalFora: Record<Classe, number>;
}

/**
 * Monta a tabela por setor e projeto. ate = mês de referência (1-12) para "até o mês".
 * cc = null: todos os setores visíveis.
 */
export function resumir(
  projetos: ProjetoOrc[], itens: ItemOrc[], lancamentos: Lancamento[], ano: number, ate: number, cc: number | null = null, hoje: Date = new Date(),
): Resumo {
  const corte = mesCorte(ano, ate, hoje);
  const hojeInt = dataInt(hoje);
  const orcMes = orcadoMensalPorProjeto(itens);
  const porProjeto = new Map<string, Lancamento[]>();
  const codigos = new Set(projetos.map((p) => p.projeto));
  const fora: Lancamento[] = [];
  for (const l of lancamentos) {
    if (cc !== null && l.cc !== cc) continue;
    if (!codigos.has(l.projeto)) {
      fora.push(l);
      continue;
    }
    const lista = porProjeto.get(l.projeto) ?? [];
    lista.push(l);
    porProjeto.set(l.projeto, lista);
  }
  const setores = new Map<number, LinhaSetor>();
  for (const p of projetos) {
    if (cc !== null && p.cc !== cc) continue;
    const t = totaisProjeto(orcMes.get(p.projeto) ?? Array(12).fill(0), p.orcado, porProjeto.get(p.projeto) ?? [], ate, corte, hojeInt);
    const linha: LinhaProjeto = { ...t, projeto: p.projeto, cc: p.cc, nome: p.nome, tipo: p.tipo, sensivel: p.sensivel };
    const s = setores.get(p.cc) ?? { ...vazio(), cc: p.cc, nome: nomeSetor(p.cc), projetos: [] };
    Object.assign(s, somar(s, t));
    s.projetos.push(linha);
    setores.set(p.cc, s);
  }
  const lista = [...setores.values()].sort((a, b) => a.cc - b.cc);
  for (const s of lista) s.projetos.sort((a, b) => a.projeto.localeCompare(b.projeto, "pt-BR", { numeric: true }));
  const total = lista.reduce<Totais>((acc, s) => somar(acc, s), vazio());
  fora.sort((a, b) => a.data - b.data);
  const totalFora: Record<Classe, number> = { pago: 0, contratado: 0, previsao: 0 };
  for (const l of fora) totalFora[classe(l)] = r2(totalFora[classe(l)] + l.valor);
  return { setores: lista, total, corte, fora, totalFora };
}

/** Orçado, pago, contratado e previsão mês a mês dos projetos informados (gráfico e grade do projeto). */
export function mensal(projetos: string[], itens: ItemOrc[], lancamentos: Lancamento[]): Mensal[] {
  const alvo = new Set(projetos);
  const linhas: Mensal[] = MESES.map((rotulo, k) => ({ mes: k + 1, rotulo, orcado: 0, realizado: 0, contratado: 0, previsao: 0 }));
  for (const i of itens) {
    if (!alvo.has(i.projeto)) continue;
    i.meses.forEach((v, k) => (linhas[k].orcado = r2(linhas[k].orcado + (Number(v) || 0))));
  }
  for (const l of lancamentos) {
    if (!alvo.has(l.projeto) || l.mes < 1 || l.mes > 12) continue;
    const c = classe(l);
    const campo = c === "pago" ? "realizado" : c;
    linhas[l.mes - 1][campo] = r2(linhas[l.mes - 1][campo] + l.valor);
  }
  return linhas;
}

/** Percentual já usado do orçado do ano (pago + contratado). null quando não há orçado. */
export function percentualUsado(t: Totais): number | null {
  if (t.orcadoAno <= 0) return null;
  return ((t.realizadoAno + t.contratado) / t.orcadoAno) * 100;
}

export const ROTULO_ORIGEM: Record<string, string> = {
  pago: "Pago",
  titulo: "Título a pagar",
  pedido: "Pedido de compra",
  previsao: "Previsão",
};

export function dataTexto(aaaammdd: number): string {
  const s = String(aaaammdd);
  return s.length === 8 ? `${s.slice(6, 8)}/${s.slice(4, 6)}/${s.slice(0, 4)}` : s;
}
