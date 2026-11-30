// Cores, titulos e formatos da avaliacao de fornecedores (sem componentes: o Fast Refresh exige arquivos separados).
import type { Classe } from "./calculoAvaliacao";

export const TITULO_CLASSE: Record<Classe, string> = {
  A: "Classe A: nota 90 ou mais",
  B: "Classe B: nota de 75 a 89",
  C: "Classe C: nota de 60 a 74",
  D: "Classe D: nota abaixo de 60",
  "—": "Sem classe: menos de 5 itens e menos de 5 NFs no período",
  IN: "Inativo no cadastro do ERP",
};

export const COR_CLASSE_BARRA: Record<"A" | "B" | "C" | "D", string> = {
  A: "bg-emerald-600",
  B: "bg-lime-500",
  C: "bg-amber-400",
  D: "bg-red-600",
};

/** Cor do texto e da barra de um indicador (0-100) pelas mesmas faixas da classe. */
export function corIndicador(v: number | null) {
  if (v === null) return { texto: "text-slate-400", barra: "bg-slate-300" };
  if (v >= 90) return { texto: "text-emerald-700", barra: "bg-emerald-500" };
  if (v >= 75) return { texto: "text-lime-700", barra: "bg-lime-500" };
  if (v >= 60) return { texto: "text-amber-700", barra: "bg-amber-400" };
  return { texto: "text-red-700", barra: "bg-red-500" };
}

export const numero = (v: number, casas = 1) => v.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });

/** AAAAMMDD -> dd/mm/aaaa ("—" para vazio). */
export function dataErp(n: number | null | undefined) {
  const v = Math.trunc(Number(n) || 0);
  if (v < 19000101) return "—";
  const s = String(v);
  return `${s.slice(6, 8)}/${s.slice(4, 6)}/${s.slice(0, 4)}`;
}

export const moedaCompacta = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1_000_000) return `R$ ${(v / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`;
  if (a >= 1_000) return `R$ ${(v / 1_000).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} mil`;
  return `R$ ${v.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`;
};
