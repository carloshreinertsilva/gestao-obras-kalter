import { describe, expect, it } from "vitest";
import { entradaDoItem, fraseResultado, porFamilia, type ItemConferido } from "./conferencia";

const item = (p: Partial<ItemConferido>): ItemConferido => ({
  sequencia: 1, familia: "2115.230", cod_mater: 1, codigo_material: "10.1", descricao_material: "TUBO", unidade: "PC",
  quantidade: 1, preco_unitario: 100, origem_preco: "custo_medio", valor: 100, situacao: "liberado",
  disponivel: 1000, a_caminho: 200, reservado: 0, livre: 800, necessario: 100, falta: 0, ...p,
});

describe("porFamilia", () => {
  it("agrupa por família e marca a pendente", () => {
    const r = porFamilia([
      item({ sequencia: 1 }),
      item({ sequencia: 2, familia: "2115.470", situacao: "pendente_verba", livre: 40, necessario: 100, falta: 60 }),
      item({ sequencia: 3, preco_unitario: null, situacao: "sem_preco", valor: 0 }),
    ]);
    expect(r.map((f) => [f.familia, f.itens, f.pendente, f.sem_preco])).toEqual([
      ["2115.230", 2, false, 1],
      ["2115.470", 1, true, 0],
    ]);
    expect(r[1].falta).toBe(60);
  });
  it("ignora item inválido", () => {
    expect(porFamilia([item({ situacao: "material_invalido" })])).toEqual([]);
  });
});

describe("fraseResultado", () => {
  it("fala do que segue e do que fica", () => {
    expect(fraseResultado(2, 0)).toBe("2 itens seguem para o ERP.");
    expect(fraseResultado(1, 2)).toBe("1 item será gravado e 2 itens ficam pendentes até a família ter verba.");
    expect(fraseResultado(0, 1)).toBe("1 item fica pendente até a família ter verba. Nada segue para o ERP agora.");
  });
});

describe("entradaDoItem", () => {
  it("aceita vírgula ou ponto na quantidade", () => {
    expect(entradaDoItem({ familia: "2115.230", cod_mater: 5, quantidade: "1.250,5" })?.quantidade).toBe(1250.5);
    expect(entradaDoItem({ familia: "2115.230", cod_mater: 5, quantidade: "2.5" })?.quantidade).toBe(2.5);
  });
  it("recusa linha incompleta", () => {
    expect(entradaDoItem({ familia: "", cod_mater: 5, quantidade: "1" })).toBeNull();
    expect(entradaDoItem({ familia: "2115.230", cod_mater: null, quantidade: "1" })).toBeNull();
    expect(entradaDoItem({ familia: "2115.230", cod_mater: 5, quantidade: "0" })).toBeNull();
    expect(entradaDoItem({ familia: "2115.230", cod_mater: 5, quantidade: "abc" })).toBeNull();
  });
});
