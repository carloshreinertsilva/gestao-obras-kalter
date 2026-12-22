import { describe, expect, it } from "vitest";
import { arrumarFala, erroDitado, juntarFala } from "./ditado";

describe("ditado do Kaltinho", () => {
  it("troca 'ponto' por . só entre números", () => {
    expect(arrumarFala("qual o saldo da família 2115 ponto 470")).toBe("qual o saldo da família 2115.470");
    expect(arrumarFala("2126 Ponto 230 e 2126 ponto 240")).toBe("2126.230 e 2126.240");
    expect(arrumarFala("9 ponto 303 ponto 1")).toBe("9.303.1");
    expect(arrumarFala("em que ponto está a obra 2115")).toBe("em que ponto está a obra 2115");
    expect(arrumarFala("a obra 2115 ponto final")).toBe("a obra 2115 ponto final");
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
