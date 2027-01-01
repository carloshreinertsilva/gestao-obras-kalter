// SMA pelo app (p58): tipos da conferência de verba feita no banco (sma_conferir / sma_incluir) e o resumo para a tela.
// A REGRA fica no banco; aqui só se organiza o que ele devolveu.

export type SituacaoItemSma =
  | "liberado"
  | "sem_preco"
  | "pendente_verba"
  | "familia_invalida"
  | "material_invalido"
  | "quantidade_invalida";

export interface ItemConferido {
  sequencia: number;
  familia: string;
  cod_mater: number;
  codigo_material: string | null;
  descricao_material: string | null;
  unidade: string | null;
  quantidade: number;
  preco_unitario: number | null;
  origem_preco: string | null;
  valor: number;
  situacao: SituacaoItemSma;
  disponivel: number;
  a_caminho: number;
  reservado: number;
  livre: number;
  necessario: number;
  falta: number;
}

export interface Conferencia {
  itens: ItemConferido[];
  liberados: number;
  pendentes: number;
  invalidos: number;
  sem_preco: number;
  aviso_sem_preco: string | null;
}

export interface FamiliaConferida {
  familia: string;
  itens: number;
  necessario: number;
  disponivel: number;
  a_caminho: number;
  reservado: number;
  livre: number;
  falta: number;
  pendente: boolean;
  sem_preco: number;
}

export const ROTULO_SITUACAO: Record<SituacaoItemSma, string> = {
  liberado: "Segue para o ERP",
  sem_preco: "Segue (sem preço)",
  pendente_verba: "Pendente: família sem verba",
  familia_invalida: "Família não é desta obra",
  material_invalido: "Material inexistente ou inativo",
  quantidade_invalida: "Quantidade inválida",
};

export const ehInvalido = (s: SituacaoItemSma) => s.endsWith("_invalida") || s.endsWith("_invalido");

/** Uma linha por família, na ordem em que aparecem; a conta (livre, falta) vem pronta do banco. */
export function porFamilia(itens: ItemConferido[]): FamiliaConferida[] {
  const mapa = new Map<string, FamiliaConferida>();
  for (const i of itens) {
    if (ehInvalido(i.situacao)) continue;
    let f = mapa.get(i.familia);
    if (!f) {
      f = {
        familia: i.familia,
        itens: 0,
        necessario: Number(i.necessario || 0),
        disponivel: Number(i.disponivel || 0),
        a_caminho: Number(i.a_caminho || 0),
        reservado: Number(i.reservado || 0),
        livre: Number(i.livre || 0),
        falta: Number(i.falta || 0),
        pendente: false,
        sem_preco: 0,
      };
      mapa.set(i.familia, f);
    }
    f.itens += 1;
    if (i.situacao === "pendente_verba") f.pendente = true;
    if (i.preco_unitario == null) f.sem_preco += 1;
  }
  return [...mapa.values()];
}

/** Frase única do que vai acontecer ao gravar (mostrada antes do botão e depois de gravar). */
export function fraseResultado(liberados: number, pendentes: number): string {
  const n = (q: number, um: string, varios: string) => `${q} ${q === 1 ? um : varios}`;
  if (pendentes === 0) return `${n(liberados, "item segue", "itens seguem")} para o ERP.`;
  const pend = `${n(pendentes, "item fica pendente", "itens ficam pendentes")} até a família ter verba`;
  if (liberados === 0) return `${pend}. Nada segue para o ERP agora.`;
  return `${n(liberados, "item será gravado", "itens serão gravados")} e ${pend}.`;
}

/** Linha digitada na tela → entrada da função do banco. Devolve null se faltar algo. */
export function entradaDoItem(i: { familia: string; cod_mater: number | null; quantidade: string }) {
  const t = String(i.quantidade).trim();
  // "1.250,5" (brasileiro) ou "1250.5"; sem vírgula o ponto é decimal
  const q = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  if (!i.familia || !i.cod_mater || !Number.isFinite(q) || q <= 0) return null;
  return { familia: i.familia, cod_mater: i.cod_mater, quantidade: q };
}
