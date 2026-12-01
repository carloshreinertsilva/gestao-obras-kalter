// NFS-e emitidas contra a Kalter, capturadas no Portal Nacional (ADN) pelo robo (sync_nfse_adn, p29, 01/12/2026).
// So consulta: mostra se cada nota ja deu entrada no ERP. Quem ve: admin, coordenador, fiscal e financeiro (RLS).
import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { supabase } from "./supabase";
import { ErroCarga } from "./Dialogos";
import { BotaoExportar, numCsv, useFiltroSalvo } from "./modulos_lista";
import { exportarCsv, formatarDataSegura, formatarMoeda } from "./utils";
import { mensagemErro } from "./erros";
import { SITUACAO_NFSE, filtrarNfse, type FiltroNfse, type NfseRecebida } from "./calculoNfsePortal";

const num = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? 0 : Number(v));
const cnpjFmt = (c: string) =>
  c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : c;
const PAGINA = 1000;

export function NfsePortalNacional() {
  const [notas, setNotas] = useState<NfseRecebida[] | null>(null);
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
    } catch (e) {
      setErro(mensagemErro(e));
    }
  };
  useEffect(() => {
    carregar();
  }, []);

  const filtradas = useMemo(() => filtrarNfse(notas || [], filtro, busca), [notas, filtro, busca]);

  if (notas === null && !erro) return <p className="p-6 text-sm text-slate-500">Carregando NFS-e do portal nacional…</p>;
  if (notas === null) return <ErroCarga mensagem="Não foi possível carregar as NFS-e do portal nacional." detalhe={erro} onTentar={carregar} />;

  const validas = notas.filter((n) => !n.cancelada);
  const mesAtual = new Date().toISOString().slice(0, 7);
  const indicadores: [string, NfseRecebida[], string][] = [
    ["Não lançadas no ERP", validas.filter((n) => n.situacao_erp === "nao_lancada"), "text-red-600"],
    ["Prestador sem cadastro", validas.filter((n) => n.situacao_erp === "sem_cadastro"), "text-amber-700"],
    ["Entrada sem financeiro", validas.filter((n) => n.situacao_erp === "sem_financeiro"), "text-amber-700"],
    ["Recebidas no mês", validas.filter((n) => n.emitido_em.slice(0, 7) === mesAtual), "text-slate-800"],
  ];

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">
        Notas de serviço emitidas contra a Kalter no Portal Nacional da NFS-e, conferidas com as entradas do ERP. Atualizadas pelo robô;
        notas de municípios que ainda não enviam ao portal nacional podem não aparecer.
      </p>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {indicadores.map(([rotulo, lista, cor]) => (
          <div key={rotulo} className="bg-white p-4 rounded-xl shadow-sm border">
            <p className="text-xs text-slate-500 font-bold uppercase">{rotulo}</p>
            <p className={`text-2xl font-bold mt-1 ${cor}`}>{lista.length}</p>
            <p className="text-xs text-slate-500">{formatarMoeda(lista.reduce((a, n) => a + num(n.valor), 0))}</p>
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
            <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
              <tr>
                <th className="text-left px-3 py-2">Emissão</th>
                <th className="text-left px-3 py-2">NFS-e</th>
                <th className="text-left px-3 py-2">Prestador</th>
                <th className="text-left px-3 py-2 hidden lg:table-cell">Município</th>
                <th className="text-left px-3 py-2 hidden xl:table-cell">Serviço</th>
                <th className="text-right px-3 py-2">Valor</th>
                <th className="text-left px-3 py-2">Situação no ERP</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {filtradas.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-slate-500">
                    {notas.length === 0 ? "O robô ainda não trouxe nenhuma NFS-e do portal nacional." : "Nenhuma NFS-e com esse filtro."}
                  </td>
                </tr>
              )}
              {filtradas.slice(0, 500).map((n) => (
                <tr key={n.chave} className={n.cancelada ? "text-slate-400 line-through" : ""}>
                  <td className="px-3 py-2 whitespace-nowrap">{formatarDataSegura(n.emitido_em)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{n.numero}</td>
                  <td className="px-3 py-2">
                    <p className="font-semibold">{n.prestador_nome}</p>
                    <p className="text-xs text-slate-500">{cnpjFmt(n.prestador_cnpj)}</p>
                  </td>
                  <td className="px-3 py-2 hidden lg:table-cell">{n.municipio}</td>
                  <td className="px-3 py-2 hidden xl:table-cell max-w-xs truncate" title={n.servico || ""}>{n.servico}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {formatarMoeda(num(n.valor))}
                    {n.iss_retido && <p className="text-xs text-slate-500">ISS retido</p>}
                  </td>
                  <td className="px-3 py-2">
                    {n.cancelada ? (
                      <span className="text-xs">{n.substituida ? "Substituída" : "Cancelada"}</span>
                    ) : (
                      <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold ${SITUACAO_NFSE[n.situacao_erp].cor}`}>
                        {SITUACAO_NFSE[n.situacao_erp].rotulo}
                        {n.nr_ad ? ` · AD ${n.nr_ad}` : ""}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filtradas.length > 500 && (
          <p className="p-3 text-xs text-slate-500 border-t">Mostrando 500 de {filtradas.length}. Use a busca ou exporte para ver todas.</p>
        )}
      </div>
    </div>
  );
}
