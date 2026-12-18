import { describe, expect, it } from "vitest";
import { desvio, mensal, mesCorte, mesPadrao, percentualUsado, resumir, type ItemOrc, type Lancamento, type ProjetoOrc } from "./calculoOrcamento";

const proj = (projeto: string, cc: number, orcado: number): ProjetoOrc => ({ projeto, cc, categoria: 0, nome: projeto, tipo: "Fixo", sensivel: false, orcado });
const item = (projeto: string, porMes: number): ItemOrc => ({ projeto, item: "x", conta_nome: null, fornecedor_nome: null, regra: null, meses: Array(12).fill(porMes), total: porMes * 12 });
const lanc = (projeto: string, cc: number, origem: "pago" | "titulo" | "pedido" | "previsao", mes: number, valor: number, dia = 10): Lancamento => ({
  tipo: origem === "pago" ? "realizado" : "comprometido", origem, mes, data: 20270000 + mes * 100 + dia, projeto, cc, sensivel: false,
  conta_nome: null, fornecedor_nome: null, documento: null, historico: null, valor,
});

const PROJ = [proj("1.113", 1, 1200), proj("4.101", 4, 2400)];
const ITENS = [item("1.113", 100), item("4.101", 200)];
const EM_ABRIL = new Date(2027, 3, 15); // 15/04/2027
const ANTES = new Date(2026, 11, 18);

describe("resumir", () => {
  it("separa pago, contratado e previsão; saldo livre não desconta a previsão", () => {
    const r = resumir(PROJ, ITENS, [
      lanc("1.113", 1, "pago", 1, 90), lanc("1.113", 1, "pago", 5, 120),
      lanc("1.113", 1, "pedido", 6, 100), lanc("1.113", 1, "titulo", 7, 50), lanc("1.113", 1, "previsao", 8, 800),
    ], 2027, 3, null, ANTES);
    const p = r.setores[0].projetos[0];
    expect(p.realizadoAte).toBe(90);
    expect(p.realizadoAno).toBe(210);
    expect(p.contratado).toBe(150);
    expect(p.previsao).toBe(800);
    expect(p.saldo).toBe(1200 - 210 - 150);
    expect(p.acima).toBe(0);
    expect(percentualUsado(p)).toBeCloseTo(30);
  });

  it("marca o que passou do orçado somando a previsão", () => {
    const r = resumir(PROJ, ITENS, [lanc("1.113", 1, "previsao", 2, 1100), lanc("1.113", 1, "pedido", 3, 150)], 2027, 12, null, ANTES);
    expect(r.setores[0].acima).toBe(50);
  });

  it("desvio: sem desvio antes do ano começar", () => {
    const r = resumir(PROJ, ITENS, [lanc("1.113", 1, "pago", 1, 90)], 2027, 12, null, ANTES);
    expect(r.corte).toBe(0);
    expect(desvio(r.total, r.corte)).toBeNull();
  });

  it("desvio: até o mês corrente, com pago e contratado vencido (previsão e a vencer ficam fora)", () => {
    const r = resumir(PROJ, ITENS, [
      lanc("1.113", 1, "pago", 1, 90),
      lanc("1.113", 1, "titulo", 4, 40, 10), // vencido em 10/04
      lanc("1.113", 1, "titulo", 4, 30, 20), // vence 20/04: ainda não
      lanc("1.113", 1, "previsao", 2, 500), // previsão não é gasto
      lanc("1.113", 1, "pago", 6, 999), // depois do corte
    ], 2027, 12, 1, EM_ABRIL);
    expect(r.corte).toBe(4);
    const p = r.setores[0];
    expect(p.orcadoCorte).toBe(400);
    expect(p.gastoCorte).toBe(130);
    expect(desvio(p, r.corte)).toBe(-270);
  });

  it("filtra o setor e separa os lançamentos fora do orçamento", () => {
    const r = resumir(PROJ, ITENS, [lanc("4.100", 4, "titulo", 2, 138), lanc("1.100", 1, "titulo", 2, 50), lanc("4.101", 4, "pago", 1, 10)], 2027, 12, 4, ANTES);
    expect(r.setores.map((s) => s.cc)).toEqual([4]);
    expect(r.fora.map((l) => l.projeto)).toEqual(["4.100"]);
    expect(r.totalFora).toEqual({ pago: 0, contratado: 138, previsao: 0 });
    expect(r.total.realizadoAno).toBe(10);
  });
});

describe("mensal", () => {
  it("soma orçado, pago, contratado e previsão por mês só dos projetos pedidos", () => {
    const m = mensal(["1.113"], ITENS, [lanc("1.113", 1, "pago", 2, 40), lanc("4.101", 4, "pago", 2, 999), lanc("1.113", 1, "pedido", 12, 7), lanc("1.113", 1, "previsao", 12, 3)]);
    expect(m).toHaveLength(12);
    expect(m[1]).toMatchObject({ orcado: 100, realizado: 40, contratado: 0, previsao: 0 });
    expect(m[11]).toMatchObject({ contratado: 7, previsao: 3 });
  });
});

it("mês padrão e mês de corte", () => {
  expect(mesPadrao(2027, EM_ABRIL)).toBe(4);
  expect(mesPadrao(2027, ANTES)).toBe(12);
  expect(mesCorte(2027, 12, EM_ABRIL)).toBe(4);
  expect(mesCorte(2027, 2, EM_ABRIL)).toBe(2);
  expect(mesCorte(2027, 12, ANTES)).toBe(0);
  expect(mesCorte(2027, 9, new Date(2028, 0, 5))).toBe(9);
});
