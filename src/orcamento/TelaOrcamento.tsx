import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Loader2, Lock, RefreshCw } from "lucide-react";
import { exportarCsv, formatarMoeda } from "../utils";
import { Modal } from "../Modal";
import { BotaoExportar } from "../modulos_lista";
import {
  classe, dataTexto, desvio, MESES, mensal, mesPadrao, nomeSetor, percentualUsado, resumir, ROTULO_ORIGEM, type Classe,
  type ItemOrc, type Lancamento, type LinhaProjeto, type Totais,
} from "./calculoOrcamento";
import { carregarOrcamento, type CargaOrcamento } from "./dadosOrcamento";
import { COR_CONTRATADO, COR_ORCADO, COR_PREVISAO, COR_REALIZADO } from "./GraficoOrcamento";

const COR_CLASSE: Record<Classe, string> = { pago: COR_REALIZADO, contratado: COR_CONTRATADO, previsao: COR_PREVISAO };

const GraficoOrcamento = lazy(() => import("./GraficoOrcamento"));

// Gestão > Orçamento (fase 3, 18/12/2026): painel oficial do orçamento interno, previsto x realizado.
// Admin vê tudo; gestor vê só os setores liberados em orc_acesso, sem as linhas sensíveis (salários) - o banco filtra.
// Dados: orc_* (p50), gravados pela carga da versão e pelo robô (sync_orcamento, de hora em hora).
// Previsão em aberto NÃO é gasto: é o orçamento guardado no ERP esperando virar pedido. "Usado" e saldo livre contam só
// pago + contratado (pedidos e títulos). Desvio só até o mês corrente, com pago + contratado vencido (decisão de 18/12).

const moeda = (v: number) => formatarMoeda(v);
const moedaCurta = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 0 });

function Indicador({ titulo, valor, nota, destaque }: { titulo: string; valor: string; nota?: string; destaque?: "ruim" | "bom" }) {
  const borda = destaque === "ruim" ? "border-red-300" : "border-slate-200";
  return (
    <div className={`bg-white rounded-xl border ${borda} p-4 flex flex-col gap-1 shadow-sm`}>
      <span className="text-sm text-slate-600">{titulo}</span>
      <span className={`text-xl xl:text-2xl font-bold tabular-nums whitespace-nowrap ${destaque === "ruim" ? "text-red-700" : "text-slate-800"}`}>{valor}</span>
      {nota && <span className="text-xs text-slate-500">{nota}</span>}
    </div>
  );
}

/** Barra do quanto do orçado do ano já foi usado (pago + contratado). */
function BarraUso({ t }: { t: Totais }) {
  const pct = percentualUsado(t);
  if (pct === null) return <span className="text-xs text-slate-400">—</span>;
  const pago = t.orcadoAno > 0 ? Math.min(100, (t.realizadoAno / t.orcadoAno) * 100) : 0;
  const contratado = Math.max(0, Math.min(100 - pago, pct - pago));
  return (
    <div className="flex items-center gap-2 min-w-[110px]" title={`Pago ${pago.toFixed(0)}% + contratado ${(pct - pago).toFixed(0)}% do orçado do ano`}>
      <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden flex">
        <div style={{ width: `${pago}%`, background: COR_REALIZADO }} />
        <div style={{ width: `${contratado}%`, background: COR_CONTRATADO }} />
      </div>
      <span className={`text-xs tabular-nums w-10 text-right ${pct > 100.5 ? "text-red-700 font-semibold" : "text-slate-600"}`}>{pct.toFixed(0)}%</span>
    </div>
  );
}

function Celulas({ t, corte }: { t: Totais; corte: number }) {
  const d = desvio(t, corte);
  return (
    <>
      <td className="px-3 py-2 text-right tabular-nums">{moedaCurta(t.orcadoAno)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{moedaCurta(t.realizadoAno)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{moedaCurta(t.contratado)}</td>
      <td className={`px-3 py-2 text-right tabular-nums hidden md:table-cell ${t.acima > 0.5 ? "text-red-700 font-semibold" : "text-slate-500"}`}>
        {moedaCurta(t.previsao)}
        {t.acima > 0.5 && (
          <span title={`Pago + contratado + previsão passam o orçado em ${moeda(t.acima)}`}>
            <AlertTriangle size={12} className="inline ml-1 -mt-0.5" aria-label="Acima do orçado" />
          </span>
        )}
      </td>
      <td className={`px-3 py-2 text-right tabular-nums font-semibold ${t.saldo < -0.5 ? "text-red-700" : "text-slate-800"}`}>{moedaCurta(t.saldo)}</td>
      <td
        className={`px-3 py-2 text-right tabular-nums hidden md:table-cell ${d !== null && d > 0.5 ? "text-red-700 font-semibold" : "text-slate-500"}`}
        title={d === null ? "O ano ainda não começou" : `Pago + contratado vencido até ${MESES[corte - 1]} menos o orçado até ${MESES[corte - 1]}`}
      >
        {d === null ? "—" : `${d > 0 ? "+" : ""}${moedaCurta(d)}`}
      </td>
      <td className="px-3 py-2 hidden md:table-cell">
        <BarraUso t={t} />
      </td>
    </>
  );
}

function TabelaLancamentos({ linhas }: { linhas: Lancamento[] }) {
  if (!linhas.length) return <p className="text-sm text-slate-500 py-3">Nenhum lançamento.</p>;
  return (
    <div className="overflow-x-auto border rounded-lg">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-slate-600 text-xs">
          <tr>
            <th className="px-2 py-1.5 text-left">Data</th>
            <th className="px-2 py-1.5 text-left">Situação</th>
            <th className="px-2 py-1.5 text-left">Fornecedor / conta</th>
            <th className="px-2 py-1.5 text-left hidden md:table-cell">Documento / histórico</th>
            <th className="px-2 py-1.5 text-right">Valor</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((l, k) => (
            <tr key={k} className="border-t align-top">
              <td className="px-2 py-1.5 whitespace-nowrap tabular-nums">{dataTexto(l.data)}</td>
              <td className="px-2 py-1.5 whitespace-nowrap">
                <span
                  className="inline-block w-2 h-2 rounded-full mr-1.5 align-middle"
                  style={{ background: COR_CLASSE[classe(l)] }}
                  aria-hidden="true"
                />
                {ROTULO_ORIGEM[l.origem] ?? l.origem}
              </td>
              <td className="px-2 py-1.5">
                <div className="text-slate-800">{l.fornecedor_nome || "—"}</div>
                <div className="text-xs text-slate-500">{l.conta_nome}</div>
              </td>
              <td className="px-2 py-1.5 hidden md:table-cell">
                <div className="text-slate-700">{l.documento}</div>
                <div className="text-xs text-slate-500 break-words">{l.historico}</div>
              </td>
              <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">{moeda(l.valor)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function exportarLancamentos(nome: string, linhas: Lancamento[]) {
  exportarCsv(
    nome,
    ["Situação", "Data", "Mês", "Setor", "Projeto", "Conta", "Fornecedor", "Documento", "Histórico", "Valor"],
    linhas.map((l) => [
      ROTULO_ORIGEM[l.origem] ?? l.origem, dataTexto(l.data), MESES[l.mes - 1], nomeSetor(l.cc), l.projeto, l.conta_nome ?? "",
      l.fornecedor_nome ?? "", l.documento ?? "", l.historico ?? "", l.valor.toFixed(2).replace(".", ","),
    ]),
  );
}

function ModalProjeto({ p, itens, lancamentos, onFechar }: { p: LinhaProjeto; itens: ItemOrc[]; lancamentos: Lancamento[]; onFechar: () => void }) {
  const [aba, setAba] = useState<"mensal" | "itens" | "lancamentos">("mensal");
  const meus = useMemo(() => lancamentos.filter((l) => l.projeto === p.projeto).sort((a, b) => a.data - b.data), [lancamentos, p.projeto]);
  const meusItens = useMemo(() => itens.filter((i) => i.projeto === p.projeto), [itens, p.projeto]);
  const grade = useMemo(() => mensal([p.projeto], itens, lancamentos), [p.projeto, itens, lancamentos]);
  const abas: [typeof aba, string][] = [["mensal", "Mês a mês"], ["itens", `Itens do orçado (${meusItens.length})`], ["lancamentos", `Lançamentos (${meus.length})`]];
  return (
    <Modal
      titulo={`${p.projeto} - ${p.nome}`}
      subtitulo={`${nomeSetor(p.cc)} · ${p.tipo} · orçado no ano ${moeda(p.orcadoAno)}`}
      onFechar={onFechar}
      largura="5xl"
      rodape={
        <BotaoExportar rotulo="Exportar lançamentos" disabled={!meus.length} onClick={() => exportarLancamentos(`orcamento_${p.projeto}`, meus)} />
      }
    >
      <div className="flex gap-1 border-b mb-3" role="tablist">
        {abas.map(([id, rotulo]) => (
          <button
            key={id}
            role="tab"
            aria-selected={aba === id}
            onClick={() => setAba(id)}
            className={`px-3 py-2 text-sm -mb-px border-b-2 ${aba === id ? "border-[#2A6377] text-[#2A6377] font-semibold" : "border-transparent text-slate-500 hover:text-slate-700"}`}
          >
            {rotulo}
          </button>
        ))}
      </div>
      {aba === "mensal" && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead className="text-xs text-slate-600 bg-slate-50">
              <tr>
                <th className="px-2 py-1.5 text-left">Mês</th>
                <th className="px-2 py-1.5 text-right">Orçado</th>
                <th className="px-2 py-1.5 text-right">Pago</th>
                <th className="px-2 py-1.5 text-right">Contratado</th>
                <th className="px-2 py-1.5 text-right">Previsão a usar</th>
                <th className="px-2 py-1.5 text-right">Diferença</th>
              </tr>
            </thead>
            <tbody>
              {grade.map((m) => {
                const dif = m.orcado - m.realizado - m.contratado - m.previsao;
                return (
                  <tr key={m.mes} className="border-t">
                    <td className="px-2 py-1.5">{m.rotulo}</td>
                    <td className="px-2 py-1.5 text-right">{moedaCurta(m.orcado)}</td>
                    <td className="px-2 py-1.5 text-right">{moedaCurta(m.realizado)}</td>
                    <td className="px-2 py-1.5 text-right">{moedaCurta(m.contratado)}</td>
                    <td className="px-2 py-1.5 text-right text-slate-500">{moedaCurta(m.previsao)}</td>
                    <td className={`px-2 py-1.5 text-right ${dif < -0.5 ? "text-red-700 font-semibold" : "text-slate-500"}`}>{moedaCurta(dif)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="text-xs text-slate-500 mt-2">Diferença = orçado do mês − pago − contratado − previsão com vencimento no mês. Negativa (vermelha) = o mês vai passar do orçado; positiva = sobra ou ainda não lançado.</p>
        </div>
      )}
      {aba === "itens" && (
        <div className="overflow-x-auto border rounded-lg">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600 text-xs">
              <tr>
                <th className="px-2 py-1.5 text-left">Item</th>
                <th className="px-2 py-1.5 text-left hidden md:table-cell">Conta / fornecedor</th>
                <th className="px-2 py-1.5 text-left hidden md:table-cell">Distribuição</th>
                <th className="px-2 py-1.5 text-right">No ano</th>
              </tr>
            </thead>
            <tbody>
              {meusItens.map((i, k) => (
                <tr key={k} className="border-t align-top">
                  <td className="px-2 py-1.5">{i.item}</td>
                  <td className="px-2 py-1.5 hidden md:table-cell">
                    <div>{i.conta_nome}</div>
                    <div className="text-xs text-slate-500">{i.fornecedor_nome}</div>
                  </td>
                  <td className="px-2 py-1.5 text-xs text-slate-500 hidden md:table-cell">{i.regra}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">{moeda(i.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {aba === "lancamentos" && <TabelaLancamentos linhas={meus} />}
    </Modal>
  );
}

export default function TelaOrcamento({ falhaAoCarregar }: { falhaAoCarregar: (oque: string, error: unknown) => void }) {
  const [ano, setAno] = useState<number | null>(null);
  const [carga, setCarga] = useState<CargaOrcamento | null>(null);
  const [erro, setErro] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [setor, setSetor] = useState<number | null>(null);
  const [ate, setAte] = useState<number | null>(null);
  const [abertos, setAbertos] = useState<Set<number>>(new Set());
  const [projetoAberto, setProjetoAberto] = useState<LinhaProjeto | null>(null);
  const [verFora, setVerFora] = useState(false);
  const avisarFalha = useRef(falhaAoCarregar);
  useEffect(() => {
    avisarFalha.current = falhaAoCarregar;
  }, [falhaAoCarregar]);

  useEffect(() => {
    let vivo = true;
    carregarOrcamento(ano)
      .then((c) => {
        if (!vivo) return;
        setCarga(c);
        const setoresVistos = [...new Set(c.projetos.map((p) => p.cc))];
        if (setoresVistos.length === 1) setAbertos(new Set(setoresVistos));
      })
      .catch((e) => {
        if (!vivo) return;
        setErro(true);
        avisarFalha.current("o orçamento", e);
      });
    return () => {
      vivo = false;
    };
  }, [ano, tentativa]);

  const anoAtual = carga?.versao?.ano ?? new Date().getFullYear() + 1;
  const mesRef = ate ?? mesPadrao(anoAtual);
  const setoresDisponiveis = useMemo(() => [...new Set((carga?.projetos ?? []).map((p) => p.cc))].sort((a, b) => a - b), [carga]);
  const resumo = useMemo(() => (carga ? resumir(carga.projetos, carga.itens, carga.lancamentos, anoAtual, mesRef, setor) : null), [carga, anoAtual, mesRef, setor]);
  const grafico = useMemo(() => {
    if (!carga) return [];
    const projs = carga.projetos.filter((p) => setor === null || p.cc === setor).map((p) => p.projeto);
    return mensal(projs, carga.itens, carga.lancamentos);
  }, [carga, setor]);

  if (erro)
    return (
      <div className="p-6 bg-white rounded-xl border text-center space-y-3">
        <AlertTriangle className="mx-auto text-amber-500" />
        <p>Não foi possível carregar o orçamento.</p>
        <button onClick={() => { setErro(false); setTentativa((t) => t + 1); }} className="px-3 py-1.5 rounded-lg border text-sm inline-flex items-center gap-1.5">
          <RefreshCw size={14} /> Tentar de novo
        </button>
      </div>
    );
  if (!carga || !resumo)
    return (
      <div className="p-10 flex items-center justify-center text-slate-500 gap-2">
        <Loader2 className="animate-spin" size={18} /> Carregando o orçamento…
      </div>
    );
  if (!carga.versao)
    return <div className="p-6 bg-white rounded-xl border text-slate-600">Ainda não há orçamento oficial liberado para você.</div>;

  const t = resumo.total;
  const pct = percentualUsado(t);
  const corte = resumo.corte;
  const dTotal = desvio(t, corte);
  const alternar = (cc: number) =>
    setAbertos((a) => {
      const n = new Set(a);
      if (n.has(cc)) n.delete(cc);
      else n.add(cc);
      return n;
    });

  const exportarResumo = () =>
    exportarCsv(
      `orcamento_${anoAtual}`,
      ["Setor", "Projeto", "Categoria", "Tipo", "Orçado no ano", `Orçado até ${MESES[mesRef - 1]}`, `Pago até ${MESES[mesRef - 1]}`, "Pago no ano", "Contratado", "Previsão a usar", "Saldo livre", "Desvio", "Acima do orçado"],
      resumo.setores.flatMap((s) =>
        s.projetos.map((p) => [
          s.nome, p.projeto, p.nome, p.tipo,
          ...[p.orcadoAno, p.orcadoAte, p.realizadoAte, p.realizadoAno, p.contratado, p.previsao, p.saldo, desvio(p, corte), p.acima].map((v) =>
            v === null ? "" : v.toFixed(2).replace(".", ","),
          ),
        ]),
      ),
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-800">Orçamento {anoAtual}</h2>
          <p className="text-sm text-slate-500">
            {carga.versao.nome}
            {carga.atualizadoEm && <> · ERP lido em {new Date(carga.atualizadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {carga.anos.length > 1 && (
            <label className="flex items-center gap-1.5">
              Ano
              <select value={anoAtual} onChange={(e) => setAno(Number(e.target.value))} className="border rounded-lg px-2 py-1.5 bg-white">
                {carga.anos.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </label>
          )}
          {setoresDisponiveis.length > 1 && (
            <label className="flex items-center gap-1.5">
              Setor
              <select
                value={setor ?? ""}
                onChange={(e) => setSetor(e.target.value ? Number(e.target.value) : null)}
                className="border rounded-lg px-2 py-1.5 bg-white"
              >
                <option value="">Todos</option>
                {setoresDisponiveis.map((cc) => (
                  <option key={cc} value={cc}>{nomeSetor(cc)}</option>
                ))}
              </select>
            </label>
          )}
          <label className="flex items-center gap-1.5">
            Até
            <select value={mesRef} onChange={(e) => setAte(Number(e.target.value))} className="border rounded-lg px-2 py-1.5 bg-white">
              {MESES.map((m, k) => (
                <option key={m} value={k + 1}>{m}</option>
              ))}
            </select>
          </label>
          <BotaoExportar onClick={exportarResumo} />
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Indicador titulo="Orçado no ano" valor={moeda(t.orcadoAno)} nota={`Até ${MESES[mesRef - 1]}: ${moeda(t.orcadoAte)}`} />
        <Indicador
          titulo={`Pago até ${MESES[mesRef - 1]}`}
          valor={moeda(t.realizadoAte)}
          nota={
            dTotal === null
              ? "O ano ainda não começou"
              : `Desvio até ${MESES[corte - 1]}: ${dTotal > 0 ? "+" : ""}${moeda(dTotal)} (pago + vencido − orçado)`
          }
          destaque={dTotal !== null && dTotal > 0.5 ? "ruim" : undefined}
        />
        <Indicador titulo="Contratado" valor={moeda(t.contratado)} nota={`Pedidos e títulos a pagar · previsão a usar ${moeda(t.previsao)}`} />
        <Indicador
          titulo="Saldo livre do ano"
          valor={moeda(t.saldo)}
          nota={
            t.acima > 0.5
              ? `Atenção: previsões passam o orçado em ${moeda(t.acima)}`
              : pct !== null
                ? `${pct.toFixed(0)}% do orçado já pago ou contratado`
                : undefined
          }
          destaque={t.saldo < -0.5 || t.acima > 0.5 ? "ruim" : undefined}
        />
      </div>

      <div className="bg-white rounded-xl border p-4 shadow-sm">
        <h3 className="font-semibold text-slate-700 mb-2 text-sm">Mês a mês{setor !== null ? ` · ${nomeSetor(setor)}` : ""}</h3>
        <div className="h-64">
          <Suspense fallback={<div className="h-full flex items-center justify-center text-slate-400 text-sm">Carregando gráfico…</div>}>
            <GraficoOrcamento dados={grafico} />
          </Suspense>
        </div>
      </div>

      <div className="bg-white rounded-xl border shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600 text-xs">
            <tr>
              <th className="px-3 py-2 text-left">Setor / projeto</th>
              <th className="px-3 py-2 text-right">Orçado no ano</th>
              <th className="px-3 py-2 text-right">Pago no ano</th>
              <th className="px-3 py-2 text-right">Contratado</th>
              <th className="px-3 py-2 text-right hidden md:table-cell">Previsão a usar</th>
              <th className="px-3 py-2 text-right">Saldo livre</th>
              <th className="px-3 py-2 text-right hidden md:table-cell">Desvio{corte > 0 ? ` até ${MESES[corte - 1]}` : ""}</th>
              <th className="px-3 py-2 text-left hidden md:table-cell">Usado</th>
            </tr>
          </thead>
          <tbody>
            {resumo.setores.map((s) => {
              const aberto = abertos.has(s.cc);
              return (
                <Fragment key={s.cc}>
                  <tr className="border-t bg-slate-50/60 hover:bg-slate-100 cursor-pointer font-semibold" onClick={() => alternar(s.cc)}>
                    <td className="px-3 py-2">
                      <button type="button" aria-expanded={aberto} className="flex items-center gap-1 text-left whitespace-nowrap">
                        {aberto ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                        {s.cc} - {s.nome}
                        <span className="text-xs font-normal text-slate-500 ml-1">({s.projetos.length})</span>
                      </button>
                    </td>
                    <Celulas t={s} corte={corte} />
                  </tr>
                  {aberto &&
                    s.projetos.map((p) => (
                      <tr key={p.projeto} className="border-t hover:bg-sky-50 cursor-pointer" onClick={() => setProjetoAberto(p)}>
                        <td className="px-3 py-2 pl-9">
                          <span className="tabular-nums text-slate-500 mr-1.5">{p.projeto}</span>
                          {p.nome}
                          {p.sensivel && <Lock size={12} className="inline ml-1 text-slate-400" aria-label="Sensível: só a diretoria vê" />}
                        </td>
                        <Celulas t={p} corte={corte} />
                      </tr>
                    ))}
                </Fragment>
              );
            })}
            <tr className="border-t-2 font-bold bg-slate-50">
              <td className="px-3 py-2">Total</td>
              <Celulas t={t} corte={corte} />
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
        <span><span className="inline-block w-2.5 h-2.5 rounded-sm mr-1 align-middle" style={{ background: COR_ORCADO }} />Orçado</span>
        <span><span className="inline-block w-2.5 h-2.5 rounded-sm mr-1 align-middle" style={{ background: COR_REALIZADO }} />Pago (data do pagamento)</span>
        <span><span className="inline-block w-2.5 h-2.5 rounded-sm mr-1 align-middle" style={{ background: COR_CONTRATADO }} />Contratado: pedidos e títulos a pagar (vencimento)</span>
        <span><span className="inline-block w-2.5 h-2.5 rounded-sm mr-1 align-middle" style={{ background: COR_PREVISAO }} />Previsão a usar: orçamento que ainda não virou pedido</span>
      </p>
      <p className="text-xs text-slate-500">
        Saldo livre = orçado − pago − contratado. Desvio = pago + contratado vencido − orçado, até o mês corrente (vermelho = gastou acima do plano).
        Alerta na previsão = pago + contratado + previsão passam o orçado (previsão aumentada no ERP ou compra sem previsão). Clique num projeto para ver o mês a mês e os lançamentos.
      </p>

      {resumo.fora.length > 0 && (
        <div className="bg-white rounded-xl border border-amber-200 shadow-sm">
          <button type="button" onClick={() => setVerFora((v) => !v)} aria-expanded={verFora} className="w-full px-4 py-3 flex items-center gap-2 text-left">
            {verFora ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            <span className="font-semibold text-slate-700">Fora do orçamento</span>
            <span className="text-sm text-slate-500">
              {resumo.fora.length} lançamento(s) · pago {moeda(resumo.totalFora.pago)} · contratado {moeda(resumo.totalFora.contratado)}
              {resumo.totalFora.previsao > 0 && <> · previsão {moeda(resumo.totalFora.previsao)}</>}
            </span>
          </button>
          {verFora && (
            <div className="px-4 pb-4 space-y-2">
              <p className="text-xs text-slate-500">Gastos de {anoAtual} em projeto que não é do orçamento (projeto antigo ou sem projeto) e sem item do orçamento com a mesma conta. Projeto do ERP entre parênteses.</p>
              <TabelaLancamentos linhas={resumo.fora.map((l) => ({ ...l, conta_nome: `${l.conta_nome ?? ""} (${l.projeto || "sem projeto"})` }))} />
              <BotaoExportar rotulo="Exportar fora do orçamento" onClick={() => exportarLancamentos(`orcamento_${anoAtual}_fora`, resumo.fora)} />
            </div>
          )}
        </div>
      )}

      {projetoAberto && carga && (
        <ModalProjeto p={projetoAberto} itens={carga.itens} lancamentos={carga.lancamentos} onFechar={() => setProjetoAberto(null)} />
      )}
    </div>
  );
}

