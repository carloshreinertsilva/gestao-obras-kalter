// Carrega as tabelas forn_* (p27) para o calculo no navegador. O PostgREST devolve no maximo 1000 linhas por
// pedido: conta as linhas e busca as paginas em paralelo. Uma carga por abertura da tela (~15 mil itens).
import { supabase } from "../supabase";
import {
  PESOS_PADRAO,
  type DadosAvaliacao, type Divergencia, type Fornecedor, type ItemPedido, type NaoConformidade, type NfBeeStock, type NfCompra, type Pesos,
} from "./calculoAvaliacao";

type Linha = Record<string, unknown>;

const PAGINA = 1000;

async function todas<T>(tabela: string, colunas: string, ordem: string): Promise<T[]> {
  const { count, error } = await supabase.from(tabela).select(ordem, { count: "exact", head: true });
  if (error) throw error;
  const paginas = Math.ceil((count ?? 0) / PAGINA);
  const partes = await Promise.all(
    Array.from({ length: paginas }, (_, i) =>
      supabase.from(tabela).select(colunas).order(ordem).range(i * PAGINA, (i + 1) * PAGINA - 1),
    ),
  );
  const saida: T[] = [];
  for (const p of partes) {
    if (p.error) throw p.error;
    saida.push(...((p.data ?? []) as T[]));
  }
  return saida;
}

export interface CargaFornecedores {
  dados: DadosAvaliacao;
  pesos: Pesos;
  atualizadoEm: string | null; // ultima gravacao do robo nas tabelas do ERP
}

export async function carregarFornecedores(): Promise<CargaFornecedores> {
  const [itens, nfs, divergencias, rnc, bee, fornecedores, parametros, ultima] = await Promise.all([
    todas<Linha>("forn_itens",
      "sc, pedido, cod_fornec, material, descricao, sit_pedido, tipo_compra, tipo_item, projeto, dt_pedido, dt_orig, dt_atual, dt_compromisso, qtd_pedida, qtd_cancelada, qtd_recebida, preco_unit, un, prim_entrada, prim_emissao, ads, nfs",
      "sc"),
    todas<Linha>("forn_nfs", "ad, cod_fornec, nf, dt_emissao, dt_entrada, vlr_nota, pedidos", "ad"),
    todas<Linha>("forn_divergencias", "ad, linha, tipo, descricao, no_pedido, na_nf, variacao, dt_entrada, pedido, usuario, cod_fornec, nf", "ad"),
    todas<Linha>("forn_rnc", "dt, cod_fornec, cod_mater, sequencial, ad, severidade, qtd, observacao, usuario, material, descricao, nf", "dt"),
    todas<Linha>("forn_bee_nfs",
      "doc_id, cod_fornec, nf, status, cancelada, horas_ate_conferir, qtd_avaria, qtd_divergencia, itens_avaria, itens_divergencia, observacao, fim_conf",
      "doc_id"),
    todas<Linha>("forn_fornecedores", "cod, nome, cidade, uf, inativo", "cod"),
    supabase.from("forn_parametros").select("chave, valor"),
    supabase.from("forn_itens").select("atualizado_em").order("atualizado_em", { ascending: false }).limit(1),
  ]);
  if (parametros.error) throw parametros.error;
  const p = (parametros.data ?? []).find((r: { chave: string }) => r.chave === "pesos")?.valor as Partial<Pesos> | undefined;
  const pesos: Pesos = p ? { ...PESOS_PADRAO, ...p } : PESOS_PADRAO;
  // numeric vem como numero do PostgREST; garante numero mesmo se vier texto
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    dados: {
      itens: itens.map((i) => ({ ...i, qtd_pedida: num(i.qtd_pedida), qtd_cancelada: num(i.qtd_cancelada), qtd_recebida: num(i.qtd_recebida), preco_unit: num(i.preco_unit) }) as unknown as ItemPedido),
      nfs: nfs.map((n) => ({ ...n, nf: num(n.nf), vlr_nota: num(n.vlr_nota) }) as unknown as NfCompra),
      divergencias: divergencias.map((d) => ({ ...d, nf: num(d.nf) }) as unknown as Divergencia),
      rnc: rnc.map((r) => ({ ...r, qtd: num(r.qtd), nf: num(r.nf) }) as unknown as NaoConformidade),
      bee: bee.map((b) => ({ ...b, horas_ate_conferir: num(b.horas_ate_conferir), qtd_avaria: Number(b.qtd_avaria) || 0, qtd_divergencia: Number(b.qtd_divergencia) || 0 }) as unknown as NfBeeStock),
      fornecedores: fornecedores as unknown as Fornecedor[],
    },
    pesos,
    atualizadoEm: (ultima.data?.[0]?.atualizado_em as string | undefined) ?? null,
  };
}
