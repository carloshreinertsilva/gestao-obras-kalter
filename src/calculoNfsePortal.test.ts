import { describe, expect, it } from "vitest";
import {
  buscarOpcoes, filtrarNfse, formularioInicial, podeConferirNfse, validarFormularioNfse, type EntradaNfse, type NfseRecebida,
  type OpcaoBusca, situacaoLinha,
} from "./calculoNfsePortal";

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

describe("entrada da NFS-e pelo app", () => {
  const n = nota({ emitido_em: "2026-11-20", servico: "manutenção   de   rede" });
  const entrada = (p: Partial<EntradaNfse>): EntradaNfse => ({
    chave: n.chave, status: "pendente",
    sugestao: { projeto: "9.100", conta: 3051002018, prazo_dias: 10, serie: "700", pedidos_abertos: [] },
    dados: null, nome_fiscal: null, aprovado_em: null, plano: null, nr_ad: null, gravado_em: null, mensagem: null,
    motivo_descarte: null, ...p,
  });
  const hoje = "2026-12-01";

  it("formulario inicial usa a sugestao, hoje e o prazo do fornecedor", () => {
    expect(formularioInicial(n, entrada({}), hoje)).toEqual({
      data_entrada: "2026-12-01", vencimento: "2026-12-11", projeto: "9.100", conta: "3051002018",
      descricao: "MANUTENÇÃO DE REDE", serie: "700", sem_pedido: false,
    });
  });
  it("depois de recusa, volta com o que o fiscal aprovou", () => {
    const dados = { data_entrada: "2026-11-28", vencimento: "2026-12-05", projeto: "1.100", conta: "3051002040", descricao: "X", serie: "NFS", sem_pedido: true };
    expect(formularioInicial(n, entrada({ status: "erro", dados }), hoje)).toMatchObject({
      data_entrada: "2026-11-28", vencimento: "2026-12-05", projeto: "1.100", sem_pedido: true,
    });
  });
  it("sem sugestao: prazo padrao de 7 dias e serie NFS", () => {
    expect(formularioInicial(n, entrada({ sugestao: {} }), "2026-12-30")).toMatchObject({ vencimento: "2027-01-06", serie: "NFS", projeto: "" });
  });
  it("valida como a nfse_aprovar", () => {
    const ok = formularioInicial(n, entrada({}), hoje);
    expect(validarFormularioNfse(ok, n, entrada({}), hoje)).toEqual([]);
    expect(validarFormularioNfse({ ...ok, data_entrada: "2026-11-01" }, n, entrada({}), hoje)).toContain("A data de entrada não pode ser antes da emissão.");
    expect(validarFormularioNfse({ ...ok, data_entrada: "2026-12-05", vencimento: "2026-12-20" }, n, entrada({}), hoje)).toEqual([
      "A data de entrada não pode ser no futuro.",
    ]);
    expect(validarFormularioNfse({ ...ok, vencimento: "2026-11-30" }, n, entrada({}), hoje)).toContain("O vencimento não pode ser antes da data de entrada.");
    expect(validarFormularioNfse({ ...ok, projeto: "9" }, n, entrada({}), hoje)).toHaveLength(1);
    expect(validarFormularioNfse({ ...ok, conta: "305.10" }, n, entrada({}), hoje)).toHaveLength(1);
    expect(validarFormularioNfse({ ...ok, descricao: "x".repeat(97) }, n, entrada({}), hoje)).toHaveLength(1);
  });
  it("pedido aberto exige a confirmacao", () => {
    const e = entrada({ sugestao: { pedidos_abertos: [6481] } });
    const f = formularioInicial(n, entrada({}), hoje);
    expect(validarFormularioNfse(f, n, e, hoje)).toHaveLength(1);
    expect(validarFormularioNfse({ ...f, sem_pedido: true }, n, e, hoje)).toEqual([]);
  });
  it("quando o botao aparece", () => {
    expect(podeConferirNfse(n, entrada({}))).toBe(true);
    expect(podeConferirNfse(n, entrada({ status: "erro" }))).toBe(true);
    expect(podeConferirNfse(n, entrada({ status: "pronta" }))).toBe(false);
    expect(podeConferirNfse(n, entrada({ sugestao: { bloqueio: "retencao" } }))).toBe(false);
    expect(podeConferirNfse(n, null)).toBe(false);
    expect(podeConferirNfse({ ...n, situacao_erp: "lancada" }, entrada({}))).toBe(false);
    expect(podeConferirNfse({ ...n, cancelada: true }, entrada({}))).toBe(false);
  });
});

describe("busca de conta e projeto", () => {
  const contas: OpcaoBusca[] = [
    { valor: "3051001009", rotulo: "PLANO DE ASSISTENCIA MEDICA", detalhe: "reduzida 693" },
    { valor: "3051202031", rotulo: "SERVIÇOS C/ SEGURANÇA E MEDICINA DO TRABALHO", detalhe: "reduzida 818" },
    { valor: "3051002045", rotulo: "SERVIÇOS LOGÍSTICOS", detalhe: "reduzida 804" },
  ];
  const valores = (l: OpcaoBusca[]) => l.map((o) => o.valor);
  it("acha pelo texto, sem acento e sem caixa", () => {
    expect(valores(buscarOpcoes(contas, "med"))).toEqual(["3051001009", "3051202031"]);
    expect(valores(buscarOpcoes(contas, "logistico"))).toEqual(["3051002045"]);
    expect(valores(buscarOpcoes(contas, "servicos seguranca"))).toEqual(["3051202031"]);
  });
  it("acha pelo codigo e pela reduzida; codigo com o prefixo vem primeiro", () => {
    expect(valores(buscarOpcoes(contas, "804"))).toEqual(["3051002045"]);
    const projetos: OpcaoBusca[] = [
      { valor: "1497.470", rotulo: "MAO DE OBRA MONTAGEM", detalhe: "CC 1497 · TESTE 2098" },
      { valor: "2098.470", rotulo: "MAO DE OBRA MONTAGEM", detalhe: "CC 2098 · BRF_ULA" },
    ];
    expect(valores(buscarOpcoes(projetos, "2098"))).toEqual(["2098.470", "1497.470"]);
    expect(valores(buscarOpcoes(projetos, "brf montagem"))).toEqual(["2098.470"]);
  });
  it("sem termo devolve as primeiras; respeita o limite", () => {
    expect(buscarOpcoes(contas, "  ", 2)).toHaveLength(2);
  });
});

describe("situacao unica da linha", () => {
  const n = nota({});
  const e = (p: Partial<EntradaNfse>): EntradaNfse => ({
    chave: n.chave, status: "pendente", sugestao: {}, dados: null, nome_fiscal: null, aprovado_em: null, plano: null,
    nr_ad: null, gravado_em: null, mensagem: null, motivo_descarte: null, ...p,
  });
  it("ERP manda quando a nota ja entrou ou esta cancelada", () => {
    expect(situacaoLinha({ ...n, situacao_erp: "lancada", nr_ad: 24157 }, e({}), true)).toMatchObject({ rotulo: "Lançada", detalhe: "AD 24157", secundarias: [] });
    expect(situacaoLinha({ ...n, cancelada: true }, e({}), true).rotulo).toBe("Cancelada");
    expect(situacaoLinha({ ...n, situacao_erp: "sem_cadastro" }, null, true).rotulo).toBe("Prestador sem cadastro");
  });
  it("fila do app: conferir, bloqueio, pronta, recusada, descartada", () => {
    expect(situacaoLinha(n, e({}), true)).toMatchObject({ rotulo: "A conferir", principal: "conferir", secundarias: ["descartar"] });
    expect(situacaoLinha(n, e({ sugestao: { bloqueio: "Nota com retencao (ISS): fora" } }), true)).toMatchObject({
      rotulo: "Lançar à mão", detalhe: "Nota com retencao (ISS)", principal: undefined,
    });
    expect(situacaoLinha(n, e({ status: "pronta", nome_fiscal: "Carlos" }), true)).toMatchObject({
      rotulo: "Pronta para lançar", detalhe: "Aprovada por Carlos", secundarias: ["devolver", "descartar"],
    });
    expect(situacaoLinha(n, e({ status: "erro", mensagem: "Projeto fechado" }), true)).toMatchObject({ principal: "corrigir", detalhe: "Projeto fechado" });
    expect(situacaoLinha(n, e({ status: "descartada" }), true).secundarias).toEqual(["reabrir"]);
    expect(situacaoLinha(n, e({ status: "gravada", nr_ad: 24263 }), true)).toMatchObject({ rotulo: "Lançada", detalhe: "AD 24263 · pelo app" });
  });
  it("quem nao lanca ve a situacao sem acoes", () => {
    const x = situacaoLinha(n, e({}), false);
    expect([x.rotulo, x.principal, x.secundarias]).toEqual(["A conferir", undefined, []]);
  });
});
