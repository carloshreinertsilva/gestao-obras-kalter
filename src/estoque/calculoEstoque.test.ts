import { describe, expect, it } from "vitest";
import { agrupar, custoFora, FILTRO_VAZIO, filtrar, mapaDeAreas, materiais, porUnidade, preparar, referencia, somar, type DadosEstoque } from "./calculoEstoque";

const dados: DadosEstoque = {
  gerado: "2026-12-31T16:00", mesCusto: 202611, historico: [],
  locais: { 1: ["MATERIA PRIMA", "proprio"], 217: ["2182 - MASTER", "obras"], 888: ["CONFERÊNCIA BEESTOCK", "conferencia"] },
  tipos: { 100230: "TUBULACOES E CONEXOES", 100310: "MATERIAIS ELETRICOS", 800930: "ATIVOS" },
  classes: { 10: "MATERIA PRIMA", 80: "ATIVO IMOBILIZADO" },
  itens: [
    ["10.230.0001", "TUBO AÇO 2\"", "M", 1, "100230", 100, 10, 9, 20261201, 20261220],
    ["10.230.0001", "TUBO AÇO 2\"", "M", 217, "100230", 50, 10, 9, 20261201, 20261220],
    ["10.310.0001", "CABO", "M", 1, "100310", 10, 5, 50, 20240101, 0],
    ["10.310.0002", "PAINEL", "PC", 888, "100310", 2, 0, 70, 0, 0],
    ["80.930.0001", "FURADEIRA", "UN", 1, "800930", 1, 450, 450, 20260101, 0],
  ],
};
const s = preparar(dados);

describe("painel de estoque", () => {
  it("valoriza pelo custo médio e sinaliza o que não tem custo", () => {
    expect(somar(s)).toBe(100 * 10 + 50 * 10 + 10 * 5 + 450);
    expect(s.filter((x) => x.semCusto).map((x) => x.cod)).toEqual(["10.310.0002"]);
    expect(custoFora(5, 50)).toBe(true);
    expect(custoFora(10, 9)).toBe(false);
    expect(custoFora(0, 9)).toBe(false);
  });

  it("classifica o tempo sem giro", () => {
    expect(s.map((x) => x.faixa)).toEqual(["Até 6 meses", "Até 6 meses", "Mais de 2 anos", "Sem registro", "6 a 12 meses"]);
  });

  it("filtra sem acento, por grupo e só materiais, e ignora a própria dimensão quando pedido", () => {
    expect(filtrar(s, { ...FILTRO_VAZIO, busca: "tubo aco" })).toHaveLength(2);
    expect(filtrar(s, { ...FILTRO_VAZIO, busca: "master" }).map((x) => x.grupo)).toEqual(["obras"]);
    const f = { ...FILTRO_VAZIO, sel: { ...FILTRO_VAZIO.sel, grupo: ["obras"] } };
    expect(filtrar(s, f)).toHaveLength(1);
    expect(filtrar(s, f, "grupo")).toHaveLength(5);
    expect(filtrar(s, { ...FILTRO_VAZIO, soMateriais: true })).toHaveLength(4);
    expect(filtrar(s, { ...FILTRO_VAZIO, alerta: "parado" }).map((x) => x.cod)).toEqual(["10.310.0001"]);
  });

  it("agrupa com a composição e conta material uma vez só", () => {
    const t = agrupar(s, "tipo", "materiais").find((x) => x.chave.startsWith("10/0230"))!;
    expect(t.total).toBe(1);
    expect(agrupar(s, "tipo", "valor")[0].grupos).toEqual([{ grupo: "proprio", total: 1000 }, { grupo: "obras", total: 500 }]);
  });

  it("não soma quantidades de unidades diferentes", () => {
    expect(porUnidade(s)).toEqual([{ un: "M", qtd: 160, materiais: 2 }, { un: "PC", qtd: 2, materiais: 1 }, { un: "UN", qtd: 1, materiais: 1 }]);
  });

  it("junta os locais do material e calcula a curva ABC", () => {
    const m = materiais(s);
    expect(m[0]).toMatchObject({ cod: "10.230.0001", saldo: 150, valor: 1500, curva: "A" });
    expect(m[1]).toMatchObject({ cod: "80.930.0001", curva: "A" });
    expect(m[2]).toMatchObject({ curva: "C" });
    expect(m.at(-1)!.curva).toBe("C");
  });

  it("compara com 30 dias atrás e, sem isso, com a posição mais antiga", () => {
    const g = { proprio: [1, 1], obras: [1, 1], terceiros: [1, 1], conferencia: [1, 1] } as never;
    const com = (...datas: string[]) => referencia({ ...dados, historico: datas.map((data) => ({ data, grupos: g })) })?.data;
    expect(com("2026-12-16", "2026-12-20", "2026-12-31")).toBe("2026-12-16");
    expect(com("2026-10-01", "2026-11-28", "2026-12-20")).toBe("2026-11-28");
    expect(com()).toBeUndefined();
  });

  it("mapa de áreas cobre tudo, na proporção e dentro da caixa", () => {
    const pesos = [50, 25, 12, 8, 3, 1, 1];
    const r = mapaDeAreas(pesos, 800, 400);
    r.forEach((q, i) => {
      expect(q.w * q.h).toBeCloseTo((pesos[i] / 100) * 320000, 3);
      expect(q.x + q.w).toBeLessThanOrEqual(800.001);
      expect(q.y + q.h).toBeLessThanOrEqual(400.001);
    });
    expect(mapaDeAreas([], 10, 10)).toEqual([]);
    expect(mapaDeAreas([0], 10, 10)[0].w).toBe(0);
  });
});
