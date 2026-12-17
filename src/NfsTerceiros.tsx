import { linhaClicavel } from "./teclado";
import { avisar, useAviso } from "./aviso";
import { ErroCarga, useDialogos } from "./Dialogos";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Download, FileText, Loader2, Paperclip, RotateCcw, Search, Send, Trash2, XCircle } from "lucide-react";
import { Modal } from "./Modal";
import { BotaoExportar, SeloDiasParados, diasUteisDesde, numCsv, useFiltroSalvo } from "./modulos_lista";
import { supabase } from "./supabase";
import { NfsePortalNacional } from "./NfsePortalNacional";
import { exportarCsv, formatarDataSegura, formatarMoeda, normalizarNomeArquivo } from "./utils";
import type { Usuario } from "./types";
import { formatarNumero, lerNumero } from "./numero";
import { CampoMoeda } from "./CampoMoeda";
import { mensagemErro } from "./erros";
import EntradaArquivos from "./EntradaArquivos";
import {
  decodificarXml,
  diferencasXml,
  formatarDocumento,
  leituraUtil,
  lerNfXml,
  mesmoDocumento,
  resumoXml,
  type CampoXml,
  type LeituraNfXml,
} from "./nfXml";
import {
  FORMAS_PAGAMENTO,
  TIPOS_CHAVE_PIX,
  TIPOS_CONTA,
  erroPagamento,
  limparPagamento,
  resumoPagamento,
  type DadosPagamento,
  type FormaPagamento,
} from "./nfPagamento";

// NFs de terceiros (2026-10-15): pedidos de compra de SERVICO da obra espelhados do ERP pelo robo
// (obra_servicos_parcelas, uma linha por parcela, inclusive pedidos encerrados) e as NFs que o gestor
// encaminha pelo app (nfs_terceiros) para o fiscal/financeiro lancar e pagar. O banco avisa (sino/push e
// e-mail com a NF anexada); o robo marca "lancada" (AD no ERP) e "paga" (contas a pagar).
// Gravacoes so pelas funcoes do banco: nft_encaminhar, nft_devolver, nft_cancelar.

export interface ParcelaServico {
  nr_pedido: number;
  nr_solicitacao: number;
  situacao_pedido: "ativo" | "encerrado" | "nao_liberado";
  data_pedido: string | null;
  cod_fornecedor: number | null;
  fornecedor: string | null;
  cnpj: string | null;
  codigo_material: string | null;
  descricao: string | null;
  valor: number | null;
  data_entrega: string | null;
  situacao: "aberta" | "recebida" | "cancelada";
  nr_ad: number | null;
  numero_nf: string | null;
  serie_nf: string | null;
  data_emissao: string | null;
  data_recebimento: string | null;
  vencimento: string | null;
  data_pagamento: string | null;
  valor_nf: number | null;
}

type StatusNf = "encaminhada" | "devolvida" | "lancada" | "paga" | "cancelada";

export interface NfTerceiros {
  id: string;
  numero: number;
  id_obra: string;
  codigo_obra: string;
  nr_pedido: number;
  cod_fornecedor: number;
  fornecedor: string;
  cnpj: string | null;
  numero_nf: string;
  data_emissao: string;
  valor: number;
  vencimento: string;
  observacao: string | null;
  arquivo_caminho: string;
  arquivo_nome: string;
  // NF, boleto, fatura... (o 1o e o arquivo da NF; NFs antigas tem so arquivo_caminho/arquivo_nome)
  anexos?: AnexoNf[] | null;
  // como pagar (29/10; NFs antigas nao tem)
  forma_pagamento?: FormaPagamento | null;
  dados_pagamento?: DadosPagamento | null;
  status: StatusNf;
  id_encaminhou: string | null;
  nome_encaminhou: string | null;
  encaminhado_em: string;
  motivo_devolucao: string | null;
  devolvido_em?: string | null;
  nome_devolveu: string | null;
  motivo_cancelamento: string | null;
  nr_ad: number | null;
  data_lancamento: string | null;
  data_pagamento: string | null;
}

const STATUS_NF: Record<StatusNf, { rotulo: string; classe: string }> = {
  encaminhada: { rotulo: "Encaminhada", classe: "bg-blue-50 text-blue-700 border-blue-200" },
  devolvida: { rotulo: "Devolvida", classe: "bg-red-50 text-red-700 border-red-200" },
  lancada: { rotulo: "Lançada no ERP", classe: "bg-amber-50 text-amber-700 border-amber-200" },
  paga: { rotulo: "Paga", classe: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  cancelada: { rotulo: "Cancelada", classe: "bg-slate-100 text-slate-500 border-slate-200" },
};

const SITUACAO_PEDIDO: Record<ParcelaServico["situacao_pedido"], { rotulo: string; classe: string }> = {
  ativo: { rotulo: "Ativo", classe: "bg-blue-50 text-blue-700 border-blue-200" },
  nao_liberado: { rotulo: "Não liberado", classe: "bg-amber-50 text-amber-700 border-amber-200" },
  encerrado: { rotulo: "Encerrado", classe: "bg-slate-100 text-slate-500 border-slate-200" },
};

const BUCKET = "nf-terceiros";
const num = (v: unknown) => Number(v || 0);
const data = (v?: string | null) => (v ? formatarDataSegura(v) : "-");
const fmtDataHora = (v?: string | null) =>
  v ? new Date(v).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
const hojeISO = () => new Date().toLocaleDateString("sv-SE");

// data AAAA-MM-DD + n dias (meio-dia local: sem pular dia em horario de verao)
const somarDias = (iso: string, dias: number) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + dias);
  return d.toLocaleDateString("sv-SE");
};

// botoes de sugestao de vencimento no "Encaminhar NF", pelo tipo da NF (dias a partir de hoje)
const PRAZOS_VENCIMENTO = [
  { rotulo: "Material", dias: 28 },
  { rotulo: "Supervisão", dias: 10 },
  { rotulo: "Mão de obra", dias: 15 },
];

export const BadgeStatusNf = ({ status }: { status: StatusNf }) => (
  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${STATUS_NF[status]?.classe}`}>
    {STATUS_NF[status]?.rotulo || status}
  </span>
);

// NF aberta = ainda tem etapa a cumprir (lancar, corrigir ou pagar)
const NF_ABERTA: StatusNf[] = ["encaminhada", "devolvida", "lancada"];
// desde quando a NF esta na etapa atual: encaminhada (ou reenviada) -> encaminhado_em; devolvida -> devolvido_em;
// lancada (a pagar) -> data do lancamento no ERP
const desdeEtapaNf = (n: NfTerceiros) =>
  n.status === "devolvida" ? n.devolvido_em || n.encaminhado_em : n.status === "lancada" ? n.data_lancamento || n.encaminhado_em : n.encaminhado_em;

export interface AnexoNf {
  caminho: string;
  nome: string;
  url?: string | null;
  tamanho?: number | null;
}

const MAX_ANEXOS = 10;
const MAX_ARQUIVO = 15 * 1048576;
const MAX_TOTAL = 20 * 1048576; // limite para caber no e-mail ao fiscal/financeiro

const anexosDa = (nf: NfTerceiros): AnexoNf[] =>
  nf.anexos?.length ? nf.anexos : nf.arquivo_caminho ? [{ caminho: nf.arquivo_caminho, nome: nf.arquivo_nome }] : [];

const tamanhoTxt = (bytes?: number | null) =>
  !bytes ? "" : bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1).replace(".", ",")} MB`;

const abrirArquivo = async (caminho: string) => {
  const { data: d, error } = await supabase.storage.from(BUCKET).createSignedUrl(caminho, 300);
  if (error || !d?.signedUrl) return avisar.erro("Não foi possível abrir o arquivo.");
  window.open(d.signedUrl, "_blank");
};

// resumo de um pedido de servico (soma das parcelas)
export interface PedidoServico {
  nr_pedido: number;
  cod_fornecedor: number | null;
  fornecedor: string | null;
  cnpj: string | null;
  situacao_pedido: ParcelaServico["situacao_pedido"];
  data_pedido: string | null;
  parcelas: ParcelaServico[];
  valor: number;
  lancado: number;
  pago: number;
  saldo: number;
}

export function agruparPedidos(parcelas: ParcelaServico[]): PedidoServico[] {
  const mapa = new Map<number, PedidoServico>();
  for (const p of parcelas) {
    let ped = mapa.get(p.nr_pedido);
    if (!ped) {
      ped = { nr_pedido: p.nr_pedido, cod_fornecedor: p.cod_fornecedor, fornecedor: p.fornecedor, cnpj: p.cnpj, situacao_pedido: p.situacao_pedido,
        data_pedido: p.data_pedido, parcelas: [], valor: 0, lancado: 0, pago: 0, saldo: 0 };
      mapa.set(p.nr_pedido, ped);
    }
    ped.parcelas.push(p);
    if (p.situacao !== "cancelada") ped.valor += num(p.valor);
    if (p.situacao === "recebida") ped.lancado += num(p.valor_nf ?? p.valor);
    if (p.data_pagamento) ped.pago += num(p.valor_nf ?? p.valor);
  }
  for (const ped of mapa.values()) ped.saldo = Math.max(ped.valor - ped.lancado, 0);
  return [...mapa.values()].sort((a, b) => b.nr_pedido - a.nr_pedido);
}

// ------------------------------------------------------------------------------------------------
// Secao "Servicos (terceiros)" da aba Compras da obra
// ------------------------------------------------------------------------------------------------
export function ServicosTerceirosObra({
  idObra,
  codigoObra,
  usuario,
  podeEncaminhar,
  somenteConsulta = false,
}: {
  idObra: string;
  codigoObra: string;
  usuario: Usuario | null;
  podeEncaminhar: boolean;
  somenteConsulta?: boolean;
}) {
  const [parcelas, setParcelas] = useState<ParcelaServico[] | null>(null);
  const [nfs, setNfs] = useState<NfTerceiros[]>([]);
  const [erro, setErro] = useState("");
  const [filtro, setFiltro] = useState<"abertos" | "encerrado" | "todos">("abertos");
  const [busca, setBusca] = useState("");
  const [abertos, setAbertos] = useState<Set<number>>(new Set());
  const [encaminhar, setEncaminhar] = useState<{ pedido: PedidoServico; devolvida?: NfTerceiros } | null>(null);
  const [detalhe, setDetalhe] = useState<string | null>(null);

  const carregar = async () => {
    const [p, n] = await Promise.all([
      supabase.from("obra_servicos_parcelas").select("*").eq("id_obra", idObra).order("nr_pedido", { ascending: false }).order("nr_solicitacao"),
      supabase.from("nfs_terceiros").select("*").eq("id_obra", idObra).order("encaminhado_em", { ascending: false }),
    ]);
    if (p.error || n.error) {
      // nao mostra "nenhum pedido" quando a carga falhou: mantem o que havia e mostra o erro
      setErro(p.error ? "Não foi possível carregar os pedidos de serviço." : "Não foi possível carregar as NFs encaminhadas.");
      setParcelas((ant) => ant ?? []);
    } else setErro("");
    if (!p.error) setParcelas((p.data as ParcelaServico[]) || []);
    if (!n.error) setNfs((n.data as NfTerceiros[]) || []);
  };
  useEffect(() => {
    setParcelas(null);
    carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idObra]);

  const pedidos = useMemo(() => agruparPedidos(parcelas || []), [parcelas]);
  if (parcelas === null)
    return (
      <p className="text-sm text-slate-500 flex items-center gap-2 p-6">
        <Loader2 className="animate-spin" size={16} /> Carregando os pedidos de serviço…
      </p>
    );

  const termo = busca.trim().toLowerCase();
  const filtrados = pedidos.filter((p) => {
    if (filtro === "abertos" && p.situacao_pedido === "encerrado") return false;
    if (filtro === "encerrado" && p.situacao_pedido !== "encerrado") return false;
    if (termo && ![p.nr_pedido, p.fornecedor, p.cnpj, ...p.parcelas.map((x) => `${x.descricao} ${x.numero_nf || ""}`)].join(" ").toLowerCase().includes(termo))
      return false;
    return true;
  });
  const nfsDoPedido = (nr: number) => nfs.filter((n) => n.nr_pedido === nr);
  const pendentesApp = nfs.filter((n) => n.status === "encaminhada" || n.status === "devolvida");
  const ativos = pedidos.filter((p) => p.situacao_pedido !== "encerrado");
  const indicadores: [string, string, string, string][] = [
    ["Pedidos de serviço ativos", String(ativos.length), formatarMoeda(ativos.reduce((a, p) => a + p.valor, 0)), "text-blue-700"],
    ["Saldo a receber em NF", formatarMoeda(ativos.reduce((a, p) => a + p.saldo, 0)), "pedidos ativos", "text-slate-700"],
    ["NFs aguardando lançamento", String(pendentesApp.length), "encaminhadas pelo app", pendentesApp.length ? "text-amber-700" : "text-slate-600"],
    ["Pedidos encerrados", String(pedidos.length - ativos.length), "histórico", "text-slate-500"],
  ];
  const alternar = (nr: number) =>
    setAbertos((s) => {
      const novo = new Set(s);
      if (novo.has(nr)) novo.delete(nr);
      else novo.add(nr);
      return novo;
    });

  return (
    <div className="space-y-4 animate-in fade-in">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {indicadores.map(([rotulo, valor, sub, cor]) => (
          <div key={rotulo} className="bg-white p-4 rounded-xl shadow-sm border">
            <p className="text-xs text-slate-500 font-bold uppercase">{rotulo}</p>
            <p className={`text-2xl font-bold mt-1 ${cor}`}>{valor}</p>
            <p className="text-xs text-slate-500">{sub}</p>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
        <div className="p-4 border-b flex flex-col lg:flex-row lg:items-center gap-3 justify-between">
          <div>
            <h3 className="font-bold text-lg">Serviços de terceiros</h3>
            <p className="text-xs text-slate-500">
              Pedidos de compra de serviço da obra no ERP, com as NFs recebidas, vencimento e pagamento.
              {!somenteConsulta && <> Use "Encaminhar NF" para mandar a NF do prestador ao fiscal e ao financeiro.</>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <select value={filtro} onChange={(e) => setFiltro(e.target.value as any)} className="border rounded-lg px-2 py-1.5 bg-white">
              <option value="abertos">Ativos</option>
              <option value="encerrado">Encerrados</option>
              <option value="todos">Todos</option>
            </select>
            <div className="relative">
              <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Pedido, fornecedor, NF…" aria-label="Buscar pedidos" className="border rounded-lg pl-7 pr-2 py-1.5 w-full sm:w-52" />
            </div>
            <button
              onClick={() =>
                exportarCsv(
                  `servicos_obra_${codigoObra}`,
                  ["Pedido", "Situação pedido", "Data pedido", "Fornecedor", "CNPJ", "Solicitação", "Serviço", "Valor", "Entrega prevista", "Situação parcela",
                    "NF", "Emissão", "Recebimento", "Vencimento", "Pagamento", "Valor NF"],
                  filtrados.flatMap((p) =>
                    p.parcelas.map((x) => [
                      p.nr_pedido, SITUACAO_PEDIDO[p.situacao_pedido].rotulo, data(p.data_pedido), p.fornecedor || "", p.cnpj || "", x.nr_solicitacao,
                      x.descricao || "", String(num(x.valor)).replace(".", ","), data(x.data_entrega), x.situacao, x.numero_nf || "", data(x.data_emissao),
                      data(x.data_recebimento), data(x.vencimento), data(x.data_pagamento), x.valor_nf != null ? String(x.valor_nf).replace(".", ",") : "",
                    ]),
                  ),
                )
              }
              className="px-3 py-1.5 rounded-lg border text-slate-600 hover:bg-slate-50 flex items-center gap-1"
            >
              <Download size={13} /> Exportar
            </button>
          </div>
        </div>
        {erro && (
          <ErroCarga
            compacto
            mensagem={pedidos.length ? `${erro} Mostrando a última lista carregada.` : erro}
            onTentar={carregar}
          />
        )}
        {/* celular: cartoes (toque abre as parcelas) */}
        <ul className="md:hidden divide-y">
          {filtrados.length === 0 && !(erro && pedidos.length === 0) && (
            <li className="p-6 text-center text-sm text-slate-500">
              {pedidos.length === 0 ? "Nenhum pedido de serviço para esta obra no ERP." : "Nenhum pedido com esses filtros."}
            </li>
          )}
          {filtrados.map((p) => {
            const doApp = nfsDoPedido(p.nr_pedido);
            const pend = doApp.filter((n) => n.status === "encaminhada" || n.status === "devolvida").length;
            const exp = abertos.has(p.nr_pedido);
            return (
              <li key={p.nr_pedido} className="px-3 py-3">
                <button type="button" onClick={() => alternar(p.nr_pedido)} aria-expanded={exp} className="w-full text-left">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-slate-800 flex items-center gap-1 min-w-0">
                      {exp ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />} Pedido {p.nr_pedido}
                    </p>
                    <span className="font-bold tabular-nums whitespace-nowrap">{formatarMoeda(p.valor)}</span>
                  </div>
                  <p className="text-sm text-slate-600 mt-0.5">{p.fornecedor || "-"}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Lançado {formatarMoeda(p.lancado)} · pago {formatarMoeda(p.pago)} · saldo <b>{formatarMoeda(p.saldo)}</b>
                  </p>
                  <div className="flex flex-wrap items-center gap-2 mt-2">
                    <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${SITUACAO_PEDIDO[p.situacao_pedido].classe}`}>
                      {SITUACAO_PEDIDO[p.situacao_pedido].rotulo}
                    </span>
                    {pend > 0 && <span className="text-xs text-amber-700">{pend} NF(s) aguardando lançamento</span>}
                  </div>
                </button>
                {exp && (
                  <div className="mt-2 space-y-2">
                    <ul className="border rounded-lg divide-y bg-slate-50/60 text-xs">
                      {p.parcelas.map((x) => (
                        <li key={x.nr_solicitacao} className={`px-2 py-1.5 ${x.situacao === "cancelada" ? "text-slate-500 line-through" : "text-slate-700"}`}>
                          <span className="font-semibold">{x.nr_solicitacao}</span> {x.descricao} · {formatarMoeda(x.valor)}
                          <span className="block text-slate-500">
                            {x.numero_nf ? `NF ${x.numero_nf}` : x.situacao === "cancelada" ? "cancelada" : "aguardando NF"}
                            {x.vencimento ? ` · vence ${data(x.vencimento)}` : ""}
                            {x.data_pagamento ? ` · pago ${data(x.data_pagamento)}` : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {doApp.map((n) => (
                      <button key={n.id} onClick={() => setDetalhe(n.id)} className="w-full text-left border rounded-lg px-3 py-2 bg-white text-xs">
                        <span className="font-semibold">NF {n.numero_nf}</span> · {formatarMoeda(n.valor)} · vence {data(n.vencimento)}{" "}
                        <BadgeStatusNf status={n.status} />
                      </button>
                    ))}
                  </div>
                )}
                {podeEncaminhar && p.situacao_pedido !== "encerrado" && (
                  <button
                    onClick={() => setEncaminhar({ pedido: p })}
                    className="mt-2 w-full px-3 py-2 rounded-lg bg-[#2A6377] text-white text-sm font-bold flex items-center justify-center gap-1"
                  >
                    <Send size={14} /> Encaminhar NF
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {/* computador: tabela */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-[13px] min-w-[1000px]">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left">Pedido</th>
                <th className="px-3 py-2 text-left">Fornecedor</th>
                <th className="px-3 py-2 text-right">Valor do pedido</th>
                <th className="px-3 py-2 text-right">NFs lançadas</th>
                <th className="px-3 py-2 text-right">Pago</th>
                <th className="px-3 py-2 text-right">Saldo</th>
                <th className="px-3 py-2 text-center">Situação</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {filtrados.length === 0 && !(erro && pedidos.length === 0) && (
                <tr>
                  <td colSpan={8} className="p-6 text-center text-slate-500">
                    {pedidos.length === 0 ? "Nenhum pedido de serviço para esta obra no ERP." : "Nenhum pedido com esses filtros."}
                  </td>
                </tr>
              )}
              {filtrados.map((p) => {
                const doApp = nfsDoPedido(p.nr_pedido);
                return (
                  <FragmentoPedido
                    key={p.nr_pedido}
                    pedido={p}
                    aberto={abertos.has(p.nr_pedido)}
                    nfsApp={doApp}
                    pendentes={doApp.filter((n) => n.status === "encaminhada" || n.status === "devolvida").length}
                    podeEncaminhar={podeEncaminhar && p.situacao_pedido !== "encerrado"}
                    onAlternar={() => alternar(p.nr_pedido)}
                    onEncaminhar={() => setEncaminhar({ pedido: p })}
                    onAbrirNf={setDetalhe}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="px-4 py-2 text-xs text-slate-500 border-t">
          {filtrados.length} de {pedidos.length} pedido(s) de serviço · atualizado pelo ERP a cada 5 minutos.
        </p>
      </div>

      {encaminhar && (
        <ModalEncaminharNf
          idObra={idObra}
          pedido={encaminhar.pedido}
          devolvida={encaminhar.devolvida}
          onFechar={() => setEncaminhar(null)}
          onFeito={() => {
            setEncaminhar(null);
            carregar();
          }}
        />
      )}
      {detalhe && (
        <DetalheNfTerceiros
          id={detalhe}
          usuario={usuario}
          somenteConsulta={somenteConsulta}
          onFechar={() => setDetalhe(null)}
          onAlterada={carregar}
          onReenviar={(nf) => {
            const ped = pedidos.find((x) => x.nr_pedido === nf.nr_pedido);
            setDetalhe(null);
            if (ped) setEncaminhar({ pedido: ped, devolvida: nf });
          }}
        />
      )}
    </div>
  );
}

function FragmentoPedido({
  pedido: p,
  aberto,
  nfsApp,
  pendentes,
  podeEncaminhar,
  onAlternar,
  onEncaminhar,
  onAbrirNf,
}: {
  pedido: PedidoServico;
  aberto: boolean;
  nfsApp: NfTerceiros[];
  pendentes: number;
  podeEncaminhar: boolean;
  onAlternar: () => void;
  onEncaminhar: () => void;
  onAbrirNf: (id: string) => void;
}) {
  const hoje = hojeISO();
  return (
    <>
      <tr className="border-t hover:bg-slate-50 align-top cursor-pointer" {...linhaClicavel(onAlternar)}>
        <td className="px-3 py-2 whitespace-nowrap">
          <span className="font-semibold flex items-center gap-1">
            {aberto ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {p.nr_pedido}
          </span>
          <span className="block text-xs text-slate-500 ml-5">cadastro {data(p.data_pedido)}</span>
        </td>
        <td className="px-3 py-2">
          <b>{p.fornecedor || "-"}</b>
          <span className="block text-xs text-slate-500">
            {p.cnpj ? `CNPJ ${p.cnpj} · ` : ""}
            {p.parcelas[0]?.descricao}
          </span>
        </td>
        <td className="px-3 py-2 text-right whitespace-nowrap">
          {formatarMoeda(p.valor)}
          <span className="block text-xs text-slate-500">{p.parcelas.length} parcela(s)</span>
        </td>
        <td className="px-3 py-2 text-right whitespace-nowrap">{formatarMoeda(p.lancado)}</td>
        <td className="px-3 py-2 text-right whitespace-nowrap">{formatarMoeda(p.pago)}</td>
        <td className="px-3 py-2 text-right whitespace-nowrap font-semibold">{formatarMoeda(p.saldo)}</td>
        <td className="px-3 py-2 text-center">
          <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${SITUACAO_PEDIDO[p.situacao_pedido].classe}`}>
            {SITUACAO_PEDIDO[p.situacao_pedido].rotulo}
          </span>
          {pendentes > 0 && <span className="block text-xs text-amber-700 mt-1">{pendentes} NF(s) aguardando lançamento</span>}
        </td>
        <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
          {podeEncaminhar && (
            <button onClick={onEncaminhar} className="px-3 py-1.5 rounded-lg bg-[#2A6377] text-white text-xs font-bold flex items-center gap-1 whitespace-nowrap">
              <Send size={13} /> Encaminhar NF
            </button>
          )}
        </td>
      </tr>
      {aberto && (
        <tr className="bg-slate-50/60">
          <td colSpan={8} className="px-4 py-3">
            <table className="w-full text-xs bg-white border rounded-lg">
              <thead className="text-slate-500">
                <tr>
                  <th className="px-2 py-1.5 text-left">Solicitação / serviço</th>
                  <th className="px-2 py-1.5 text-right">Valor</th>
                  <th className="px-2 py-1.5 text-center">Entrega prevista</th>
                  <th className="px-2 py-1.5 text-left">NF</th>
                  <th className="px-2 py-1.5 text-center">Emissão</th>
                  <th className="px-2 py-1.5 text-center">Recebimento</th>
                  <th className="px-2 py-1.5 text-center">Vencimento</th>
                  <th className="px-2 py-1.5 text-center">Pagamento</th>
                </tr>
              </thead>
              <tbody>
                {p.parcelas.map((x) => {
                  const vencida = x.situacao === "recebida" && !x.data_pagamento && x.vencimento && x.vencimento < hoje;
                  return (
                    <tr key={x.nr_solicitacao} className={`border-t ${x.situacao === "cancelada" ? "text-slate-500 line-through" : ""}`}>
                      <td className="px-2 py-1.5">
                        {x.nr_solicitacao} <span className="text-slate-500">{x.descricao}</span>
                      </td>
                      <td className="px-2 py-1.5 text-right whitespace-nowrap">{formatarMoeda(x.valor)}</td>
                      <td className="px-2 py-1.5 text-center whitespace-nowrap">{data(x.data_entrega)}</td>
                      <td className="px-2 py-1.5 whitespace-nowrap">
                        {x.numero_nf ? (
                          <>
                            NF {x.numero_nf} <span className="text-slate-500">{x.serie_nf}</span>
                            {x.valor_nf != null && num(x.valor_nf) !== num(x.valor) && <span className="block text-xs text-slate-500">{formatarMoeda(x.valor_nf)}</span>}
                          </>
                        ) : (
                          <span className="text-slate-500">{x.situacao === "cancelada" ? "cancelada" : "aguardando NF"}</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-center whitespace-nowrap">{data(x.data_emissao)}</td>
                      <td className="px-2 py-1.5 text-center whitespace-nowrap">{data(x.data_recebimento)}</td>
                      <td className={`px-2 py-1.5 text-center whitespace-nowrap ${vencida ? "text-red-600 font-semibold" : ""}`}>
                        {data(x.vencimento)}
                        {vencida && <AlertTriangle size={11} className="inline ml-1 -mt-0.5" />}
                      </td>
                      <td className="px-2 py-1.5 text-center whitespace-nowrap">
                        {x.data_pagamento ? <span className="text-emerald-700 font-semibold">{data(x.data_pagamento)}</span> : "-"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {nfsApp.length > 0 && (
              <div className="mt-3">
                <p className="text-xs font-bold uppercase text-slate-500 mb-1">NFs encaminhadas pelo app</p>
                <div className="flex flex-wrap gap-2">
                  {nfsApp.map((n) => (
                    <button key={n.id} onClick={() => onAbrirNf(n.id)} className="text-left border rounded-lg px-3 py-2 bg-white hover:border-[#2A6377] text-xs">
                      <span className="font-semibold">NF {n.numero_nf}</span> · {formatarMoeda(n.valor)} · vence {data(n.vencimento)} <BadgeStatusNf status={n.status} />
                      <span className="block text-xs text-slate-500">
                        por {n.nome_encaminhou} em {fmtDataHora(n.encaminhado_em)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------------------------
// Encaminhar NF (nova ou reenvio de devolvida)
// ------------------------------------------------------------------------------------------------
function ModalEncaminharNf({
  idObra,
  pedido,
  devolvida,
  onFechar,
  onFeito,
}: {
  idObra: string;
  pedido: PedidoServico;
  devolvida?: NfTerceiros;
  onFechar: () => void;
  onFeito: () => void;
}) {
  const [numero, setNumero] = useState(devolvida?.numero_nf || "");
  const [emissao, setEmissao] = useState(devolvida?.data_emissao || "");
  const [valor, setValor] = useState(devolvida ? String(devolvida.valor).replace(".", ",") : "");
  const [vencimento, setVencimento] = useState(devolvida?.vencimento || "");
  const [obs, setObs] = useState(devolvida?.observacao || "");
  const [forma, setForma] = useState<FormaPagamento | "">(devolvida?.forma_pagamento || "");
  const [pagto, setPagto] = useState<DadosPagamento>(devolvida?.dados_pagamento || {});
  const mudarPagto = (k: keyof DadosPagamento) => (v: string) => setPagto((d) => ({ ...d, [k]: v }));
  // anexos ja enviados (reenvio de NF devolvida) que o gestor mantem + arquivos novos escolhidos agora
  const [mantidos, setMantidos] = useState<AnexoNf[]>(devolvida ? anexosDa(devolvida) : []);
  const [novos, setNovos] = useState<File[]>([]);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  // alteracoes nao enviadas (pergunta antes de fechar)
  const [sujo, setSujo] = useState(false);
  // depois de tentar encaminhar, os campos obrigatorios vazios ficam marcados (some sozinho ao preencher)
  const [tentou, setTentou] = useState(false);
  // XML da nota anexado agora (so arquivo novo: anexo ja enviado de NF devolvida nao e baixado para ler)
  const [xml, setXml] = useState<{ arquivo: File; leitura: LeituraNfXml | null } | null>(null);
  const aviso = useAviso();
  const { confirmar } = useDialogos();

  const ehXml = (f: File) => /\.xml$/i.test(f.name) || /xml/i.test(f.type);
  // le uma vez, quando o arquivo entra; preenche so campo vazio (reenvio de devolvida: nunca sobrescreve)
  const lerXml = async (arq: File) => {
    let leitura: LeituraNfXml | null = null;
    try {
      leitura = lerNfXml(decodificarXml(new Uint8Array(await arq.arrayBuffer())));
    } catch {
      leitura = null;
    }
    setXml({ arquivo: arq, leitura });
    if (!leituraUtil(leitura)) return;
    const l = leitura;
    if (l.numero) setNumero((v) => (v.trim() ? v : l.numero!));
    if (l.emissao) setEmissao((v) => v || l.emissao!);
    if (l.valor !== undefined) setValor((v) => (lerNumero(v) ? v : formatarNumero(l.valor)));
  };
  const adicionarArquivos = (escolhidos: File[]) => {
    setSujo(true);
    const unicos = escolhidos.filter((f) => !novos.some((x) => x.name === f.name && x.size === f.size));
    setNovos((l) => [...l, ...unicos.filter((f) => !l.some((x) => x.name === f.name && x.size === f.size))]);
    const primeiroXml = unicos.find(ehXml);
    if (!xml && primeiroXml) void lerXml(primeiroXml);
  };
  const removerNovo = (f: File) => {
    setSujo(true);
    const resto = novos.filter((x) => x !== f);
    setNovos(resto);
    if (xml?.arquivo === f) {
      setXml(null);
      const outro = resto.find(ehXml);
      if (outro) void lerXml(outro);
    }
  };

  const listaAnexos = [
    ...mantidos.map((a) => ({ chave: a.caminho, nome: a.nome, tamanho: a.tamanho, remover: () => (setSujo(true), setMantidos((l) => l.filter((x) => x !== a))) })),
    ...novos.map((f, i) => ({ chave: `novo-${i}-${f.name}`, nome: f.name, tamanho: f.size, remover: () => removerNovo(f) })),
  ];
  // leitura unica (src/numero.ts): "850.00" e 850, nao 85.000; invalido vale 0 e cai no "Informe o valor"
  const valorNum = lerNumero(valor) || 0;
  const lido = xml && leituraUtil(xml.leitura) ? xml.leitura : null;
  const xmlIlegivel = Boolean(xml) && !lido;
  const difsXml = lido ? diferencasXml(lido, { numero, emissao, valor: valorNum || null }) : [];
  const cnpjOutro = lido?.cnpjEmitente && pedido.cnpj && !mesmoDocumento(lido.cnpjEmitente, pedido.cnpj) ? lido.cnpjEmitente : "";
  const usarDoXml = (campo: CampoXml) => {
    if (!lido) return;
    setSujo(true);
    if (campo === "numero" && lido.numero) setNumero(lido.numero);
    if (campo === "emissao" && lido.emissao) setEmissao(lido.emissao);
    if (campo === "valor" && lido.valor !== undefined) setValor(formatarNumero(lido.valor));
  };
  const notaXml = (campo: CampoXml) => {
    const d = difsXml.find((x) => x.campo === campo);
    if (!d) return null;
    return (
      <p className="mt-1 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
        No XML: <b>{d.doXml}</b>{" "}
        <button type="button" onClick={() => usarDoXml(campo)} className="font-semibold text-[#2A6377] underline">
          Usar o valor do XML
        </button>
      </p>
    );
  };
  const faltaAnexo = !mantidos.length && !novos.length;
  const errosCampo = {
    numero: tentou && !numero.trim() ? "Informe o número." : "",
    emissao: tentou && !emissao ? "Informe a data de emissão." : "",
    valor: tentou && valorNum <= 0 ? "Informe o valor." : "",
    vencimento: tentou && !vencimento ? "Informe o vencimento." : "",
    forma: tentou && !forma ? "Escolha a forma de pagamento." : "",
    anexos: tentou && faltaAnexo ? "Anexe a NF." : "",
  };
  const acimaDoSaldo = valorNum > pedido.saldo + 0.005;
  const hoje = hojeISO();
  const vencePerto = Boolean(vencimento) && vencimento <= new Date(Date.now() + 3 * 86400000).toLocaleDateString("sv-SE");

  const enviar = async () => {
    setErro("");
    setTentou(true);
    if (!numero.trim()) return setErro("Informe o número da NF.");
    if (!emissao) return setErro("Informe a data de emissão.");
    if (valorNum <= 0) return setErro("Informe o valor da NF.");
    if (!vencimento) return setErro("Informe o vencimento.");
    const errPagto = erroPagamento(forma, pagto);
    if (errPagto) return setErro(errPagto);
    if (!mantidos.length && !novos.length) return setErro("Anexe a NF (PDF ou imagem).");
    if (mantidos.length + novos.length > MAX_ANEXOS) return setErro(`No máximo ${MAX_ANEXOS} anexos.`);
    const grande = novos.find((f) => f.size > MAX_ARQUIVO);
    if (grande) return setErro(`${grande.name} passa de 15 MB.`);
    if (novos.reduce((t, f) => t + f.size, 0) + mantidos.reduce((t, a) => t + (a.tamanho || 0), 0) > MAX_TOTAL)
      return setErro("Os anexos passam de 20 MB no total (limite do e-mail). Reduza ou compacte os arquivos.");
    // conferencia com o XML: so pergunta, nunca bloqueia (o leitor pode errar num layout novo de prefeitura)
    if (
      cnpjOutro &&
      !(await confirmar({
        titulo: "XML de outro CNPJ",
        texto: `O XML é de outro CNPJ: ${formatarDocumento(cnpjOutro)}${lido?.nomeEmitente ? ` (${lido.nomeEmitente})` : ""}.\nO pedido é de ${formatarDocumento(pedido.cnpj)} (${pedido.fornecedor}).\n\nConfira se escolheu o pedido certo e anexou o XML certo.`,
        rotuloConfirmar: "Encaminhar assim mesmo",
        rotuloCancelar: "Revisar",
      }))
    )
      return;
    if (
      difsXml.length &&
      !(await confirmar({
        titulo: "Dados diferentes do XML",
        texto: `O que foi digitado não bate com o XML anexado:\n${difsXml.map((d) => `• ${d.rotulo}: digitado ${d.digitado}, no XML ${d.doXml}`).join("\n")}\n\nA NF só é ligada ao lançamento no ERP com número e data de emissão iguais aos da nota.`,
        rotuloConfirmar: "Encaminhar assim mesmo",
        rotuloCancelar: "Revisar",
      }))
    )
      return;
    if (
      acimaDoSaldo &&
      !(await confirmar({
        titulo: "Valor acima do saldo do pedido",
        texto: `O valor (${formatarMoeda(valorNum)}) passa do saldo do pedido ${pedido.nr_pedido} (${formatarMoeda(pedido.saldo)}). Encaminhar assim mesmo?`,
        rotuloConfirmar: "Encaminhar assim mesmo",
        rotuloCancelar: "Revisar valor",
      }))
    )
      return;
    // boleto com 1 anexo so: o botao de confirmar segue com o envio; "Anexar boleto" volta para o formulario
    if (
      forma === "boleto" &&
      mantidos.length + novos.length < 2 &&
      !(await confirmar({
        titulo: "Pagamento por boleto, mas só há 1 anexo",
        texto: "O boleto está no mesmo arquivo da NF?",
        rotuloConfirmar: "Está no mesmo arquivo",
        rotuloCancelar: "Anexar boleto",
      }))
    )
      return;
    setEnviando(true);
    const enviados: string[] = [];
    try {
      const lista: AnexoNf[] = mantidos.map((a) => ({ ...a }));
      for (const [i, arq] of novos.entries()) {
        const caminho = `nf/${idObra}/${Date.now()}_${i}_${normalizarNomeArquivo(arq.name)}`;
        const { error } = await supabase.storage.from(BUCKET).upload(caminho, arq);
        if (error) throw new Error(`Não foi possível enviar ${arq.name}: ${mensagemErro(error)}`);
        enviados.push(caminho);
        lista.push({ caminho, nome: arq.name, tamanho: arq.size });
      }
      // links temporarios que o robo usa para anexar os arquivos no e-mail (ele nao tem acesso direto ao Storage)
      for (const a of lista) {
        const { data: assinado, error: errUrl } = await supabase.storage.from(BUCKET).createSignedUrl(a.caminho, 7 * 86400);
        if (errUrl || !assinado?.signedUrl) throw new Error(`Não foi possível preparar ${a.nome} para o e-mail.`);
        a.url = assinado.signedUrl;
      }
      const { error } = await supabase.rpc("nft_encaminhar", {
        p_id: devolvida?.id || null,
        p_id_obra: idObra,
        p_nr_pedido: pedido.nr_pedido,
        p_numero_nf: numero.trim(),
        p_data_emissao: emissao,
        p_valor: valorNum,
        p_vencimento: vencimento,
        p_observacao: obs,
        p_arquivo_caminho: lista[0].caminho,
        p_arquivo_nome: lista[0].nome,
        p_arquivo_url: lista[0].url,
        p_anexos: lista,
        p_forma_pagamento: forma,
        p_dados_pagamento: limparPagamento(forma as FormaPagamento, pagto),
      });
      if (error) throw error;
      aviso.sucesso(
        devolvida
          ? `NF ${numero.trim()} corrigida e reenviada ao fiscal e ao financeiro.`
          : `NF ${numero.trim()} (${formatarMoeda(valorNum)}) encaminhada ao fiscal e ao financeiro.`,
      );
      onFeito();
    } catch (e) {
      if (enviados.length) await supabase.storage.from(BUCKET).remove(enviados);
      setErro(mensagemErro(e));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Modal
      titulo={devolvida ? "Reenviar NF devolvida" : "Encaminhar NF de terceiros"}
      subtitulo="Vai para o fiscal e o financeiro lançarem e pagarem, com os anexos no e-mail."
      onFechar={onFechar}
      sujo={sujo && !enviando}
      largura="2xl"
      rodape={
        <>
          {erro && (
            <p className="text-sm text-red-600 md:mr-auto self-center" role="alert">
              {erro}
            </p>
          )}
          <button
            disabled={enviando}
            onClick={enviar}
            className="px-4 py-2 rounded-lg bg-[#2A6377] text-white font-bold flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {enviando ? <Loader2 className="animate-spin" size={16} /> : <Send size={16} />} {devolvida ? "Reenviar" : "Encaminhar"}
          </button>
        </>
      }
    >
        <div className="space-y-4" onChange={() => setSujo(true)}>
          {devolvida?.motivo_devolucao && (
            <p className="text-sm bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2">
              <b>Devolvida por {devolvida.nome_devolveu}:</b> {devolvida.motivo_devolucao}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 text-sm bg-slate-50 border rounded-lg p-3">
            <p>
              <span className="block text-xs text-slate-500">Fornecedor</span>
              <b>{pedido.fornecedor}</b>
            </p>
            <p>
              <span className="block text-xs text-slate-500">CNPJ</span>
              {pedido.cnpj || "-"}
            </p>
            <p>
              <span className="block text-xs text-slate-500">Pedido de compra</span>
              <b>{pedido.nr_pedido}</b> · {formatarMoeda(pedido.valor)}
            </p>
            <p>
              <span className="block text-xs text-slate-500">Saldo do pedido (sem NF lançada)</span>
              <b>{formatarMoeda(pedido.saldo)}</b>
            </p>
          </div>
          <p className="text-xs text-slate-500 -mb-2">* obrigatório</p>
          <div className="grid grid-cols-2 gap-3">
            <Campo rotulo="Número da NF *" valor={numero} onChange={setNumero} erro={errosCampo.numero} extra={notaXml("numero")} />
            <Campo rotulo="Valor da NF (R$) *" valor={valor} onChange={setValor} placeholder="0,00" decimal erro={errosCampo.valor} extra={notaXml("valor")} />
            <Campo rotulo="Data de emissão *" valor={emissao} onChange={setEmissao} tipo="date" max={hoje} erro={errosCampo.emissao} extra={notaXml("emissao")} />
            <div>
              <Campo rotulo="Vencimento *" valor={vencimento} onChange={setVencimento} tipo="date" min={emissao || undefined} erro={errosCampo.vencimento} />
              {/* sugestao de vencimento pelo tipo da NF (dias a partir de hoje) */}
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                {PRAZOS_VENCIMENTO.map((p) => {
                  const data = somarDias(hoje, p.dias);
                  const ativo = vencimento === data;
                  return (
                    <button
                      key={p.rotulo}
                      type="button"
                      onClick={() => (setSujo(true), setVencimento(data))}
                      title={`Vencimento em ${formatarDataSegura(data)} (hoje + ${p.dias} dias)`}
                      className={`text-xs px-2 py-1 rounded-full border transition-colors ${
                        ativo ? "bg-[#2A6377] border-[#2A6377] text-white" : "bg-white text-slate-600 hover:border-[#2A6377] hover:text-[#2A6377]"
                      }`}
                    >
                      {p.rotulo} <b className="tabular-nums">+{p.dias}</b>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          {cnpjOutro && (
            <p className="text-sm bg-red-50 border border-red-300 text-red-800 rounded-lg px-3 py-2 flex items-start gap-2" role="alert">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <b>O XML é de outro CNPJ:</b> {formatarDocumento(cnpjOutro)}
                {lido?.nomeEmitente ? ` (${lido.nomeEmitente})` : ""}. O pedido é de {formatarDocumento(pedido.cnpj)} ({pedido.fornecedor}).
              </span>
            </p>
          )}
          {lido && (
            <div className="text-xs text-slate-500">
              <p className="flex items-start gap-1 min-w-0">
                <FileText size={13} className="shrink-0 mt-px" aria-hidden="true" />
                <span className="min-w-0 break-words">
                  Lido do XML: {resumoXml(lido)}
                </span>
              </p>
              {lido.avisos.map((a) => (
                <p key={a} className="ml-4 text-amber-700">
                  {a}
                </p>
              ))}
            </div>
          )}
          {xmlIlegivel && (
            <p className="text-xs text-amber-700 flex items-center gap-1">
              <AlertTriangle size={13} aria-hidden="true" /> Não consegui ler este XML ({xml?.arquivo.name}); confira os dados digitados.
            </p>
          )}
          {acimaDoSaldo && (
            <p className="text-xs text-amber-700 flex items-center gap-1">
              <AlertTriangle size={13} /> Valor acima do saldo do pedido.
            </p>
          )}
          {vencePerto && (
            <p className="text-xs text-amber-700 flex items-center gap-1">
              <AlertTriangle size={13} /> Vencimento em até 3 dias: o fiscal e o financeiro recebem lembrete diário até a NF ser lançada.
            </p>
          )}
          <fieldset>
            <legend className="text-xs font-semibold mb-1">Forma de pagamento *</legend>
            <div className="flex flex-wrap gap-1.5">
              {FORMAS_PAGAMENTO.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={forma === f.id}
                  onClick={() => (setSujo(true), setForma(f.id))}
                  className={`text-sm px-3 py-1.5 rounded-lg border transition-colors ${
                    forma === f.id ? "bg-[#2A6377] border-[#2A6377] text-white font-semibold" : "bg-white text-slate-600 hover:border-[#2A6377] hover:text-[#2A6377]"
                  }`}
                >
                  {f.rotulo}
                </button>
              ))}
            </div>
            {errosCampo.forma && <p className="mt-1 text-xs text-red-600">{errosCampo.forma}</p>}
            {forma === "boleto" && (
              <p className="mt-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-center gap-1.5">
                <Paperclip size={13} className="shrink-0" aria-hidden="true" /> Anexe o boleto junto com a NF (logo abaixo, em Anexos).
              </p>
            )}
            {forma === "pix" && (
              <div className="mt-2 grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-3">
                <Selecao rotulo="Tipo da chave *" valor={pagto.tipo_chave || ""} opcoes={TIPOS_CHAVE_PIX} onChange={mudarPagto("tipo_chave")} />
                <Campo rotulo="Chave PIX *" valor={pagto.chave || ""} onChange={mudarPagto("chave")} />
                <div className="sm:col-span-2">
                  <Campo rotulo="Favorecido (se não for o fornecedor)" valor={pagto.favorecido || ""} onChange={mudarPagto("favorecido")} />
                </div>
              </div>
            )}
            {forma === "deposito" && (
              <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="col-span-2">
                  <Campo rotulo="Banco *" valor={pagto.banco || ""} onChange={mudarPagto("banco")} placeholder="ex.: 341 Itaú" />
                </div>
                <Campo rotulo="Agência *" valor={pagto.agencia || ""} onChange={mudarPagto("agencia")} />
                <Selecao rotulo="Tipo de conta" valor={pagto.tipo_conta || ""} opcoes={TIPOS_CONTA} onChange={mudarPagto("tipo_conta")} />
                <Campo rotulo="Conta *" valor={pagto.conta || ""} onChange={mudarPagto("conta")} />
                <Campo rotulo="Dígito *" valor={pagto.digito || ""} onChange={mudarPagto("digito")} />
                <div className="col-span-2">
                  <Campo rotulo="CPF/CNPJ do favorecido" valor={pagto.documento || ""} onChange={mudarPagto("documento")} />
                </div>
                <div className="col-span-2 sm:col-span-4">
                  <Campo rotulo="Favorecido (se não for o fornecedor)" valor={pagto.favorecido || ""} onChange={mudarPagto("favorecido")} />
                </div>
              </div>
            )}
            {forma === "cartao" && (
              <div className="mt-2">
                <Campo rotulo="Qual cartão foi usado? *" valor={pagto.cartao || ""} onChange={mudarPagto("cartao")} placeholder="ex.: Itaú final 1234 (nunca o número completo)" />
              </div>
            )}
          </fieldset>
          <div>
            <p className="text-xs font-semibold mb-1">Anexos *</p>
            <p className="text-xs text-slate-500 mb-2">
              A NF e, se houver, boleto, fatura, relatório de medição… (PDF, XML ou imagem · até {MAX_ANEXOS} arquivos, 20&nbsp;MB no
              total). O primeiro é o arquivo da NF.
            </p>
            {listaAnexos.length > 0 && (
              <ul className="border rounded-lg divide-y mb-2">
                {listaAnexos.map((a, i) => (
                  <li key={a.chave} className="flex items-center gap-2 px-3 py-2 text-sm min-w-0">
                    <FileText size={15} className="shrink-0 text-slate-400" aria-hidden="true" />
                    <span className="truncate flex-1 min-w-0">{a.nome}</span>
                    {i === 0 && (
                      <span className="shrink-0 text-xs font-bold uppercase text-[#2A6377] bg-[#2A6377]/10 rounded px-1.5 py-0.5">NF</span>
                    )}
                    {a.tamanho ? <span className="shrink-0 text-xs text-slate-500 tabular-nums">{tamanhoTxt(a.tamanho)}</span> : null}
                    <button
                      type="button"
                      onClick={a.remover}
                      title="Remover anexo"
                      aria-label={`Remover ${a.nome}`}
                      className="shrink-0 p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50"
                    >
                      <Trash2 size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <EntradaArquivos
              onArquivos={adicionarArquivos}
              accept=".pdf,.xml,image/*"
              rotulo={listaAnexos.length ? "Adicionar mais arquivos…" : "Escolher arquivos…"}
              maxMb={MAX_ARQUIVO / 1048576}
              className={errosCampo.anexos ? "border-red-500" : ""}
            />
            {errosCampo.anexos && <p className="mt-1 text-xs text-red-600">{errosCampo.anexos}</p>}
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Observação</label>
            <textarea value={obs} onChange={(e) => setObs(e.target.value)} rows={2} className="border rounded-lg px-3 py-2 w-full text-sm" />
          </div>
        </div>
    </Modal>
  );
}

const Campo = ({
  rotulo,
  valor,
  onChange,
  placeholder,
  tipo = "text",
  min,
  max,
  decimal,
  erro,
  extra,
}: {
  rotulo: string;
  valor: string;
  onChange: (v: string) => void;
  placeholder?: string;
  tipo?: string;
  min?: string;
  max?: string;
  decimal?: boolean;
  // obrigatorio vazio depois de tentar enviar: borda vermelha + texto curto abaixo
  erro?: string;
  // aviso abaixo do campo (ex.: diferenca com o XML)
  extra?: ReactNode;
}) => (
  <div>
    <label className="block text-xs font-semibold mb-1">{rotulo}</label>
    {decimal ? (
      <CampoMoeda
        valor={valor}
        onChange={onChange}
        placeholder={placeholder}
        aria-invalid={erro ? true : undefined}
        className={`border rounded-lg px-2 py-2 w-full text-sm ${erro ? "border-red-500" : ""}`}
      />
    ) : (
      <input
        type={tipo}
        value={valor}
        min={min}
        max={max}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-invalid={erro ? true : undefined}
        className={`border rounded-lg px-2 py-2 w-full text-sm ${erro ? "border-red-500" : ""}`}
      />
    )}
    {erro && <p className="mt-1 text-xs text-red-600">{erro}</p>}
    {extra}
  </div>
);

const Selecao = ({ rotulo, valor, opcoes, onChange }: { rotulo: string; valor: string; opcoes: string[]; onChange: (v: string) => void }) => (
  <div>
    <label className="block text-xs font-semibold mb-1">{rotulo}</label>
    <select value={valor} onChange={(e) => onChange(e.target.value)} className="border rounded-lg px-2 py-2 w-full text-sm bg-white">
      <option value="">Escolha…</option>
      {opcoes.map((o) => (
        <option key={o}>{o}</option>
      ))}
    </select>
  </div>
);

// ------------------------------------------------------------------------------------------------
// Detalhe da NF: dados, arquivo, historico e acoes
// ------------------------------------------------------------------------------------------------
const EVENTO: Record<string, string> = {
  encaminhada: "Encaminhou",
  reenviada: "Reenviou",
  devolvida: "Devolveu",
  cancelada: "Cancelou",
  lancada: "Lançada no ERP",
  paga: "Paga",
  lembrete: "Lembrete enviado",
  fornecedor_alterado: "Fornecedor atualizado pelo pedido",
};

export function DetalheNfTerceiros({
  id,
  usuario,
  onFechar,
  onAlterada,
  onReenviar,
  somenteConsulta = false,
}: {
  id: string;
  usuario: Usuario | null;
  onFechar: () => void;
  onAlterada: () => void;
  onReenviar?: (nf: NfTerceiros) => void;
  somenteConsulta?: boolean;
}) {
  const [nf, setNf] = useState<NfTerceiros | null>(null);
  const [eventos, setEventos] = useState<any[]>([]);
  const [erro, setErro] = useState("");
  const [erroEventos, setErroEventos] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const aviso = useAviso();
  const { pedirMotivo } = useDialogos();

  const carregar = async () => {
    const [n, e] = await Promise.all([
      supabase.from("nfs_terceiros").select("*").eq("id", id).maybeSingle(),
      supabase.from("nfs_terceiros_eventos").select("*").eq("id_nf", id).order("id"),
    ]);
    if (n.error) setErro("Não foi possível carregar a NF: " + mensagemErro(n.error));
    else if (!n.data) setErro("NF não encontrada ou sem acesso.");
    setNf(n.data as NfTerceiros);
    setErroEventos(e.error ? mensagemErro(e.error) : "");
    setEventos(e.data || []);
  };
  useEffect(() => {
    carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const acao = async (
    fn: string,
    pergunta: string,
    sucesso: string,
    extra: { rotuloConfirmar?: string; perigo?: boolean; motivosRapidos?: string[] } = {},
  ) => {
    const motivo = await pedirMotivo({ titulo: pergunta, ...extra });
    if (!motivo || !motivo.trim()) return;
    setOcupado(true);
    setErro("");
    const { error } = await supabase.rpc(fn, { p_id: id, p_motivo: motivo.trim() });
    setOcupado(false);
    if (error) {
      aviso.erro(mensagemErro(error));
      return setErro(mensagemErro(error));
    }
    aviso.sucesso(sucesso);
    await carregar();
    onAlterada();
  };

  const perfil = usuario?.perfil || "";
  const podeDevolver = nf?.status === "encaminhada" && ["fiscal", "financeiro", "admin", "coordenador"].includes(perfil);
  const podeCancelar = Boolean(nf && ["encaminhada", "devolvida"].includes(nf.status) && !["fiscal", "financeiro", "logistica", "cliente"].includes(perfil));
  const vencida = Boolean(nf && !["paga", "cancelada"].includes(nf.status) && nf.vencimento < hojeISO());

  const acoes = nf && !somenteConsulta && (podeDevolver || podeCancelar) ? (
    <>
                {podeDevolver && (
                  <button
                    disabled={ocupado}
                    onClick={() =>
                      acao("nft_devolver", "Motivo da devolução (o gestor corrige e reenvia)", `NF ${nf.numero_nf} devolvida ao gestor para correção.`, {
                        rotuloConfirmar: "Devolver ao gestor",
                        motivosRapidos: ["Falta o boleto", "Valor diferente do pedido", "Dados de pagamento incorretos", "Anexo ilegível"],
                      })
                    }
                    className="px-3 py-2 rounded-lg border border-red-200 text-red-700 font-semibold flex items-center gap-1 text-sm"
                  >
                    <RotateCcw size={14} /> Devolver ao gestor
                  </button>
                )}
                {podeCancelar && (
                  <button
                    disabled={ocupado}
                    onClick={() =>
                      acao("nft_cancelar", `Cancelar a NF ${nf.numero_nf}?`, `NF ${nf.numero_nf} cancelada.`, {
                        rotuloConfirmar: "Cancelar NF",
                        perigo: true,
                      })
                    }
                    className="px-3 py-2 rounded-lg border text-slate-600 font-semibold flex items-center gap-1 text-sm"
                  >
                    <XCircle size={14} /> Cancelar
                  </button>
                )}
                {nf.status === "devolvida" && onReenviar && podeCancelar && (
                  <button onClick={() => onReenviar(nf)} className="px-3 py-2 rounded-lg bg-[#2A6377] text-white font-bold flex items-center gap-1 text-sm">
                    <Send size={14} /> Corrigir e reenviar
                  </button>
                )}
    </>
  ) : undefined;

  return (
    <Modal
      titulo={
        nf ? (
          <span className="flex items-center gap-2 flex-wrap">
            NF {nf.numero_nf} <BadgeStatusNf status={nf.status} />
          </span>
        ) : (
          "NF de terceiros"
        )
      }
      rotulo={nf ? `NF ${nf.numero_nf}` : "NF de terceiros"}
      subtitulo={
        nf ? (
          <>
            {nf.fornecedor} · obra{" "}
            <a href={`/obras/${nf.codigo_obra}/compras`} className="text-[#2A6377] font-semibold hover:underline">
              {nf.codigo_obra}
            </a>{" "}
            · pedido {nf.nr_pedido}
          </>
        ) : undefined
      }
      onFechar={onFechar}
      largura="2xl"
      rodape={acoes}
    >
        {!nf ? (
          <p className="text-sm text-slate-500">{erro || "Carregando…"}</p>
        ) : (
            <div className="space-y-4 text-sm">
              {nf.status === "devolvida" && (
                <p className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2">
                  <b>Devolvida por {nf.nome_devolveu}:</b> {nf.motivo_devolucao}
                </p>
              )}
              {nf.status === "cancelada" && (
                <p className="bg-slate-100 border rounded-lg px-3 py-2 text-slate-600">
                  <b>Cancelada:</b> {nf.motivo_cancelamento}
                </p>
              )}
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                <Info rotulo="Valor" valor={<b>{formatarMoeda(nf.valor)}</b>} />
                <Info rotulo="Emissão" valor={data(nf.data_emissao)} />
                <Info
                  rotulo="Vencimento"
                  valor={
                    <span className={vencida ? "text-red-600 font-semibold" : ""}>
                      {data(nf.vencimento)} {vencida && <AlertTriangle size={12} className="inline -mt-0.5" />}
                    </span>
                  }
                />
                <Info rotulo="CNPJ" valor={nf.cnpj || "-"} />
                <Info rotulo="Lançada no ERP" valor={nf.data_lancamento ? `${data(nf.data_lancamento)} (AD ${nf.nr_ad})` : "-"} />
                <Info rotulo="Paga em" valor={nf.data_pagamento ? <span className="text-emerald-700 font-semibold">{data(nf.data_pagamento)}</span> : "-"} />
              </div>
              <p className="text-slate-500">
                Encaminhada por {nf.nome_encaminhou} em {fmtDataHora(nf.encaminhado_em)} (NT {nf.numero})
              </p>
              {nf.forma_pagamento && (
                <div className="border rounded-lg p-3">
                  <p className="text-xs font-bold uppercase text-slate-500 mb-1">Forma de pagamento</p>
                  {resumoPagamento(nf.forma_pagamento, nf.dados_pagamento).map((l, i) => (
                    <p key={i} className={i === 0 ? "font-semibold" : "text-slate-600 break-words"}>
                      {l}
                    </p>
                  ))}
                </div>
              )}
              {nf.observacao && <p className="whitespace-pre-wrap border rounded-lg p-3">{nf.observacao}</p>}
              <div>
                <p className="text-xs font-bold uppercase text-slate-500 mb-1">Anexos ({anexosDa(nf).length})</p>
                <ul className="space-y-1">
                  {anexosDa(nf).map((a) => (
                    <li key={a.caminho}>
                      <button onClick={() => abrirArquivo(a.caminho)} className="flex items-center gap-2 text-[#2A6377] font-semibold hover:underline text-left">
                        <FileText size={15} className="shrink-0" aria-hidden="true" /> <span className="break-all">{a.nome}</span>
                        {a.tamanho ? <span className="text-xs font-normal text-slate-500">{tamanhoTxt(a.tamanho)}</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="text-xs font-bold uppercase text-slate-500 mb-1">Histórico</p>
                {erroEventos && <ErroCarga compacto mensagem="Não foi possível carregar o histórico." detalhe={erroEventos} onTentar={carregar} />}
                <ul className="space-y-1">
                  {eventos.map((e) => (
                    <li key={e.id} className="text-xs text-slate-600">
                      <span className="text-slate-500">{fmtDataHora(e.created_at)}</span> · <b>{EVENTO[e.evento] || e.evento}</b>
                      {e.nome_usuario && e.nome_usuario !== "Sistema" ? ` (${e.nome_usuario})` : ""}
                      {e.detalhe ? ` — ${e.detalhe}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
              {erro && <p className="text-red-600">{erro}</p>}
            </div>
        )}
    </Modal>
  );
}

const Info = ({ rotulo, valor }: { rotulo: string; valor: React.ReactNode }) => (
  <div>
    <p className="text-xs text-slate-500">{rotulo}</p>
    <p>{valor}</p>
  </div>
);

// ------------------------------------------------------------------------------------------------
// Tela geral "NFs de terceiros" (fiscal, financeiro, coordenacao; gestor ve as das suas obras)
// ------------------------------------------------------------------------------------------------
export function TelaNfsTerceiros({ usuario, idAberto, onAbrir }: { usuario: Usuario | null; idAberto: string | null; onAbrir: (id: string | null) => void }) {
  // 01/12/2026: NFS-e recebidas no portal nacional (p29) - so para quem confere/lanca as notas (o banco filtra igual)
  const vePortal = ["admin", "coordenador", "fiscal", "financeiro"].includes(usuario?.perfil || "");
  const [aba, setAba] = useFiltroSalvo<"encaminhadas" | "portal">("nfs_terceiros.aba", "encaminhadas", (v) =>
    ["encaminhadas", "portal"].includes(String(v)),
  );
  const seletor = vePortal ? (
    <div className="flex rounded-lg border overflow-hidden text-sm w-fit">
      {(["encaminhadas", "portal"] as const).map((a) => (
        <button
          key={a}
          type="button"
          onClick={() => setAba(a)}
          className={`px-3 py-2 font-semibold ${aba === a ? "bg-[#2A6377] text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
        >
          {a === "encaminhadas" ? "Encaminhadas pelos gestores" : "Recebidas no portal nacional"}
        </button>
      ))}
    </div>
  ) : null;
  if (vePortal && aba === "portal") {
    return (
      <div className="animate-in fade-in dash-main-wrapper space-y-4">
        <div>
          <h2 className="text-2xl md:text-3xl font-bold text-slate-800">NFs de terceiros</h2>
        </div>
        {seletor}
        <NfsePortalNacional usuario={usuario} />
      </div>
    );
  }
  return <TelaNfsEncaminhadas usuario={usuario} idAberto={idAberto} onAbrir={onAbrir} seletor={seletor} />;
}

function TelaNfsEncaminhadas({
  usuario,
  idAberto,
  onAbrir,
  seletor,
}: {
  usuario: Usuario | null;
  idAberto: string | null;
  onAbrir: (id: string | null) => void;
  seletor: ReactNode;
}) {
  const [nfs, setNfs] = useState<NfTerceiros[] | null>(null);
  const [filtro, setFiltro] = useFiltroSalvo<string>("nfs_terceiros.filtro", "pendentes", (v) =>
    ["pendentes", "a_pagar", "paga", "cancelada", "todas"].includes(String(v)),
  );
  const [busca, setBusca] = useFiltroSalvo<string>("nfs_terceiros.busca", "", (v) => typeof v === "string" && v.length <= 100);
  const [reenvio, setReenvio] = useState<{ pedido: PedidoServico; nf: NfTerceiros } | null>(null);
  const [erroCarga, setErroCarga] = useState("");

  const carregar = async () => {
    const { data: d, error } = await supabase.from("nfs_terceiros").select("*").order("vencimento");
    if (error) {
      setErroCarga(mensagemErro(error));
      return;
    }
    setErroCarga("");
    setNfs((d as NfTerceiros[]) || []);
  };
  useEffect(() => {
    carregar();
  }, []);

  const hoje = hojeISO();
  if (nfs === null && erroCarga)
    return (
      <div className="bg-white rounded-xl shadow-sm border m-4">
        <ErroCarga mensagem="Não foi possível carregar as NFs de terceiros." detalhe={erroCarga} onTentar={carregar} />
      </div>
    );
  if (nfs === null)
    return (
      <p className="text-sm text-slate-500 flex items-center gap-2 p-6">
        <Loader2 className="animate-spin" size={16} /> Carregando as NFs de terceiros…
      </p>
    );
  const termo = busca.trim().toLowerCase();
  const filtradas = nfs.filter((n) => {
    if (filtro === "pendentes" && !["encaminhada", "devolvida"].includes(n.status)) return false;
    if (filtro === "a_pagar" && n.status !== "lancada") return false;
    if (!["pendentes", "a_pagar", "todas"].includes(filtro) && n.status !== filtro) return false;
    if (termo && ![n.numero_nf, n.fornecedor, n.cnpj, n.codigo_obra, n.nr_pedido, n.nome_encaminhou].join(" ").toLowerCase().includes(termo)) return false;
    return true;
  });
  const conta = (s: StatusNf[]) => nfs.filter((n) => s.includes(n.status));
  const indicadores: [string, NfTerceiros[], string][] = [
    ["A lançar", conta(["encaminhada"]), "text-blue-700"],
    ["Devolvidas ao gestor", conta(["devolvida"]), "text-red-600"],
    ["Lançadas, a pagar", conta(["lancada"]), "text-amber-700"],
    ["Vencidas sem pagamento", nfs.filter((n) => ["encaminhada", "lancada"].includes(n.status) && n.vencimento < hoje), "text-red-600"],
  ];

  return (
    <div className="animate-in fade-in dash-main-wrapper space-y-4">
      <div>
        <h2 className="text-2xl md:text-3xl font-bold text-slate-800">NFs de terceiros</h2>
        <p className="text-sm text-slate-500">NFs de prestadores de serviço encaminhadas pelos gestores para lançamento e pagamento.</p>
      </div>
      {seletor}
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
          <select value={filtro} onChange={(e) => setFiltro(e.target.value)} className="border rounded-lg px-2 py-1.5 bg-white">
            <option value="pendentes">A lançar / devolvidas</option>
            <option value="a_pagar">Lançadas, a pagar</option>
            <option value="paga">Pagas</option>
            <option value="cancelada">Canceladas</option>
            <option value="todas">Todas</option>
          </select>
          <div className="relative">
            <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="NF, fornecedor, obra, pedido…" aria-label="Buscar NFs" className="border rounded-lg pl-7 pr-2 py-1.5 w-full sm:w-56" />
          </div>
          <BotaoExportar
            disabled={!filtradas.length}
            onClick={() =>
              exportarCsv(
                "nfs_terceiros",
                ["NT", "Obra", "Pedido", "Fornecedor", "CNPJ", "NF", "Emissão", "Valor", "Vencimento", "Situação", "Dias úteis na etapa", "Encaminhada por",
                  "Encaminhada em", "Devolvida por", "Motivo da devolução", "Lançada", "AD", "Paga", "Forma de pagamento"],
                filtradas.map((n) => [
                  n.numero, n.codigo_obra, n.nr_pedido, n.fornecedor, n.cnpj || "", n.numero_nf, data(n.data_emissao), numCsv(n.valor),
                  data(n.vencimento), STATUS_NF[n.status].rotulo, NF_ABERTA.includes(n.status) ? diasUteisDesde(desdeEtapaNf(n)) ?? "" : "",
                  n.nome_encaminhou || "", fmtDataHora(n.encaminhado_em), n.nome_devolveu || "", n.motivo_devolucao || "", data(n.data_lancamento), n.nr_ad ?? "",
                  data(n.data_pagamento), n.forma_pagamento || "",
                ]),
              )
            }
          />
        </div>
        {erroCarga && <ErroCarga compacto mensagem="Não foi possível atualizar a lista (mostrando a última carregada)." detalhe={erroCarga} onTentar={carregar} />}
        {/* celular: cartoes */}
        <ul className="md:hidden divide-y">
          {filtradas.length === 0 && (
            <li className="p-6 text-center text-sm text-slate-500">Nenhuma NF {filtro === "todas" ? "encaminhada ainda" : "com esse filtro"}.</li>
          )}
          {filtradas.map((n) => {
            const vencida = !["paga", "cancelada"].includes(n.status) && n.vencimento < hoje;
            return (
              <li key={n.id}>
                <button type="button" onClick={() => onAbrir(n.id)} className="w-full text-left px-3 py-3 hover:bg-slate-50 active:bg-slate-100">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-slate-800 min-w-0">
                      NF {n.numero_nf} <span className="font-normal text-slate-600">· {n.fornecedor}</span>
                    </p>
                    <span className="font-bold tabular-nums whitespace-nowrap">{formatarMoeda(n.valor)}</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Obra {n.codigo_obra} · pedido {n.nr_pedido} ·{" "}
                    <span className={vencida ? "text-red-600 font-semibold" : ""}>vence {data(n.vencimento)}</span>
                  </p>
                  <div className="flex flex-wrap items-center gap-2 mt-2">
                    <BadgeStatusNf status={n.status} />
                    <SeloDiasParados desde={desdeEtapaNf(n)} aberto={NF_ABERTA.includes(n.status)} />
                    <span className="ml-auto text-xs font-semibold text-[#2A6377] flex items-center">
                      {n.status === "devolvida" ? "Corrigir" : "Ver detalhes"} <ChevronRight size={14} aria-hidden="true" />
                    </span>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
        {/* computador: tabela */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-[13px] min-w-[900px]">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left">Fornecedor / NF</th>
                <th className="px-3 py-2 text-left">Obra / pedido</th>
                <th className="px-3 py-2 text-right">Valor</th>
                <th className="px-3 py-2 text-center">Emissão</th>
                <th className="px-3 py-2 text-center">Vencimento</th>
                <th className="px-3 py-2 text-center">Situação</th>
                <th className="px-3 py-2 text-left">Encaminhada por</th>
              </tr>
            </thead>
            <tbody>
              {filtradas.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-slate-500">
                    Nenhuma NF {filtro === "todas" ? "encaminhada ainda" : "com esse filtro"}.
                  </td>
                </tr>
              )}
              {filtradas.map((n) => {
                const vencida = !["paga", "cancelada"].includes(n.status) && n.vencimento < hoje;
                return (
                  <tr key={n.id} className="border-t hover:bg-slate-50 cursor-pointer" {...linhaClicavel(() => onAbrir(n.id))}>
                    <td className="px-3 py-2">
                      <b>{n.fornecedor}</b>
                      <span className="block text-xs text-slate-500">
                        NF {n.numero_nf}
                        {n.cnpj ? ` · CNPJ ${n.cnpj}` : ""}
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {n.codigo_obra} <span className="text-slate-500">· pedido {n.nr_pedido}</span>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap font-semibold">{formatarMoeda(n.valor)}</td>
                    <td className="px-3 py-2 text-center whitespace-nowrap">{data(n.data_emissao)}</td>
                    <td className={`px-3 py-2 text-center whitespace-nowrap ${vencida ? "text-red-600 font-semibold" : ""}`}>
                      {data(n.vencimento)}
                      {vencida && <AlertTriangle size={12} className="inline ml-1 -mt-0.5" />}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <BadgeStatusNf status={n.status} />
                      <div className="mt-1"><SeloDiasParados desde={desdeEtapaNf(n)} aberto={NF_ABERTA.includes(n.status)} /></div>
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-500">
                      {n.nome_encaminhou}
                      <span className="block text-xs text-slate-500">{fmtDataHora(n.encaminhado_em)}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      {idAberto && (
        <DetalheNfTerceiros
          id={idAberto}
          usuario={usuario}
          onFechar={() => onAbrir(null)}
          onAlterada={carregar}
          onReenviar={async (nf) => {
            // o aviso de devolucao abre esta tela: o gestor corrige aqui mesmo, sem cancelar e encaminhar de novo
            const { data: p, error } = await supabase
              .from("obra_servicos_parcelas")
              .select("*")
              .eq("id_obra", nf.id_obra)
              .eq("nr_pedido", nf.nr_pedido);
            const ped = agruparPedidos((p as ParcelaServico[]) || [])[0];
            if (error || !ped) return avisar.erro("Não foi possível carregar o pedido de serviço desta NF.");
            onAbrir(null);
            setReenvio({ pedido: ped, nf });
          }}
        />
      )}
      {reenvio && (
        <ModalEncaminharNf
          idObra={reenvio.nf.id_obra}
          pedido={reenvio.pedido}
          devolvida={reenvio.nf}
          onFechar={() => setReenvio(null)}
          onFeito={() => {
            setReenvio(null);
            carregar();
          }}
        />
      )}
    </div>
  );
}
