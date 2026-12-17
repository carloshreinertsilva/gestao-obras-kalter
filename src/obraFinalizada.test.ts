import { describe, expect, it } from "vitest";
import { obraSomenteConsulta, podeAgirNaObra, tarefaSomenteConsulta } from "./obraFinalizada";

describe("obraSomenteConsulta", () => {
  it("so a finalizada e so consulta", () => {
    expect(obraSomenteConsulta({ status: "finalizada" })).toBe(true);
    for (const status of ["em_andamento", "cancelada", "pausada", undefined, null]) expect(obraSomenteConsulta({ status })).toBe(false);
    expect(obraSomenteConsulta(null)).toBe(false);
  });
});

describe("podeAgirNaObra", () => {
  it("em andamento: segue a permissao de quem gerencia", () => {
    expect(podeAgirNaObra(true, { status: "em_andamento" })).toBe(true);
    expect(podeAgirNaObra(false, { status: "em_andamento" })).toBe(false);
  });
  it("finalizada: ninguem age, nem quem gerencia", () => {
    expect(podeAgirNaObra(true, { status: "finalizada" })).toBe(false);
    expect(podeAgirNaObra(false, { status: "finalizada" })).toBe(false);
  });
  it("cancelada continua como era e sem obra nao ha acao", () => {
    expect(podeAgirNaObra(true, { status: "cancelada" })).toBe(true);
    expect(podeAgirNaObra(true, null)).toBe(false);
  });
  // o Painel abre a obra sem a coluna status (ele so lista em andamento)
  it("sem status carregado vale a permissao", () => {
    expect(podeAgirNaObra(true, {})).toBe(true);
  });
});

describe("tarefaSomenteConsulta", () => {
  const obra = { id: "a", status: "finalizada" };
  it("trava a tarefa da obra finalizada aberta pelo painel dela", () => {
    expect(tarefaSomenteConsulta("painel_obra", obra, { id_obra: "a" })).toBe(true);
  });
  it("nao trava em outra tela, de outra obra ou com a obra em andamento", () => {
    expect(tarefaSomenteConsulta("tarefas", obra, { id_obra: "a" })).toBe(false);
    expect(tarefaSomenteConsulta("painel_obra", obra, { id_obra: "b" })).toBe(false);
    expect(tarefaSomenteConsulta("painel_obra", { id: "a", status: "em_andamento" }, { id_obra: "a" })).toBe(false);
    expect(tarefaSomenteConsulta("painel_obra", obra, null)).toBe(false);
  });
});
