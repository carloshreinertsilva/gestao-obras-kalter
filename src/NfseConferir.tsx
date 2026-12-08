// "Conferir e lançar" uma NFS-e do portal nacional no ERP (p30 nfse_entradas; robo lancar_nfse_erp.py, 01/12/2026).
// O fiscal confere a sugestao (ultima entrada do fornecedor), informa data de entrada, vencimento, projeto, conta e
// descricao e aprova; o robo revalida no ERP e lanca a AD. Pagamento em 1 parcela, varias parcelas ou livre de debito (p45).
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Modal } from "./Modal";
import { supabase } from "./supabase";
import { useAviso } from "./aviso";
import { mensagemErro } from "./erros";
import { formatarDataSegura, formatarMoeda } from "./utils";
import { CampoBusca } from "./CampoBusca";
import {
  alternarSc, avisoNenhumaScUsavel, aplicarSc, aplicarScs, avisoDataSc, baixaPrevisao, dadosParaEnvio, dataErp, formularioInicial, lerValor, liquidoNfse, medicaoSc,
  motivoScForaDoConjunto, motivoScIndisponivel, parcelasSugeridas, saldoSc, somaScs, scsQueSomamNota, vencimentoRetencao, validarFormularioNfse,
  MAX_PARCELAS_NFSE, PAGAMENTO_UNICA, type DadosEntradaNfse, type EntradaNfse, type ModoPagamentoNfse, type NfseRecebida, type OpcaoBusca,
  type ParcelaPagamentoNfse,
} from "./calculoNfsePortal";

const hojeLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const campo = "border rounded-lg px-2 py-1.5 w-full bg-white";

// Plano de contas analitico e projetos abertos do ERP (p31, espelhados pelo robo). Carrega uma vez por sessao.
let cacheListas: Promise<{ contas: OpcaoBusca[]; projetos: OpcaoBusca[] }> | null = null;

async function lerTudo<T>(tabela: string, colunas: string, ordem: string): Promise<T[]> {
  const todas: T[] = [];
  for (let inicio = 0; ; inicio += 1000) {
    const { data, error } = await supabase.from(tabela as never).select(colunas).order(ordem).range(inicio, inicio + 999);
    if (error) throw error;
    todas.push(...((data || []) as unknown as T[]));
    if (!data || data.length < 1000) return todas;
  }
}

function carregarListas() {
  if (!cacheListas) {
    cacheListas = Promise.all([
      lerTudo<{ conta: number; reduzida: number | null; descricao: string }>("erp_contas_contabeis", "conta, reduzida, descricao", "conta"),
      lerTudo<{ codigo: string; descricao: string; cc: number; nome_cc: string | null }>("erp_projetos", "codigo, descricao, cc, nome_cc", "codigo"),
    ]).then(([contas, projetos]) => ({
      contas: contas.map((c) => ({
        valor: String(c.conta),
        rotulo: c.descricao,
        detalhe: c.reduzida ? `reduzida ${c.reduzida}` : undefined,
      })),
      projetos: projetos.map((p) => ({ valor: p.codigo, rotulo: p.descricao, detalhe: `CC ${p.cc}${p.nome_cc ? ` · ${p.nome_cc}` : ""}` })),
    }));
    cacheListas.catch(() => {
      cacheListas = null;
    });
  }
  return cacheListas;
}

export function ModalConferirNfse({
  nota,
  entrada,
  onFechar,
  onAprovada,
}: {
  nota: NfseRecebida;
  entrada: EntradaNfse;
  onFechar: () => void;
  onAprovada: () => void;
}) {
  const aviso = useAviso();
  const hoje = hojeLocal();
  const inicial = useMemo(() => formularioInicial(nota, entrada, hoje), [nota, entrada, hoje]);
  const [f, setF] = useState<DadosEntradaNfse>(inicial);
  const [enviando, setEnviando] = useState(false);
  const [tentou, setTentou] = useState(false);
  const erros = validarFormularioNfse(f, nota, entrada, hoje);
  const s = entrada.sugestao || {};
  const pedidos = s.pedidos_abertos || [];
  const scs = s.scs_abertas || [];
  const liquido = liquidoNfse(nota, entrada);
  const escolherTipo = (tipo: 1 | 2) =>
    setF((x) => {
      if (tipo === x.tipo) return x;
      if (tipo === 2) {
        const base = formularioInicial(nota, { ...entrada, sugestao: { ...s, sc_sugerida: null }, dados: null }, hoje);
        return { ...base, data_entrada: x.data_entrada, serie: x.serie, tipo: 2, nr_solico: null, nr_solicos: [] };
      }
      const sc = scs.find((c) => c.sc_nr_solico === (x.nr_solico ?? s.sc_sugerida)) || scs.find((c) => !motivoScIndisponivel(c, nota));
      return sc && !motivoScIndisponivel(sc, nota)
        ? aplicarSc({ ...x, tipo: 1 }, sc, nota, liquido)
        : aplicarScs({ ...x, tipo: 1 }, scsQueSomamNota(scs, nota), nota, liquido);
    });
  const marcadas = scs.filter((c) => f.nr_solicos.includes(c.sc_nr_solico));
  const varias = f.tipo === 1 && marcadas.length > 1;
  const alterou = JSON.stringify(f) !== JSON.stringify(inicial);
  const set = <K extends keyof DadosEntradaNfse>(k: K, v: DadosEntradaNfse[K]) => setF((x) => ({ ...x, [k]: v }));
  const scPagamento = f.tipo === 1 ? scs.find((c) => c.sc_nr_solico === f.nr_solico) : undefined;
  const parcelasPedido = Number(scPagamento?.cnd_parcelas || 1);
  /** Sugestao de n parcelas: as da condicao do pedido (se tem n parcelas) ou iguais a cada 30 dias a partir do vencimento. */
  const sugerir = (x: DadosEntradaNfse, n: number): ParcelaPagamentoNfse[] =>
    scPagamento && Number(scPagamento.cnd_parcelas) === n
      ? parcelasSugeridas(n, liquido, x.data_entrada, { base: nota.emitido_em, dias: scPagamento.cnd_dias, pcts: scPagamento.cnd_pcts })
      : parcelasSugeridas(n, liquido, x.data_entrada, { base: x.vencimento || x.data_entrada });
  const escolherModo = (modo: ModoPagamentoNfse) =>
    setF((x) => {
      if (x.pagamento.modo === modo) return x;
      if (modo === "unica") return { ...x, pagamento: PAGAMENTO_UNICA };
      if (modo === "livre") return { ...x, pagamento: { modo, parcelas: [], motivo: x.pagamento.motivo } };
      return { ...x, pagamento: { modo, motivo: "", parcelas: sugerir(x, Math.max(2, parcelasPedido)) } };
    });
  const mudarQtdParcelas = (n: number) =>
    setF((x) => ({ ...x, pagamento: { ...x.pagamento, parcelas: sugerir(x, Math.min(MAX_PARCELAS_NFSE, Math.max(2, n))) } }));
  const mudarParcela = (i: number, campo: keyof ParcelaPagamentoNfse, v: string) =>
    setF((x) => ({ ...x, pagamento: { ...x.pagamento, parcelas: x.pagamento.parcelas.map((q, k) => (k === i ? { ...q, [campo]: v } : q)) } }));
  const somaParcelas = f.pagamento.parcelas.reduce((t, q) => t + (lerValor(q.valor) > 0 ? Math.round(lerValor(q.valor) * 100) : 0), 0) / 100;
  const cc = /^\d+\./.test(f.projeto) ? f.projeto.split(".")[0] : "";
  const [listas, setListas] = useState<{ contas: OpcaoBusca[]; projetos: OpcaoBusca[] } | null>(null);
  const [semListas, setSemListas] = useState(false);
  useEffect(() => {
    let vivo = true;
    carregarListas()
      .then((l) => vivo && (l.contas.length && l.projetos.length ? setListas(l) : setSemListas(true)))
      .catch(() => vivo && setSemListas(true));
    return () => {
      vivo = false;
    };
  }, []);

  async function aprovar() {
    setTentou(true);
    if (erros.length) return;
    setEnviando(true);
    const { error } = await supabase.rpc("nfse_aprovar" as never, {
      p_chave: nota.chave,
      p_dados: { ...dadosParaEnvio(f), nr_documento: s.nr_documento ?? undefined },
    } as never);
    setEnviando(false);
    if (error) {
      aviso.erro(mensagemErro(error));
      return;
    }
    aviso.sucesso("Aprovada. O robô confere no ERP em até 5 minutos.");
    onAprovada();
  }

  return (
    <Modal
      titulo={`Conferir e lançar NFS-e ${nota.numero}`}
      subtitulo={`${nota.prestador_nome || ""} · emitida em ${formatarDataSegura(nota.emitido_em)} · ${formatarMoeda(Number(nota.valor))}`}
      onFechar={onFechar}
      sujo={alterou}
      largura="2xl"
      rodape={
        <>
          <button type="button" onClick={onFechar} className="px-4 py-2 rounded-lg border bg-white">
            Cancelar
          </button>
          <button
            type="button"
            onClick={aprovar}
            disabled={enviando}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-semibold disabled:opacity-50"
          >
            {enviando ? "Enviando…" : "Aprovar para lançar"}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="bg-slate-50 rounded-lg p-3 space-y-1">
          <p className="text-xs text-slate-500 uppercase font-bold">Serviço na nota</p>
          <p>{nota.servico || "—"}</p>
          <p className="text-xs text-slate-500">
            {nota.municipio || ""} · líquido na nota {formatarMoeda(Number(nota.valor_liquido ?? nota.valor))}
            {(s.retencoes || []).length ? "" : " · sem retenção"}
          </p>
        </div>

        {entrada.status === "erro" && entrada.mensagem && (
          <div className="flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <p>
              <span className="font-semibold">O robô recusou: </span>
              {entrada.mensagem}
            </p>
          </div>
        )}

        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-600">Como lançar</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" role="radiogroup" aria-label="Como lançar">
            {([
              [1, "Pelo pedido de compra", !scs.length ? "Fornecedor sem SC aberta" : avisoNenhumaScUsavel(scs) ? `${scs.length} SC(s) aberta(s), nenhuma entra pelo app` : `${scs.length} SC(s) aberta(s) deste fornecedor`, !scs.length],
              [2, "Despesa sem pedido", "AD de despesa, com projeto, conta e descrição", false],
            ] as [1 | 2, string, string, boolean][]).map(([tipo, titulo, texto, desabilitado]) => (
              <button
                key={tipo}
                type="button"
                role="radio"
                aria-checked={f.tipo === tipo}
                disabled={desabilitado}
                onClick={() => escolherTipo(tipo)}
                className={`rounded-lg border px-3 py-2 text-left transition disabled:opacity-50 disabled:cursor-not-allowed ${
                  f.tipo === tipo ? "border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500" : "border-slate-300 bg-white hover:bg-slate-50"
                }`}
              >
                <span className="block font-semibold text-slate-800">{titulo}</span>
                <span className="block text-xs text-slate-500">{texto}</span>
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-500">
            {f.tipo === 1
              ? "Baixa a SC no pedido (o pedido sai do fluxo de caixa). Conta e projeto vêm da SC. Se a nota cobre várias SCs, marque todas."
              : s.fonte
                ? `Sugestão: ${s.fonte}.`
                : "Fornecedor sem entrada anterior: preencha tudo."}
          </p>
        </div>

        {f.tipo === 1 && avisoNenhumaScUsavel(scs) && (
          <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {avisoNenhumaScUsavel(scs)}
          </div>
        )}

        {f.tipo === 1 && (
          <div className="rounded-lg border overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="w-8 px-3 py-2" />
                  <th className="px-3 py-2">SC / pedido</th>
                  <th className="px-3 py-2">Serviço</th>
                  <th className="px-3 py-2 text-right">Saldo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {scs.map((sc) => {
                  const motivo = motivoScForaDoConjunto(sc);
                  const sozinha = !motivoScIndisponivel(sc, nota);
                  const avisoData = motivo ? null : avisoDataSc(sc, nota);
                  const marcada = f.nr_solicos.includes(sc.sc_nr_solico);
                  const alternar = () =>
                    setF((x) => aplicarScs(x, alternarSc(scs.filter((c) => x.nr_solicos.includes(c.sc_nr_solico)), sc, nota), nota, liquido));
                  return (
                    <tr
                      key={sc.sc_nr_solico}
                      className={`align-middle ${motivo ? "text-slate-400" : "cursor-pointer hover:bg-slate-50"} ${marcada ? "bg-indigo-50" : ""}`}
                      onClick={() => !motivo && alternar()}
                    >
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          aria-label={`SC ${sc.sc_nr_solico}`}
                          checked={marcada}
                          disabled={Boolean(motivo)}
                          onClick={(e) => e.stopPropagation()}
                          onChange={alternar}
                        />
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap tabular-nums">
                        <p className="font-medium text-slate-800">SC {sc.sc_nr_solico}</p>
                        <p className="text-xs text-slate-500">pedido {sc.pcd_nr_pedido}</p>
                        {dataErp(sc.cadastro) && <p className="text-xs text-slate-500">de {formatarDataSegura(dataErp(sc.cadastro))}</p>}
                      </td>
                      <td className="px-3 py-2">
                        <p className={motivo ? "" : "text-slate-800"}>{sc.material}</p>
                        <p className="text-xs text-slate-500">
                          projeto {sc.projeto}
                          {sc.cnd_descricao ? ` · ${sc.cnd_descricao}` : ""}
                          {motivo ? ` · ${motivo}` : ""}
                        </p>
                        {avisoData && <p className="text-xs font-medium text-amber-700">{avisoData}: confira se é desta nota</p>}
                        {!motivo && marcada && sozinha && medicaoSc(sc, nota).parcial && (
                          <p className="text-xs font-medium text-indigo-700">
                            Medição parcial: esta nota baixa {formatarMoeda(Number(nota.valor))}; ficam {formatarMoeda(medicaoSc(sc, nota).restante)} em
                            aberto na SC
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                        <p className="font-medium">{formatarMoeda(saldoSc(sc))}</p>
                        {saldoSc(sc) < Number(sc.valor) - 0.01 && (
                          <p className="text-xs text-slate-500">de {formatarMoeda(Number(sc.valor))}</p>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              {marcadas.length > 0 && !(marcadas.length === 1 && !motivoScIndisponivel(marcadas[0], nota)) && (
                <tfoot className="border-t bg-slate-50 text-xs text-slate-600">
                  <tr>
                    <td colSpan={3} className="px-3 py-2">
                      {marcadas.length} SC(s) marcada(s) · nota de {formatarMoeda(Number(nota.valor))}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold whitespace-nowrap tabular-nums">{formatarMoeda(somaScs(marcadas))}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-xs font-semibold text-slate-600">Data de entrada</span>
            <input type="date" className={campo} value={f.data_entrada} min={nota.emitido_em} max={hoje}
              onChange={(e) => set("data_entrada", e.target.value)} />
          </label>
          {f.pagamento.modo === "unica" ? (
            <label className="space-y-1">
              <span className="text-xs font-semibold text-slate-600">Vencimento</span>
              <input type="date" className={campo} value={f.vencimento} min={f.data_entrada}
                onChange={(e) => set("vencimento", e.target.value)} />
            </label>
          ) : (
            <div className="space-y-1">
              <span className="text-xs font-semibold text-slate-600">Vencimento</span>
              <p className="py-1.5 text-slate-500">{f.pagamento.modo === "livre" ? "Sem título a pagar" : "Nas parcelas, abaixo"}</p>
            </div>
          )}
          {varias && (
            <p className="sm:col-span-2 text-xs text-slate-500">Cada SC entra no próprio projeto e na própria conta contábil.</p>
          )}
          <div className={`space-y-1 sm:col-span-2 ${varias ? "hidden" : ""}`}>
            <span className="text-xs font-semibold text-slate-600">Projeto (CC.família)</span>
            {semListas ? (
              <input className={campo} value={f.projeto} placeholder="ex.: 1.100" inputMode="decimal" aria-label="Projeto"
                onChange={(e) => set("projeto", e.target.value.trim())} />
            ) : (
              <CampoBusca rotuloAria="Projeto" opcoes={listas?.projetos || []} carregando={!listas} valor={f.projeto}
                onEscolher={(v) => set("projeto", v)} placeholder="Digite o código, a família ou o nome da obra (ex.: 2098 montagem)" />
            )}
            <span className="text-xs text-slate-500">{cc ? `Centro de custo ${cc}` : "O centro de custo é o número antes do ponto."}</span>
          </div>
          <div className={`space-y-1 sm:col-span-2 ${varias ? "hidden" : ""}`}>
            <span className="text-xs font-semibold text-slate-600">Conta contábil</span>
            {semListas ? (
              <input className={campo} value={f.conta} placeholder="ex.: 3051002018" inputMode="numeric" aria-label="Conta contábil"
                onChange={(e) => set("conta", e.target.value.replace(/\D/g, ""))} />
            ) : (
              <CampoBusca rotuloAria="Conta contábil" opcoes={listas?.contas || []} carregando={!listas} valor={f.conta}
                onEscolher={(v) => set("conta", v)} placeholder="Digite parte da descrição ou do número (ex.: MED)" />
            )}
          </div>
          {f.tipo === 2 && (
            <label className="space-y-1 sm:col-span-2">
              <span className="text-xs font-semibold text-slate-600">Descrição no ERP ({f.descricao.length}/96)</span>
              <textarea className={campo} rows={2} maxLength={96} value={f.descricao}
                onChange={(e) => set("descricao", e.target.value.toUpperCase())} />
            </label>
          )}
          <label className="space-y-1">
            <span className="text-xs font-semibold text-slate-600">Série</span>
            <input className={campo} value={f.serie} maxLength={3}
              onChange={(e) => set("serie", e.target.value.toUpperCase())} />
          </label>
          <div className="space-y-1">
            <span className="text-xs font-semibold text-slate-600">Número no ERP</span>
            <p className="py-1.5">{s.nr_documento ?? nota.numero}</p>
          </div>
        </div>

        {f.tipo === 2 && (s.previsoes || []).length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-600">Previsão de pagamento (despesa recorrente)</p>
            <div className="rounded-lg border overflow-hidden" role="radiogroup" aria-label="Previsão de pagamento">
              <table className="w-full text-sm">
                <tbody className="divide-y divide-slate-100">
                  {(s.previsoes || []).map((p) => {
                    const marcada = !f.sem_previsao && f.previsao?.docto === p.docto && f.previsao?.parcela === p.parcela;
                    const b = baixaPrevisao(p, Number(nota.valor));
                    return (
                      <tr key={`${p.docto}-${p.parcela}`} className={`align-middle cursor-pointer hover:bg-slate-50 ${marcada ? "bg-indigo-50" : ""}`}
                        onClick={() => setF((x) => ({ ...x, previsao: { docto: p.docto, parcela: p.parcela }, sem_previsao: false }))}>
                        <td className="w-8 px-3 py-2">
                          <input type="radio" name="previsao" aria-label={`Previsão ${p.docto} parcela ${p.parcela}`} checked={marcada}
                            onChange={() => setF((x) => ({ ...x, previsao: { docto: p.docto, parcela: p.parcela }, sem_previsao: false }))} />
                        </td>
                        <td className="px-3 py-2">
                          <p className="font-medium text-slate-800 tabular-nums">
                            Previsão {p.docto} · parcela {p.parcela}/{p.parcelas}
                          </p>
                          <p className="text-xs text-slate-500 tabular-nums">
                            vence {formatarDataSegura(dataErp(p.vencimento))} · projeto {p.projeto}
                          </p>
                          {marcada && (
                            <p className="text-xs font-medium text-indigo-700">
                              {b.desativa
                                ? `Esta nota baixa o saldo todo (${formatarMoeda(b.baixa)}) e a parcela é desativada`
                                : `Esta nota baixa ${formatarMoeda(b.baixa)}; ficam ${formatarMoeda(b.resta)} na parcela`}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums font-medium">{formatarMoeda(Number(p.saldo))}</td>
                      </tr>
                    );
                  })}
                  <tr className={`align-middle cursor-pointer hover:bg-slate-50 ${f.sem_previsao ? "bg-indigo-50" : ""}`}
                    onClick={() => setF((x) => ({ ...x, previsao: null, sem_previsao: true }))}>
                    <td className="w-8 px-3 py-2">
                      <input type="radio" name="previsao" aria-label="Esta nota não paga previsão" checked={f.sem_previsao}
                        onChange={() => setF((x) => ({ ...x, previsao: null, sem_previsao: true }))} />
                    </td>
                    <td className="px-3 py-2 text-slate-700" colSpan={2}>Esta nota não paga nenhuma dessas previsões</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {f.tipo === 2 && pedidos.length > 0 && (
          <label className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
            <input type="checkbox" checked={f.sem_pedido} onChange={(e) => set("sem_pedido", e.target.checked)} className="mt-0.5" />
            <span>
              O fornecedor tem pedido de compra aberto ({pedidos.join(", ")}). Confirmo que esta nota <b>não é</b> de nenhum
              deles. Se for, escolha "Pelo pedido de compra" (ou lance à mão se for medição parcial), para o pedido baixar.
            </span>
          </label>
        )}

        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-600">Pagamento</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="Pagamento">
            {([
              ["unica", "Uma parcela", parcelasPedido > 1 ? `O pedido paga em ${parcelasPedido} parcelas` : "Um título no vencimento acima"],
              ["parcelas", "Várias parcelas", `Divide o líquido de ${formatarMoeda(liquido)}`],
              ["livre", "Livre de débito", "Nota já paga (ex.: fatura do cartão): não gera contas a pagar"],
            ] as [ModoPagamentoNfse, string, string][]).map(([modo, titulo, texto]) => (
              <button
                key={modo}
                type="button"
                role="radio"
                aria-checked={f.pagamento.modo === modo}
                onClick={() => escolherModo(modo)}
                className={`rounded-lg border px-3 py-2 text-left transition ${
                  f.pagamento.modo === modo ? "border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500" : "border-slate-300 bg-white hover:bg-slate-50"
                }`}
              >
                <span className="block font-semibold text-slate-800">{titulo}</span>
                <span className="block text-xs text-slate-500">{texto}</span>
              </button>
            ))}
          </div>

          {f.pagamento.modo === "parcelas" && (
            <div className="rounded-lg border p-3 space-y-2">
              <label className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-600">Quantidade de parcelas</span>
                <select className="border rounded-lg px-2 py-1 bg-white" value={f.pagamento.parcelas.length}
                  onChange={(e) => mudarQtdParcelas(Number(e.target.value))}>
                  {Array.from({ length: MAX_PARCELAS_NFSE - 1 }, (_, i) => i + 2).map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
                {scPagamento?.cnd_descricao && parcelasPedido > 1 && (
                  <span className="text-xs text-slate-500">Condição do pedido: {scPagamento.cnd_descricao}</span>
                )}
              </label>
              <table className="w-full text-sm">
                <thead className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="py-1 pr-2 w-10">Nº</th>
                    <th className="py-1 pr-2">Vencimento</th>
                    <th className="py-1 text-right">Valor (R$)</th>
                  </tr>
                </thead>
                <tbody>
                  {f.pagamento.parcelas.map((q, i) => (
                    <tr key={i}>
                      <td className="py-1 pr-2 tabular-nums text-slate-500">{i + 1}</td>
                      <td className="py-1 pr-2">
                        <input type="date" className={campo} value={q.vencimento} min={f.data_entrada} aria-label={`Vencimento da parcela ${i + 1}`}
                          onChange={(e) => mudarParcela(i, "vencimento", e.target.value)} />
                      </td>
                      <td className="py-1">
                        <input className={`${campo} text-right tabular-nums`} inputMode="decimal" value={q.valor} aria-label={`Valor da parcela ${i + 1}`}
                          onChange={(e) => mudarParcela(i, "valor", e.target.value)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="text-xs">
                    <td colSpan={2} className="pt-2 text-slate-600">
                      Soma das parcelas · líquido {formatarMoeda(liquido)}
                      {(s.retencoes || []).length ? " (nota menos retenções)" : ""}
                    </td>
                    <td className={`pt-2 text-right font-semibold tabular-nums ${Math.round(somaParcelas * 100) === Math.round(liquido * 100) ? "text-emerald-700" : "text-red-700"}`}>
                      {formatarMoeda(somaParcelas)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {f.pagamento.modo === "livre" && (
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-600">Motivo (fica registrado na aprovação)</span>
              <input className={campo} maxLength={200} value={f.pagamento.motivo} placeholder="ex.: paga na fatura do cartão de outubro"
                onChange={(e) => setF((x) => ({ ...x, pagamento: { ...x.pagamento, motivo: e.target.value } }))} />
              <span className="text-xs text-slate-500">A AD entra sem parcelas no contas a pagar (condição livre de débito).</span>
            </label>
          )}
        </div>

        {(s.retencoes || []).length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-600">Retenções (o robô lança um título para cada órgão)</p>
            <div className="rounded-lg border overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Tributo</th>
                    <th className="px-3 py-2 text-right">Na nota</th>
                    <th className="px-3 py-2 text-right">Retido</th>
                    <th className="px-3 py-2 text-right">Vencimento</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(s.retencoes || []).map((r) => (
                    <tr key={`${r.grupo}-${r.codigo}`} className="align-middle">
                      <td className="px-3 py-2">
                        <p className="text-slate-800">{r.descricao}</p>
                        <p className="text-xs text-slate-500 tabular-nums">código {r.codigo} · base {formatarMoeda(Number(r.base))}</p>
                        {r.aviso && <p className="text-xs font-medium text-amber-700">{r.aviso}</p>}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums text-slate-500">
                        {r.valor_xml ? formatarMoeda(Number(r.valor_xml)) : "—"}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums font-medium">{formatarMoeda(Number(r.valor))}</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                        {r.dia ? formatarDataSegura(vencimentoRetencao(f.data_entrada, r.dia)) : "—"}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-semibold">
                    <td className="px-3 py-2" colSpan={2}>Líquido a pagar ao fornecedor</td>
                    <td className="px-3 py-2 text-right tabular-nums" colSpan={2}>
                      {formatarMoeda(Number(nota.valor) - (s.retencoes || []).reduce((a, r) => a + Number(r.valor), 0))}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <label className="flex gap-2 rounded-lg border border-slate-200 bg-white p-3">
              <input type="checkbox" checked={f.retencoes_conferidas} onChange={(e) => set("retencoes_conferidas", e.target.checked)} className="mt-0.5" />
              <span>Conferi as retenções. Se algum valor estiver errado, descarte a nota e lance à mão.</span>
            </label>
          </div>
        )}

        {tentou && erros.length > 0 && (
          <ul className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800 list-disc pl-6">
            {erros.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        <p className="text-xs text-slate-500">
          O ERP registra a entrada com o seu login. O robô confere de novo no ERP (projeto aberto, conta analítica, nota não lançada)
          antes de lançar; se algo não bater, a nota volta para você com o motivo.
        </p>
      </div>
    </Modal>
  );
}
