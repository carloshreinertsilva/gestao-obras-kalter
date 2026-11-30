// Selo da classe do fornecedor (A-D, sem classe, inativo).
import type { Classe } from "./calculoAvaliacao";
import { TITULO_CLASSE } from "./formatosFornecedores";

const SELO: Record<Classe, string> = {
  A: "bg-emerald-100 text-emerald-800",
  B: "bg-lime-100 text-lime-800",
  C: "bg-amber-100 text-amber-800",
  D: "bg-red-100 text-red-800",
  "—": "bg-slate-100 text-slate-500",
  IN: "bg-slate-200 text-slate-600",
};

export function SeloClasse({ classe, grande = false }: { classe: Classe; grande?: boolean }) {
  return (
    <span
      title={TITULO_CLASSE[classe]}
      className={`inline-flex items-center justify-center rounded-md font-bold ${SELO[classe]} ${grande ? "w-9 h-9 text-lg" : "min-w-[26px] h-6 px-1 text-xs"}`}
    >
      {classe}
    </span>
  );
}
