import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Download, Loader2, RefreshCw, Search } from "lucide-react";
import { exportarCsv, formatarMoeda } from "../utils";
import { avaliarPeriodo, hojeDia, PERIODOS_MESES, type Classe, type LinhaRanking } from "./calculoAvaliacao";
import { carregarFornecedores, type CargaFornecedores } from "./dadosFornecedores";
import { evolucaoMensal, maisAtrasam, quedasEntreMeses } from "./indicadoresFornecedores";
import FichaFornecedor from "./FichaFornecedor";
import { SeloClasse } from "./visual";
import { COR_CLASSE_BARRA, corIndicador, moedaCompacta, numero } from "./formatosFornecedores";

const GraficoEvolucaoFornecedores = lazy(() => import("./GraficoEvolucaoFornecedores"));

// Suprimentos > Fornecedores (fase 1, 30/11/2026): avaliacao de fornecedores trazida do painel local
// (T:\painel_fornecedores). So consulta. Dados: tabelas forn_* gravadas pelo robo; nota calculada aqui
// (calculoAvaliacao.ts). Logistica, admin e coordenador. Justificativas, Serasa, bloqueios, e-mails e pesos
// editaveis entram nas proximas fases.
type Aba = "geral" | "ranking";
const MESES_EVOLUCAO = 6;
const CLASSES_FILTRO: (Classe | "todas")[] = ["todas", "A", "B", "C", "D", "—", "IN"];

function Indicador({ titulo, valor, nota, destaque }: { titulo: string; valor: string; nota?: string; destaque?: "alerta" | "ruim" }) {
  const borda = destaque === "ruim" ? "border-red-300" : destaque === "alerta" ? "border-amber-300" : "border-slate-200";
  const corNota = destaque === "ruim" ? "text-red-700 font-semibold" : destaque === "alerta" ? "text-amber-700 font-semibold" : "text-slate-500";
  return (
    <div className={`bg-white rounded-xl border ${borda} p-4 flex flex-col gap-1 shadow-sm`}>
      <span className="text-sm text-slate-600">{titulo}</span>
      <span className="text-2xl md:text-3xl font-bold text-slate-800">{valor}</span>
      {nota && <span className={`text-xs ${corNota}`}>{nota}</span>}
    </div>
  );
}

export default function TelaFornecedores({ falhaAoCarregar }: { falhaAoCarregar: (oque: string, error: unknown) => void }) {
  const [carga, setCarga] = useState<CargaFornecedores | null>(null);
  const [erro, setErro] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [aba, setAba] = useState<Aba>("geral");
  const [meses, setMeses] = useState(12);
  const [tol, setTol] = useState(2);
  const [servicos, setServicos] = useState(false);
  const [busca, setBusca] = useState("");
  const [filtroClasse, setFiltroClasse] = useState<Classe | "todas">("todas");
  const [aberto, setAberto] = useState<number | null>(null);
  // a funcao do App pode mudar a cada render: guardada em ref para nao recarregar os dados por causa dela
  const avisarFalha = useRef(falhaAoCarregar);
  useEffect(() => {
    avisarFalha.current = falhaAoCarregar;
  }, [falhaAoCarregar]);

  useEffect(() => {
    let vivo = true;
    carregarFornecedores()
      .then((c) => vivo && setCarga(c))
      .catch((e) => {
        if (!vivo) return;
        setErro(true);
        avisarFalha.current("a avaliação de fornecedores", e);
      });
    return () => {
      vivo = false;
    };
  }, [tentativa]);

  // recarregar: volta para "carregando" e busca de novo (o efeito acima reage a "tentativa")
  const recarregar = () => {
    setErro(false);
    setCarga(null);
    setTentativa((x) => x + 1);
  };
  const hoje = useMemo(() => hojeDia(), []);
  const opcoes = useMemo(() => ({ tol, servicos, pesos: carga?.pesos }), [tol, servicos, carga]);
  const atual = useMemo(() => (carga ? avaliarPeriodo(carga.dados, meses, { ...opcoes, ate: hoje }) : null), [carga, meses, opcoes, hoje]);
  // evolucao: nota de 12 meses no fim de cada mes fechado (independe do periodo escolhido, como as fotos do painel)
  const evolucao = useMemo(() => (carga ? evolucaoMensal(carga.dados, hoje, MESES_EVOLUCAO, opcoes) : []), [carga, hoje, opcoes]);
  const quedas = useMemo(
    () => (evolucao.length >= 2 ? quedasEntreMeses(evolucao[evolucao.length - 2].ranking, evolucao[evolucao.length - 1].ranking) : []),
    [evolucao],
  );

  const ranking = useMemo(() => atual?.ranking ?? [], [atual]);
  const filtrado = useMemo(() => {
    const b = busca.trim().toLowerCase();
    return ranking.filter(
      (r) => (filtroClasse === "todas" || r.classe === filtroClasse) && (!b || r.nome.toLowerCase().includes(b) || String(r.cod) === b),
    );
  }, [ranking, busca, filtroClasse]);

  if (erro)
    return (
      <div className="p-6 space-y-3">
        <p className="text-sm text-red-700 flex items-center gap-2">
          <AlertTriangle size={16} /> Não foi possível carregar a avaliação de fornecedores.
        </p>
        <button type="button" onClick={recarregar} className="px-3 py-2 border rounded-lg text-sm bg-white">
          Tentar de novo
        </button>
      </div>
    );
  if (!carga || !atual)
    return (
      <p className="text-sm text-slate-500 flex items-center gap-2 p-6">
        <Loader2 className="animate-spin" size={16} /> Carregando a avaliação de fornecedores…
      </p>
    );
  if (!carga.dados.itens.length && !carga.dados.nfs.length)
    return (
      <div className="p-6 text-sm text-slate-600">
        Ainda não há dados de fornecedores. Eles aparecem depois que o robô do ERP rodar com a etapa "Avaliação de fornecedores".
      </div>
    );

  const t = atual.totais;
  const ultimo = evolucao[evolucao.length - 1];
  const primeiro = evolucao[0];
  const avaliados = t.classes.A + t.classes.B + t.classes.C + t.classes.D;
  const notasAvaliadas = ranking.filter((r) => ["A", "B", "C", "D"].includes(r.classe) && r.nota !== null).map((r) => r.nota as number);
  const notaMedia = notasAvaliadas.length ? notasAvaliadas.reduce((a, b) => a + b, 0) / notasAvaliadas.length : null;
  const qualidade = t.nfs ? (100 * (t.nfs - ranking.reduce((s, r) => s + r.nfsProblema, 0))) / t.nfs : null;
  const variacaoPrazo = primeiro?.pctNoPrazo != null && ultimo?.pctNoPrazo != null ? ultimo.pctNoPrazo - primeiro.pctNoPrazo : null;
  const anterior = evolucao[evolucao.length - 2];
  const linhaAberta = aberto !== null ? ranking.find((r) => r.cod === aberto) : undefined;

  const exportar = () =>
    exportarCsv(
      `fornecedores_${meses}m`,
      ["Código", "Fornecedor", "Cidade", "UF", "Classe", "Nota", "Prazo %", "Quantidade %", "Qualidade %", "Preço %", "Itens", "No prazo", "Vencidos", "Atraso médio (dias)", "NF-e", "NF-e com problema", "Preço a maior", "RNC", "Valor comprado"],
      filtrado.map((r) => [
        r.cod, r.nome, r.cidade, r.uf, r.classe, r.nota ?? "", r.ind.prazo ?? "", r.ind.quantidade ?? "", r.ind.qualidade ?? "", r.ind.preco ?? "",
        r.itens, r.itensNoPrazo, r.pendVencidos, r.atrasoMedio ?? "", r.nfs, r.nfsProblema, r.nfsPrecoMaior, r.rnc, r.valor.toFixed(2).replace(".", ","),
      ]),
    );

  const abrir = (cod: number) => setAberto(cod);
  const NomeFornecedor = ({ r }: { r: { cod: number; nome: string } }) => (
    <button type="button" onClick={() => abrir(r.cod)} className="text-left font-medium text-blue-700 hover:underline">
      {r.nome}
    </button>
  );

  return (
    <div className="animate-in fade-in space-y-5 max-w-full">
      <div className="flex flex-wrap justify-between items-end gap-3">
        <div>
          <h2 className="text-2xl md:text-3xl font-bold text-slate-800">Avaliação de fornecedores</h2>
          <p className="text-sm text-slate-500 mt-1">
            {meses} meses até hoje · tolerância de {tol} dia(s) útil(eis) · pesos: prazo {carga.pesos.prazo}, quantidade {carga.pesos.quantidade},
            qualidade {carga.pesos.qualidade}, preço {carga.pesos.preco}
            {carga.atualizadoEm ? ` · dados do ERP mudaram por último em ${new Date(carga.atualizadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}` : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={recarregar}
          className="flex items-center gap-2 min-h-[36px] px-3 border rounded-lg bg-white text-sm text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw size={14} /> Recarregar
        </button>
      </div>

      <div className="bg-white rounded-xl shadow-sm border p-3 flex flex-wrap items-center gap-3 text-sm">
        <span className="text-xs font-bold uppercase text-slate-500">Período</span>
        <div className="flex bg-slate-100 rounded-lg p-0.5 gap-0.5" role="group" aria-label="Período">
          {PERIODOS_MESES.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={meses === m}
              onClick={() => setMeses(m)}
              className={`min-h-[32px] px-3 rounded-md ${meses === m ? "bg-white shadow-sm font-semibold text-slate-800" : "text-slate-600"}`}
            >
              {m} meses
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2">
          <span className="text-slate-600">Tolerância</span>
          <select value={tol} onChange={(e) => setTol(Number(e.target.value))} className="border rounded-lg px-2 py-1.5 bg-white">
            {[0, 1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n} dia(s) útil(eis)
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={servicos} onChange={(e) => setServicos(e.target.checked)} />
          <span className="text-slate-600">Incluir serviços</span>
        </label>
      </div>

      <nav className="flex gap-1 border-b border-slate-300" aria-label="Seções">
        {(
          [
            ["geral", "Visão geral"],
            ["ranking", `Ranking (${ranking.length})`],
          ] as [Aba, string][]
        ).map(([id, rotulo]) => (
          <button
            key={id}
            type="button"
            onClick={() => setAba(id)}
            aria-current={aba === id ? "page" : undefined}
            className={`px-4 py-2.5 text-sm -mb-px border-b-2 ${aba === id ? "border-blue-700 text-blue-700 font-semibold" : "border-transparent text-slate-600 hover:text-slate-800"}`}
          >
            {rotulo}
          </button>
        ))}
      </nav>

      {aba === "geral" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <Indicador titulo="Fornecedores avaliados" valor={String(avaliados)} nota={`de ${t.fornecedores} com NF-e no período`} />
            <Indicador
              titulo="Entregas no prazo"
              valor={t.pctNoPrazo === null ? "—" : `${numero(t.pctNoPrazo)}%`}
              nota={variacaoPrazo === null ? `${t.itens} itens avaliados` : `${variacaoPrazo < 0 ? "▼" : "▲"} ${numero(Math.abs(variacaoPrazo))} pontos desde ${primeiro.rotulo}`}
              destaque={variacaoPrazo !== null && variacaoPrazo <= -3 ? "alerta" : undefined}
            />
            <Indicador titulo="NF-e sem problema de qualidade" valor={qualidade === null ? "—" : `${numero(qualidade)}%`} nota={`${t.nfs} NF-e de compra · ${t.rnc} RNC`} />
            <Indicador
              titulo="Itens vencidos não entregues"
              valor={String(t.pendVencidos)}
              nota={`de ${t.itens} itens com prazo`}
              destaque={t.pendVencidos > 0 ? "ruim" : undefined}
            />
            <Indicador
              titulo="Nota média"
              valor={notaMedia === null ? "—" : numero(notaMedia)}
              nota={primeiro?.notaMedia != null ? `era ${numero(primeiro.notaMedia)} em ${primeiro.rotulo}` : undefined}
            />
            <Indicador titulo="Valor comprado" valor={moedaCompacta(t.valor)} nota="itens de pedido no período" />
          </div>

          <div className="flex flex-wrap gap-4">
            <section className="flex-[999_1_560px] min-w-0 bg-white rounded-xl border shadow-sm p-4 space-y-2">
              <h3 className="font-semibold text-slate-800">Evolução mês a mês</h3>
              <div className="h-64">
                <Suspense fallback={<div className="h-full flex items-center justify-center text-sm text-slate-400">Carregando gráfico…</div>}>
                  <GraficoEvolucaoFornecedores dados={evolucao.map((e) => ({ rotulo: e.rotulo, notaMedia: e.notaMedia, pctNoPrazo: e.pctNoPrazo }))} />
                </Suspense>
              </div>
              <p className="text-xs text-slate-500">
                Nota de 12 meses calculada no último dia de cada mês fechado. Quantidade recebida e situação do pedido são as de hoje (o ERP não guarda o histórico).
              </p>
            </section>

            <section className="flex-[1_1_320px] min-w-0 bg-white rounded-xl border shadow-sm p-4 space-y-3">
              <h3 className="font-semibold text-slate-800">Classes</h3>
              {avaliados > 0 && (
                <div className="flex h-4 rounded overflow-hidden" role="img" aria-label={`${t.classes.A} em A, ${t.classes.B} em B, ${t.classes.C} em C, ${t.classes.D} em D`}>
                  {(["A", "B", "C", "D"] as const).map((c) => (
                    <div key={c} className={COR_CLASSE_BARRA[c]} style={{ width: `${(100 * t.classes[c]) / avaliados}%` }} />
                  ))}
                </div>
              )}
              <ul className="space-y-2">
                {(
                  [
                    ["A", "90 ou mais"],
                    ["B", "75 a 89"],
                    ["C", "60 a 74"],
                    ["D", "abaixo de 60"],
                  ] as [Classe, string][]
                ).map(([c, faixa]) => {
                  const delta = anterior && ultimo ? ultimo.classes[c] - anterior.classes[c] : null;
                  return (
                    <li key={c}>
                      <button
                        type="button"
                        onClick={() => {
                          setFiltroClasse(c);
                          setAba("ranking");
                        }}
                        className="w-full flex items-center gap-3 text-sm hover:bg-slate-50 rounded-lg p-1"
                      >
                        <SeloClasse classe={c} />
                        <span className="flex-1 text-left text-slate-700">{faixa}</span>
                        <span className="font-bold w-10 text-right">{t.classes[c]}</span>
                        <span className={`text-xs w-20 text-right ${delta && delta > 0 && (c === "C" || c === "D") ? "text-amber-700 font-semibold" : "text-slate-500"}`}>
                          {delta === null ? "" : `${delta > 0 ? "+" : ""}${delta} no último mês`}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="text-xs text-slate-500 border-t pt-2">
                {t.classes["—"]} sem classe (nenhum item ou NF-e avaliado) · {t.classes.IN} inativo(s) no cadastro.
              </p>
            </section>
          </div>

          <div className="flex flex-wrap gap-4">
            <section className="flex-[1_1_520px] min-w-0 bg-white rounded-xl border shadow-sm p-4 space-y-2">
              <h3 className="font-semibold text-slate-800">
                Maiores quedas {anterior && ultimo ? `(${anterior.rotulo} → ${ultimo.rotulo})` : ""}
              </h3>
              {quedas.length === 0 ? (
                <p className="text-sm text-slate-500">Ninguém mudou para uma classe pior nem perdeu 5 pontos ou mais.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-xs text-slate-600 text-left">
                      <tr>
                        <th className="py-2 pr-2">Fornecedor</th>
                        <th className="py-2 px-2 text-right">Antes</th>
                        <th className="py-2 px-2 text-right">Agora</th>
                        <th className="py-2 px-2">Classe</th>
                        <th className="py-2 pl-2">O que mais caiu</th>
                      </tr>
                    </thead>
                    <tbody>
                      {quedas.slice(0, 8).map((q) => (
                        <tr key={q.cod} className="border-t">
                          <td className="py-2 pr-2"><NomeFornecedor r={q} /></td>
                          <td className="py-2 px-2 text-right text-slate-500">{numero(q.notaAntes)}</td>
                          <td className="py-2 px-2 text-right font-semibold">{numero(q.notaAgora)}</td>
                          <td className="py-2 px-2 whitespace-nowrap">
                            <SeloClasse classe={q.classeAntes} /> → <SeloClasse classe={q.classeAgora} />
                          </td>
                          <td className="py-2 pl-2 text-slate-600">{q.motivo}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="flex-[1_1_520px] min-w-0 bg-white rounded-xl border shadow-sm p-4 space-y-2">
              <h3 className="font-semibold text-slate-800">Quem mais atrasa</h3>
              {maisAtrasam(ranking).length === 0 ? (
                <p className="text-sm text-slate-500">Nenhum fornecedor avaliado com atraso no período.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-xs text-slate-600 text-left">
                      <tr>
                        <th className="py-2 pr-2">Fornecedor</th>
                        <th className="py-2 px-2 text-right">No prazo</th>
                        <th className="py-2 px-2 text-right">Vencidos</th>
                        <th className="py-2 pl-2 text-right">Atraso médio</th>
                      </tr>
                    </thead>
                    <tbody>
                      {maisAtrasam(ranking).map((r) => (
                        <tr key={r.cod} className="border-t">
                          <td className="py-2 pr-2"><NomeFornecedor r={r} /></td>
                          <td className="py-2 px-2">
                            <div className="flex items-center justify-end gap-2">
                              <span className="w-16 h-1.5 bg-slate-100 rounded overflow-hidden inline-block">
                                <span className={`block h-full ${corIndicador(r.ind.prazo).barra}`} style={{ width: `${r.ind.prazo ?? 0}%` }} />
                              </span>
                              <span className="font-semibold w-12 text-right">{r.ind.prazo === null ? "—" : `${numero(r.ind.prazo, 0)}%`}</span>
                            </div>
                          </td>
                          <td className={`py-2 px-2 text-right font-semibold ${r.pendVencidos ? "text-red-700" : "text-slate-500"}`}>{r.pendVencidos}</td>
                          <td className="py-2 pl-2 text-right text-slate-600">{r.atrasoMedio === null ? "—" : `${numero(r.atrasoMedio)} dias`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {aba === "ranking" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="relative">
              <span className="sr-only">Buscar fornecedor</span>
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar por nome ou código"
                className="border rounded-lg pl-8 pr-3 py-1.5 bg-white w-64"
              />
            </label>
            <select value={filtroClasse} onChange={(e) => setFiltroClasse(e.target.value as Classe | "todas")} className="border rounded-lg px-2 py-1.5 bg-white">
              {CLASSES_FILTRO.map((c) => (
                <option key={c} value={c}>
                  {c === "todas" ? "Todas as classes" : c === "—" ? "Sem classe" : c === "IN" ? "Inativos" : `Classe ${c}`}
                </option>
              ))}
            </select>
            <span className="text-slate-500">{filtrado.length} fornecedor(es)</span>
            <button type="button" onClick={exportar} className="ml-auto flex items-center gap-2 min-h-[34px] px-3 border rounded-lg bg-white hover:bg-slate-50">
              <Download size={14} /> Exportar Excel
            </button>
          </div>
          <div className="bg-white rounded-xl border shadow-sm overflow-x-auto">
            <table className="w-full text-sm min-w-[980px]">
              <thead className="bg-slate-50 text-xs text-slate-600 text-left">
                <tr>
                  <th className="p-2">Classe</th>
                  <th className="p-2">Fornecedor</th>
                  <th className="p-2 text-right">Nota</th>
                  <th className="p-2 text-right">Prazo</th>
                  <th className="p-2 text-right">Quantidade</th>
                  <th className="p-2 text-right">Qualidade</th>
                  <th className="p-2 text-right">Preço</th>
                  <th className="p-2 text-right">Itens</th>
                  <th className="p-2 text-right">Vencidos</th>
                  <th className="p-2 text-right">NF-e</th>
                  <th className="p-2 text-right">Comprado</th>
                </tr>
              </thead>
              <tbody>
                {filtrado.slice(0, 500).map((r: LinhaRanking) => (
                  <tr key={r.cod} className="border-t hover:bg-slate-50">
                    <td className="p-2"><SeloClasse classe={r.classe} /></td>
                    <td className="p-2">
                      <NomeFornecedor r={r} />
                      <div className="text-xs text-slate-500">
                        {r.cod}
                        {r.cidade ? ` · ${r.cidade}/${r.uf}` : ""}
                      </div>
                    </td>
                    <td className="p-2 text-right font-bold">{r.nota === null ? "—" : numero(r.nota)}</td>
                    {(["prazo", "quantidade", "qualidade", "preco"] as const).map((k) => (
                      <td key={k} className={`p-2 text-right ${corIndicador(r.ind[k]).texto}`}>
                        {r.ind[k] === null ? "—" : `${numero(r.ind[k] as number, 0)}%`}
                      </td>
                    ))}
                    <td className="p-2 text-right">{r.itens}</td>
                    <td className={`p-2 text-right ${r.pendVencidos ? "text-red-700 font-semibold" : "text-slate-400"}`}>{r.pendVencidos}</td>
                    <td className="p-2 text-right">{r.nfs}</td>
                    <td className="p-2 text-right whitespace-nowrap" title={formatarMoeda(r.valor)}>{moedaCompacta(r.valor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filtrado.length > 500 && <p className="text-xs text-slate-500 p-2">Mostrando 500 de {filtrado.length}. Use a busca ou o filtro de classe.</p>}
          </div>
        </div>
      )}

      {linhaAberta && atual.detalhes.get(linhaAberta.cod) && (
        <FichaFornecedor
          linha={linhaAberta}
          detalhe={atual.detalhes.get(linhaAberta.cod)!}
          pesos={carga.pesos}
          historico={evolucao.map((e) => {
            const r = e.ranking.find((x) => x.cod === linhaAberta.cod);
            return { rotulo: e.rotulo, nota: r?.nota ?? null, classe: r?.classe ?? ("—" as const) };
          })}
          onFechar={() => setAberto(null)}
        />
      )}
    </div>
  );
}
