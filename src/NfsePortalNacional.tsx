// NFS-e emitidas contra a Kalter, capturadas no Portal Nacional (ADN) pelo robo (sync_nfse_adn, p29, 01/12/2026).
// Mostra se cada nota ja deu entrada no ERP. Quem ve: admin, coordenador, fiscal e financeiro (RLS).
// Entrada pelo app (p30, 01/12/2026): fiscal e admin conferem e aprovam; o robo lanca a AD de despesa no ERP.
import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { supabase } from "./supabase";
import { ErroCarga, useDialogos } from "./Dialogos";
import { useAviso } from "./aviso";
import type { Usuario } from "./types";
import { ModalConferirNfse } from "./NfseConferir";
import { BotaoExportar, numCsv, useFiltroSalvo } from "./modulos_lista";
import { exportarCsv, formatarDataSegura, formatarMoeda } from "./utils";
import { mensagemErro } from "./erros";
import {
  ROTULO_ACAO_NFSE, SITUACAO_NFSE, filtrarNfse, situacaoLinha, type AcaoNfse, type EntradaNfse, type FiltroNfse, type NfseRecebida,
} from "./calculoNfsePortal";

const num = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? 0 : Number(v));
const cnpjFmt = (c: string) =>
  c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : c;
const PAGINA = 1000;

export function NfsePortalNacional({ usuario }: { usuario?: Usuario | null }) {
  const [notas, setNotas] = useState<NfseRecebida[] | null>(null);
  const [entradas, setEntradas] = useState<Map<string, EntradaNfse>>(new Map());
  const [conferindo, setConferindo] = useState<NfseRecebida | null>(null);
  const podeLancar = ["fiscal", "admin"].includes(usuario?.perfil || "");
  const aviso = useAviso();
  const { confirmar, pedirMotivo } = useDialogos();
  const [erro, setErro] = useState("");
  const [filtro, setFiltro] = useFiltroSalvo<FiltroNfse>("nfse_portal.filtro", "pendentes", (v) =>
    ["pendentes", "lancadas", "canceladas", "todas"].includes(String(v)),
  );
  const [busca, setBusca] = useFiltroSalvo<string>("nfse_portal.busca", "", (v) => typeof v === "string" && v.length <= 100);

  const carregar = async () => {
    try {
      const todas: NfseRecebida[] = [];
      for (let inicio = 0; ; inicio += PAGINA) {
        const { data, error } = await supabase
          .from("nfse_recebidas" as never)
          .select("*")
          .order("emitido_em", { ascending: false })
          .order("chave")
          .range(inicio, inicio + PAGINA - 1);
        if (error) throw error;
        todas.push(...((data || []) as unknown as NfseRecebida[]));
        if (!data || data.length < PAGINA) break;
      }
      setNotas(todas);
      setErro("");
      // fila de entrada pelo app (p30): sem a tabela (SQL ainda nao aplicado) a coluna so fica vazia
      const fila = await supabase.from("nfse_entradas" as never).select("*");
      setEntradas(new Map(fila.error ? [] : ((fila.data || []) as unknown as EntradaNfse[]).map((e) => [e.chave, e])));
    } catch (e) {
      setErro(mensagemErro(e));
    }
  };
  useEffect(() => {
    carregar();
  }, []);

  async function chamar(fn: string, args: Record<string, unknown>, ok: string) {
    const { error } = await supabase.rpc(fn as never, args as never);
    if (error) aviso.erro(mensagemErro(error));
    else {
      aviso.sucesso(ok);
      carregar();
    }
  }
  async function descartar(n: NfseRecebida) {
    const motivo = await pedirMotivo({
      titulo: `Tirar a NFS-e ${n.numero} da entrada pelo app?`,
      texto: "Ela continua na lista; só não será lançada pelo robô.",
      motivosRapidos: ["Vou lançar à mão no ERP", "Nota de pedido de compra", "Nota com problema (pedir correção)"],
      rotuloConfirmar: "Descartar",
    });
    if (motivo) chamar("nfse_descartar", { p_chave: n.chave, p_motivo: motivo }, "Nota descartada da entrada pelo app.");
  }
  async function devolver(n: NfseRecebida) {
    const ok = await confirmar({
      titulo: `Voltar a NFS-e ${n.numero} para conferência?`,
      texto: "O robô para de lançar esta nota até você aprovar de novo.",
      rotuloConfirmar: "Voltar para conferência",
    });
    if (ok) chamar("nfse_devolver", { p_chave: n.chave }, "Nota voltou para conferência.");
  }

  function acionar(a: AcaoNfse, n: NfseRecebida) {
    if (a === "conferir" || a === "corrigir") setConferindo(n);
    else if (a === "descartar") descartar(n);
    else if (a === "devolver") devolver(n);
    else chamar("nfse_reabrir", { p_chave: n.chave }, "Nota voltou para a fila.");
  }

  const filtradas = useMemo(() => filtrarNfse(notas || [], filtro, busca), [notas, filtro, busca]);

  if (notas === null && !erro) return <p className="p-6 text-sm text-slate-500">Carregando NFS-e do portal nacional…</p>;
  if (notas === null) return <ErroCarga mensagem="Não foi possível carregar as NFS-e do portal nacional." detalhe={erro} onTentar={carregar} />;

  const validas = notas.filter((n) => !n.cancelada && n.situacao_erp !== "lancada");
  const situacoes = new Map(validas.map((n) => [n.chave, situacaoLinha(n, entradas.get(n.chave) || null, false).rotulo]));
  const com = (...rotulos: string[]) => validas.filter((n) => rotulos.includes(situacoes.get(n.chave) || ""));
  const indicadores: [string, NfseRecebida[], string, string][] = [
    ["A conferir", com("A conferir", "Recusada pelo robô"), "text-sky-700", "o fiscal confere e aprova no app"],
    ["Prontas para lançar", com("Robô conferindo", "Pronta para lançar", "Lançando no ERP"), "text-indigo-700", "aprovadas, o robô lança no ERP"],
    ["Lançar à mão", com("Lançar à mão", "Prestador sem cadastro", "Não lançada"), "text-amber-700", "retenção, sem cadastro ou fora da fila"],
    ["Sem entrada no ERP", validas.filter((n) => n.situacao_erp !== "sem_financeiro"), "text-red-600", "todas as notas ainda não lançadas"],
  ];

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">
        Notas de serviço emitidas contra a Kalter no Portal Nacional da NFS-e, conferidas com as entradas do ERP. Atualizadas pelo robô;
        notas de municípios que ainda não enviam ao portal nacional podem não aparecer.
      </p>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {indicadores.map(([rotulo, lista, cor, dica]) => (
          <div key={rotulo} className="bg-white px-4 py-3 rounded-xl shadow-sm border">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{rotulo}</p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className={`text-2xl font-bold tabular-nums ${cor}`}>{lista.length}</span>
              <span className="text-sm text-slate-500 tabular-nums">{formatarMoeda(lista.reduce((a, n) => a + num(n.valor), 0))}</span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">{dica}</p>
          </div>
        ))}
      </div>
      <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
        <div className="p-4 border-b flex flex-wrap items-center gap-2 justify-end text-sm">
          <select value={filtro} onChange={(e) => setFiltro(e.target.value as FiltroNfse)} className="border rounded-lg px-2 py-1.5 bg-white" aria-label="Filtrar NFS-e">
            <option value="pendentes">Sem entrada completa no ERP</option>
            <option value="lancadas">Lançadas no ERP</option>
            <option value="canceladas">Canceladas</option>
            <option value="todas">Todas</option>
          </select>
          <div className="relative">
            <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="NFS-e, prestador, CNPJ, município…" aria-label="Buscar NFS-e" className="border rounded-lg pl-7 pr-2 py-1.5 w-full sm:w-64" />
          </div>
          <BotaoExportar
            disabled={!filtradas.length}
            onClick={() =>
              exportarCsv(
                "nfse_portal_nacional",
                ["Emissão", "Competência", "NFS-e", "Prestador", "CNPJ", "Município", "Serviço", "Valor", "Líquido", "ISS retido", "Situação no ERP", "AD", "Entrada", "Cancelada", "Chave"],
                filtradas.map((n) => [
                  formatarDataSegura(n.emitido_em), formatarDataSegura(n.competencia), n.numero, n.prestador_nome || "", cnpjFmt(n.prestador_cnpj),
                  n.municipio || "", n.servico || "", numCsv(n.valor), numCsv(n.valor_liquido), n.iss_retido ? "Sim" : "Não",
                  SITUACAO_NFSE[n.situacao_erp].rotulo, n.nr_ad ?? "", formatarDataSegura(n.data_entrada),
                  n.cancelada ? (n.substituida ? "Substituída" : "Sim") : "Não", n.chave,
                ]),
              )
            }
          />
        </div>
        {erro && <ErroCarga compacto mensagem="Não foi possível atualizar a lista (mostrando a última carregada)." detalhe={erro} onTentar={carregar} />}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b">
              <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3 whitespace-nowrap">Emissão</th>
                <th className="px-4 py-3 whitespace-nowrap">NFS-e</th>
                <th className="px-4 py-3">Prestador</th>
                <th className="px-4 py-3 hidden xl:table-cell">Serviço</th>
                <th className="px-4 py-3 text-right">Valor</th>
                <th className="px-4 py-3">Situação</th>
                {podeLancar && <th className="px-4 py-3 text-right">Ações</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtradas.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    {notas.length === 0 ? "O robô ainda não trouxe nenhuma NFS-e do portal nacional." : "Nenhuma NFS-e com esse filtro."}
                  </td>
                </tr>
              )}
              {filtradas.slice(0, 500).map((n) => {
                const sit = situacaoLinha(n, entradas.get(n.chave) || null, podeLancar);
                const acoes: [AcaoNfse, boolean][] = [
                  ...(sit.principal ? [[sit.principal, true] as [AcaoNfse, boolean]] : []),
                  ...sit.secundarias.map((a) => [a, false] as [AcaoNfse, boolean]),
                ];
                return (
                  <tr key={n.chave} className={`align-middle hover:bg-slate-50 ${n.cancelada ? "text-slate-400" : "text-slate-700"}`}>
                    <td className="px-4 py-3 whitespace-nowrap tabular-nums">{formatarDataSegura(n.emitido_em)}</td>
                    <td className="px-4 py-3 whitespace-nowrap tabular-nums">{n.numero}</td>
                    <td className="px-4 py-3 min-w-[14rem]">
                      <p className={`font-medium text-slate-800 leading-snug ${n.cancelada ? "line-through text-slate-400" : ""}`}>{n.prestador_nome}</p>
                      <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                        {cnpjFmt(n.prestador_cnpj)}
                        {n.municipio ? ` · ${n.municipio}` : ""}
                      </p>
                    </td>
                    <td className="px-4 py-3 hidden xl:table-cell max-w-[18rem]">
                      <p className="truncate text-slate-600" title={n.servico || ""}>{n.servico}</p>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <p className="font-medium tabular-nums text-slate-800">{formatarMoeda(num(n.valor))}</p>
                      {(n.iss_retido || (n.valor_liquido !== null && num(n.valor_liquido) < num(n.valor) - 0.01)) && (
                        <p className="mt-0.5 text-xs text-slate-500 tabular-nums">líquido {formatarMoeda(num(n.valor_liquido ?? n.valor))}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 min-w-[11rem] max-w-[16rem]">
                      <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${sit.cor}`}>
                        {sit.rotulo}
                      </span>
                      {sit.detalhe && (
                        <p className="mt-1 truncate text-xs text-slate-500" title={sit.detalhe}>
                          {sit.detalhe}
                        </p>
                      )}
                    </td>
                    {podeLancar && (
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {acoes.map(([a, principal]) => (
                            <button
                              key={a}
                              type="button"
                              onClick={() => acionar(a, n)}
                              className={
                                principal
                                  ? "rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
                                  : "rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                              }
                            >
                              {ROTULO_ACAO_NFSE[a]}
                            </button>
                          ))}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {conferindo && entradas.get(conferindo.chave) && (
          <ModalConferirNfse
            nota={conferindo}
            entrada={entradas.get(conferindo.chave)!}
            onFechar={() => setConferindo(null)}
            onAprovada={() => {
              setConferindo(null);
              carregar();
            }}
          />
        )}
        {filtradas.length > 500 && (
          <p className="p-3 text-xs text-slate-500 border-t">Mostrando 500 de {filtradas.length}. Use a busca ou exporte para ver todas.</p>
        )}
      </div>
    </div>
  );
}

