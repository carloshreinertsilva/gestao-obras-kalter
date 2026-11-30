import { describe, expect, it } from "vitest";
import { d8, n8, type LinhaRanking } from "./calculoAvaliacao";
import { fimDeMesesFechados, maisAtrasam, quedasEntreMeses, rotuloMes } from "./indicadoresFornecedores";

const linha = (p: Partial<LinhaRanking>): LinhaRanking => ({
  cod: 1, nome: "F", cidade: "", uf: "", nota: 95, classe: "A",
  ind: { prazo: 90, quantidade: 100, qualidade: 100, preco: 100 },
  itens: 10, itensNoPrazo: 9, itensAtrasados: 1, pendVencidos: 0, atrasoMedio: 3, itensQtd: 10, itensQtdOk: 10,
  nfs: 10, nfsProblema: 0, nfsPrecoMaior: 0, rnc: 0, nfsSemPedido: 0, valor: 1000, beeNfs: 0, beeAvaria: 0,
  beeDiverg: 0, beeHorasConfMediana: null, ...p,
});

describe("meses fechados", () => {
  it("último dia de cada mês fechado antes de hoje, do mais antigo ao mais recente", () => {
    const hoje = d8(20261130) as number;
    expect(fimDeMesesFechados(hoje, 3).map(n8)).toEqual([20260831, 20260930, 20261031]);
    expect(fimDeMesesFechados(d8(20260115) as number, 2).map(n8)).toEqual([20251130, 20251231]);
    expect(rotuloMes(d8(20261031) as number)).toBe("out/26");
  });
});

describe("quedas", () => {
  it("classe pior ou 5 pontos a menos; só quem tinha classe A–D nos dois meses", () => {
    const antes = [
      linha({ cod: 1, nota: 91, classe: "A" }),
      linha({ cod: 2, nota: 89, classe: "B" }),
      linha({ cod: 3, nota: 80, classe: "B" }),
      linha({ cod: 4, nota: 99, classe: "—" }),
    ];
    const agora = [
      linha({ cod: 1, nota: 89.5, classe: "B", ind: { prazo: 70, quantidade: 100, qualidade: 100, preco: 100 } }),
      linha({ cod: 2, nota: 84, classe: "B" }),
      linha({ cod: 3, nota: 77, classe: "B" }),
      linha({ cod: 4, nota: 50, classe: "D" }),
    ];
    const q = quedasEntreMeses(antes, agora);
    expect(q.map((x) => x.cod)).toEqual([2, 1]);
    expect(q[1].motivo).toBe("Prazo: 90% → 70%");
  });
  it("quem mais atrasa: vencidos primeiro, depois menor % no prazo", () => {
    const r = maisAtrasam([
      linha({ cod: 1, pendVencidos: 0, ind: { prazo: 50, quantidade: null, qualidade: null, preco: null } }),
      linha({ cod: 2, pendVencidos: 3 }),
      linha({ cod: 3, pendVencidos: 0, itensAtrasados: 0 }),
      linha({ cod: 4, pendVencidos: 5, classe: "—" }),
    ]);
    expect(r.map((x) => x.cod)).toEqual([2, 1]);
  });
});
