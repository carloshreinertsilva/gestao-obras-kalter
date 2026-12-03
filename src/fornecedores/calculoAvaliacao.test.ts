import { describe, expect, it } from "vitest";
import {
  arred1, avaliar, avaliarPeriodo, calcularNota, classe, d8, maisUteis, n8, periodo,
  type DadosAvaliacao, type ItemPedido, type NfCompra,
} from "./calculoAvaliacao";

const dia = (aaaammdd: number) => d8(aaaammdd) as number;

function item(p: Partial<ItemPedido>): ItemPedido {
  return {
    sc: 1, pedido: 100, cod_fornec: 10, material: "M", descricao: "Mat", sit_pedido: 0, tipo_compra: 1, tipo_item: 1,
    projeto: null, dt_pedido: 20261001, dt_orig: 0, dt_atual: 20261010, dt_compromisso: 20261010, qtd_pedida: 10,
    qtd_cancelada: 0, qtd_recebida: 10, preco_unit: 2, un: "UN", prim_entrada: 20261010, prim_emissao: 20261010,
    ads: "1", nfs: "1", ...p,
  };
}
const nf = (p: Partial<NfCompra>): NfCompra => ({
  ad: 1, cod_fornec: 10, nf: 500, dt_emissao: 20261010, dt_entrada: 20261012, vlr_nota: 100, pedidos: "100", ...p,
});
const dados = (p: Partial<DadosAvaliacao>): DadosAvaliacao => ({
  itens: [], nfs: [], divergencias: [], rnc: [], bee: [],
  fornecedores: [{ cod: 10, nome: "Aços Teste", cidade: "Joinville", uf: "SC", inativo: false }], ...p,
});
const HOJE = dia(20261130);

describe("datas", () => {
  it("d8 trata zero e data inválida como vazio", () => {
    expect(d8(0)).toBeNull();
    expect(d8(null)).toBeNull();
    expect(d8(20260230)).toBeNull();
    expect(n8(dia(20261130))).toBe(20261130);
  });
  it("tolerância em dias úteis pula o fim de semana", () => {
    expect(n8(maisUteis(dia(20261127), 2))).toBe(20261201); // sexta + 2 úteis = terça
    expect(n8(maisUteis(dia(20261127), 0))).toBe(20261127);
  });
  it("período igual ao painel local (meses × 30,44 dias)", () => {
    expect(periodo(12, HOJE)).toMatchObject({ ini: 20251130, fim: 20261130 });
    expect(periodo(6, HOJE).ini).toBe(20260531);
  });
});

describe("arredondamento como o round() do Python", () => {
  it("empate exato vai para o par; o resto pelo valor binário", () => {
    expect(arred1(0.25)).toBe(0.2);
    expect(arred1(0.75)).toBe(0.8);
    expect(arred1(12.25)).toBe(12.2);
    expect(arred1(2.675)).toBe(2.7);
    expect(arred1(66.66666)).toBe(66.7);
  });
});

describe("nota e classe", () => {
  it("critério sem base é ignorado e o peso vai para os outros; peso 0 tira o critério", () => {
    const pesos = { prazo: 30, quantidade: 15, qualidade: 40, preco: 15 };
    expect(calcularNota({ prazo: 50, quantidade: null, qualidade: 100, preco: 100 }, pesos)).toBe(82.4);
    expect(calcularNota({ prazo: 50, quantidade: 100, qualidade: 100, preco: 100 }, { ...pesos, prazo: 0 })).toBe(100);
    expect(calcularNota({ prazo: null, quantidade: null, qualidade: null, preco: null }, pesos)).toBeNull();
  });
  it("faixas A–D e sem classe só quando não há nada avaliado", () => {
    expect(classe(90, 5)).toBe("A");
    expect(classe(89.9, 5)).toBe("B");
    expect(classe(60, 5)).toBe("C");
    expect(classe(59.9, 5)).toBe("D");
    expect(classe(100, 1)).toBe("A");
    expect(classe(100, 0)).toBe("—");
  });
});

describe("prazo", () => {
  it("vale a emissão da NF; emissão depois do lançamento usa o lançamento", () => {
    const r = avaliar(dados({
      itens: [
        item({ sc: 1, dt_compromisso: 20261012, prim_emissao: 20261014, prim_entrada: 20261020 }), // 14/10 = 2 úteis: ok
        item({ sc: 2, dt_compromisso: 20261012, prim_emissao: 20261015, prim_entrada: 20261020 }), // 15/10: atrasado
        item({ sc: 3, dt_compromisso: 20261012, prim_emissao: 20261030, prim_entrada: 20261013 }), // emissão inválida
      ],
      nfs: [nf({})],
    }), { ate: HOJE });
    const sit = Object.fromEntries(r.detalhes.get(10)!.itens.map((i) => [i.sc, i.situacao]));
    expect(sit).toEqual({ 1: "No prazo", 2: "Entregue com atraso", 3: "No prazo" });
    expect(r.ranking[0]).toMatchObject({ itens: 3, itensNoPrazo: 2, itensAtrasados: 1, atrasoMedio: 3 });
  });
  it("não entregue e vencido conta como atrasado; em aberto no prazo não conta", () => {
    const r = avaliar(dados({
      itens: [
        item({ sc: 1, dt_compromisso: 20261120, prim_entrada: null, prim_emissao: null, qtd_recebida: 0 }),
        item({ sc: 2, dt_compromisso: 20261128, prim_entrada: null, prim_emissao: null, qtd_recebida: 0 }),
      ],
      nfs: [nf({})],
    }), { ate: HOJE });
    expect(r.ranking[0]).toMatchObject({ itens: 1, itensNoPrazo: 0, pendVencidos: 1, itensQtd: 0 });
  });
  it("compromisso antes do pedido é erro de cadastro e sai do prazo", () => {
    const r = avaliar(dados({ itens: [item({ dt_pedido: 20261020, dt_compromisso: 20261010 })], nfs: [nf({})] }), { ate: HOJE });
    expect(r.detalhes.get(10)!.itens[0].situacao).toBe("Data de entrega inválida");
    expect(r.ranking[0].itens).toBe(0);
  });
  it("atraso com justificativa aprovada sai da conta", () => {
    const d = dados({ itens: [item({ pedido: 7, sc: 9, dt_compromisso: 20261001 })], nfs: [nf({})] });
    expect(avaliar(d, { ate: HOJE }).ranking[0].ind.prazo).toBe(0);
    const r = avaliar(d, { ate: HOJE, justificados: ["7|9"] });
    expect(r.ranking[0].ind.prazo).toBeNull();
    expect(r.detalhes.get(10)!.itens[0].situacao).toBe("Atraso justificado");
  });
  it("pedido encerrado: saldo não recebido vale como cancelado", () => {
    const r = avaliar(dados({
      itens: [
        item({ sc: 1, sit_pedido: 2, qtd_pedida: 10, qtd_recebida: 6 }),
        item({ sc: 2, sit_pedido: 2, qtd_pedida: 10, qtd_recebida: 0, prim_entrada: null, prim_emissao: null }),
      ],
      nfs: [nf({})],
    }), { ate: HOJE });
    expect(r.ranking[0]).toMatchObject({ itens: 1, itensQtd: 1, itensQtdOk: 1, valor: 12 });
  });
  it("serviço fica fora por padrão", () => {
    const d = dados({ itens: [item({ tipo_compra: 3 })], nfs: [nf({})] });
    expect(avaliar(d, { ate: HOJE }).ranking[0].itens).toBe(0);
    expect(avaliar(d, { ate: HOJE, servicos: true }).ranking[0].itens).toBe(1);
  });
});

describe("quantidade, qualidade e preço", () => {
  it("quantidade entre 98% e 110%", () => {
    const r = avaliar(dados({
      itens: [item({ sc: 1, qtd_recebida: 9.8 }), item({ sc: 2, qtd_recebida: 11 }), item({ sc: 3, qtd_recebida: 9.7 })],
      nfs: [nf({})],
    }), { ate: HOJE });
    expect(r.ranking[0]).toMatchObject({ itensQtd: 3, itensQtdOk: 2 });
  });
  it("NF com RNC, avaria no BeeStock (nº com zeros à esquerda) ou valor a maior", () => {
    const r = avaliar(dados({
      nfs: [nf({ ad: 1, nf: 501 }), nf({ ad: 2, nf: 502 }), nf({ ad: 3, nf: 503 }), nf({ ad: 4, nf: 504 })],
      rnc: [{ dt: 20261015, cod_fornec: 10, cod_mater: 1, sequencial: 1, ad: 1, severidade: 1, qtd: 1, observacao: null, usuario: null, material: null, descricao: null, nf: 501 }],
      bee: [
        { doc_id: "a", cod_fornec: 10, nf: "000502", status: "Armazenado", cancelada: false, horas_ate_conferir: 3, qtd_avaria: 1, qtd_divergencia: 0 },
        { doc_id: "b", cod_fornec: 10, nf: "503", status: "Cancelado", cancelada: true, horas_ate_conferir: 1, qtd_avaria: 5, qtd_divergencia: 0 },
      ],
      divergencias: [{ ad: 4, linha: 1, tipo: 4, descricao: null, no_pedido: null, na_nf: null, variacao: null, dt_entrada: 20261012, pedido: 100, usuario: null, cod_fornec: 10, nf: 504 }],
    }), { ate: HOJE });
    expect(r.ranking[0]).toMatchObject({ nfs: 4, nfsProblema: 2, nfsPrecoMaior: 1, beeNfs: 1, beeAvaria: 1, rnc: 1 });
    expect(r.ranking[0].ind).toMatchObject({ qualidade: 50, preco: 75 });
  });
  it("avaria/divergência abaixo de 1 unidade no BeeStock não conta (arredondamento)", () => {
    const r = avaliar(dados({
      nfs: [nf({ ad: 1, nf: 601 }), nf({ ad: 2, nf: 602 }), nf({ ad: 3, nf: 603 })],
      bee: [
        { doc_id: "a", cod_fornec: 10, nf: "601", status: "Armazenado", cancelada: false, horas_ate_conferir: 1, qtd_avaria: 0, qtd_divergencia: 0.0001 },
        { doc_id: "b", cod_fornec: 10, nf: "602", status: "Armazenado", cancelada: false, horas_ate_conferir: 1, qtd_avaria: 0.5, qtd_divergencia: 0 },
        { doc_id: "c", cod_fornec: 10, nf: "603", status: "Armazenado", cancelada: false, horas_ate_conferir: 1, qtd_avaria: 0, qtd_divergencia: 1 },
      ],
    }), { ate: HOJE });
    expect(r.ranking[0]).toMatchObject({ nfs: 3, nfsProblema: 1, beeNfs: 3, beeAvaria: 0, beeDiverg: 1 });
  });
  it("RNC sem AD conta como mais uma NF com problema, sem passar do total", () => {
    const r = avaliar(dados({
      nfs: [nf({ ad: 1 })],
      rnc: [1, 2].map((s) => ({ dt: 20261015, cod_fornec: 10, cod_mater: 1, sequencial: s, ad: 0, severidade: 1, qtd: 1, observacao: null, usuario: null, material: null, descricao: null, nf: null })),
    }), { ate: HOJE });
    expect(r.ranking[0]).toMatchObject({ nfs: 1, nfsProblema: 1 });
  });
});

describe("ranking", () => {
  it("quem não teve NF-e no período fica fora (a não ser com 'todos'); inativo vai para IN", () => {
    const d = dados({
      itens: [item({ cod_fornec: 10 }), item({ sc: 2, cod_fornec: 20 })],
      nfs: [nf({ cod_fornec: 10 })],
      fornecedores: [
        { cod: 10, nome: "Ativo", cidade: null, uf: null, inativo: true },
        { cod: 20, nome: "Sem NF", cidade: null, uf: null, inativo: false },
      ],
    });
    expect(avaliar(d, { ate: HOJE }).ranking.map((r) => [r.cod, r.classe])).toEqual([[10, "IN"]]);
    expect(avaliar(d, { ate: HOJE, todos: true }).ranking.map((r) => r.cod).sort()).toEqual([10, 20]);
    expect(avaliar(d, { ate: HOJE, excluir: [10] }).ranking).toEqual([]);
  });
  it("avaliarPeriodo recorta pela data de entrada e pelo compromisso", () => {
    const d = dados({
      itens: [item({ sc: 1, prim_entrada: 20241001, prim_emissao: 20241001, dt_compromisso: 20241001 })],
      nfs: [nf({ dt_entrada: 20241001 }), nf({ ad: 2, dt_entrada: 20261101 })],
    });
    const r = avaliarPeriodo(d, 12, { ate: HOJE });
    expect(r.ranking[0]).toMatchObject({ nfs: 1, itens: 0 });
    expect(r.periodo).toMatchObject({ ini: 20251130, fim: 20261130, meses: 12, tol: 2 });
  });
});
