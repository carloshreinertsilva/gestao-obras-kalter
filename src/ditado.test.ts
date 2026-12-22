import { describe, expect, it } from "vitest";
import { arrumarFala, erroDitado, escolherFala, juntarFala } from "./ditado";

describe("ditado do Kaltinho", () => {
  it("troca 'ponto' por . só entre números", () => {
    expect(arrumarFala("qual o saldo da família 2115 ponto 470")).toBe("qual o saldo da família 2115.470");
    expect(arrumarFala("2126 Ponto 230 e 2126 ponto 240")).toBe("2126.230 e 2126.240");
    expect(arrumarFala("9 ponto 303 ponto 1")).toBe("9.303.1");
    expect(arrumarFala("em que ponto está a obra 2115")).toBe("em que ponto está a obra 2115");
    expect(arrumarFala("a obra 2115 ponto final")).toBe("a obra 2115 ponto final");
  });
  it("corrige 'divisões' para 'previsões'", () => {
    expect(arrumarFala("quais as divisões da obra 2115")).toBe("quais as previsões da obra 2115");
    expect(arrumarFala("Divisão 2208")).toBe("Previsão 2208");
    expect(arrumarFala("divisória e subdivisão")).toBe("divisória e subdivisão");
  });
  it("prefere o palpite com palavras do ERP, sem trocar números", () => {
    expect(escolherFala(["quais as revisões da obra", "quais as previsões da obra"])).toBe("quais as previsões da obra");
    expect(escolherFala(["revisões da 2115", "previsões da 2015"])).toBe("revisões da 2115");
    expect(escolherFala(["revisões 2115 ponto 470", "previsões 2115.470"])).toBe("previsões 2115.470");
    expect(escolherFala(["saldo da obra", "saldo na obra"])).toBe("saldo da obra");
    expect(escolherFala([])).toBe("");
  });
  it("junta com o que já estava digitado", () => {
    expect(juntarFala("", " qual  o saldo ")).toBe("qual o saldo");
    expect(juntarFala("Obra 2115: ", "qual o saldo")).toBe("Obra 2115: qual o saldo");
    expect(juntarFala("Obra 2115", "  ")).toBe("Obra 2115");
  });
  it("não avisa quando foi cancelado e explica o bloqueio", () => {
    expect(erroDitado("aborted")).toBeNull();
    expect(erroDitado("not-allowed")).toContain("bloqueado");
    expect(erroDitado("outro")).toContain("digite");
  });
});
