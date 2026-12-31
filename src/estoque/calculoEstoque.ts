// Painel de estoque (31/12/2026): contas puras, usadas pela tela do app e pelo HTML gerado em C:\Kalter\estoque.
// Valor = saldo atual x custo médio mais recente do ERP (mesma regra da visão "Operações - Estoque" do nexBI).
// Saldo sem custo médio vale zero e aparece como alerta (o nexBI esconde essas linhas).

export const GRUPOS = ["proprio", "obras", "terceiros", "conferencia"] as const;
export type Grupo = (typeof GRUPOS)[number];

export const INFO_GRUPO: Record<Grupo, { nome: string; cor: string; dica: string }> = {
  proprio: { nome: "Próprio", cor: "#1f6fd1", dica: "Locais internos da Kalter" },
  obras: { nome: "Obras", cor: "#c2560c", dica: "Material já separado no local de cada obra" },
  terceiros: { nome: "Terceirização", cor: "#0b8577", dica: "Em poder de quem industrializa para a Kalter" },
  conferencia: { nome: "Em conferência", cor: "#4b2e63", dica: "Recebido no BeeStock, ainda sem destino (local 888)" },
};

/** [código, descrição, un., local, classe+tipo, saldo, custo médio, última compra, última entrada, última saída] */
export type LinhaBruta = [string, string, string, number, string, number, number, number, number, number];

export interface PontoHistorico {
  data: string; // AAAA-MM-DD
  grupos: Record<Grupo, [valor: number, materiais: number]>;
}

export interface DadosEstoque {
  gerado: string; // ISO local
  mesCusto: number; // AAAAMM
  locais: Record<string, [nome: string, grupo: Grupo]>;
  tipos: Record<string, string>;
  classes: Record<string, string>;
  itens: LinhaBruta[];
  historico: PontoHistorico[];
}

/** Posição usada na comparação dos cartões: a mais recente com 30 dias ou mais; enquanto não houver, a mais antiga. */
export function referencia(d: DadosEstoque): PontoHistorico | undefined {
  const limite = new Date(new Date(d.gerado).getTime() - 30 * 86400000).toISOString().slice(0, 10);
  const pontos = d.historico.filter((p) => p.data < d.gerado.slice(0, 10)).sort((a, b) => a.data.localeCompare(b.data));
  return pontos.filter((p) => p.data <= limite).at(-1) ?? pontos[0];
}

export const FAIXAS = ["Até 6 meses", "6 a 12 meses", "1 a 2 anos", "Mais de 2 anos", "Sem registro"] as const;
export type Faixa = (typeof FAIXAS)[number];

export interface Saldo {
  id: string;
  cod: string;
  desc: string;
  un: string;
  local: string;
  grupo: Grupo;
  classe: string;
  tipo: string;
  saldo: number;
  custo: number;
  compra: number;
  entrada: number;
  saida: number;
  valor: number;
  dias: number | null; // desde a última compra, produção, requisição ou faturamento
  faixa: Faixa;
  semCusto: boolean;
  custoEstranho: boolean;
  busca: string;
}

export const normalizar = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export const paraData = (n: number) => new Date(Math.floor(n / 10000), (Math.floor(n / 100) % 100) - 1, n % 100);

export function faixaDe(dias: number | null): Faixa {
  if (dias === null) return "Sem registro";
  return dias <= 182 ? "Até 6 meses" : dias <= 365 ? "6 a 12 meses" : dias <= 730 ? "1 a 2 anos" : "Mais de 2 anos";
}

/** Custo médio 3x maior ou menor que a última compra: costuma ser erro de lançamento ou código usado para coisas diferentes. */
export const custoFora = (custo: number, compra: number) => custo > 0 && compra > 0 && (custo >= 3 * compra || compra >= 3 * custo);

export function preparar(d: DadosEstoque): Saldo[] {
  const hoje = new Date(d.gerado);
  return d.itens.map(([cod, desc, un, loc, ct, saldo, custo, compra, entrada, saida]) => {
    const [nome, grupo] = d.locais[loc] ?? ["SEM NOME", "proprio" as Grupo];
    const classe = ct.slice(0, -4);
    const ultimo = Math.max(entrada, saida);
    const dias = ultimo ? Math.max(0, Math.floor((hoje.getTime() - paraData(ultimo).getTime()) / 86400000)) : null;
    const tipo = `${classe}/${ct.slice(-4)} ${d.tipos[ct] ?? ""}`.trim();
    return {
      id: `${cod}|${loc}`, cod, desc, un: un || "—", local: `${loc} - ${nome}`, grupo, classe: `${classe} - ${d.classes[classe] ?? ""}`, tipo,
      saldo, custo, compra, entrada, saida, valor: saldo * custo, dias, faixa: faixaDe(dias),
      semCusto: !custo, custoEstranho: custoFora(custo, compra), busca: normalizar(`${cod} ${desc} ${nome}`),
    };
  });
}

export type Dimensao = "grupo" | "local" | "tipo" | "classe" | "faixa";
export type Alerta = "parado" | "semCusto" | "custoEstranho";

export interface Filtro {
  sel: Record<Dimensao, string[]>;
  alerta: Alerta | null;
  busca: string;
  soMateriais: boolean; // classes 10 a 40: sem uso e consumo e sem ativo imobilizado
}

export const FILTRO_VAZIO: Filtro = {
  sel: { grupo: [], local: [], tipo: [], classe: [], faixa: [] },
  alerta: null,
  busca: "",
  soMateriais: false,
};

export const ehParado = (s: Saldo) => s.dias !== null && s.dias > 365;
const ALERTAS: Record<Alerta, (s: Saldo) => boolean> = {
  parado: ehParado,
  semCusto: (s) => s.semCusto,
  custoEstranho: (s) => s.custoEstranho,
};

/** Filtra; `menos` ignora a própria dimensão (o gráfico em que se clica continua mostrando as outras opções). */
export function filtrar(saldos: Saldo[], f: Filtro, menos?: Dimensao | "alerta"): Saldo[] {
  const conjuntos = (Object.keys(f.sel) as Dimensao[]).filter((d) => d !== menos && f.sel[d].length).map((d) => [d, new Set(f.sel[d])] as const);
  const termos = normalizar(f.busca).split(/\s+/).filter(Boolean);
  const alerta = f.alerta && menos !== "alerta" ? ALERTAS[f.alerta] : null;
  return saldos.filter(
    (s) =>
      conjuntos.every(([d, c]) => c.has(s[d])) &&
      (!alerta || alerta(s)) &&
      (!f.soMateriais || /^[1-4]0 /.test(s.classe)) &&
      termos.every((t) => s.busca.includes(t)),
  );
}

export type Medida = "valor" | "materiais";

export const somar = (l: Saldo[]) => l.reduce((a, s) => a + s.valor, 0);
export const contarMateriais = (l: Saldo[]) => new Set(l.map((s) => s.cod)).size;
export const medir = (l: Saldo[], m: Medida) => (m === "valor" ? somar(l) : contarMateriais(l));

export interface Fatia {
  chave: string;
  total: number;
  valor: number;
  materiais: number;
  grupos: { grupo: Grupo; total: number }[];
}

export function agrupar(l: Saldo[], por: Dimensao | "cod", m: Medida): Fatia[] {
  const mapa = new Map<string, Saldo[]>();
  for (const s of l) {
    const g = mapa.get(s[por]);
    if (g) g.push(s);
    else mapa.set(s[por], [s]);
  }
  return [...mapa]
    .map(([chave, x]) => ({
      chave, total: medir(x, m), valor: somar(x), materiais: contarMateriais(x),
      grupos: GRUPOS.map((g) => ({ grupo: g, total: medir(x.filter((s) => s.grupo === g), m) })).filter((g) => g.total > 0),
    }))
    .sort((a, b) => b.total - a.total || a.chave.localeCompare(b.chave));
}

/** Quantidades nunca se somam entre unidades diferentes (metro com peça): uma soma por unidade. */
export function porUnidade(l: Saldo[]): { un: string; qtd: number; materiais: number }[] {
  const mapa = new Map<string, { qtd: number; cods: Set<string> }>();
  for (const s of l) {
    const u = mapa.get(s.un) ?? { qtd: 0, cods: new Set<string>() };
    u.qtd += s.saldo;
    u.cods.add(s.cod);
    mapa.set(s.un, u);
  }
  return [...mapa].map(([un, u]) => ({ un, qtd: u.qtd, materiais: u.cods.size })).sort((a, b) => b.materiais - a.materiais);
}

export interface Material {
  cod: string;
  desc: string;
  un: string;
  tipo: string;
  saldo: number;
  custo: number;
  compra: number;
  valor: number;
  acumulado: number; // % do valor acumulado na ordem do maior para o menor (curva ABC)
  curva: "A" | "B" | "C";
  dias: number | null;
  locais: Saldo[];
}

export function materiais(l: Saldo[]): Material[] {
  const mapa = new Map<string, Saldo[]>();
  for (const s of l) {
    const g = mapa.get(s.cod);
    if (g) g.push(s);
    else mapa.set(s.cod, [s]);
  }
  const total = somar(l);
  let soma = 0;
  return [...mapa.values()]
    .map((x) => ({ s: x[0], x: [...x].sort((a, b) => b.valor - a.valor || b.saldo - a.saldo), valor: somar(x) }))
    .sort((a, b) => b.valor - a.valor || a.s.cod.localeCompare(b.s.cod))
    .map(({ s, x, valor }) => {
      const antes = total ? soma / total : 1;
      soma += valor;
      return {
        cod: s.cod, desc: s.desc, un: s.un, tipo: s.tipo, saldo: x.reduce((a, i) => a + i.saldo, 0), custo: s.custo, compra: s.compra, valor,
        acumulado: total ? (soma / total) * 100 : 0, curva: valor > 0 && antes < 0.8 ? "A" : valor > 0 && antes < 0.95 ? "B" : "C", dias: s.dias, locais: x,
      };
    });
}

export interface Retangulo {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Mapa de áreas (squarified treemap). Recebe os pesos em ordem decrescente e devolve um retângulo para cada um. */
export function mapaDeAreas(pesos: number[], largura: number, altura: number): Retangulo[] {
  const total = pesos.reduce((a, b) => a + b, 0);
  if (!total || largura <= 0 || altura <= 0) return pesos.map(() => ({ x: 0, y: 0, w: 0, h: 0 }));
  const areas = pesos.map((p) => (p / total) * largura * altura);
  const saida: Retangulo[] = [];
  let [x, y, w, h] = [0, 0, largura, altura];
  let i = 0;
  while (i < areas.length) {
    const lado = Math.min(w, h);
    const pior = (soma: number, maior: number, menor: number) => Math.max((lado * lado * maior) / (soma * soma), (soma * soma) / (lado * lado * menor));
    let fim = i + 1;
    let soma = areas[i];
    while (fim < areas.length && areas[fim] > 0 && pior(soma + areas[fim], areas[i], areas[fim]) <= pior(soma, areas[i], areas[fim - 1])) soma += areas[fim++];
    const espessura = lado ? soma / lado : 0;
    let pos = 0;
    for (let k = i; k < fim; k++) {
      const tam = espessura ? areas[k] / espessura : 0;
      saida.push(w >= h ? { x, y: y + pos, w: espessura, h: tam } : { x: x + pos, y, w: tam, h: espessura });
      pos += tam;
    }
    if (w >= h) [x, w] = [x + espessura, Math.max(0, w - espessura)];
    else [y, h] = [y + espessura, Math.max(0, h - espessura)];
    i = fim;
  }
  return saida;
}
