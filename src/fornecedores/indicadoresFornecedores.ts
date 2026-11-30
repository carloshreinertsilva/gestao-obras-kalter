// Indicadores da Visao geral de fornecedores (fase 1): evolucao mes a mes e quedas, calculadas no navegador a partir
// da mesma janela de dados (forn_*), no lugar das "fotos mensais" do painel local (que entram na fase 3).
// Regra da queda igual ao historico.py do painel: comparando os dois ultimos meses fechados, cai quem passou para uma
// classe pior ou perdeu 5 pontos ou mais; so entra quem tinha classe A-D nos dois meses.
// Limite (o mesmo das fotos): o ERP nao guarda o estado antigo do pedido; num mes passado a quantidade recebida e a
// situacao do pedido sao as de hoje.
import { avaliarPeriodo, n8, type Classe, type DadosAvaliacao, type LinhaRanking, type OpcoesAvaliacao } from "./calculoAvaliacao";

const DIA_MS = 86400000;
const MESES_ABREV = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** Ultimo dia (numero do dia) dos `n` meses fechados antes de `hoje`, do mais antigo para o mais recente. */
export function fimDeMesesFechados(hoje: number, n: number): number[] {
  const d = new Date(hoje * DIA_MS);
  const saida: number[] = [];
  for (let i = n; i >= 1; i--) {
    // dia 0 do mes seguinte = ultimo dia do mes
    saida.push(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i + 1, 0) / DIA_MS);
  }
  return saida;
}

export const rotuloMes = (dia: number) => {
  const d = new Date(dia * DIA_MS);
  return `${MESES_ABREV[d.getUTCMonth()]}/${String(d.getUTCFullYear()).slice(2)}`;
};

export interface PontoEvolucao {
  dia: number;
  rotulo: string;
  notaMedia: number | null; // media simples das notas dos fornecedores com classe A-D
  pctNoPrazo: number | null; // itens no prazo / itens avaliados no prazo
  classes: Record<Classe, number>;
  ranking: LinhaRanking[];
}

const AVALIADA = new Set<Classe>(["A", "B", "C", "D"]);
const ORDEM: Record<string, number> = { A: 0, B: 1, C: 2, D: 3 };

/** Nota de 12 meses no ultimo dia de cada um dos `n` meses fechados. */
export function evolucaoMensal(dados: DadosAvaliacao, hoje: number, n: number, op: OpcoesAvaliacao): PontoEvolucao[] {
  return fimDeMesesFechados(hoje, n).map((dia) => {
    const r = avaliarPeriodo(dados, 12, { ...op, ate: dia });
    const notas = r.ranking.filter((l) => AVALIADA.has(l.classe) && l.nota !== null).map((l) => l.nota as number);
    return {
      dia,
      rotulo: rotuloMes(dia),
      notaMedia: notas.length ? Math.round((notas.reduce((a, b) => a + b, 0) / notas.length) * 10) / 10 : null,
      pctNoPrazo: r.totais.pctNoPrazo,
      classes: r.totais.classes,
      ranking: r.ranking,
    };
  });
}

export interface Queda {
  cod: number;
  nome: string;
  notaAntes: number;
  notaAgora: number;
  classeAntes: Classe;
  classeAgora: Classe;
  motivo: string;
}

const NOMES: Record<string, string> = { prazo: "Prazo", quantidade: "Quantidade", qualidade: "Qualidade", preco: "Preço" };

/** Quem caiu entre dois meses (classe pior ou -5 pontos), com o criterio que mais caiu. Maiores quedas primeiro. */
export function quedasEntreMeses(antes: LinhaRanking[], agora: LinhaRanking[]): Queda[] {
  const mapaAntes = new Map(antes.map((r) => [r.cod, r]));
  const saida: Queda[] = [];
  for (const r of agora) {
    const a = mapaAntes.get(r.cod);
    if (!a || !AVALIADA.has(a.classe) || !AVALIADA.has(r.classe) || a.nota === null || r.nota === null) continue;
    const piorou = ORDEM[r.classe] > ORDEM[a.classe];
    if (!piorou && a.nota - r.nota < 5) continue;
    let motivo = "";
    let maior = 0;
    for (const k of Object.keys(NOMES) as (keyof typeof NOMES)[]) {
      const va = a.ind[k as keyof typeof a.ind], vb = r.ind[k as keyof typeof r.ind];
      if (va !== null && vb !== null && va - vb > maior) {
        maior = va - vb;
        motivo = `${NOMES[k]}: ${String(va).replace(".", ",")}% → ${String(vb).replace(".", ",")}%`;
      }
    }
    saida.push({ cod: r.cod, nome: r.nome, notaAntes: a.nota, notaAgora: r.nota, classeAntes: a.classe, classeAgora: r.classe, motivo });
  }
  return saida.sort((x, y) => (y.notaAntes - y.notaAgora) - (x.notaAntes - x.notaAgora));
}

/** Quem mais atrasa: mais itens vencidos nao entregues, depois menor % no prazo. So quem tem classe A-D. */
export function maisAtrasam(ranking: LinhaRanking[], n = 8): LinhaRanking[] {
  return ranking
    .filter((r) => AVALIADA.has(r.classe) && r.itens > 0 && (r.itensAtrasados > 0 || r.pendVencidos > 0))
    .sort((a, b) => b.pendVencidos - a.pendVencidos || (a.ind.prazo ?? 100) - (b.ind.prazo ?? 100) || b.valor - a.valor)
    .slice(0, n);
}

export { n8 };
