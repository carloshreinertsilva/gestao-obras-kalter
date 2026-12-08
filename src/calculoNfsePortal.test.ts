import { describe, expect, it } from "vitest";
import {
  dadosParaEnvio, dividirLiquido, lerValor, liquidoNfse, pagamentoDosDados, parcelasSugeridas,
  alternarSc, avisoNenhumaScUsavel, aplicarSc, aplicarScs, avisoDataSc, baixaPrevisao, buscarOpcoes, medicaoSc, vencimentoRetencao, filtrarNfse, formularioInicial, motivoScIndisponivel, podeConferirNfse, validarFormularioNfse, type EntradaNfse, type NfseRecebida,
  type OpcaoBusca, type ScAberta, situacaoLinha,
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
      tipo: 2, nr_solico: null, nr_solicos: [], data_entrada: "2026-12-01", vencimento: "2026-12-11", projeto: "9.100", conta: "3051002018",
      descricao: "MANUTENÇÃO DE REDE", serie: "700", sem_pedido: false, retencoes_conferidas: false, previsao: null, sem_previsao: false,
      pagamento: { modo: "unica", parcelas: [], motivo: "" },
    });
  });
  it("depois de recusa, volta com o que o fiscal aprovou", () => {
    const dados = { tipo: 2 as const, nr_solico: null, nr_solicos: [], data_entrada: "2026-11-28", vencimento: "2026-12-05", projeto: "1.100", conta: "3051002040", descricao: "X", serie: "NFS", sem_pedido: true };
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

describe("entrada pelo pedido de compra", () => {
  const n = nota({ emitido_em: "2026-11-25", valor: 150 });
  const sc = (p: Partial<ScAberta>): ScAberta => ({
    sc_nr_solico: 25494, pcd_nr_pedido: 6481, sc_cod_mater: 10355, material: "Serviços de galvanização", projeto: "2182.940",
    conta: 3050101036, qtd: 1, valor: 150, cnd_descricao: "28 DIAS", prazo_dias: 28, cnd_parcelas: 1, ...p,
  });
  const entrada = (s: Partial<EntradaNfse["sugestao"]>, dados: EntradaNfse["dados"] = null): EntradaNfse => ({
    chave: n.chave, status: "pendente", sugestao: { serie: "NFS", pedidos_abertos: [6481], ...s }, dados, nome_fiscal: null,
    aprovado_em: null, plano: null, nr_ad: null, gravado_em: null, mensagem: null, motivo_descarte: null,
  });

  it("SC sugerida vem escolhida, com projeto, conta e vencimento pela condicao do pedido", () => {
    const f = formularioInicial(n, entrada({ scs_abertas: [sc({})], sc_sugerida: 25494 }), "2026-12-01");
    expect(f).toMatchObject({ tipo: 1, nr_solico: 25494, projeto: "2182.940", conta: "3050101036", vencimento: "2026-12-23" });
    expect(validarFormularioNfse(f, n, entrada({ scs_abertas: [sc({})] }), "2026-12-01")).toEqual([]);
  });
  it("vencimento nunca antes da entrada", () => {
    const f = aplicarSc(formularioInicial(n, entrada({}), "2026-12-01"), sc({ prazo_dias: 0 }), n);
    expect(f.vencimento).toBe("2026-12-01");
  });
  it("sem SC sugerida: despesa, que exige confirmar o pedido aberto", () => {
    const e = entrada({ scs_abertas: [sc({ valor: 99 })] });
    const f = formularioInicial(n, e, "2026-12-01");
    expect(f.tipo).toBe(2);
    expect(validarFormularioNfse({ ...f, projeto: "2.200", conta: "3051001009", descricao: "X" }, n, e, "2026-12-01")[0]).toMatch(/pedido de compra aberto/);
  });
  it("SC com valor ou quantidade fora da regra nao pode (pedido em parcelas pode, desde 07/12)", () => {
    expect(motivoScIndisponivel(sc({}), n)).toBeNull();
    expect(motivoScIndisponivel(sc({ valor: 149 }), n)).toMatch(/maior que o saldo/);
    expect(motivoScIndisponivel(sc({ valor: 300 }), n)).toBeNull();                       // medicao parcial pode
    expect(motivoScIndisponivel(sc({ qtd: 2 }), n)).toMatch(/quantidade/);
    expect(motivoScIndisponivel(sc({ cnd_parcelas: 3 }), n)).toBeNull();
    const e = entrada({ scs_abertas: [sc({ valor: 149 })] });
    const f = aplicarSc(formularioInicial(n, e, "2026-12-01"), sc({ valor: 149 }), n);
    expect(medicaoSc(sc({ valor: 30200, saldo: 30200 }), nota({ valor: 22650 }))).toEqual({ parcial: true, restante: 7550, fecha: false });
    expect(medicaoSc(sc({ valor: 30200, saldo: 7550.8 }), nota({ valor: 7550 }))).toEqual({ parcial: false, restante: 0, fecha: true });
    expect(validarFormularioNfse(f, n, e, "2026-12-01")[0]).toMatch(/não pode ser usada/);
  });
});

describe("data da SC x emissao da nota", () => {
  const n = nota({ emitido_em: "2026-04-21", valor: 150 });
  const sc = (cadastro: number): ScAberta => ({
    sc_nr_solico: 1, pcd_nr_pedido: 1, sc_cod_mater: 1, material: "X", projeto: "1.100", conta: 1, qtd: 1, valor: 150, cadastro,
  });
  it("avisa so quando a SC e de mais de 31 dias depois", () => {
    expect(avisoDataSc(sc(20260401), n)).toBeNull();
    expect(avisoDataSc(sc(20260520), n)).toBeNull();
    expect(avisoDataSc(sc(20260601), n)).toBe("SC criada 41 dias depois da nota");
    expect(avisoDataSc(sc(20261130), n)).toBe("SC criada 7 meses depois da nota");
  });
});

describe("retencoes na conferencia", () => {
  const n = nota({ emitido_em: "2026-11-20", valor: 22650, valor_liquido: 21257.02 });
  const e: EntradaNfse = {
    chave: n.chave, status: "pendente", dados: null, nome_fiscal: null, aprovado_em: null, plano: null, nr_ad: null,
    gravado_em: null, mensagem: null, motivo_descarte: null,
    sugestao: { projeto: "2.200", conta: 3051001009, descricao: "X", pedidos_abertos: [],
      retencoes: [{ grupo: 11, codigo: 1708, descricao: "IRRF", base: "22650.00", valor: "339.75", dia: 20 }], liquido: "21257.02" },
  };
  it("exige marcar que conferiu", () => {
    const f = formularioInicial(n, e, "2026-12-01");
    expect(validarFormularioNfse(f, n, e, "2026-12-01")).toEqual(["Confira as retenções e marque que conferiu."]);
    expect(validarFormularioNfse({ ...f, retencoes_conferidas: true }, n, e, "2026-12-01")).toEqual([]);
  });
  it("vencimento do imposto: mes seguinte, sexta se cair no fim de semana", () => {
    expect(vencimentoRetencao("2026-11-11", 20)).toBe("2026-12-18");
    expect(vencimentoRetencao("2026-12-03", 20)).toBe("2027-01-20");
    expect(vencimentoRetencao("2026-07-10", 15)).toBe("2026-08-14");
  });
});

describe("tipo padrao quando ha pedido", () => {
  const n = nota({ emitido_em: "2026-11-24", valor: 22650 });
  const sc = (p: Partial<ScAberta>): ScAberta => ({
    sc_nr_solico: 22785, pcd_nr_pedido: 5755, sc_cod_mater: 133, material: "Servico de engenharia", projeto: "2098.490",
    conta: 3010307003, qtd: 1, valor: 30200, saldo: 30200, prazo_dias: 15, cnd_parcelas: 1, cadastro: 20260902, ...p,
  });
  const ent = (scs: ScAberta[]): EntradaNfse => ({
    chave: n.chave, status: "pendente", dados: null, nome_fiscal: null, aprovado_em: null, plano: null, nr_ad: null,
    gravado_em: null, mensagem: null, motivo_descarte: null,
    sugestao: { projeto: "2098.490", conta: 3010307003, descricao: "X", pedidos_abertos: [5755], scs_abertas: scs },
  });
  it("uma SC com saldo maior que a nota: pelo pedido, ja marcada (medicao parcial)", () => {
    expect(formularioInicial(n, ent([sc({})]), "2026-12-01")).toMatchObject({ tipo: 1, nr_solico: 22785, projeto: "2098.490" });
  });
  it("varias SCs utilizaveis: pelo pedido, o fiscal escolhe a SC", () => {
    const f = formularioInicial(n, ent([sc({}), sc({ sc_nr_solico: 22786 })]), "2026-12-01");
    expect([f.tipo, f.nr_solico]).toEqual([1, null]);
    expect(validarFormularioNfse(f, n, ent([sc({}), sc({ sc_nr_solico: 22786 })]), "2026-12-01")).toContain("Escolha a SC do pedido.");
  });
  it("nenhuma SC comporta a nota: despesa (com a confirmacao do pedido aberto)", () => {
    expect(formularioInicial(n, ent([sc({ saldo: 1000 })]), "2026-12-01").tipo).toBe(2);
  });
});

describe("previsao na despesa", () => {
  const n = nota({ emitido_em: "2026-11-28", valor: 7489.6 });
  const parc = { docto: 2280, parcela: 13, vencimento: 20261210, saldo: "327.48", valor_parcela: "5842.44", projeto: "9.100", conta: 3051202019, parcelas: 13 };
  const e: EntradaNfse = {
    chave: n.chave, status: "pendente", dados: null, nome_fiscal: null, aprovado_em: null, plano: null, nr_ad: null,
    gravado_em: null, mensagem: null, motivo_descarte: null,
    sugestao: { projeto: "9.100", conta: 3051202019, descricao: "CONTABILIDADE", pedidos_abertos: [], previsoes: [parc],
      previsao_sugerida: { docto: 2280, parcela: 13 } },
  };
  it("a primeira parcela vem marcada e a aprovacao passa", () => {
    const f = formularioInicial(n, e, "2026-12-01");
    expect(f.previsao).toEqual({ docto: 2280, parcela: 13 });
    expect(validarFormularioNfse(f, n, e, "2026-12-01")).toEqual([]);
  });
  it("sem parcela e sem marcar 'nao paga': nao aprova", () => {
    const f = { ...formularioInicial(n, e, "2026-12-01"), previsao: null };
    expect(validarFormularioNfse(f, n, e, "2026-12-01")[0]).toMatch(/parcela da previsão/);
    expect(validarFormularioNfse({ ...f, sem_previsao: true }, n, e, "2026-12-01")).toEqual([]);
  });
  it("baixa so o valor da nota", () => {
    expect(baixaPrevisao(parc, 7489.6)).toEqual({ baixa: 327.48, resta: 0, desativa: true });
    expect(baixaPrevisao({ ...parc, saldo: "30000.00" }, 1)).toEqual({ baixa: 1, resta: 29999, desativa: false });
  });
});

describe("nota com varias SCs (Technorall, pedido 6518)", () => {
  const n = { chave: "k", numero: "7", emitido_em: "2026-12-01", valor: 17276.03 } as NfseRecebida;
  const sc = (sc_nr_solico: number, saldo: number, mais: Partial<ScAberta> = {}) => ({
    sc_nr_solico, pcd_nr_pedido: 6518, sc_cod_mater: 1, material: "Serviços de montagem", projeto: "2095.470", conta: 3051002006,
    qtd: 1, valor: saldo, saldo, cnd_descricao: "7 DDF", prazo_dias: 7, cnd_parcelas: 1, ...mais,
  }) as ScAberta;
  const scs = [sc(25587, 1496.25), sc(25588, 330.75), sc(25589, 850.5), sc(25590, 3071.25), sc(25591, 11527.28)];
  const e = (lista: ScAberta[], mais = {}) =>
    ({ chave: "k", status: "pendente", dados: null, sugestao: { scs_abertas: lista, pedidos_abertos: [6518], serie: "NFS", ...mais } }) as unknown as EntradaNfse;

  it("marca todas quando as SCs do pedido somam a nota", () => {
    const f = formularioInicial(n, e(scs), "2026-12-04");
    expect(f).toMatchObject({ tipo: 1, nr_solico: 25587, nr_solicos: [25587, 25588, 25589, 25590, 25591], vencimento: "2026-12-08" });
    expect(validarFormularioNfse(f, n, e(scs), "2026-12-04")).toEqual([]);
  });
  it("avisa quanto falta, e recusa retencao e condicoes diferentes", () => {
    const f = aplicarScs(formularioInicial(n, e(scs), "2026-12-04"), scs.slice(1), n);
    expect(validarFormularioNfse(f, n, e(scs), "2026-12-04")[0]).toContain("faltam");
    const todas = aplicarScs(f, scs, n);
    expect(validarFormularioNfse({ ...todas, retencoes_conferidas: true }, n, e(scs, { retencoes: [{}] }), "2026-12-04")[0]).toContain("retenção");
    const mistas = [...scs.slice(0, 4), sc(25591, 11527.28, { cnd_descricao: "15 DIAS" })];
    expect(validarFormularioNfse(todas, n, e(mistas), "2026-12-04")[0]).toContain("condições");
  });
  it("clique: SC que cobre a nota substitui; as menores somam", () => {
    const grande = sc(1, 20000);
    expect(alternarSc([scs[0]], scs[1], n).map((x) => x.sc_nr_solico)).toEqual([25587, 25588]);
    expect(alternarSc([scs[0], scs[1]], scs[0], n)).toEqual([scs[1]]);
    expect(alternarSc([scs[0], scs[1]], grande, n)).toEqual([grande]);
    expect(alternarSc([grande], scs[0], n)).toEqual([scs[0]]);
  });
});

describe("avisoNenhumaScUsavel", () => {
  const sc = (p: Partial<ScAberta>): ScAberta => ({
    sc_nr_solico: 24793, pcd_nr_pedido: 6286, sc_cod_mater: 11356, material: "ADESIVO TUBULACAO", projeto: "2231.250",
    conta: 1010645005, qtd: 1, valor: 9.5, cnd_descricao: "28 DIAS", prazo_dias: 28, cnd_parcelas: 1, ...p,
  });
  it("avisa quando nenhuma SC pode ser marcada e cala quando alguma pode", () => {
    expect(avisoNenhumaScUsavel([])).toBeNull();
    expect(avisoNenhumaScUsavel([sc({ qtd: 19 }), sc({ qtd: 38 })])).toMatch(/Nenhuma SC.*quantidade diferente de 1.*à mão/);
    expect(avisoNenhumaScUsavel([sc({ qtd: 19 }), sc({})])).toBeNull();
    expect(avisoNenhumaScUsavel([sc({ cnd_parcelas: 3 })])).toBeNull();
  });
});

describe("pagamento em varias parcelas ou livre de debito (p45)", () => {
  const n = nota({ emitido_em: "2026-11-20", valor: 920 });
  const ret = [{ grupo: 11, codigo: 1708, descricao: "IRRF", base: "920.00", valor: "56.58", dia: 20 }];
  const e = (s: Partial<NonNullable<EntradaNfse["sugestao"]>> = {}): EntradaNfse => ({
    chave: n.chave, status: "pendente", dados: null, nome_fiscal: null, aprovado_em: null, plano: null, nr_ad: null,
    gravado_em: null, mensagem: null, motivo_descarte: null,
    sugestao: { projeto: "9.100", conta: 3051002018, descricao: "X", pedidos_abertos: [], ...s },
  });
  const hoje = "2026-12-07";
  const base = (en: EntradaNfse) => ({ ...formularioInicial(n, en, hoje), retencoes_conferidas: true });

  it("divide como o ERP: centavos truncados, a ultima fica com a diferenca", () => {
    expect(dividirLiquido(737.66, 3)).toEqual(["245.88", "245.88", "245.90"]);
    expect(dividirLiquido(1000, 2, [30, 70])).toEqual(["300.00", "700.00"]);
    expect(dividirLiquido(100, 2, [30, 60])).toEqual(["50.00", "50.00"]);   // % que nao somam 100: iguais
  });
  it("liquido = nota - retencoes", () => {
    expect(liquidoNfse(n, e({ retencoes: ret }))).toBe(863.42);
    expect(liquidoNfse(n, e())).toBe(920);
  });
  it("vencimentos pelos dias da condicao, nunca antes da entrada", () => {
    expect(parcelasSugeridas(3, 300, "2026-12-07", { base: "2026-11-20", dias: [0, 30, 60] })).toEqual([
      { vencimento: "2026-12-07", valor: "100.00" }, { vencimento: "2026-12-20", valor: "100.00" }, { vencimento: "2027-01-19", valor: "100.00" },
    ]);
    expect(parcelasSugeridas(2, 10, "2026-12-07", { base: "2026-12-10" }).map((p) => p.vencimento)).toEqual(["2026-12-10", "2027-01-09"]);
  });
  it("parcelas precisam somar o liquido, em ordem e a partir da entrada", () => {
    const en = e({ retencoes: ret });
    const f = base(en);
    const ok = { ...f, pagamento: { modo: "parcelas" as const, motivo: "", parcelas: [{ vencimento: "2026-12-20", valor: "431.71" }, { vencimento: "2027-01-20", valor: "431,71" }] } };
    expect(validarFormularioNfse(ok, n, en, hoje)).toEqual([]);
    const bruto = { ...ok, pagamento: { ...ok.pagamento, parcelas: [{ vencimento: "2026-12-20", valor: "460" }, { vencimento: "2027-01-20", valor: "460" }] } };
    const errosBruto = validarFormularioNfse(bruto, n, en, hoje);
    expect(errosBruto).toHaveLength(1);
    expect(errosBruto[0]).toMatch(/somar o líquido de R\$\s863,42 \(sobram R\$\s56,58\)/);
    const fora = { ...ok, pagamento: { ...ok.pagamento, parcelas: [ok.pagamento.parcelas[1], ok.pagamento.parcelas[0]] } };
    expect(validarFormularioNfse(fora, n, en, hoje)).toEqual(["Parcela 2 vence antes da parcela 1."]);
    const uma = { ...ok, pagamento: { ...ok.pagamento, parcelas: [{ vencimento: "2026-12-20", valor: "863.42" }] } };
    expect(validarFormularioNfse(uma, n, en, hoje)).toEqual(["Informe de 2 a 12 parcelas."]);
    expect(dadosParaEnvio(ok)).toMatchObject({ vencimento: "2026-12-20",
      pagamento: { modo: "parcelas", parcelas: [{ vencimento: "2026-12-20", valor: 431.71 }, { vencimento: "2027-01-20", valor: 431.71 }] } });
  });
  it("livre de debito: motivo, sem retencao e sem previsao", () => {
    const f = base(e());
    const livre = { ...f, pagamento: { modo: "livre" as const, parcelas: [], motivo: "paga na fatura do cartão de outubro" } };
    expect(validarFormularioNfse(livre, n, e(), hoje)).toEqual([]);
    expect(dadosParaEnvio(livre)).toMatchObject({ vencimento: hoje, pagamento: { modo: "livre", motivo: "paga na fatura do cartão de outubro" } });
    expect(validarFormularioNfse({ ...livre, pagamento: { ...livre.pagamento, motivo: " " } }, n, e(), hoje)[0]).toMatch(/informe o motivo/);
    expect(validarFormularioNfse({ ...livre, retencoes_conferidas: true }, n, e({ retencoes: ret }), hoje)).toEqual(["Livre de débito com retenção: lance à mão."]);
    const prev = { docto: 2280, parcela: 13, vencimento: 20261210, saldo: "920", valor_parcela: "920", projeto: "9.100", conta: 3051202019, parcelas: 13 };
    const ep = e({ previsoes: [prev], previsao_sugerida: { docto: 2280, parcela: 13 } });
    expect(validarFormularioNfse({ ...livre, previsao: { docto: 2280, parcela: 13 } }, n, ep, hoje)).toEqual(["Livre de débito não baixa previsão: marque que a nota não paga previsão."]);
  });
  it("SC de pedido em 3 parcelas: ja vem com as parcelas da condicao; em uma parcela nao aprova", () => {
    const sc: ScAberta = { sc_nr_solico: 1, pcd_nr_pedido: 9, sc_cod_mater: 1, material: "SERVICO", projeto: "2098.490", conta: 3010307003,
      qtd: 1, valor: 920, cnd_descricao: "30/60/90", prazo_dias: 30, cnd_parcelas: 3, cnd_dias: [30, 60, 90], cnd_pcts: [33.33, 33.33, 33.34] };
    const en = e({ scs_abertas: [sc], sc_sugerida: 1, pedidos_abertos: [9] });
    const f = formularioInicial(n, en, hoje);
    expect(f.pagamento.modo).toBe("parcelas");
    expect(f.pagamento.parcelas).toEqual([
      { vencimento: "2026-12-20", valor: "306.63" }, { vencimento: "2027-01-19", valor: "306.63" }, { vencimento: "2027-02-18", valor: "306.74" },
    ]);
    expect(validarFormularioNfse(f, n, en, hoje)).toEqual([]);
    expect(validarFormularioNfse({ ...f, pagamento: { modo: "unica", parcelas: [], motivo: "" } }, n, en, hoje))
      .toEqual(["O pedido paga em 3 parcelas (30/60/90): informe as parcelas."]);
  });
  it("valor digitado e pagamento salvo", () => {
    expect([lerValor("1.234,56"), lerValor("1234.5"), lerValor("12,345"), lerValor("")]).toEqual([1234.56, 1234.5, NaN, NaN]);
    expect(pagamentoDosDados({ modo: "parcelas", parcelas: [{ vencimento: "2026-12-20", valor: 431.7 }] }).parcelas).toEqual([{ vencimento: "2026-12-20", valor: "431.70" }]);
    expect(pagamentoDosDados(null).modo).toBe("unica");
  });
});
