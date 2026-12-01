import { describe, expect, it } from "vitest";
import { filtrarNfse, type NfseRecebida } from "./calculoNfsePortal";

const nota = (p: Partial<NfseRecebida>): NfseRecebida => ({
  chave: "1".repeat(50), numero: "10", emitido_em: "2026-11-10", competencia: null, municipio: "Joinville",
  prestador_cnpj: "57007830000168", prestador_nome: "ARAUJO MONTAGENS", servico: "Montagem", valor: 100,
  valor_liquido: null, iss_retido: false, cancelada: false, substituida: false, situacao_erp: "nao_lancada",
  nr_ad: null, data_entrada: null, ...p,
});

describe("filtrarNfse", () => {
  const notas = [
    nota({ chave: "a", situacao_erp: "nao_lancada" }),
    nota({ chave: "b", situacao_erp: "lancada", nr_ad: 24157 }),
    nota({ chave: "c", situacao_erp: "sem_cadastro", prestador_nome: "RUMO SOLUCOES", prestador_cnpj: "11222333000144" }),
    nota({ chave: "d", situacao_erp: "nao_lancada", cancelada: true }),
  ];
  const chaves = (l: NfseRecebida[]) => l.map((n) => n.chave);

  it("pendentes = sem entrada completa e nao canceladas", () => {
    expect(chaves(filtrarNfse(notas, "pendentes", ""))).toEqual(["a", "c"]);
  });
  it("lancadas, canceladas e todas", () => {
    expect(chaves(filtrarNfse(notas, "lancadas", ""))).toEqual(["b"]);
    expect(chaves(filtrarNfse(notas, "canceladas", ""))).toEqual(["d"]);
    expect(filtrarNfse(notas, "todas", "")).toHaveLength(4);
  });
  it("busca por nome, AD e CNPJ (com ou sem pontuacao)", () => {
    expect(chaves(filtrarNfse(notas, "todas", "rumo"))).toEqual(["c"]);
    expect(chaves(filtrarNfse(notas, "todas", "24157"))).toEqual(["b"]);
    expect(chaves(filtrarNfse(notas, "todas", "11.222.333/0001"))).toEqual(["c"]);
  });
});
