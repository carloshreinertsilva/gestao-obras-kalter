// Posição de estoque gravada pelo robô (p56): uma linha com o estoque inteiro (~60 KB comprimido) e o total de cada dia.
import { supabase } from "../supabase";
import type { DadosEstoque, PontoHistorico } from "./calculoEstoque";

export interface CargaEstoque {
  dados: DadosEstoque;
  lidoEm: string;
}

export async function carregarEstoque(): Promise<CargaEstoque | null> {
  const [posicao, historico] = await Promise.all([
    supabase.from("estoque_painel").select("dados, lido_em").eq("id", 1).maybeSingle(),
    supabase.from("estoque_painel_historico").select("data, grupos").order("data", { ascending: false }).limit(400),
  ]);
  if (posicao.error) throw posicao.error;
  if (historico.error) throw historico.error;
  const linha = posicao.data as unknown as { dados: DadosEstoque; lido_em: string } | null;
  if (!linha) return null;
  return {
    dados: { ...linha.dados, gerado: linha.lido_em, historico: (historico.data ?? []) as unknown as PontoHistorico[] },
    lidoEm: linha.lido_em,
  };
}
