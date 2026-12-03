// Avaliacao de fornecedores (fase 1, 30/11/2026): nota 0-100 e classe A-D de cada fornecedor.
// Porte fiel de painel_fornecedores/avaliacao.py (funcoes ler_prosyst + avaliar), conferido contra ele com os mesmos
// dados do ERP. Os dados vem das tabelas forn_* (robo-sync-erp/src/sync_avaliacao_fornecedores.py).
//
// Criterios (pesos em forn_parametros.pesos):
// - Prazo: item de pedido entregue ate o compromisso + tolerancia (dias uteis, seg-sex). Compromisso = entrega original
//   quando gravada, senao a atual; anterior a data do pedido = erro de cadastro (fica fora). Entrega = EMISSAO da 1a NF
//   do item (decisao do Carlos em 04/11/2026); emissao vazia ou depois do lancamento = data de lancamento. Item nao
//   entregue e vencido conta como atrasado. Atraso com justificativa aprovada sai da conta (nem a favor nem contra).
// - Quantidade: item ja entregue com recebido entre 98% e 110% de (pedida - cancelada).
// - Qualidade: NF-e de compra sem nao conformidade (REGRNC) e sem avaria/divergencia no BeeStock. Desde 01/12/2026
//   (decisao do Carlos) so conta avaria/divergencia de 1 unidade ou mais: sobras de arredondamento (ex. 0,0001) nao
//   pesam. Difere do painel local, que contava qualquer valor acima de zero.
// - Preco: NF-e sem divergencia de valor a maior no lancamento (DIVLANNF tipo 4).
// Pedido encerrado (sit 2): o saldo nao recebido vale como cancelado. Criterio sem base e ignorado (o peso vai para os
// outros). Classe: A >= 90, B >= 75, C >= 60, D < 60; "—" = sem item nem NF avaliado
// no periodo (o minimo de 5 saiu em 03/12/2026, decisao do Carlos); "IN" = inativo no cadastro.
// Datas no formato do ERP (AAAAMMDD, numero). Internamente: numero do dia (dias desde 01/01/1970, UTC).

export type Criterio = "prazo" | "quantidade" | "qualidade" | "preco";
export type Pesos = Record<Criterio, number>;
export type Classe = "A" | "B" | "C" | "D" | "—" | "IN";

export const PESOS_PADRAO: Pesos = { prazo: 35, quantidade: 15, qualidade: 35, preco: 15 };
export const CRITERIOS: Criterio[] = ["prazo", "quantidade", "qualidade", "preco"];
export const FAIXA_QTD: [number, number] = [0.98, 1.1];
export const MIN_ITENS = 1;
/** Avaria/divergencia no BeeStock so conta a partir desta quantidade (abaixo = arredondamento). */
export const MIN_QTD_BEESTOCK = 1;
export const temAvaria = (b: { qtd_avaria: number }) => b.qtd_avaria >= MIN_QTD_BEESTOCK;
export const temDivergencia = (b: { qtd_divergencia: number }) => b.qtd_divergencia >= MIN_QTD_BEESTOCK;
export const PERIODOS_MESES = [3, 6, 12, 24];
const TIPO_COMPRA: Record<number, string> = { 1: "Mercadoria", 2: "Produção externa", 3: "Serviço", 4: "Permanente" };
export const TIPO_DIVERGENCIA: Record<number, string> = { 1: "Quantidade a menor", 2: "Quantidade a maior", 3: "Valor a menor", 4: "Valor a maior" };

// ----------------------------------------------------------------------------------------- linhas das tabelas forn_*

export interface ItemPedido {
  sc: number;
  pedido: number;
  cod_fornec: number;
  material: string | null;
  descricao: string | null;
  sit_pedido: number | null;
  tipo_compra: number | null;
  tipo_item: number | null;
  projeto: string | null;
  dt_pedido: number | null;
  dt_orig: number | null;
  dt_atual: number | null;
  dt_compromisso: number | null;
  qtd_pedida: number | null;
  qtd_cancelada: number | null;
  qtd_recebida: number | null;
  preco_unit: number | null;
  un: string | null;
  prim_entrada: number | null;
  prim_emissao: number | null;
  ads: string | null;
  nfs: string | null;
}

export interface NfCompra {
  ad: number;
  cod_fornec: number;
  nf: number | null;
  dt_emissao: number | null;
  dt_entrada: number | null;
  vlr_nota: number | null;
  pedidos: string | null;
}

export interface Divergencia {
  ad: number;
  linha: number;
  tipo: number | null;
  descricao: string | null;
  no_pedido: string | null;
  na_nf: string | null;
  variacao: string | null;
  dt_entrada: number | null;
  pedido: number | null;
  usuario: string | null;
  cod_fornec: number | null;
  nf: number | null;
}

export interface NaoConformidade {
  dt: number;
  cod_fornec: number;
  cod_mater: number;
  sequencial: number;
  ad: number | null;
  severidade: number | null;
  qtd: number | null;
  observacao: string | null;
  usuario: string | null;
  material: string | null;
  descricao: string | null;
  nf: number | null;
}

export interface NfBeeStock {
  doc_id: string;
  cod_fornec: number | null;
  nf: string | null;
  status: string | null;
  cancelada: boolean;
  horas_ate_conferir: number | null;
  qtd_avaria: number;
  qtd_divergencia: number;
  itens_avaria?: string[];
  itens_divergencia?: string[];
  observacao?: string | null;
  fim_conf?: string | null;
}

export interface Fornecedor {
  cod: number;
  nome: string | null;
  cidade: string | null;
  uf: string | null;
  inativo: boolean;
}

export interface DadosAvaliacao {
  itens: ItemPedido[];
  nfs: NfCompra[];
  divergencias: Divergencia[];
  rnc: NaoConformidade[];
  bee: NfBeeStock[];
  fornecedores: Fornecedor[];
}

// ----------------------------------------------------------------------------------------- datas e arredondamento

const DIA_MS = 86400000;

/** AAAAMMDD -> numero do dia; 0, vazio ou data invalida -> null (como o d8 do painel). */
export function d8(n: number | null | undefined): number | null {
  const v = Math.trunc(Number(n) || 0);
  if (!(v > 19000101)) return null;
  const a = Math.floor(v / 10000), m = Math.floor(v / 100) % 100, d = v % 100;
  if (m < 1 || m > 12 || d < 1) return null;
  const t = Date.UTC(a, m - 1, d);
  const dt = new Date(t);
  if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return t / DIA_MS;
}

/** numero do dia -> AAAAMMDD */
export function n8(dia: number): number {
  const dt = new Date(dia * DIA_MS);
  return dt.getUTCFullYear() * 10000 + (dt.getUTCMonth() + 1) * 100 + dt.getUTCDate();
}

/** Hoje (data local do navegador) como numero do dia. */
export function hojeDia(agora: Date = new Date()): number {
  return Date.UTC(agora.getFullYear(), agora.getMonth(), agora.getDate()) / DIA_MS;
}

/** dia + n dias uteis (seg-sex; feriados contam como dia util, igual ao painel local). */
export function maisUteis(dia: number, n: number): number {
  let d = dia;
  let falta = n;
  while (falta > 0) {
    d += 1;
    const sem = new Date(d * DIA_MS).getUTCDay();
    if (sem >= 1 && sem <= 5) falta -= 1;
  }
  return d;
}

/** round(x, 1) do Python: arredonda o valor binario exato e, no empate exato, para o par. */
export function arred1(x: number): number {
  if (!Number.isFinite(x)) return x;
  const exato = Math.abs(x).toFixed(100);
  const [inteiro, frac] = exato.split(".");
  if (frac[1] === "5" && /^0*$/.test(frac.slice(2))) {
    // empate exato: fica com o digito par
    const base = Number(`${inteiro}.${frac[0]}`);
    const par = Number(frac[0]) % 2 === 0;
    const r = par ? base : Number((base + 0.1).toFixed(1));
    return x < 0 ? -r : r;
  }
  return Number(x.toFixed(1));
}

const pct = (bons: number, total: number): number | null => (total ? arred1((100 * bons) / total) : null);

// ----------------------------------------------------------------------------------------- periodo

/** Inicio e fim (AAAAMMDD) do periodo de `meses` meses ate `ate` (padrao: hoje), como o ler_prosyst do painel. */
export function periodo(meses: number, ate: number = hojeDia()) {
  // Math.round = round() do Python para meses*30.44 nos periodos da tela (sem empate exato)
  return { ini: n8(ate - Math.round(meses * 30.44)), fim: n8(ate), ate };
}

const entre = (v: number | null | undefined, ini: number, fim: number) => v != null && v >= ini && v <= fim;

/** Recorta a janela de 25 meses do banco para o periodo escolhido (mesmos filtros das consultas do painel). */
export function filtrarPeriodo(dados: DadosAvaliacao, ini: number, fim: number): DadosAvaliacao {
  return {
    itens: dados.itens.filter((i) => entre(i.prim_entrada, ini, fim) || entre(i.dt_compromisso, ini, fim)),
    nfs: dados.nfs.filter((n) => entre(n.dt_entrada, ini, fim)),
    divergencias: dados.divergencias.filter((d) => entre(d.dt_entrada, ini, fim)),
    rnc: dados.rnc.filter((r) => entre(r.dt, ini, fim)),
    bee: dados.bee,
    fornecedores: dados.fornecedores,
  };
}

// ----------------------------------------------------------------------------------------- classe e nota

export function classe(nota: number | null, base: number): Classe {
  if (base < MIN_ITENS || nota === null) return "—";
  return nota >= 90 ? "A" : nota >= 75 ? "B" : nota >= 60 ? "C" : "D";
}

/** Media ponderada dos criterios com base; criterio sem base ou com peso 0 nao entra. */
export function calcularNota(ind: Record<Criterio, number | null>, pesos: Pesos): number | null {
  let soma = 0, somaPesos = 0;
  for (const k of CRITERIOS) {
    const v = ind[k];
    if (v !== null && pesos[k] > 0) {
      soma += v * pesos[k];
      somaPesos += pesos[k];
    }
  }
  return somaPesos ? arred1(soma / somaPesos) : null;
}

// ----------------------------------------------------------------------------------------- avaliar

export type SituacaoItem =
  | "No prazo"
  | "Entregue com atraso"
  | "Não entregue (vencido)"
  | "Em aberto (no prazo)"
  | "Atraso justificado"
  | "Data de entrega inválida"
  | "Sem data de entrega";

export interface ItemAvaliado {
  pedido: number;
  sc: number;
  material: string | null;
  descricao: string | null;
  tipo: string;
  projeto: string | null;
  un: string | null;
  qtdPedida: number;
  qtdRecebida: number | null;
  qtdOk: boolean | null;
  dtPedido: number | null;
  dtOriginal: number | null;
  dtAtual: number | null;
  dtCompromisso: number | null;
  dtEntrada: number | null;
  dtEmissao: number | null;
  atraso: number | null;
  situacao: SituacaoItem;
  reprogramado: boolean;
  nfs: string | null;
  ads: string | null;
}

export interface LinhaRanking {
  cod: number;
  nome: string;
  cidade: string;
  uf: string;
  nota: number | null;
  classe: Classe;
  ind: Record<Criterio, number | null>;
  itens: number;
  itensNoPrazo: number;
  itensAtrasados: number;
  pendVencidos: number;
  atrasoMedio: number | null;
  itensQtd: number;
  itensQtdOk: number;
  nfs: number;
  nfsProblema: number;
  nfsPrecoMaior: number;
  rnc: number;
  nfsSemPedido: number;
  valor: number;
  beeNfs: number;
  beeAvaria: number;
  beeDiverg: number;
  beeHorasConfMediana: number | null;
}

export interface DetalheFornecedor {
  itens: ItemAvaliado[];
  rnc: NaoConformidade[];
  divergencias: (Divergencia & { tipoDesc: string })[];
  bee: (NfBeeStock & { ad: number; dtEntrada: number | null; dtEmissao: number | null; semPedidoProsyst: boolean })[];
}

export interface Totais {
  fornecedores: number;
  avaliados: number;
  classes: Record<Classe, number>;
  itens: number;
  pctNoPrazo: number | null;
  pendVencidos: number;
  nfs: number;
  rnc: number;
  nfsPrecoMaior: number;
  nfsSemPedido: number;
  beeNfs: number;
  beeAvaria: number;
  beeDiverg: number;
  valor: number;
}

export interface OpcoesAvaliacao {
  tol?: number; // tolerancia em dias uteis
  servicos?: boolean; // inclui itens de servico
  todos?: boolean; // inclui quem nao teve NF-e de compra no periodo
  pesos?: Pesos;
  ate?: number; // data de referencia (numero do dia); padrao hoje
  excluir?: Iterable<number>; // codigos fora da avaliacao (nao sao fornecedores de verdade)
  justificados?: Iterable<string>; // `${pedido}|${sc}` com justificativa de atraso APROVADA
}

interface Acumulado {
  cod: number;
  nome: string;
  inativo: boolean;
  cidade: string;
  uf: string;
  prazoBase: number;
  prazoOk: number;
  atrasos: number[];
  pendVencidos: number;
  qtdBase: number;
  qtdOk: number;
  nfs: number;
  nfsProblema: number;
  nfsPrecoMaior: number;
  rnc: number;
  valor: number;
  nfsSemPedido: number;
  beeNfs: number;
  beeAvaria: number;
  beeDiverg: number;
  beeHorasConf: number[];
  det: DetalheFornecedor;
}

export const chaveJustificativa = (pedido: number, sc: number) => `${Math.trunc(pedido || 0)}|${Math.trunc(sc || 0)}`;

const chaveBee = (cod: number, nf: string | number | null) => {
  const t = String(nf ?? "").trim();
  return `${cod}|${/^\d+$/.test(t) ? String(Number(t)) : t}`;
};

/** Ranking, detalhes por fornecedor e totais, a partir dos dados ja recortados no periodo (filtrarPeriodo). */
export function avaliar(dados: DadosAvaliacao, op: OpcoesAvaliacao = {}) {
  const tol = op.tol ?? 2;
  const pesosUsados = op.pesos ?? PESOS_PADRAO;
  const hoje = op.ate ?? hojeDia();
  const justificados = new Set(op.justificados ?? []);
  const excluir = new Set(op.excluir ?? []);
  const cadastro = new Map(dados.fornecedores.map((f) => [Number(f.cod), f]));
  const F = new Map<number, Acumulado>();

  const f = (codigo: number): Acumulado => {
    const cod = Math.trunc(Number(codigo));
    let x = F.get(cod);
    if (!x) {
      const info = cadastro.get(cod);
      x = {
        cod, nome: info?.nome || `Fornecedor ${cod}`, inativo: !!info?.inativo, cidade: info?.cidade || "", uf: info?.uf || "",
        prazoBase: 0, prazoOk: 0, atrasos: [], pendVencidos: 0, qtdBase: 0, qtdOk: 0, nfs: 0, nfsProblema: 0,
        nfsPrecoMaior: 0, rnc: 0, valor: 0, nfsSemPedido: 0, beeNfs: 0, beeAvaria: 0, beeDiverg: 0, beeHorasConf: [],
        det: { itens: [], rnc: [], divergencias: [], bee: [] },
      };
      F.set(cod, x);
    }
    return x;
  };

  // Prazo e quantidade, por item de pedido
  for (const it of dados.itens) {
    if (!it.cod_fornec) continue;
    if (!op.servicos && (it.tipo_compra === 3 || it.tipo_item === 9)) continue;
    let pedida = (it.qtd_pedida || 0) - (it.qtd_cancelada || 0);
    if (it.sit_pedido === 2) {
      // pedido encerrado: o saldo nao recebido nao vai mais chegar (vale como cancelado)
      pedida = Math.min(pedida, it.qtd_recebida || 0);
      if (pedida <= 0) continue;
    }
    const x = f(it.cod_fornec);
    let comp = d8(it.dt_compromisso);
    let ent = d8(it.prim_entrada);
    const ped = d8(it.dt_pedido);
    let emi = d8(it.prim_emissao);
    if (ent !== null && ent > hoje) ent = emi = null; // entregue depois da data de referencia
    if (ent !== null && !(emi !== null && emi <= ent)) emi = null; // emissao vazia ou depois do lancamento
    const entrega = emi ?? ent;
    if (comp !== null && ped !== null && comp < ped) comp = null; // data de entrega anterior ao pedido
    const limite = comp !== null ? maisUteis(comp, tol) : null;
    x.valor += pedida * (it.preco_unit || 0);
    let situacao: SituacaoItem = it.dt_compromisso ? "Data de entrega inválida" : "Sem data de entrega";
    let atraso: number | null = null;
    if (comp !== null && limite !== null) {
      if (entrega !== null) {
        atraso = entrega - comp;
        x.prazoBase += 1;
        if (entrega <= limite) {
          x.prazoOk += 1;
          situacao = "No prazo";
        } else situacao = "Entregue com atraso";
      } else if (limite < hoje) {
        atraso = hoje - comp;
        x.prazoBase += 1;
        x.pendVencidos += 1;
        situacao = "Não entregue (vencido)";
      } else situacao = "Em aberto (no prazo)";
      if ((situacao === "Entregue com atraso" || situacao === "Não entregue (vencido)") &&
          justificados.has(chaveJustificativa(it.pedido, it.sc))) {
        x.prazoBase -= 1;
        if (situacao === "Não entregue (vencido)") x.pendVencidos -= 1;
        situacao = "Atraso justificado";
      }
      if (situacao === "Entregue com atraso" || situacao === "Não entregue (vencido)") x.atrasos.push(atraso as number);
    }
    let qtdOk: boolean | null = null;
    if (pedida > 0 && ent !== null) {
      const razao = (it.qtd_recebida || 0) / pedida;
      qtdOk = FAIXA_QTD[0] <= razao && razao <= FAIXA_QTD[1];
      x.qtdBase += 1;
      x.qtdOk += qtdOk ? 1 : 0;
    }
    x.det.itens.push({
      pedido: it.pedido, sc: it.sc, material: it.material, descricao: it.descricao,
      tipo: TIPO_COMPRA[it.tipo_compra ?? -1] ?? "", projeto: it.projeto, un: it.un,
      qtdPedida: pedida, qtdRecebida: it.qtd_recebida, qtdOk,
      dtPedido: it.dt_pedido, dtOriginal: it.dt_orig, dtAtual: it.dt_atual, dtCompromisso: it.dt_compromisso,
      dtEntrada: it.prim_entrada, dtEmissao: emi !== null ? n8(emi) : null, atraso, situacao,
      reprogramado: !!it.dt_orig && it.dt_orig !== it.dt_atual, nfs: it.nfs, ads: it.ads,
    });
  }

  // Qualidade e preco, por NF de compra
  const rncPorAd = new Set<number>();
  const rncSemAd = new Map<number, number>();
  for (const r of dados.rnc) {
    if (!r.cod_fornec) continue;
    const x = f(r.cod_fornec);
    x.rnc += 1;
    x.det.rnc.push(r);
    if (r.ad) rncPorAd.add(Math.trunc(r.ad));
    else rncSemAd.set(Math.trunc(r.cod_fornec), (rncSemAd.get(Math.trunc(r.cod_fornec)) ?? 0) + 1);
  }
  const precoMaior = new Set<number>();
  for (const d of dados.divergencias) {
    if (!d.cod_fornec) continue;
    const x = f(d.cod_fornec);
    x.det.divergencias.push({ ...d, tipoDesc: TIPO_DIVERGENCIA[d.tipo ?? -1] ?? String(d.tipo) });
    if (d.tipo === 4 && d.ad) precoMaior.add(Math.trunc(d.ad));
  }
  const bee = new Map<string, NfBeeStock>();
  for (const b of dados.bee) if (b.cod_fornec && !b.cancelada) bee.set(chaveBee(b.cod_fornec, b.nf), b);
  for (const e of dados.nfs) {
    const x = f(e.cod_fornec);
    x.nfs += 1;
    if (!e.pedidos) x.nfsSemPedido += 1;
    const b = bee.get(chaveBee(Math.trunc(e.cod_fornec), Math.trunc(e.nf || 0)));
    const problema = rncPorAd.has(Math.trunc(e.ad)) || !!(b && (temAvaria(b) || temDivergencia(b)));
    x.nfsProblema += problema ? 1 : 0;
    x.nfsPrecoMaior += precoMaior.has(Math.trunc(e.ad)) ? 1 : 0;
    if (b) {
      x.beeNfs += 1;
      x.beeAvaria += temAvaria(b) ? 1 : 0;
      x.beeDiverg += temDivergencia(b) ? 1 : 0;
      if (b.horas_ate_conferir !== null && b.horas_ate_conferir !== undefined) x.beeHorasConf.push(Number(b.horas_ate_conferir));
      x.det.bee.push({ ...b, ad: e.ad, dtEntrada: e.dt_entrada, dtEmissao: e.dt_emissao, semPedidoProsyst: !e.pedidos });
    }
  }
  for (const [cod, n] of rncSemAd) {
    // RNC sem AD: conta como uma NF com problema a mais (sem passar do total)
    const x = f(cod);
    x.nfsProblema = x.nfs ? Math.min(x.nfsProblema + n, x.nfs) : x.nfsProblema;
  }

  const ranking: LinhaRanking[] = [];
  const detalhes = new Map<number, DetalheFornecedor>();
  for (const x of F.values()) {
    if (excluir.has(x.cod)) continue;
    const ind: Record<Criterio, number | null> = {
      prazo: pct(x.prazoOk, x.prazoBase),
      quantidade: pct(x.qtdOk, x.qtdBase),
      qualidade: x.nfs ? pct(x.nfs - x.nfsProblema, x.nfs) : x.rnc ? 0 : null,
      preco: pct(x.nfs - x.nfsPrecoMaior, x.nfs),
    };
    const nota = calcularNota(ind, pesosUsados);
    const base = Math.max(x.prazoBase, x.nfs);
    if ((base === 0 && !x.rnc) || (!op.todos && !x.nfs)) continue;
    const atr = x.atrasos;
    const hc = [...x.beeHorasConf].sort((a, b) => a - b);
    ranking.push({
      cod: x.cod, nome: x.nome, cidade: x.cidade, uf: x.uf,
      nota, classe: x.inativo ? "IN" : classe(nota, base), ind,
      itens: x.prazoBase, itensNoPrazo: x.prazoOk, itensAtrasados: atr.length, pendVencidos: x.pendVencidos,
      atrasoMedio: atr.length ? arred1(atr.reduce((a, b) => a + b, 0) / atr.length) : null,
      itensQtd: x.qtdBase, itensQtdOk: x.qtdOk,
      nfs: x.nfs, nfsProblema: x.nfsProblema, nfsPrecoMaior: x.nfsPrecoMaior, rnc: x.rnc,
      nfsSemPedido: x.nfsSemPedido, valor: Math.round(x.valor * 100) / 100,
      beeNfs: x.beeNfs, beeAvaria: x.beeAvaria, beeDiverg: x.beeDiverg,
      beeHorasConfMediana: hc.length ? hc[Math.floor(hc.length / 2)] : null,
    });
    x.det.itens.sort((a, b) => Number(a.situacao === "No prazo") - Number(b.situacao === "No prazo") || (b.atraso || 0) - (a.atraso || 0));
    detalhes.set(x.cod, x.det);
  }
  const ordemClasse = (c: Classe) => (c === "—" ? 1 : c === "IN" ? 2 : 0);
  ranking.sort((a, b) => ordemClasse(a.classe) - ordemClasse(b.classe) || (b.nota || 0) - (a.nota || 0) || b.valor - a.valor);

  const soma = (campo: keyof LinhaRanking) => ranking.reduce((s, r) => s + (r[campo] as number), 0);
  const totPrazo = soma("itens");
  const classes = { A: 0, B: 0, C: 0, D: 0, "—": 0, IN: 0 } as Record<Classe, number>;
  for (const r of ranking) classes[r.classe] += 1;
  const totais: Totais = {
    fornecedores: ranking.length,
    avaliados: classes.A + classes.B + classes.C + classes.D,
    classes,
    itens: totPrazo,
    pctNoPrazo: pct(soma("itensNoPrazo"), totPrazo),
    pendVencidos: soma("pendVencidos"),
    nfs: soma("nfs"),
    rnc: soma("rnc"),
    nfsPrecoMaior: soma("nfsPrecoMaior"),
    nfsSemPedido: soma("nfsSemPedido"),
    beeNfs: soma("beeNfs"),
    beeAvaria: soma("beeAvaria"),
    beeDiverg: soma("beeDiverg"),
    valor: Math.round(soma("valor") * 100) / 100,
  };
  return { ranking, detalhes, totais };
}

/** Atalho da tela: recorta o periodo e avalia. */
export function avaliarPeriodo(dados: DadosAvaliacao, meses: number, op: OpcoesAvaliacao = {}) {
  const p = periodo(meses, op.ate ?? hojeDia());
  return { ...avaliar(filtrarPeriodo(dados, p.ini, p.fim), { ...op, ate: p.ate }), periodo: { ...p, meses, tol: op.tol ?? 2 } };
}
