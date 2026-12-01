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
