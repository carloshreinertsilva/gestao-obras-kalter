// Carrega as tabelas orc_* (p50) da versão oficial do ano. O banco já devolve só o que a pessoa pode ver (RLS).
// O PostgREST devolve no máximo 1000 linhas por pedido: conta e busca as páginas em paralelo (~2 mil lançamentos).
import { supabase } from "../supabase";
import type { ItemOrc, Lancamento, ProjetoOrc } from "./calculoOrcamento";

type Linha = Record<string, any>;
const PAGINA = 1000;

async function todas(tabela: string, colunas: string, filtro: (q: any) => any, ordem: string): Promise<Linha[]> {
  const { count, error } = await filtro(supabase.from(tabela as any).select(ordem, { count: "exact", head: true }));
  if (error) throw error;
  const paginas = Math.ceil((count ?? 0) / PAGINA);
  const partes = await Promise.all(
    Array.from({ length: paginas }, (_, i) => filtro(supabase.from(tabela as any).select(colunas)).order(ordem).range(i * PAGINA, (i + 1) * PAGINA - 1)),
  );
  const saida: Linha[] = [];
  for (const p of partes as any[]) {
    if (p.error) throw p.error;
    saida.push(...(p.data ?? []));
  }
  return saida;
}

export interface Versao {
  id: number;
  ano: number;
  nome: string;
}

export interface CargaOrcamento {
  versao: Versao | null;
  anos: number[];
  projetos: ProjetoOrc[];
  itens: ItemOrc[];
  lancamentos: Lancamento[];
  atualizadoEm: string | null;
}

const LANC = "chave, ano, mes, projeto, cc, sensivel, conta_nome, fornecedor_nome, documento, historico, valor, atualizado_em";

export async function carregarOrcamento(ano: number | null): Promise<CargaOrcamento> {
  const { data: versoes, error } = await supabase.from("orc_versoes" as any).select("id, ano, nome").eq("situacao", "oficial").order("ano", { ascending: false });
  if (error) throw error;
  const lista = (versoes ?? []) as unknown as Versao[];
  const anos = lista.map((v) => v.ano);
  const versao = lista.find((v) => v.ano === ano) ?? lista[0] ?? null;
  if (!versao) return { versao: null, anos, projetos: [], itens: [], lancamentos: [], atualizadoEm: null };
  const daVersao = (q: any) => q.eq("versao_id", versao.id);
  const doAno = (q: any) => q.eq("ano", versao.ano);
  const [projetos, itens, realizado, comprometido] = await Promise.all([
    todas("orc_projetos", "projeto, cc, categoria, nome, tipo, sensivel, orcado", daVersao, "projeto"),
    todas("orc_itens", "id, projeto, item, conta_nome, fornecedor_nome, regra, meses, total", daVersao, "id"),
    todas("orc_realizado", `${LANC}, dt_pagamento`, doAno, "chave"),
    todas("orc_comprometido", `${LANC}, origem, vencimento`, doAno, "chave"),
  ]);
  let atualizadoEm: string | null = null;
  const lancamentos: Lancamento[] = [];
  const base = (l: Linha) => {
    if (l.atualizado_em && (!atualizadoEm || l.atualizado_em > atualizadoEm)) atualizadoEm = l.atualizado_em;
    return {
      mes: Number(l.mes), projeto: l.projeto, cc: Number(l.cc), sensivel: Boolean(l.sensivel), conta_nome: l.conta_nome,
      fornecedor_nome: l.fornecedor_nome, documento: l.documento, historico: l.historico, valor: Number(l.valor),
    };
  };
  for (const l of realizado) lancamentos.push({ ...base(l), tipo: "realizado", origem: "pago", data: Number(l.dt_pagamento) });
  for (const l of comprometido) lancamentos.push({ ...base(l), tipo: "comprometido", origem: l.origem, data: Number(l.vencimento) });
  return {
    versao,
    anos,
    projetos: projetos.map((p) => ({ ...p, cc: Number(p.cc), categoria: Number(p.categoria), orcado: Number(p.orcado) })) as ProjetoOrc[],
    itens: itens.map((i) => ({ ...i, meses: (i.meses ?? []).map(Number), total: Number(i.total) })) as ItemOrc[],
    lancamentos,
    atualizadoEm,
  };
}

/** Setores que a pessoa pode ver no orçamento (admin vê todos pelo banco; aqui só decide se o menu aparece). */
export async function meusSetoresOrcamento(): Promise<number[]> {
  const { data, error } = await (supabase as any).rpc("orc_meus_ccs");
  if (error) throw error;
  return (data ?? []) as number[];
}
