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
  STATUS_ENTRADA_NFSE, SITUACAO_NFSE, filtrarNfse, podeConferirNfse, type EntradaNfse, type FiltroNfse, type NfseRecebida,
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
                <th className="text-left px-3 py-2">Entrada pelo app</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {filtradas.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-6 text-center text-slate-500">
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
                  <td className="px-3 py-2 min-w-[10rem]">
                    <CelulaEntrada
                      nota={n}
                      entrada={entradas.get(n.chave) || null}
                      podeLancar={podeLancar}
                      onConferir={() => setConferindo(n)}
                      onDescartar={() => descartar(n)}
                      onDevolver={() => devolver(n)}
                      onReabrir={() => chamar("nfse_reabrir", { p_chave: n.chave }, "Nota voltou para a fila.")}
                    />
                  </td>
                </tr>
              ))}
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

function CelulaEntrada({
  nota,
  entrada,
  podeLancar,
  onConferir,
  onDescartar,
  onDevolver,
  onReabrir,
}: {
  nota: NfseRecebida;
  entrada: EntradaNfse | null;
  podeLancar: boolean;
  onConferir: () => void;
  onDescartar: () => void;
  onDevolver: () => void;
  onReabrir: () => void;
}) {
  if (!entrada) return <span className="text-xs text-slate-400">—</span>;
  const st = STATUS_ENTRADA_NFSE[entrada.status];
  const botao = "text-xs font-semibold underline-offset-2 hover:underline";
  const vivaNoErp = !nota.cancelada && !["lancada", "sem_financeiro"].includes(nota.situacao_erp);
  if (entrada.sugestao?.bloqueio && entrada.status === "pendente")
    return (
      <p className="text-xs text-slate-500" title={entrada.sugestao.bloqueio}>
        Lançar à mão: {entrada.sugestao.bloqueio.split(":")[0]}
      </p>
    );
  return (
    <div className="space-y-1">
      <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold ${st.cor}`}>
        {st.rotulo}
        {entrada.nr_ad ? ` · AD ${entrada.nr_ad}` : ""}
      </span>
      {entrada.status === "erro" && entrada.mensagem && <p className="text-xs text-red-700">{entrada.mensagem}</p>}
      {entrada.status === "descartada" && entrada.motivo_descarte && <p className="text-xs text-slate-500">{entrada.motivo_descarte}</p>}
      {entrada.nome_fiscal && ["aprovada", "pronta", "gravando", "gravada"].includes(entrada.status) && (
        <p className="text-xs text-slate-500">por {entrada.nome_fiscal}</p>
      )}
      {podeLancar && (
        <div className="flex flex-wrap gap-x-3">
          {podeConferirNfse(nota, entrada) && (
            <button type="button" className={`${botao} text-indigo-700`} onClick={onConferir}>
              {entrada.status === "erro" ? "Corrigir e lançar" : "Conferir e lançar"}
            </button>
          )}
          {["aprovada", "pronta", "erro"].includes(entrada.status) && (
            <button type="button" className={`${botao} text-slate-600`} onClick={onDevolver}>
              Voltar para conferência
            </button>
          )}
          {["pendente", "aprovada", "pronta", "erro"].includes(entrada.status) && (
            <button type="button" className={`${botao} text-slate-600`} onClick={onDescartar}>
              Descartar
            </button>
          )}
          {entrada.status === "descartada" && vivaNoErp && (
            <button type="button" className={`${botao} text-slate-600`} onClick={onReabrir}>
              Voltar para a fila
            </button>
          )}
        </div>
      )}
    </div>
  );
}
