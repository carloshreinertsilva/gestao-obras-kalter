import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronRight, ClipboardPaste, Copy, Loader2, Pencil, Plus, Search, Trash2, Truck, XCircle } from "lucide-react";
import { supabase } from "./supabase";
import { exportarCsv, formatarDataSegura, formatarMoeda } from "./utils";
import { linhaClicavel } from "./teclado";
import { avisar, useAviso } from "./aviso";
import { ErroCarga, useDialogos } from "./Dialogos";
import { Modal } from "./Modal";
import { BotaoExportar, numCsv, useFiltroSalvo } from "./modulos_lista";
import type { Usuario } from "./types";
import { lerNumero } from "./numero";
import { CampoNumero } from "./CampoNumero";
import { mensagemErro } from "./erros";
import { FretesEmTransito } from "./FretesEmTransito";
import { dadosDaCopia, fretesParaCopiar, lerCargaColada, LIMITE_LINHAS, pareceTabela, ROTULO_CAMPO, type ItemLido } from "./calculoCargaFrete";

// Fretes (2026-10-20): solicitacao de frete com controle da verba da familia <obra>.510.
// Quem pede: logistica, gestor e assistente; a logistica cota.
// Rota origem -> destino por municipio (IBGE): Kalter (Joinville), fornecedor do ERP, cidade da obra ou outra cidade.
// Distancia estimada pelo banco (frete_distancia: ajuste da logistica ou linha reta x 1,25). Transportadora =
// fornecedor do ERP marcado como transportadora (o robo marca quem ja emitiu CT-e); tarifa por tipo de veiculo,
// UFs atendidas e historico real dos CT-es -> frete_sugestoes ordena pelo preco.
// O banco confere o saldo da .510 (previsoes em aberto no ERP - fretes liberados ainda sem CT-e):
//   com saldo -> "liberado" (verba reservada); sem saldo -> "bloqueado" + aviso ao gestor e assistentes.
// Gravacoes so pelas funcoes do banco: frete_salvar, frete_cancelar, frete_marcar_transportadora.

type StatusFrete = "aguardando_cotacao" | "liberado" | "bloqueado" | "realizado" | "cancelado";
type TipoPonto = "kalter" | "fornecedor" | "obra" | "outro";

export interface Frete {
  id: string;
  numero: number;
  id_obra: string;
  codigo_obra: string;
  familia: string;
  data_frete: string;
  operacao: "compra" | "venda";
  tipo_documento: string | null;
  numero_documento: string | null;
  origem_tipo: TipoPonto | null;
  origem_ibge: number | null;
  origem_nome: string | null;
  destino_tipo: TipoPonto | null;
  destino_ibge: number | null;
  destino_nome: string | null;
  cod_fornecedor: number | null;
  tipo_veiculo: string | null;
  km: number | null;
  km_estimado: number | null;
  valor_km: number | null;
  valor_cotado: number | null;
  transportadora_codigo: number | null;
  transportadora_nome: string | null;
  observacao: string | null;
  carga: ItemCarga[] | null;
  peso_kg: number | null;
  volumes: number | null;
  cubagem_m3: number | null;
  status: StatusFrete;
  saldo_verificado: number | null;
  id_solicitante: string | null;
  nome_solicitante: string | null;
  cotado_por: string | null;
  motivo_cancelamento: string | null;
  nr_ad: number | null;
  valor_realizado: number | null;
  created_at: string;
  updated_at: string; // versao para a trava do frete_salvar (p_versao)
}

// item da carga: medidas e peso de CADA volume; quantidade = volumes iguais
export interface ItemCarga {
  descricao: string | null;
  quantidade: number;
  peso_kg: number | null;
  altura_m: number | null;
  largura_m: number | null;
  comprimento_m: number | null;
}

interface Fornecedor {
  codigo: number;
  nome: string;
  cidade: string | null;
  uf: string | null;
  ibge: number | null;
  transportadora: boolean;
}
interface Municipio {
  ibge: number;
  nome: string;
  uf: string;
}
interface ObraOpcao {
  id: string;
  codigo_externo: string;
  nome: string;
  id_responsavel: string | null;
  cidade_ibge: number | null;
}
interface Sugestao {
  transportadora_codigo: number;
  transportadora_nome: string;
  km: number | null;
  valor_km: number;
  valor_minimo: number;
  preco: number;
  historico_rs_km: number | null;
  historico_ctes: number | null;
  atende: boolean;
}
interface Tarifa {
  id: string;
  transportadora_codigo: number;
  tipo_veiculo: string;
  valor_km: number;
  valor_minimo: number;
  ativo: boolean;
}
interface Historico {
  transportadora_codigo: number;
  ctes: number;
  valor_total: number;
  rs_km: number | null;
  ufs: string[];
  ultimo_cte: string | null;
}

const KALTER = { ibge: 4209102, nome: "Kalter - Joinville/SC" };
export const VEICULOS = ["Carga fracionada", "Utilitário/Fiorino", "VUC", "3/4", "Toco", "Truck", "Carreta"];
const UFS = ["AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA", "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO"];

const STATUS: Record<StatusFrete, { rotulo: string; classe: string }> = {
  aguardando_cotacao: { rotulo: "Aguardando cotação", classe: "bg-blue-50 text-blue-700 border-blue-200" },
  liberado: { rotulo: "Liberado", classe: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  bloqueado: { rotulo: "Bloqueado – sem verba", classe: "bg-red-50 text-red-700 border-red-200" },
  realizado: { rotulo: "Realizado", classe: "bg-slate-100 text-slate-700 border-slate-200" },
  cancelado: { rotulo: "Cancelado", classe: "bg-slate-50 text-slate-500 border-slate-200" },
};

const STATUS_ABERTOS: StatusFrete[] = ["aguardando_cotacao", "bloqueado", "liberado"];
// fretes encerrados (realizados/cancelados) vem so os mais recentes; os abertos vem todos
const LIMITE_ENCERRADOS = 300;
const COLUNAS_FORNECEDOR = "codigo, nome, cidade, uf, ibge, transportadora";

// texto da busca seguro para o filtro .or() do PostgREST (virgula, parenteses e curingas quebram a expressao)
const termoBusca = (t: string) => t.trim().replace(/[,()%*\\:"']/g, " ").replace(/\s+/g, " ").trim();

// fornecedores do ERP por nome/cidade/codigo, no servidor (sao ~3 mil: carregar tudo passava do limite de 1.000 linhas da API)
async function buscarFornecedores(texto: string, opcoes: { transportadora?: boolean; comCidade?: boolean; limite?: number } = {}) {
  const t = termoBusca(texto);
  let q = supabase.from("fornecedores_erp").select(COLUNAS_FORNECEDOR);
  const condicoes = [`nome.ilike.%${t}%`, `cidade.ilike.%${t}%`];
  if (/^\d+$/.test(t)) condicoes.push(`codigo.eq.${t}`);
  q = q.or(condicoes.join(","));
  if (opcoes.transportadora !== undefined) q = q.eq("transportadora", opcoes.transportadora);
  if (opcoes.comCidade) q = q.not("ibge", "is", null);
  return q.order("nome").limit(opcoes.limite ?? 50);
}

// busca com espera (debounce) enquanto a pessoa digita
function useBuscaFornecedores(texto: string, ativo: boolean, opcoes: { transportadora?: boolean; comCidade?: boolean; limite?: number; minimo?: number }) {
  const [lista, setLista] = useState<Fornecedor[]>([]);
  const [buscando, setBuscando] = useState(false);
  const minimo = opcoes.minimo ?? 2;
  useEffect(() => {
    if (!ativo || termoBusca(texto).length < minimo) {
      setLista([]);
      setBuscando(false);
      return;
    }
    let vivo = true;
    setBuscando(true);
    const t = setTimeout(async () => {
      const { data, error } = await buscarFornecedores(texto, opcoes);
      if (!vivo) return;
      setBuscando(false);
      if (error) avisoBuscaFalhou(error);
      setLista(error ? [] : (data as Fornecedor[]) || []);
    }, 300);
    return () => {
      vivo = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [texto, ativo, opcoes.transportadora, opcoes.comCidade, opcoes.limite, minimo]);
  return { lista, buscando };
}
let ultimoAvisoBusca = 0;
const avisoBuscaFalhou = (e: any) => {
  // um aviso so por rajada de digitacao
  if (Date.now() - ultimoAvisoBusca < 5000) return;
  ultimoAvisoBusca = Date.now();
  avisar.erro("Não foi possível buscar os fornecedores: " + msgErro(e));
};

const FILTROS_FRETE = ["abertos", "aguardando_cotacao", "bloqueado", "liberado", "realizado", "cancelado", "todos"];

const DOCUMENTOS: Record<string, string> = {
  op: "OP",
  sma: "SMA",
  pedido_compra: "Pedido de compra",
  pedido_venda: "Pedido de venda",
  sf: "Faturamento (SF)", // criado pela conferencia do faturamento (p37); nao aparece na escolha manual
  outro: "Outro",
};

const EVENTO: Record<string, string> = {
  criado: "Pedido criado",
  alterado: "Alterado",
  cotado: "Cotação",
  aguardando_cotacao: "Aguardando cotação",
  liberado: "Liberado",
  bloqueado: "Bloqueado por falta de verba",
  cancelado: "Cancelado",
  realizado: "Realizado (CT-e)",
  sem_cte: "Sem CT-e há mais de 15 dias", // alerta diario (p38)
};

const hojeISO = () => new Date().toLocaleDateString("sv-SE");
// leitura unica do app (src/numero.ts); aqui vazio/invalido vale 0, como antes (o salvar confere os invalidos)
const num = (v: string) => lerNumero(v) || 0;
// medidas: "1,20" e "1.20" valem 1,2 (ponto aqui e decimal, nao milhar)
const numMedida = (v: string) => lerNumero(v, { medida: true }) || 0;
const invalido = (v: string, medida = false) => v.trim() !== "" && Number.isNaN(lerNumero(v, { medida }));
const txtPeso = (v: number) => txtNum(v, v % 1 ? 2 : 0);

type LinhaCarga = { descricao: string; quantidade: string; peso: string; altura: string; largura: string; comprimento: string };
const LINHA_VAZIA: LinhaCarga = { descricao: "", quantidade: "1", peso: "", altura: "", largura: "", comprimento: "" };
const medida = (v: string) => (v.trim() ? numMedida(v) : null);
const linhaVazia = (l: LinhaCarga) => ![l.descricao, l.peso, l.altura, l.largura, l.comprimento].some((v) => v.trim());
const paraLinha = (i: ItemCarga): LinhaCarga => ({
  descricao: i.descricao || "",
  quantidade: String(i.quantidade || 1),
  peso: i.peso_kg != null ? txtPeso(i.peso_kg) : "",
  altura: i.altura_m != null ? txtNum(i.altura_m) : "",
  largura: i.largura_m != null ? txtNum(i.largura_m) : "",
  comprimento: i.comprimento_m != null ? txtNum(i.comprimento_m) : "",
});
const paraItem = (l: LinhaCarga): ItemCarga => ({
  descricao: l.descricao.trim() || null,
  quantidade: Math.max(Math.round(num(l.quantidade)), 0) || 1,
  peso_kg: l.peso.trim() ? num(l.peso) : null,
  altura_m: medida(l.altura),
  largura_m: medida(l.largura),
  comprimento_m: medida(l.comprimento),
});
const pesoItem = (i: ItemCarga) => (i.peso_kg != null ? i.quantidade * i.peso_kg : null);
const cubagemItem = (i: ItemCarga) =>
  i.altura_m != null && i.largura_m != null && i.comprimento_m != null ? i.quantidade * i.altura_m * i.largura_m * i.comprimento_m : null;
function totaisCarga(itens: ItemCarga[]) {
  let peso: number | null = null;
  let cubagem: number | null = null;
  let volumes = 0;
  for (const i of itens) {
    volumes += i.quantidade;
    const p = pesoItem(i);
    if (p != null) peso = (peso || 0) + p;
    const c = cubagemItem(i);
    if (c != null) cubagem = (cubagem || 0) + c;
  }
  return { peso, volumes, cubagem };
}
const txtNum = (v: number | null | undefined, casas = 2) =>
  v === null || v === undefined
    ? ""
    : Number(v).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
const msgErro = (e: any) => mensagemErro(e, "Tente de novo em instantes.");
const rota = (f: Pick<Frete, "origem_nome" | "destino_nome">) =>
  f.origem_nome || f.destino_nome ? `${f.origem_nome || "?"} → ${f.destino_nome || "?"}` : "-";

export const BadgeStatusFrete = ({ status }: { status: StatusFrete }) => (
  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${STATUS[status]?.classe}`}>
    {STATUS[status]?.rotulo || status}
  </span>
);

// ------------------------------------------------------------------------------------------------
// Tela principal

export function TelaFretes({
  usuario,
  idAberto,
  onAbrir,
  verTodasObras,
  idResponsavelEscopo,
  onPedirVerba,
}: {
  usuario: Usuario | null;
  idAberto: string | null;
  onAbrir: (id: string | null) => void;
  verTodasObras: boolean;
  idResponsavelEscopo: string | null | undefined;
  onPedirVerba: (codigoObra: string) => void;
}) {
  const ehLogistica = usuario?.perfil === "logistica";
  const mantemCadastros = ehLogistica || usuario?.perfil === "admin" || usuario?.perfil === "coordenador";
  // fiscal (30/11/2026): ve todas as obras so para consulta - sem novo frete, editar, cotar ou cancelar
  const somenteConsulta = usuario?.perfil === "fiscal";
  // o fiscal da entrada nos CT-es: abre direto em "Em transito" (CT-es emitidos contra a Kalter, capturados na SEFAZ)
  const [aba, setAba] = useState<"fretes" | "transito" | "transportadoras">(somenteConsulta ? "transito" : "fretes");
  const [fretes, setFretes] = useState<Frete[] | null>(null);
  const [encerradosNoLimite, setEncerradosNoLimite] = useState(false);
  // so as transportadoras (poucas); os demais fornecedores sao buscados no servidor ao digitar
  const [transportadoras, setTransportadoras] = useState<Fornecedor[]>([]);
  const [obras, setObras] = useState<ObraOpcao[]>([]);
  const [filtro, setFiltro] = useFiltroSalvo<string>("fretes.filtro", "abertos", (v) => FILTROS_FRETE.includes(String(v)));
  const [busca, setBusca] = useFiltroSalvo<string>("fretes.busca", "", (v) => typeof v === "string" && v.length <= 100);
  const [editando, setEditando] = useState<Frete | "novo" | null>(null);
  // frete que serve de modelo quando o formulario de novo frete abre preenchido ("Duplicar")
  const [copiaInicial, setCopiaInicial] = useState<Frete | null>(null);
  const [erro, setErro] = useState("");
  const [erroCarga, setErroCarga] = useState("");

  const carregarFretes = async () => {
    const [a, e] = await Promise.all([
      supabase.from("fretes").select("*").in("status", STATUS_ABERTOS).order("created_at", { ascending: false }),
      supabase
        .from("fretes")
        .select("*")
        .in("status", ["realizado", "cancelado"])
        .order("created_at", { ascending: false })
        .limit(LIMITE_ENCERRADOS),
    ]);
    const falha = a.error || e.error;
    if (falha) {
      // mantem a lista anterior (se houver) e mostra o erro no lugar de "nenhum frete"
      setErroCarga(msgErro(falha));
      setFretes((ant) => ant ?? []);
      return;
    }
    setErroCarga("");
    setEncerradosNoLimite((e.data || []).length >= LIMITE_ENCERRADOS);
    setFretes(
      [...((a.data as Frete[]) || []), ...((e.data as Frete[]) || [])].sort((x, y) => (x.created_at < y.created_at ? 1 : x.created_at > y.created_at ? -1 : 0)),
    );
  };

  const carregarCadastros = async () => {
    const [t, o] = await Promise.all([
      supabase.from("fornecedores_erp").select(COLUNAS_FORNECEDOR).eq("transportadora", true).order("nome"),
      supabase.from("obras").select("id, codigo_externo, nome, id_responsavel, cidade_ibge").eq("status", "em_andamento").order("codigo_externo"),
    ]);
    setErro(
      t.error || o.error
        ? `Não foi possível carregar ${t.error ? "as transportadoras" : "as obras"}: ${msgErro(t.error || o.error)}. Tente de novo antes de lançar um frete.`
        : "",
    );
    if (!t.error) setTransportadoras((t.data as Fornecedor[]) || []);
    if (!o.error) {
      const todas = (o.data as ObraOpcao[]) || [];
      setObras(verTodasObras || ehLogistica ? todas : todas.filter((x) => x.id_responsavel === idResponsavelEscopo));
    }
  };

  const carregar = () => Promise.all([carregarFretes(), carregarCadastros()]);

  useEffect(() => {
    carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // frete aberto por link/aviso que nao veio na lista (encerrado antigo, fora do limite): busca so ele
  useEffect(() => {
    if (!idAberto || fretes === null || fretes.some((f) => f.id === idAberto)) return;
    supabase
      .from("fretes")
      .select("*")
      .eq("id", idAberto)
      .maybeSingle()
      .then(({ data }) => {
        if (data) setFretes((ant) => (ant && !ant.some((f) => f.id === (data as Frete).id) ? [...ant, data as Frete] : ant));
      });
  }, [idAberto, fretes]);

  const contagem = useMemo(() => {
    const c: Record<string, number> = {};
    (fretes || []).forEach((f) => (c[f.status] = (c[f.status] || 0) + 1));
    return c;
  }, [fretes]);

  const lista = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return (fretes || []).filter((f) => {
      if (filtro === "abertos" && !["aguardando_cotacao", "bloqueado", "liberado"].includes(f.status)) return false;
      if (filtro !== "abertos" && filtro !== "todos" && f.status !== filtro) return false;
      if (!t) return true;
      return [f.numero, f.codigo_obra, f.origem_nome, f.destino_nome, f.transportadora_nome, f.numero_documento, f.nome_solicitante]
        .map((x) => String(x ?? "").toLowerCase())
        .some((x) => x.includes(t));
    });
  }, [fretes, filtro, busca]);

  const aberto = idAberto ? (fretes || []).find((f) => f.id === idAberto) || null : null;
  const totalReservado = (fretes || [])
    .filter((f) => f.status === "liberado" && !f.nr_ad)
    .reduce((s, f) => s + Number(f.valor_cotado || 0), 0);

  const exportar = () =>
    exportarCsv(
      "fretes",
      ["Nº", "Obra", "Família", "Data", "Operação", "Veículo", "Tipo documento", "Nº documento", "Origem", "Destino", "Km", "Volumes", "Peso (kg)",
        "Cubagem (m³)", "Transportadora", "Valor cotado", "Valor realizado (CT-e)", "AD", "Situação", "Solicitante", "Pedido em", "Observação"],
      lista.map((f) => [
        f.numero, f.codigo_obra, f.familia, formatarDataSegura(f.data_frete), f.operacao === "compra" ? "Compra" : "Venda", f.tipo_veiculo || "",
        f.tipo_documento ? DOCUMENTOS[f.tipo_documento] || f.tipo_documento : "", f.numero_documento || "", f.origem_nome || "", f.destino_nome || "",
        numCsv(f.km), f.volumes ?? "", numCsv(f.peso_kg), numCsv(f.cubagem_m3), f.transportadora_nome || "", numCsv(f.valor_cotado),
        numCsv(f.valor_realizado), f.nr_ad ?? "", STATUS[f.status]?.rotulo || f.status, f.nome_solicitante || "",
        new Date(f.created_at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }), f.observacao || "",
      ]),
    );
  const valorFrete = (f: Frete) =>
    f.valor_realizado != null ? formatarMoeda(f.valor_realizado) : f.valor_cotado != null ? formatarMoeda(f.valor_cotado) : "-";

  if (fretes === null)
    return (
      <p className="text-sm text-slate-500 flex items-center gap-2 p-6">
        <Loader2 className="animate-spin" size={16} /> Carregando os fretes…
      </p>
    );

  const filtros: { id: typeof filtro; rotulo: string }[] = [
    { id: "abertos", rotulo: "Em aberto" },
    { id: "aguardando_cotacao", rotulo: `Aguardando cotação (${contagem.aguardando_cotacao || 0})` },
    { id: "bloqueado", rotulo: `Bloqueados (${contagem.bloqueado || 0})` },
    { id: "liberado", rotulo: `Liberados (${contagem.liberado || 0})` },
    { id: "realizado", rotulo: "Realizados" },
    { id: "cancelado", rotulo: "Cancelados" },
    { id: "todos", rotulo: "Todos" },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <Truck className="text-[#2A6377]" /> Fretes
          </h2>
          <p className="text-sm text-slate-500">
            Pedidos de frete das obras com controle da verba da família de fretes (.510). Sem verba, o frete fica bloqueado e o
            gestor é avisado.
          </p>
        </div>
        <div className="flex gap-2">
          {
            <div className="flex rounded-lg border overflow-hidden text-sm">
              {(mantemCadastros ? (["fretes", "transito", "transportadoras"] as const) : (["fretes", "transito"] as const)).map((a) => (
                <button
                  key={a}
                  onClick={() => setAba(a)}
                  className={`px-3 py-2 font-semibold ${aba === a ? "bg-[#2A6377] text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
                >
                  {a === "fretes" ? "Fretes" : a === "transito" ? "Em trânsito" : "Transportadoras"}
                </button>
              ))}
            </div>
          }
          {aba === "fretes" && !somenteConsulta && (
            <button
              onClick={() => (setCopiaInicial(null), setEditando("novo"))}
              className="px-4 py-2 rounded-lg bg-[#2A6377] text-white font-bold flex items-center gap-2 text-sm"
            >
              <Plus size={16} /> Novo frete
            </button>
          )}
        </div>
      </div>

      {erro && <p className="text-sm text-red-600">{erro}</p>}

      {aba === "transportadoras" ? (
        <CadastroTransportadoras transportadorasErp={transportadoras} onMudou={carregarCadastros} />
      ) : aba === "transito" ? (
        <FretesEmTransito podeIdentificar={mantemCadastros} />
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Resumo rotulo="Aguardando cotação" valor={String(contagem.aguardando_cotacao || 0)} cor="text-blue-700" />
            <Resumo rotulo="Bloqueados sem verba" valor={String(contagem.bloqueado || 0)} cor="text-red-600" />
            <Resumo rotulo="Liberados (aguardando CT-e)" valor={String(contagem.liberado || 0)} cor="text-emerald-700" />
            <Resumo rotulo="Verba reservada" valor={formatarMoeda(totalReservado)} cor="text-slate-800" />
          </div>

          <div className="bg-white border rounded-xl">
            <div className="p-3 border-b flex flex-wrap items-center gap-2">
              {filtros.map((f) => (
                <button
                  key={f.id}
                  onClick={() => setFiltro(f.id)}
                  className={`text-xs px-3 py-1.5 rounded-lg border font-semibold ${filtro === f.id ? "bg-[#2A6377] text-white border-[#2A6377]" : "bg-white text-slate-600 hover:bg-slate-50"}`}
                >
                  {f.rotulo}
                </button>
              ))}
              <div className="flex flex-wrap items-center gap-2 w-full md:w-auto md:ml-auto">
                <div className="relative flex-1 md:flex-none">
                  <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" aria-hidden="true" />
                  <input
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder="Obra, cidade, transportadora…"
                    aria-label="Buscar fretes"
                    className="border rounded-lg pl-8 pr-3 py-1.5 text-sm outline-none focus:border-[#2A6377] w-full md:w-64"
                  />
                </div>
                <BotaoExportar onClick={exportar} disabled={!lista.length} />
              </div>
            </div>
            {erroCarga && (
              <div className="md:hidden">
                <ErroCarga
                  mensagem={fretes.length ? "Não foi possível atualizar a lista (mostrando a última carregada)." : "Não foi possível carregar os fretes."}
                  detalhe={erroCarga}
                  compacto={fretes.length > 0}
                  onTentar={carregarFretes}
                />
              </div>
            )}
            {/* celular: cartoes */}
            <ul className="md:hidden divide-y">
              {erroCarga && !fretes.length ? null : lista.length === 0 ? (
                <li className="px-3 py-8 text-center text-sm text-slate-500">Nenhum frete neste filtro.</li>
              ) : (
                lista.map((f) => (
                  <li key={f.id}>
                    <button type="button" onClick={() => onAbrir(f.id)} className="w-full text-left px-3 py-3 hover:bg-slate-50 active:bg-slate-100">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-bold text-[#2A6377]">
                          Frete {f.numero} <span className="text-slate-700 font-semibold">· obra {f.codigo_obra}</span>
                        </p>
                        <span className="font-bold tabular-nums whitespace-nowrap">{valorFrete(f)}</span>
                      </div>
                      <p className="text-sm text-slate-600 mt-0.5 line-clamp-2">{rota(f)}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {formatarDataSegura(f.data_frete)} · {f.operacao === "compra" ? "Compra" : "Venda"}
                        {f.tipo_veiculo ? ` · ${f.tipo_veiculo}` : ""}
                        {f.transportadora_nome ? ` · ${f.transportadora_nome}` : ""}
                      </p>
                      <div className="flex items-center justify-between gap-2 mt-2">
                        <BadgeStatusFrete status={f.status} />
                        <span className="text-xs font-semibold text-[#2A6377] flex items-center">
                          {f.status === "aguardando_cotacao" && ehLogistica ? "Cotar" : "Ver detalhes"} <ChevronRight size={14} aria-hidden="true" />
                        </span>
                      </div>
                    </button>
                  </li>
                ))
              )}
            </ul>
            {/* computador: tabela */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm min-w-[900px]">
                <thead className="bg-slate-50 text-slate-500 uppercase text-xs">
                  <tr>
                    <th className="px-3 py-2 text-left">Nº</th>
                    <th className="px-3 py-2 text-left">Obra</th>
                    <th className="px-3 py-2 text-left">Data</th>
                    <th className="px-3 py-2 text-left">Frete</th>
                    <th className="px-3 py-2 text-left">Rota</th>
                    <th className="px-3 py-2 text-left">Transportadora</th>
                    <th className="px-3 py-2 text-right">Valor</th>
                    <th className="px-3 py-2 text-left">Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {erroCarga && (
                    <tr>
                      <td colSpan={8}>
                        <ErroCarga
                          mensagem={fretes.length ? "Não foi possível atualizar a lista (mostrando a última carregada)." : "Não foi possível carregar os fretes."}
                          detalhe={erroCarga}
                          compacto={fretes.length > 0}
                          onTentar={carregar}
                        />
                      </td>
                    </tr>
                  )}
                  {erroCarga && !fretes.length ? null : lista.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-3 py-8 text-center text-slate-500">
                        Nenhum frete neste filtro.
                      </td>
                    </tr>
                  ) : (
                    lista.map((f) => (
                      <tr key={f.id} className="border-t hover:bg-slate-50 cursor-pointer" {...linhaClicavel(() => onAbrir(f.id))}>
                        <td className="px-3 py-2 font-bold text-[#2A6377]">{f.numero}</td>
                        <td className="px-3 py-2">{f.codigo_obra}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{formatarDataSegura(f.data_frete)}</td>
                        <td className="px-3 py-2">
                          {f.operacao === "compra" ? "Compra" : "Venda"}
                          {f.tipo_veiculo && <span className="text-slate-500"> · {f.tipo_veiculo}</span>}
                        </td>
                        <td className="px-3 py-2 max-w-[260px]">
                          <span className="line-clamp-2">{rota(f)}</span>
                          {f.km != null && <span className="text-xs text-slate-500">{txtNum(f.km, 0)} km</span>}
                        </td>
                        <td className="px-3 py-2">{f.transportadora_nome || "-"}</td>
                        <td className="px-3 py-2 text-right font-semibold whitespace-nowrap">{valorFrete(f)}</td>
                        <td className="px-3 py-2">
                          <BadgeStatusFrete status={f.status} />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <p className="px-3 py-2 text-xs text-slate-500 border-t">
              {lista.length} frete(s) neste filtro
              {encerradosNoLimite && ` · realizados e cancelados: mostrando os ${LIMITE_ENCERRADOS} mais recentes`}
            </p>
          </div>
        </>
      )}

      {editando && (
        <ModalFrete
          frete={editando === "novo" ? null : editando}
          copiarDe={editando === "novo" ? copiaInicial : null}
          fretesAnteriores={fretes}
          usuario={usuario}
          obras={obras}
          transportadoras={transportadoras}
          onFechar={() => (setEditando(null), setCopiaInicial(null))}
          onSalvo={async (id) => {
            setEditando(null);
            setCopiaInicial(null);
            // so a lista de fretes muda ao salvar (fornecedores e obras continuam os mesmos)
            await carregarFretes();
            onAbrir(id);
          }}
        />
      )}

      {aberto && !editando && (
        <DetalheFrete
          frete={aberto}
          usuario={usuario}
          podeGerir={!somenteConsulta && (ehLogistica || verTodasObras || aberto.id_solicitante === usuario?.id || obras.some((o) => o.id === aberto.id_obra))}
          onFechar={() => onAbrir(null)}
          onEditar={() => setEditando(aberto)}
          onDuplicar={() => (setCopiaInicial(aberto), setEditando("novo"))}
          onMudou={carregarFretes}
          onPedirVerba={onPedirVerba}
        />
      )}
      {idAberto && !aberto && fretes && <p className="text-sm text-slate-500">Frete não encontrado ou sem acesso.</p>}
    </div>
  );
}

const Resumo = ({ rotulo, valor, cor }: { rotulo: string; valor: string; cor: string }) => (
  <div className="bg-white border rounded-xl p-3">
    <p className="text-xs uppercase font-bold text-slate-500">{rotulo}</p>
    <p className={`text-xl font-bold tabular-nums ${cor}`}>{valor}</p>
  </div>
);

const Rotulo = ({ texto }: { texto: string }) => <p className="block text-xs font-semibold mb-1">{texto}</p>;

// ------------------------------------------------------------------------------------------------
// Origem / destino: Kalter, fornecedor do ERP, cidade da obra ou outra cidade

interface Ponto {
  tipo: TipoPonto;
  ibge: number | null;
  nome: string;
  codFornecedor: number | null;
}

const pontoKalter = (): Ponto => ({ tipo: "kalter", ibge: KALTER.ibge, nome: KALTER.nome, codFornecedor: null });

function EscolhaPonto({
  titulo,
  ponto,
  onChange,
  obra,
  cidadeObra,
}: {
  titulo: string;
  ponto: Ponto;
  onChange: (p: Ponto) => void;
  obra: ObraOpcao | null;
  cidadeObra: Municipio | null;
}) {
  const [busca, setBusca] = useState("");
  const [cidades, setCidades] = useState<Municipio[]>([]);

  // busca de cidade (tipo "outro"): municipios por nome
  useEffect(() => {
    if (ponto.tipo !== "outro" || busca.trim().length < 3) return setCidades([]);
    const t = setTimeout(async () => {
      const { data } = await supabase.from("municipios").select("ibge, nome, uf").ilike("nome", `%${busca.trim()}%`).order("nome").limit(20);
      setCidades((data as Municipio[]) || []);
    }, 250);
    return () => clearTimeout(t);
  }, [busca, ponto.tipo]);

  // fornecedor: busca no servidor (nome, cidade ou codigo), so os que tem cidade (IBGE) para calcular a rota
  const { lista: fornecedoresFiltrados, buscando } = useBuscaFornecedores(busca, ponto.tipo === "fornecedor", { comCidade: true, limite: 50 });

  const trocarTipo = (tipo: TipoPonto) => {
    setBusca("");
    if (tipo === "kalter") onChange(pontoKalter());
    else if (tipo === "obra")
      onChange({
        tipo,
        ibge: obra?.cidade_ibge || null,
        nome: cidadeObra ? `Obra ${obra?.codigo_externo} - ${cidadeObra.nome}/${cidadeObra.uf}` : `Obra ${obra?.codigo_externo || ""} (cidade não cadastrada)`,
        codFornecedor: null,
      });
    else onChange({ tipo, ibge: null, nome: "", codFornecedor: null });
  };

  return (
    <div className="border rounded-lg p-3 space-y-2 bg-white">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-bold uppercase text-slate-500">{titulo}</p>
        <select
          value={ponto.tipo}
          onChange={(e) => trocarTipo(e.target.value as TipoPonto)}
          aria-label={`Tipo de ${titulo.toLowerCase()}`}
          className="border rounded-lg px-2 py-1 text-xs bg-white"
        >
          <option value="kalter">Kalter (Joinville)</option>
          <option value="fornecedor">Fornecedor</option>
          <option value="obra">Obra</option>
          <option value="outro">Outra cidade</option>
        </select>
      </div>
      {(ponto.tipo === "fornecedor" || ponto.tipo === "outro") && (
        <div className="relative">
          <input
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder={ponto.tipo === "fornecedor" ? "Buscar fornecedor (nome, código ou cidade)…" : "Buscar cidade…"}
            aria-label={ponto.tipo === "fornecedor" ? "Buscar fornecedor" : "Buscar cidade"}
            autoComplete="off"
            className="border rounded-lg px-2 py-1.5 w-full text-sm"
          />
          {(fornecedoresFiltrados.length > 0 || cidades.length > 0) && (
            <ul className="absolute z-10 left-0 right-0 mt-1 bg-white border rounded-lg shadow-lg max-h-56 overflow-y-auto text-sm">
              {fornecedoresFiltrados.map((f) => (
                <li key={f.codigo}>
                  <button
                    type="button"
                    className="w-full text-left px-3 py-1.5 hover:bg-slate-50"
                    onClick={() => {
                      onChange({ tipo: "fornecedor", ibge: f.ibge, nome: `${f.nome} - ${f.cidade}/${f.uf}`, codFornecedor: f.codigo });
                      setBusca("");
                    }}
                  >
                    <b>{f.nome}</b> <span className="text-slate-500">· {f.cidade}/{f.uf} · cód. {f.codigo}</span>
                  </button>
                </li>
              ))}
              {cidades.map((c) => (
                <li key={c.ibge}>
                  <button
                    type="button"
                    className="w-full text-left px-3 py-1.5 hover:bg-slate-50"
                    onClick={() => {
                      onChange({ tipo: "outro", ibge: c.ibge, nome: `${c.nome}/${c.uf}`, codFornecedor: null });
                      setBusca("");
                    }}
                  >
                    {c.nome}/{c.uf}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {ponto.tipo === "fornecedor" && termoBusca(busca).length >= 2 && !buscando && fornecedoresFiltrados.length === 0 && (
            <p className="text-xs text-slate-500 mt-1">Nenhum fornecedor com cidade cadastrada para “{busca.trim()}”.</p>
          )}
          {buscando && <p className="text-xs text-slate-500 mt-1">Buscando…</p>}
        </div>
      )}
      <p className={`text-sm ${ponto.ibge ? "text-slate-800 font-semibold" : "text-amber-700"}`}>
        {ponto.nome || (ponto.tipo === "fornecedor" ? "Escolha o fornecedor" : "Escolha a cidade")}
      </p>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
// Novo frete / editar / cotar

function ModalFrete({
  frete,
  copiarDe,
  fretesAnteriores,
  usuario,
  obras,
  transportadoras: transportadorasErp,
  onFechar,
  onSalvo,
}: {
  frete: Frete | null;
  /** frete novo que ja abre preenchido com rota, carga e observacao deste (nunca cotacao, status, datas nem versao) */
  copiarDe?: Frete | null;
  /** fretes que a pessoa pode ver, para o "Copiar de um frete anterior" */
  fretesAnteriores?: Frete[];
  usuario: Usuario | null;
  obras: ObraOpcao[];
  transportadoras: Fornecedor[];
  onFechar: () => void;
  onSalvo: (id: string) => void;
}) {
  // quem cota: logistica (e admin/coordenador)
  const ehLogistica = ["logistica", "admin", "coordenador"].includes(usuario?.perfil || "");
  // a transportadora ja gravada no frete continua na lista mesmo que tenha deixado de ser marcada como transportadora
  const transportadoras = useMemo(
    () =>
      frete?.transportadora_codigo && !transportadorasErp.some((t) => t.codigo === frete.transportadora_codigo)
        ? [...transportadorasErp, { codigo: frete.transportadora_codigo, nome: frete.transportadora_nome || `cód. ${frete.transportadora_codigo}`, cidade: null, uf: null, ibge: null, transportadora: true }]
        : transportadorasErp,
    [transportadorasErp, frete?.transportadora_codigo, frete?.transportadora_nome],
  );
  // alteracoes feitas pela pessoa (efeitos automaticos, como a distancia estimada, nao contam)
  const [sujo, setSujo] = useState(false);
  // copia (so frete novo): rota, carga e observacao do frete escolhido; a data fica de hoje para a pessoa conferir
  const copia = !frete && copiarDe ? dadosDaCopia(copiarDe) : null;
  const [idObra, setIdObra] = useState(
    frete?.id_obra || (copia && obras.some((o) => o.id === copia.idObra) ? copia.idObra : obras.length === 1 ? obras[0].id : ""),
  );
  const [data, setData] = useState(frete?.data_frete || hojeISO());
  const [operacao, setOperacao] = useState<"compra" | "venda">(frete?.operacao || copia?.operacao || "compra");
  const [tipoDoc, setTipoDoc] = useState(frete?.tipo_documento || "");
  const [numDoc, setNumDoc] = useState(frete?.numero_documento || "");
  const [origem, setOrigem] = useState<Ponto>(
    frete
      ? { tipo: frete.origem_tipo || "outro", ibge: frete.origem_ibge, nome: frete.origem_nome || "", codFornecedor: frete.origem_tipo === "fornecedor" ? frete.cod_fornecedor : null }
      : copia
        ? (copia.origem as Ponto)
        : { tipo: "fornecedor", ibge: null, nome: "", codFornecedor: null },
  );
  const [destino, setDestino] = useState<Ponto>(
    frete
      ? { tipo: frete.destino_tipo || "outro", ibge: frete.destino_ibge, nome: frete.destino_nome || "", codFornecedor: frete.destino_tipo === "fornecedor" ? frete.cod_fornecedor : null }
      : copia
        ? (copia.destino as Ponto)
        : pontoKalter(),
  );
  const [veiculo, setVeiculo] = useState(frete?.tipo_veiculo || "");
  const [km, setKm] = useState(frete?.km != null ? txtNum(frete.km, 0) : "");
  const [kmEstimado, setKmEstimado] = useState<number | null>(frete?.km_estimado ?? null);
  const [valorKm, setValorKm] = useState(txtNum(frete?.valor_km));
  const [valor, setValor] = useState(txtNum(frete?.valor_cotado));
  const [transp, setTransp] = useState(frete?.transportadora_codigo ? String(frete.transportadora_codigo) : "");
  const [obs, setObs] = useState(frete?.observacao || copia?.observacao || "");
  const [linhas, setLinhas] = useState<LinhaCarga[]>(
    frete?.carga?.length ? frete.carga.map(paraLinha) : copia?.carga.length ? copia.carga.map(paraLinha) : [{ ...LINHA_VAZIA }],
  );
  const [copiando, setCopiando] = useState(false);
  const { confirmar } = useDialogos();
  const [saldo, setSaldo] = useState<number | null>(null);
  const [sugestoes, setSugestoes] = useState<Sugestao[] | null>(null);
  const [cidadeObra, setCidadeObra] = useState<Municipio | null>(null);
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const aviso = useAviso();

  const obra = obras.find((o) => o.id === idObra) || null;

  // "Copiar de um frete anterior": troca rota, carga e observacao pelas do frete escolhido
  const aplicarCopia = (f: Frete) => {
    const c = dadosDaCopia(f);
    // ponto "obra" de outra obra vira a obra deste formulario (o texto guardado era da obra do modelo)
    const daObra = (p: Ponto): Ponto =>
      p.tipo === "obra" && obra && obra.id !== c.idObra
        ? { tipo: "obra", ibge: obra.cidade_ibge, nome: cidadeObra ? `Obra ${obra.codigo_externo} - ${cidadeObra.nome}/${cidadeObra.uf}` : `Obra ${obra.codigo_externo} (cidade não cadastrada)`, codFornecedor: null }
        : p;
    setOperacao(c.operacao);
    setOrigem(daObra(c.origem as Ponto));
    setDestino(daObra(c.destino as Ponto));
    setLinhas(c.carga.length ? c.carga.map(paraLinha) : [{ ...LINHA_VAZIA }]);
    setObs(c.observacao);
    if (!idObra && obras.some((o) => o.id === c.idObra)) setIdObra(c.idObra);
    setSujo(true);
    setCopiando(false);
  };
  const escolherCopia = async (f: Frete) => {
    // ja tem algo no formulario (digitado ou vindo de outra copia): confirma antes de substituir
    if (sujo || copia) {
      const ok = await confirmar({
        titulo: `Copiar o frete ${f.numero}?`,
        texto: "A origem, o destino, a carga e a observação que estão no formulário serão substituídos pelos do frete escolhido. A data, a cotação e a transportadora não são copiadas.",
        rotuloConfirmar: "Substituir",
        rotuloCancelar: "Voltar",
      });
      if (!ok) return;
    }
    aplicarCopia(f);
  };

  // cidade da obra (destino padrao da venda)
  useEffect(() => {
    setCidadeObra(null);
    if (!obra?.cidade_ibge) return;
    supabase
      .from("municipios")
      .select("ibge, nome, uf")
      .eq("ibge", obra.cidade_ibge)
      .maybeSingle()
      .then(({ data: m }) => setCidadeObra((m as Municipio) || null));
  }, [obra?.cidade_ibge]);

  // padrao da rota pela operacao (so em frete novo): compra = fornecedor -> Kalter; venda = Kalter -> obra
  const aplicarPadrao = (op: "compra" | "venda") => {
    setOperacao(op);
    if (frete) return;
    if (op === "compra") {
      setOrigem({ tipo: "fornecedor", ibge: null, nome: "", codFornecedor: null });
      setDestino(pontoKalter());
    } else {
      setOrigem(pontoKalter());
      setDestino({
        tipo: "obra",
        ibge: obra?.cidade_ibge || null,
        nome: cidadeObra ? `Obra ${obra?.codigo_externo} - ${cidadeObra.nome}/${cidadeObra.uf}` : "",
        codFornecedor: null,
      });
    }
  };
  // destino "obra" acompanha a obra escolhida
  useEffect(() => {
    if (destino.tipo === "obra" && obra)
      setDestino({
        tipo: "obra",
        ibge: obra.cidade_ibge,
        nome: cidadeObra ? `Obra ${obra.codigo_externo} - ${cidadeObra.nome}/${cidadeObra.uf}` : `Obra ${obra.codigo_externo} (cidade não cadastrada)`,
        codFornecedor: null,
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [obra?.id, cidadeObra?.ibge]);

  // verba disponivel da .510 (sem contar a reserva deste proprio frete)
  useEffect(() => {
    setSaldo(null);
    if (!idObra) return;
    supabase.rpc("frete_saldo", { p_id_obra: idObra, p_excluir: frete?.id || null }).then(({ data: s, error }) => {
      if (error) aviso.erro("Não foi possível consultar a verba de fretes (.510) da obra: " + msgErro(error));
      setSaldo(error || s === null ? null : Number(s));
    });
  }, [idObra, frete?.id]);

  // distancia estimada quando a rota muda. Abrindo um frete com km gravado, a rota inicial so mostra a estimativa:
  // o km salvo so e trocado quando a pessoa muda a rota (antes a estimativa sobrescrevia o km ao abrir a edicao).
  const rotaComKmSalvo = useRef(frete?.km != null ? `${frete.origem_ibge}|${frete.destino_ibge}` : "");
  useEffect(() => {
    if (!origem.ibge || !destino.ibge) return setKmEstimado(null);
    const rota = `${origem.ibge}|${destino.ibge}`;
    const trocarKm = rota !== rotaComKmSalvo.current;
    if (trocarKm) rotaComKmSalvo.current = "";
    let atual = true; // resposta de uma rota antiga (fora de ordem) e ignorada
    supabase.rpc("frete_distancia", { p_origem: origem.ibge, p_destino: destino.ibge }).then(({ data: d, error }) => {
      if (!atual) return;
      if (error) aviso.erro("Não foi possível estimar a distância da rota: " + msgErro(error));
      const v = d === null ? null : Number(d);
      setKmEstimado(v);
      if (v !== null && trocarKm) setKm(txtNum(v, 0));
    });
    return () => {
      atual = false;
    };
  }, [origem.ibge, destino.ibge]);

  // transportadoras sugeridas para a rota + veiculo
  useEffect(() => {
    setSugestoes(null);
    if (!origem.ibge || !destino.ibge || !veiculo) return;
    supabase
      .rpc("frete_sugestoes", { p_origem: origem.ibge, p_destino: destino.ibge, p_tipo_veiculo: veiculo })
      .then(({ data: s, error }) => {
        if (error) aviso.erro("Não foi possível buscar as transportadoras sugeridas: " + msgErro(error));
        // com erro nao mostra "nenhuma sugestao" (seria enganoso)
        setSugestoes(error ? null : (s as Sugestao[]) || []);
      });
  }, [origem.ibge, destino.ibge, veiculo]);

  const escolherSugestao = (s: Sugestao) => {
    setSujo(true);
    setTransp(String(s.transportadora_codigo));
    setValorKm(txtNum(s.valor_km));
    setValor(txtNum(s.preco));
  };

  const valorNum = num(valor);
  const ficaBloqueado = valorNum > 0 && saldo !== null && valorNum > saldo + 0.005;
  const kmNum = km ? num(km) : null;
  const itensCarga = linhas.filter((l) => !linhaVazia(l)).map(paraItem);

  const salvar = async () => {
    setErro("");
    if (!idObra) return setErro("Escolha a obra.");
    if (!data) return setErro("Informe a data do frete.");
    if (!origem.ibge || !destino.ibge) return setErro("Escolha a origem e o destino do frete.");
    // numero que nao deu para entender nao vira 0 em silencio
    if (invalido(km)) return setErro("Distância (km) inválida: use só números (ex.: 530).");
    if (invalido(valorKm)) return setErro("R$/km inválido: use só números (ex.: 4,50).");
    if (invalido(valor)) return setErro("Valor cotado inválido: use só números (ex.: 1.250,00).");
    for (const [n, l] of linhas.filter((l) => !linhaVazia(l)).entries())
      if (invalido(l.quantidade) || invalido(l.peso) || [l.altura, l.largura, l.comprimento].some((v) => invalido(v, true)))
        return setErro(`Item ${n + 1} da carga: quantidade, peso ou medida inválida (use só números, ex.: 1,20).`);
    for (const [n, i] of itensCarga.entries()) {
      const d = [i.altura_m, i.largura_m, i.comprimento_m];
      if (d.some((x) => x !== null) && d.some((x) => x === null))
        return setErro(`Item ${n + 1} da carga: informe as três dimensões (A × L × C) ou nenhuma.`);
      if (d.some((x) => x !== null && x > 30)) return setErro(`Item ${n + 1} da carga: dimensões em metros, confira (ex.: 1,20).`);
    }
    setSalvando(true);
    const { data: id, error } = await supabase.rpc("frete_salvar", {
      p_id: frete?.id || null,
      p_id_obra: idObra,
      p_data: data,
      p_operacao: operacao,
      p_tipo_documento: tipoDoc || null,
      p_numero_documento: numDoc,
      p_origem_tipo: origem.tipo,
      p_origem_ibge: origem.ibge,
      p_origem_nome: origem.nome,
      p_destino_tipo: destino.tipo,
      p_destino_ibge: destino.ibge,
      p_destino_nome: destino.nome,
      p_cod_fornecedor: origem.codFornecedor || destino.codFornecedor || null,
      p_tipo_veiculo: veiculo || null,
      p_km: kmNum,
      p_valor_km: valorKm ? num(valorKm) : null,
      p_valor_cotado: valorNum > 0 ? valorNum : null,
      p_transportadora_codigo: transp ? Number(transp) : null,
      p_observacao: obs,
      p_carga: itensCarga,
      // trava otimista: se outra pessoa gravou o frete depois que esta janela abriu, o banco recusa
      p_versao: frete?.updated_at ?? null,
    } as any);
    setSalvando(false);
    if (error) return setErro(msgErro(error));
    const quem = obra ? ` da obra ${obra.codigo_externo}` : "";
    aviso.sucesso(frete ? `Frete ${frete.numero}${quem} salvo.` : `Frete${quem} solicitado à logística.`);
    if (ficaBloqueado) aviso.info("Sem verba na família de fretes (.510): o frete fica bloqueado e o gestor é avisado.");
    onSalvo(String(id));
  };

  return (
    <Modal
      titulo={frete ? `Frete ${frete.numero}` : "Novo frete"}
      subtitulo={
        ehLogistica
          ? "Informe a rota e a cotação: o app sugere a transportadora e confere a verba da família de fretes."
          : "Peça o frete; a logística completa a cotação (transportadora e valor)."
      }
      onFechar={onFechar}
      sujo={sujo && !salvando}
      largura="3xl"
      rodape={
        copiando ? (
          <button type="button" onClick={() => setCopiando(false)} className="px-4 py-2 rounded-lg border text-slate-600 font-semibold">
            Voltar ao formulário
          </button>
        ) : (
        <>
          {erro && (
            <p className="text-sm text-red-600 md:mr-auto self-center" role="alert">
              {erro}
            </p>
          )}
          <button
            disabled={salvando}
            onClick={salvar}
            className="px-4 py-2 rounded-lg bg-[#2A6377] text-white font-bold flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {salvando ? <Loader2 className="animate-spin" size={16} /> : <Truck size={16} />} {frete ? "Salvar" : "Pedir frete"}
          </button>
        </>
        )
      }
    >
      {copiando ? (
        <PainelCopiarFrete fretes={fretesAnteriores || []} idObra={idObra} onEscolher={escolherCopia} />
      ) : (
        <div className="space-y-4" onChange={() => setSujo(true)}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500">* obrigatório</p>
            {!frete && (fretesAnteriores?.length ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => setCopiando(true)}
                className="text-xs px-2.5 py-1.5 rounded-lg border text-[#2A6377] font-semibold hover:bg-slate-50 inline-flex items-center gap-1"
              >
                <Copy size={13} aria-hidden="true" /> Copiar de um frete anterior
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="col-span-2">
              <Rotulo texto="Obra *" />
              <select
                value={idObra}
                onChange={(e) => setIdObra(e.target.value)}
                disabled={Boolean(frete)}
                className="border rounded-lg px-2 py-2 w-full text-sm bg-white disabled:bg-slate-50"
              >
                <option value="">— selecione —</option>
                {obras.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.codigo_externo} - {o.nome}
                  </option>
                ))}
              </select>
              {obra && <p className="text-xs text-slate-500 mt-1">Família de fretes: {obra.codigo_externo}.510</p>}
            </div>
            <div>
              <Rotulo texto="Data *" />
              <input type="date" value={data} onChange={(e) => setData(e.target.value)} className="border rounded-lg px-2 py-2 w-full text-sm" />
            </div>
            <div>
              <Rotulo texto="Operação *" />
              <select value={operacao} onChange={(e) => aplicarPadrao(e.target.value as any)} className="border rounded-lg px-2 py-2 w-full text-sm bg-white">
                <option value="compra">Compra (retirada)</option>
                <option value="venda">Venda / envio para obra</option>
              </select>
            </div>
            <div>
              <Rotulo texto="Tipo de documento" />
              <select value={tipoDoc} onChange={(e) => setTipoDoc(e.target.value)} className="border rounded-lg px-2 py-2 w-full text-sm bg-white">
                <option value="">—</option>
                {Object.entries(DOCUMENTOS)
                  .filter(([k]) => k !== "sf" || tipoDoc === "sf")
                  .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Rotulo texto="Nº do documento" />
              <input value={numDoc} onChange={(e) => setNumDoc(e.target.value)} placeholder="ex.: 5392…" className="border rounded-lg px-2 py-2 w-full text-sm" autoComplete="off" />
            </div>
            <div className="col-span-2">
              <Rotulo texto="Tipo de veículo" />
              <select value={veiculo} onChange={(e) => setVeiculo(e.target.value)} className="border rounded-lg px-2 py-2 w-full text-sm bg-white">
                <option value="">— a definir —</option>
                {VEICULOS.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid md:grid-cols-[1fr_auto_1fr] gap-2 items-center">
            <EscolhaPonto titulo="Origem" ponto={origem} onChange={(p) => (setSujo(true), setOrigem(p))} obra={obra} cidadeObra={cidadeObra} />
            <ArrowRight className="text-slate-400 hidden md:block" aria-hidden="true" />
            <EscolhaPonto titulo="Destino" ponto={destino} onChange={(p) => (setSujo(true), setDestino(p))} obra={obra} cidadeObra={cidadeObra} />
          </div>

          <CargaLista linhas={linhas} onChange={(l) => (setSujo(true), setLinhas(l))} />

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-slate-50 border rounded-lg p-3">
            <div>
              <Rotulo texto="Distância (km)" />
              <CampoNumero valor={km} onChange={setKm} casas={0} casasMax={1} aria-label="Distância (km)" className="border rounded-lg px-2 py-2 w-full text-sm bg-white" />
              <p className="text-xs text-slate-500 mt-1">
                {kmEstimado != null ? `Estimada: ${txtNum(kmEstimado, 0)} km.` : "Escolha origem e destino."}
                {ehLogistica && " Corrigindo, vale para as próximas vezes."}
              </p>
            </div>
            <div>
              <Rotulo texto="Transportadora" />
              <select value={transp} onChange={(e) => setTransp(e.target.value)} className="border rounded-lg px-2 py-2 w-full text-sm bg-white">
                <option value="">— a definir —</option>
                {transportadoras.map((t) => (
                  <option key={t.codigo} value={t.codigo}>
                    {t.nome}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Rotulo texto="R$/km" />
              <CampoNumero
                valor={valorKm}
                onChange={(t) => {
                  setValorKm(t);
                  const v = num(t) * (kmNum || 0);
                  if (v > 0) setValor(txtNum(v));
                }}
                casasMax={2}
                className="border rounded-lg px-2 py-2 w-full text-sm bg-white"
              />
            </div>
            <div>
              <Rotulo texto={ehLogistica ? "Valor cotado (R$) *" : "Valor cotado (R$)"} />
              <CampoNumero valor={valor} onChange={setValor} casasMax={2} placeholder="0,00" className="border rounded-lg px-2 py-2 w-full text-sm bg-white font-semibold" />
            </div>
          </div>

          {veiculo && origem.ibge && destino.ibge && (
            <div className="border rounded-lg">
              <p className="px-3 py-2 text-xs font-bold uppercase text-slate-500 border-b">
                Transportadoras para esta rota ({veiculo})
              </p>
              {sugestoes === null ? (
                <p className="px-3 py-3 text-sm text-slate-500">Calculando…</p>
              ) : sugestoes.length === 0 ? (
                <p className="px-3 py-3 text-sm text-slate-500">
                  Nenhuma transportadora com tarifa de “{veiculo}” cadastrada. A logística cadastra em “Transportadoras”.
                </p>
              ) : (
                <ul className="divide-y">
                  {sugestoes.map((s, i) => (
                    <li key={s.transportadora_codigo} className={`px-3 py-2 text-sm flex flex-wrap items-center gap-x-3 gap-y-1 ${s.atende ? "" : "opacity-60"}`}>
                      <span className="flex-1 min-w-[200px]">
                        <b>{s.transportadora_nome}</b>
                        {i === 0 && s.atende && (
                          <span className="ml-2 text-xs font-bold uppercase text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">
                            menor preço
                          </span>
                        )}
                        {!s.atende && <span className="ml-2 text-xs text-amber-700">não atende origem/destino (UF)</span>}
                        <span className="block text-xs text-slate-500">
                          {formatarMoeda(s.valor_km)}/km · mínimo {formatarMoeda(s.valor_minimo)}
                          {s.historico_ctes ? ` · histórico ${formatarMoeda(s.historico_rs_km)}/km em ${s.historico_ctes} CT-e(s)` : ""}
                        </span>
                      </span>
                      <span className="font-bold tabular-nums">{formatarMoeda(s.preco)}</span>
                      {ehLogistica && (
                        <button type="button" onClick={() => escolherSugestao(s)} className="text-xs px-2 py-1 rounded border text-[#2A6377] font-semibold hover:bg-slate-50">
                          Usar
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div>
            <Rotulo texto="Observação" />
            <textarea value={obs} onChange={(e) => setObs(e.target.value)} rows={2} className="border rounded-lg px-3 py-2 w-full text-sm" />
          </div>

          {obra && (
            <div
              className={`rounded-lg border px-3 py-2 text-sm ${ficaBloqueado ? "bg-red-50 border-red-200 text-red-700" : "bg-emerald-50 border-emerald-200 text-emerald-800"}`}
              aria-live="polite"
            >
              Verba disponível em {obra.codigo_externo}.510: <b>{saldo === null ? "…" : formatarMoeda(Math.max(saldo, 0))}</b>
              {valorNum > 0 && saldo !== null && (
                <>
                  {" · "}
                  {ficaBloqueado ? (
                    <>
                      <AlertTriangle size={14} className="inline -mt-0.5" aria-hidden="true" /> vai ficar <b>BLOQUEADO</b> (faltam{" "}
                      {formatarMoeda(valorNum - Math.max(saldo, 0))}); o gestor e o assistente da obra serão avisados para pedir verba.
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={14} className="inline -mt-0.5" aria-hidden="true" /> vai ficar <b>liberado</b>.
                    </>
                  )}
                </>
              )}
              {!valorNum && <> · sem valor: fica aguardando a cotação da logística.</>}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

// Lista de fretes para copiar: busca por numero, obra ou cidade; os da mesma obra do formulario vem primeiro.
// Painel no lugar do formulario (nao uma segunda janela: a janela do app nao empilha com o Esc e o Tab).
function PainelCopiarFrete({ fretes, idObra, onEscolher }: { fretes: Frete[]; idObra: string; onEscolher: (f: Frete) => void }) {
  const [busca, setBusca] = useState("");
  const lista = useMemo(() => fretesParaCopiar(fretes, idObra, busca), [fretes, idObra, busca]);
  const mostrados = lista.slice(0, 50);
  return (
    <div className="space-y-3">
      <div>
        <p className="font-bold text-slate-800">Copiar de um frete anterior</p>
        <p className="text-xs text-slate-500">
          Leva a origem, o destino, a carga e a observação. Não leva a data, a cotação, a transportadora nem o CT-e. Os fretes da mesma obra aparecem primeiro.
        </p>
      </div>
      <div className="relative">
        <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" aria-hidden="true" />
        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Número, obra ou cidade…"
          aria-label="Buscar frete para copiar"
          autoComplete="off"
          className="border rounded-lg pl-8 pr-3 py-2 text-sm w-full"
        />
      </div>
      {mostrados.length === 0 ? (
        <p className="text-sm text-slate-500 py-4 text-center">Nenhum frete encontrado.</p>
      ) : (
        <ul className="border rounded-lg divide-y">
          {mostrados.map((f) => (
            <li key={f.id}>
              <button type="button" onClick={() => onEscolher(f)} className="w-full text-left px-3 py-2 hover:bg-slate-50">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <b className="text-[#2A6377]">Frete {f.numero}</b>
                  <span className="text-slate-700 font-semibold">obra {f.codigo_obra}</span>
                  {idObra && f.id_obra === idObra && (
                    <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">mesma obra</span>
                  )}
                  <BadgeStatusFrete status={f.status} />
                </span>
                <span className="block text-sm text-slate-600 line-clamp-2">{rota(f)}</span>
                <span className="block text-xs text-slate-500">
                  {formatarDataSegura(f.data_frete)} · {f.operacao === "compra" ? "Compra" : "Venda"}
                  {f.carga?.length ? ` · ${f.carga.length} item(ns)` : " · sem carga"}
                  {resumoCarga(f) ? ` · ${resumoCarga(f)}` : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {lista.length > mostrados.length && (
        <p className="text-xs text-slate-500">Mostrando {mostrados.length} de {lista.length}: use a busca para achar o frete.</p>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
// Carga em lista: cada linha = volumes iguais (quantidade x peso e medidas de cada um); totais no rodape

const resumoCarga = (f: Frete) =>
  [f.volumes != null && `${f.volumes} vol.`, f.peso_kg != null && `${txtPeso(f.peso_kg)} kg`, f.cubagem_m3 != null && `${txtNum(f.cubagem_m3, 3)} m³`]
    .filter(Boolean)
    .join(" · ");

function CargaLista({ linhas, onChange }: { linhas: LinhaCarga[]; onChange: (l: LinhaCarga[]) => void }) {
  // texto da planilha colado: null = painel fechado
  const [colando, setColando] = useState<string | null>(null);
  const { confirmar } = useDialogos();
  // Ctrl+V com o foco fora de qualquer campo abre a previa (dentro de um campo o colar segue normal)
  useEffect(() => {
    const aoColar = (e: ClipboardEvent) => {
      const alvo = e.target as HTMLElement | null;
      if (alvo?.closest?.("input, textarea, select, [contenteditable='true']")) return;
      const texto = e.clipboardData?.getData("text") || "";
      if (!pareceTabela(texto)) return;
      e.preventDefault();
      setColando(texto);
    };
    document.addEventListener("paste", aoColar);
    return () => document.removeEventListener("paste", aoColar);
  }, []);
  const aplicarColada = async (novos: ItemLido[], modo: "acrescentar" | "substituir") => {
    const atuais = linhas.filter((l) => !linhaVazia(l));
    if (modo === "substituir" && atuais.length) {
      const ok = await confirmar({
        titulo: "Substituir os itens da carga?",
        texto: `Os ${atuais.length} item(ns) que estão na carga serão trocados pelos ${novos.length} item(ns) colados.`,
        rotuloConfirmar: "Substituir itens",
        rotuloCancelar: "Voltar",
      });
      if (!ok) return;
    }
    const todas = [...(modo === "acrescentar" ? atuais : []), ...novos.map(paraLinha)];
    onChange(todas.length ? todas : [{ ...LINHA_VAZIA }]);
    setColando(null);
  };
  const mudar = (i: number, campo: keyof LinhaCarga, v: string) => onChange(linhas.map((l, j) => (j === i ? { ...l, [campo]: v } : l)));
  const remover = (i: number) => onChange(linhas.length > 1 ? linhas.filter((_, j) => j !== i) : [{ ...LINHA_VAZIA }]);
  const itens = linhas.filter((l) => !linhaVazia(l)).map(paraItem);
  const totais = totaisCarga(itens);
  const campo = "border rounded px-1.5 py-1.5 w-full text-sm tabular-nums";
  const entrada = (i: number, c: keyof LinhaCarga, rotulo: string, placeholder: string, modo: "decimal" | "numeric" | "text" = "decimal") =>
    modo === "text" ? (
      <input
        value={linhas[i][c]}
        onChange={(e) => mudar(i, c, e.target.value)}
        inputMode={modo}
        placeholder={placeholder}
        aria-label={`${rotulo} do item ${i + 1}`}
        className={campo}
        autoComplete="off"
      />
    ) : (
      // ao sair, mostra como foi lido: quantidade inteira, peso com regra geral, medidas com ponto decimal
      <CampoNumero
        valor={linhas[i][c]}
        onChange={(t) => mudar(i, c, t)}
        casas={c === "quantidade" ? 0 : 2}
        casasMax={c === "quantidade" ? 0 : c === "peso" ? 2 : 3}
        medida={c === "altura" || c === "largura" || c === "comprimento"}
        placeholder={placeholder}
        aria-label={`${rotulo} do item ${i + 1}`}
        className={campo}
      />
    );
  return (
    <div className="border rounded-lg">
      <div className="px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold uppercase text-slate-500">Carga</p>
        {colando === null && (
          <button
            type="button"
            onClick={() => setColando("")}
            title="Copie as células da planilha e cole aqui (ou use Ctrl+V com o cursor fora dos campos)"
            className="text-xs px-2 py-1 rounded border text-[#2A6377] font-semibold hover:bg-slate-50 inline-flex items-center gap-1"
          >
            <ClipboardPaste size={13} aria-hidden="true" /> Colar do Excel
          </button>
        )}
      </div>
      {colando !== null ? (
        <PainelColarCarga textoInicial={colando} itensAtuais={linhas.filter((l) => !linhaVazia(l)).length} onAplicar={aplicarColada} onCancelar={() => setColando(null)} />
      ) : (
      <>
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[720px]">
          <thead className="text-xs text-slate-500 uppercase">
            <tr className="text-left">
              <th className="px-2 py-1.5 font-semibold">Descrição</th>
              <th className="px-2 py-1.5 font-semibold w-16">Qtd.</th>
              <th className="px-2 py-1.5 font-semibold w-24">Peso un. (kg)</th>
              <th className="px-2 py-1.5 font-semibold w-20">Alt. (m)</th>
              <th className="px-2 py-1.5 font-semibold w-20">Larg. (m)</th>
              <th className="px-2 py-1.5 font-semibold w-20">Comp. (m)</th>
              <th className="px-2 py-1.5 font-semibold w-24 text-right">Peso (kg)</th>
              <th className="px-2 py-1.5 font-semibold w-24 text-right">m³</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {linhas.map((l, i) => {
              const it = paraItem(l);
              const p = linhaVazia(l) ? null : pesoItem(it);
              const c = linhaVazia(l) ? null : cubagemItem(it);
              return (
                <tr key={i} className="border-t">
                  <td className="px-2 py-1">{entrada(i, "descricao", "Descrição", "ex.: evaporador, caixa de peças…", "text")}</td>
                  <td className="px-2 py-1">{entrada(i, "quantidade", "Quantidade", "1", "numeric")}</td>
                  <td className="px-2 py-1">{entrada(i, "peso", "Peso de cada volume", "0")}</td>
                  <td className="px-2 py-1">{entrada(i, "altura", "Altura", "1,20")}</td>
                  <td className="px-2 py-1">{entrada(i, "largura", "Largura", "0,80")}</td>
                  <td className="px-2 py-1">{entrada(i, "comprimento", "Comprimento", "2,00")}</td>
                  <td className="px-2 py-1 text-right tabular-nums text-slate-600">{p != null ? txtPeso(p) : "-"}</td>
                  <td className="px-2 py-1 text-right tabular-nums text-slate-600">{c != null ? txtNum(c, 3) : "-"}</td>
                  <td className="px-1 py-1">
                    <button type="button" onClick={() => remover(i)} className="p-1 text-slate-400 hover:text-red-600" aria-label={`Remover item ${i + 1}`}>
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t bg-slate-50 font-semibold">
              <td className="px-2 py-2">
                <button
                  type="button"
                  onClick={() => onChange([...linhas, { ...LINHA_VAZIA }])}
                  className="text-xs px-2 py-1 rounded border text-[#2A6377] font-semibold hover:bg-white inline-flex items-center gap-1"
                >
                  <Plus size={13} /> Adicionar item
                </button>
              </td>
              <td className="px-2 py-2 tabular-nums" title="Total de volumes">
                {itens.length ? totais.volumes : "-"}
              </td>
              <td className="px-2 py-2 text-xs uppercase text-slate-500" colSpan={4}>
                Total do pedido
              </td>
              <td className="px-2 py-2 text-right tabular-nums">{totais.peso != null ? txtPeso(totais.peso) : "-"}</td>
              <td className="px-2 py-2 text-right tabular-nums">{totais.cubagem != null ? txtNum(totais.cubagem, 3) : "-"}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="px-3 py-2 text-xs text-slate-500 border-t">
        Cada linha são volumes iguais: informe a quantidade, o peso e as medidas de <b>um</b> volume. Peso e m³ da linha = quantidade × cada um.
      </p>
      </>
      )}
    </div>
  );
}

// Previa da carga colada do Excel: mostra o que foi entendido (colunas, itens, problemas) antes de aplicar.
function PainelColarCarga({
  textoInicial,
  itensAtuais,
  onAplicar,
  onCancelar,
}: {
  textoInicial: string;
  itensAtuais: number;
  onAplicar: (itens: ItemLido[], modo: "acrescentar" | "substituir") => void;
  onCancelar: () => void;
}) {
  const [texto, setTexto] = useState(textoInicial);
  const r = useMemo(() => lerCargaColada(texto), [texto]);
  const usadas = r.colunas.filter((c) => c.campo);
  const ignoradas = r.colunas.filter((c) => !c.campo && c.obs);
  return (
    <div className="p-3 space-y-3">
      <div>
        <label className="block text-xs font-semibold mb-1" htmlFor="carga-colada">
          Cole aqui as células copiadas do Excel
        </label>
        <textarea
          id="carga-colada"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          rows={4}
          placeholder={"Descrição\tQtd.\tPeso un. (kg)\tAlt. (m)\tLarg. (m)\tComp. (m)"}
          className="border rounded-lg px-3 py-2 w-full text-sm font-mono"
          data-foco-inicial
          spellCheck={false}
        />
        <p className="text-xs text-slate-500 mt-1">
          Pode vir com a linha de títulos (as colunas são reconhecidas pelo nome) ou só com os dados, na ordem da tabela: descrição, quantidade, peso de
          cada volume, altura, largura e comprimento. Aceita também separador “;”. Até {LIMITE_LINHAS} linhas.
        </p>
      </div>

      {texto.trim() && (
        <div className="space-y-2" aria-live="polite">
          <p className="text-sm">
            <b>{r.itens.length}</b> item(ns) lido(s)
            {r.problemas.length > 0 && <span className="text-red-600"> · {r.problemas.length} linha(s) com problema</span>}
            {r.temCabecalho ? " · títulos reconhecidos na primeira linha" : " · sem títulos: usando a ordem das colunas da tabela"}
          </p>
          {usadas.length > 0 && (
            <p className="text-xs text-slate-600">
              <b>Colunas usadas:</b>{" "}
              {usadas.map((c) => `${r.temCabecalho ? c.titulo : `coluna ${c.indice + 1}`} → ${ROTULO_CAMPO[c.campo!]}`).join(" · ")}
            </p>
          )}
          {ignoradas.length > 0 && (
            <p className="text-xs text-slate-500">
              <b>Não usadas:</b> {ignoradas.map((c) => `${c.titulo || `coluna ${c.indice + 1}`} (${c.obs})`).join(" · ")}
            </p>
          )}
          {r.limiteExcedido && (
            <p className="text-xs text-amber-700 flex items-start gap-1">
              <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" /> A planilha tem mais de {LIMITE_LINHAS} linhas: só as {LIMITE_LINHAS} primeiras foram lidas. Cole o resto em outra vez.
            </p>
          )}
          {r.problemas.length > 0 && (
            <ul className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 space-y-0.5 max-h-32 overflow-y-auto">
              {r.problemas.map((p) => (
                <li key={p.linha}>{p.mensagem}</li>
              ))}
              <li className="text-red-600">Essas linhas não entram: corrija na planilha e cole de novo, ou digite depois.</li>
            </ul>
          )}
          {r.itens.length > 0 && (
            <div className="border rounded-lg overflow-auto max-h-64">
              <table className="w-full text-xs min-w-[520px]">
                <thead className="text-slate-500 uppercase bg-slate-50 sticky top-0">
                  <tr className="text-left">
                    <th className="px-2 py-1 font-semibold">Linha</th>
                    <th className="px-2 py-1 font-semibold">Descrição</th>
                    <th className="px-2 py-1 font-semibold text-right">Qtd.</th>
                    <th className="px-2 py-1 font-semibold text-right">Peso un. (kg)</th>
                    <th className="px-2 py-1 font-semibold text-right">A × L × C (m)</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {r.itens.map((i, n) => (
                    <tr key={n} className="border-t">
                      <td className="px-2 py-1 text-slate-500">{r.linhasDosItens[n]}</td>
                      <td className="px-2 py-1">{i.descricao || <span className="text-slate-400">sem descrição</span>}</td>
                      <td className="px-2 py-1 text-right">{i.quantidade}</td>
                      <td className="px-2 py-1 text-right">{i.peso_kg != null ? txtPeso(i.peso_kg) : "-"}</td>
                      <td className="px-2 py-1 text-right">
                        {i.altura_m != null ? `${txtNum(i.altura_m)} × ${txtNum(i.largura_m)} × ${txtNum(i.comprimento_m)}` : "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
        <button type="button" onClick={onCancelar} className="px-3 py-2 rounded-lg border text-slate-600 font-semibold text-sm">
          Cancelar
        </button>
        <button
          type="button"
          disabled={!r.itens.length || itensAtuais === 0}
          onClick={() => onAplicar(r.itens, "substituir")}
          className="px-3 py-2 rounded-lg border text-[#2A6377] font-semibold text-sm disabled:opacity-50"
          title={itensAtuais === 0 ? "Não há itens na carga para substituir" : undefined}
        >
          Substituir os itens{itensAtuais > 0 ? ` (${itensAtuais} atuais)` : ""}
        </button>
        <button
          type="button"
          disabled={!r.itens.length}
          onClick={() => onAplicar(r.itens, "acrescentar")}
          className="px-3 py-2 rounded-lg bg-[#2A6377] text-white font-bold text-sm disabled:opacity-50"
        >
          Acrescentar aos itens
        </button>
      </div>
    </div>
  );
}

function TabelaCarga({ itens }: { itens: ItemCarga[] }) {
  const t = totaisCarga(itens);
  return (
    <div className="border rounded-lg overflow-x-auto">
      <table className="w-full text-xs min-w-[480px]">
        <thead className="text-xs uppercase text-slate-500">
          <tr className="text-left">
            <th className="px-2 py-1">Carga</th>
            <th className="px-2 py-1 text-right">Qtd.</th>
            <th className="px-2 py-1 text-right">Peso un.</th>
            <th className="px-2 py-1 text-right">A × L × C (m)</th>
            <th className="px-2 py-1 text-right">Peso (kg)</th>
            <th className="px-2 py-1 text-right">m³</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {itens.map((i, n) => {
            const p = pesoItem(i);
            const c = cubagemItem(i);
            return (
              <tr key={n} className="border-t">
                <td className="px-2 py-1">{i.descricao || `Item ${n + 1}`}</td>
                <td className="px-2 py-1 text-right">{i.quantidade}</td>
                <td className="px-2 py-1 text-right">{i.peso_kg != null ? txtPeso(i.peso_kg) : "-"}</td>
                <td className="px-2 py-1 text-right">
                  {i.altura_m != null ? `${txtNum(i.altura_m)} × ${txtNum(i.largura_m)} × ${txtNum(i.comprimento_m)}` : "-"}
                </td>
                <td className="px-2 py-1 text-right">{p != null ? txtPeso(p) : "-"}</td>
                <td className="px-2 py-1 text-right">{c != null ? txtNum(c, 3) : "-"}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot className="tabular-nums">
          <tr className="border-t bg-slate-50 font-semibold">
            <td className="px-2 py-1">Total</td>
            <td className="px-2 py-1 text-right">{t.volumes}</td>
            <td colSpan={2} />
            <td className="px-2 py-1 text-right">{t.peso != null ? txtPeso(t.peso) : "-"}</td>
            <td className="px-2 py-1 text-right">{t.cubagem != null ? txtNum(t.cubagem, 3) : "-"}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
// Detalhe

function DetalheFrete({
  frete,
  usuario,
  podeGerir,
  onFechar,
  onEditar,
  onDuplicar,
  onMudou,
  onPedirVerba,
}: {
  frete: Frete;
  usuario: Usuario | null;
  podeGerir: boolean;
  onFechar: () => void;
  onEditar: () => void;
  /** abre o formulario de novo frete ja preenchido com a rota, a carga e a observacao deste */
  onDuplicar: () => void;
  onMudou: () => void;
  onPedirVerba: (codigoObra: string) => void;
}) {
  const [eventos, setEventos] = useState<any[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  const aberto = ["aguardando_cotacao", "liberado", "bloqueado"].includes(frete.status);
  const gestorDaObra = ["engenheiro", "assistente", "admin", "coordenador"].includes(usuario?.perfil || "");
  const aviso = useAviso();
  const { pedirMotivo } = useDialogos();
  const [erroEventos, setErroEventos] = useState("");

  useEffect(() => {
    supabase
      .from("fretes_eventos")
      .select("*")
      .eq("id_frete", frete.id)
      .order("id")
      .then(({ data, error }) => {
        setErroEventos(error ? msgErro(error) : "");
        setEventos(data || []);
      });
  }, [frete.id, frete.status]);

  const cancelar = async () => {
    const motivo = await pedirMotivo({
      titulo: `Cancelar o frete ${frete.numero}?`,
      rotulo: "Motivo do cancelamento",
      rotuloConfirmar: "Cancelar frete",
      rotuloCancelar: "Voltar",
      perigo: true,
    });
    if (!motivo?.trim()) return;
    setOcupado(true);
    const { error } = await supabase.rpc("frete_cancelar", { p_id: frete.id, p_motivo: motivo });
    setOcupado(false);
    if (error) {
      aviso.erro(msgErro(error));
      return setErro(msgErro(error));
    }
    aviso.sucesso(`Frete ${frete.numero} (obra ${frete.codigo_obra}) cancelado.`);
    onMudou();
  };

  return (
    <Modal
      titulo={
        <span className="flex items-center gap-2 flex-wrap">
          Frete {frete.numero} <BadgeStatusFrete status={frete.status} />
        </span>
      }
      rotulo={`Frete ${frete.numero}`}
      subtitulo={`Obra ${frete.codigo_obra} · família ${frete.familia} · pedido por ${frete.nome_solicitante || "-"}`}
      onFechar={onFechar}
      largura="2xl"
      rodape={
          <>
            {aberto && podeGerir && erro && <p className="text-sm text-red-600 md:mr-auto self-center">{erro}</p>}
            {usuario?.perfil !== "fiscal" && (
            <button
              type="button"
              onClick={onDuplicar}
              title="Abre um frete novo com a rota, a carga e a observação deste"
              className="px-3 py-2 rounded-lg border text-[#2A6377] font-semibold flex items-center justify-center gap-1 text-sm"
            >
              <Copy size={14} /> Duplicar
            </button>
            )}
            {aberto && podeGerir && (
              <>
            <button
              disabled={ocupado}
              onClick={cancelar}
              className="px-3 py-2 rounded-lg border text-slate-600 font-semibold flex items-center justify-center gap-1 text-sm"
            >
              <XCircle size={14} /> Cancelar frete
            </button>
            <button onClick={onEditar} className="px-3 py-2 rounded-lg bg-[#2A6377] text-white font-bold flex items-center justify-center gap-1 text-sm">
              <Pencil size={14} /> {frete.status === "aguardando_cotacao" ? "Cotar" : "Editar"}
            </button>
              </>
            )}
          </>
      }
    >
        <div className="space-y-4 text-sm">
          {frete.status === "bloqueado" && (
            <div className="rounded-lg border border-red-200 bg-red-50 text-red-700 px-3 py-2">
              <p>
                <b>Sem verba na família de fretes.</b> Cotado {formatarMoeda(frete.valor_cotado)} · disponível{" "}
                {formatarMoeda(Math.max(Number(frete.saldo_verificado || 0), 0))}. Assim que a previsão da {frete.familia} aumentar, o frete é
                liberado automaticamente.
              </p>
              {gestorDaObra && (
                <button onClick={() => onPedirVerba(frete.codigo_obra)} className="mt-2 px-3 py-1.5 rounded-lg bg-red-600 text-white font-semibold text-xs">
                  Pedir aumento ou transferência de verba
                </button>
              )}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Info rotulo="Data" valor={formatarDataSegura(frete.data_frete)} />
            <Info
              rotulo="Frete"
              valor={`${frete.operacao === "compra" ? "Compra" : "Venda"}${frete.tipo_documento ? ` · ${DOCUMENTOS[frete.tipo_documento] || frete.tipo_documento} ${frete.numero_documento || ""}` : ""}`}
            />
            <div className="col-span-2">
              <Info rotulo="Rota" valor={`${rota(frete)}${frete.km != null ? ` · ${txtNum(frete.km, 0)} km` : ""}`} />
            </div>
            <Info rotulo="Veículo" valor={frete.tipo_veiculo || "a definir"} />
            <Info rotulo="Carga" valor={resumoCarga(frete) || "-"} />
            <Info rotulo="Transportadora" valor={frete.transportadora_nome || "a definir"} />
            <Info rotulo="Valor cotado" valor={frete.valor_cotado != null ? <b>{formatarMoeda(frete.valor_cotado)}</b> : "aguardando cotação"} />
            <Info rotulo="Realizado (CT-e)" valor={frete.nr_ad ? `${formatarMoeda(frete.valor_realizado)} · AD ${frete.nr_ad}` : "-"} />
          </div>
          {!!frete.carga?.length && <TabelaCarga itens={frete.carga} />}
          {frete.observacao && <p className="whitespace-pre-wrap border rounded-lg p-3">{frete.observacao}</p>}
          {frete.motivo_cancelamento && (
            <p className="text-slate-500">
              <b>Motivo do cancelamento:</b> {frete.motivo_cancelamento}
            </p>
          )}
          <div>
            <p className="text-xs font-bold uppercase text-slate-500 mb-1">Histórico</p>
            {erroEventos && <ErroCarga compacto mensagem="Não foi possível carregar o histórico." detalhe={erroEventos} />}
            <ul className="space-y-1">
              {eventos.map((e) => (
                <li key={e.id} className="text-xs text-slate-600">
                  <span className="text-slate-500">{new Date(e.created_at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</span> ·{" "}
                  <b>{EVENTO[e.evento] || e.evento}</b>
                  {e.nome_usuario && e.nome_usuario !== "Sistema" ? ` (${e.nome_usuario})` : ""}
                  {e.detalhe ? ` — ${e.detalhe}` : ""}
                </li>
              ))}
            </ul>
          </div>
        </div>
    </Modal>
  );
}

const Info = ({ rotulo, valor }: { rotulo: string; valor: React.ReactNode }) => (
  <div>
    <p className="text-xs text-slate-500">{rotulo}</p>
    <p className="text-slate-800">{valor}</p>
  </div>
);

// ------------------------------------------------------------------------------------------------
// Transportadoras: UFs atendidas, tarifa por tipo de veiculo e historico real dos CT-es (logistica/admin)

// le a tabela inteira em paginas de 1.000 (limite da API), filtrada pelas transportadoras
async function lerPaginado<T>(tabela: string, colunas: string, codigos: number[]): Promise<{ data: T[]; error: any }> {
  if (!codigos.length) return { data: [], error: null };
  const todos: T[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await supabase.from(tabela).select(colunas).in("transportadora_codigo", codigos).range(de, de + 999);
    if (error) return { data: todos, error };
    todos.push(...((data as T[]) || []));
    if (!data || data.length < 1000) return { data: todos, error: null };
  }
}

function CadastroTransportadoras({ transportadorasErp, onMudou }: { transportadorasErp: Fornecedor[]; onMudou: () => void }) {
  const [ufs, setUfs] = useState<{ transportadora_codigo: number; uf: string; origem: string }[]>([]);
  const [tarifas, setTarifas] = useState<Tarifa[]>([]);
  const [historico, setHistorico] = useState<Historico[]>([]);
  const [aberta, setAberta] = useState<number | null>(null);
  const [busca, setBusca] = useState("");
  const [novaBusca, setNovaBusca] = useState("");
  const [erro, setErro] = useState("");
  const [erroCarga, setErroCarga] = useState("");
  const aviso = useAviso();

  const codigos = useMemo(() => transportadorasErp.map((f) => f.codigo), [transportadorasErp]);
  const chaveCodigos = codigos.join(",");

  const carregar = async () => {
    const [u, t, h] = await Promise.all([
      lerPaginado<{ transportadora_codigo: number; uf: string; origem: string }>("fretes_transp_ufs", "transportadora_codigo, uf, origem", codigos),
      lerPaginado<Tarifa>("fretes_transp_tarifas", "id, transportadora_codigo, tipo_veiculo, valor_km, valor_minimo, ativo", codigos),
      lerPaginado<Historico>("fretes_transp_historico", "transportadora_codigo, ctes, valor_total, rs_km, ufs, ultimo_cte", codigos),
    ]);
    const falha = u.error || t.error || h.error;
    setErroCarga(falha ? msgErro(falha) : "");
    if (!u.error) setUfs(u.data);
    if (!t.error) setTarifas(t.data);
    if (!h.error) setHistorico(h.data);
  };
  useEffect(() => {
    carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaveCodigos]);

  // fornecedores que ainda nao sao transportadora: busca no servidor
  const { lista: candidatas } = useBuscaFornecedores(novaBusca, true, { transportadora: false, limite: 10, minimo: 3 });

  const gravar = async (p: PromiseLike<{ error: any }>) => {
    setErro("");
    const { error } = await p;
    if (error) {
      aviso.erro("Não foi possível gravar: " + msgErro(error));
      return setErro(msgErro(error));
    }
    carregar();
  };

  const transportadoras = transportadorasErp
    .filter((f) => !busca.trim() || f.nome.toLowerCase().includes(busca.trim().toLowerCase()))
    .map((f) => ({ ...f, hist: historico.find((h) => h.transportadora_codigo === f.codigo) }))
    .sort((a, b) => (b.hist?.ctes || 0) - (a.hist?.ctes || 0));

  return (
    <div className="space-y-3">
      <div className="bg-white border rounded-xl p-3 flex flex-wrap items-center gap-3">
        <p className="text-sm text-slate-600 flex-1 min-w-[260px]">
          Transportadoras são fornecedores do ERP. Quem já emitiu CT-e entra sozinho, com as UFs e o R$/km dos últimos 12 meses. Cadastre a
          tarifa por tipo de veículo para o app sugerir a melhor opção em cada frete.
        </p>
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" aria-hidden="true" />
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Filtrar…" aria-label="Filtrar transportadoras" className="border rounded-lg pl-8 pr-3 py-1.5 text-sm w-full sm:w-48" />
        </div>
        <div className="relative">
          <input
            value={novaBusca}
            onChange={(e) => setNovaBusca(e.target.value)}
            placeholder="Adicionar transportadora (fornecedor)…"
            aria-label="Adicionar transportadora"
            className="border rounded-lg px-3 py-1.5 text-sm w-full sm:w-72"
          />
          {candidatas.length > 0 && (
            <ul className="absolute z-10 right-0 mt-1 w-[min(24rem,85vw)] bg-white border rounded-lg shadow-lg max-h-64 overflow-y-auto text-sm">
              {candidatas.map((f) => (
                <li key={f.codigo}>
                  <button
                    type="button"
                    className="w-full text-left px-3 py-1.5 hover:bg-slate-50"
                    onClick={async () => {
                      setNovaBusca("");
                      const { error } = await supabase.rpc("frete_marcar_transportadora", { p_codigo: f.codigo, p_sim: true });
                      if (error) {
                        setErro(msgErro(error));
                        aviso.erro(msgErro(error));
                      } else {
                        aviso.sucesso(`${f.nome} marcada como transportadora.`);
                        onMudou();
                        setAberta(f.codigo);
                      }
                    }}
                  >
                    <b>{f.nome}</b> <span className="text-slate-500">· {f.cidade}/{f.uf} · cód. {f.codigo}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {erro && <p className="text-sm text-red-600">{erro}</p>}

      <div className="bg-white border rounded-xl divide-y">
        {erroCarga && (
          <ErroCarga compacto mensagem="Não foi possível carregar UFs, tarifas ou histórico das transportadoras." detalhe={erroCarga} onTentar={carregar} />
        )}
        {transportadoras.length === 0 && <p className="p-4 text-sm text-slate-500">Nenhuma transportadora.</p>}
        {transportadoras.map((t) => {
          const ufsT = ufs.filter((u) => u.transportadora_codigo === t.codigo);
          const tarT = tarifas.filter((x) => x.transportadora_codigo === t.codigo);
          const expandida = aberta === t.codigo;
          return (
            <div key={t.codigo}>
              <button type="button" onClick={() => setAberta(expandida ? null : t.codigo)} className="w-full text-left px-4 py-3 hover:bg-slate-50 flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="flex-1 min-w-[240px]">
                  <b>{t.nome}</b> <span className="text-xs text-slate-500">cód. {t.codigo} · {t.cidade}/{t.uf}</span>
                </span>
                <span className="text-xs text-slate-500 tabular-nums">
                  {t.hist ? `${t.hist.ctes} CT-e(s) · ${formatarMoeda(t.hist.rs_km)}/km` : "sem CT-e em 12 meses"}
                </span>
                <span className="text-xs text-slate-500">{ufsT.length ? ufsT.map((u) => u.uf).sort().join(" ") : "sem UF"}</span>
                <span className={`text-xs font-semibold ${tarT.length ? "text-emerald-700" : "text-amber-700"}`}>
                  {tarT.length ? `${tarT.length} tarifa(s)` : "sem tarifa"}
                </span>
              </button>
              {expandida && (
                <div className="px-4 pb-4 grid lg:grid-cols-2 gap-4 bg-slate-50/50">
                  <div>
                    <p className="text-xs font-bold uppercase text-slate-500 mb-2">UFs atendidas</p>
                    <div className="flex flex-wrap gap-1">
                      {UFS.map((uf) => {
                        const tem = ufsT.find((u) => u.uf === uf);
                        return (
                          <button
                            key={uf}
                            type="button"
                            aria-pressed={Boolean(tem)}
                            title={tem?.origem === "historico" ? "Veio do histórico de CT-e" : undefined}
                            onClick={() =>
                              gravar(
                                tem
                                  ? supabase.from("fretes_transp_ufs").delete().eq("transportadora_codigo", t.codigo).eq("uf", uf)
                                  : supabase.from("fretes_transp_ufs").insert({ transportadora_codigo: t.codigo, uf, origem: "manual" }),
                              )
                            }
                            className={`text-xs w-10 py-1 rounded border font-semibold ${tem ? "bg-[#2A6377] text-white border-[#2A6377]" : "bg-white text-slate-500 hover:border-[#2A6377]"}`}
                          >
                            {uf}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <TarifasTransportadora codigo={t.codigo} tarifas={tarT} rsKmHistorico={t.hist?.rs_km ?? null} gravar={gravar} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// valor de tarifa que grava ao sair do campo: grava exatamente o numero que o campo passa a mostrar.
// Vazio vale 0 (como antes); texto que nao e numero nao grava e volta o valor gravado.
function CampoTarifa({
  inicial,
  rotulo,
  className,
  onConfirmar,
}: {
  inicial: number | null;
  rotulo: string;
  className: string;
  onConfirmar: (v: number) => boolean | void;
}) {
  const [texto, setTexto] = useState(txtNum(inicial));
  return (
    <CampoNumero
      valor={texto}
      onChange={setTexto}
      casasMax={2} // coluna numeric(.., 2): mostra o que o banco guarda
      aria-label={rotulo}
      className={className}
      onConfirmar={(v) => {
        const n = Number.isNaN(v) && !texto.trim() ? 0 : v;
        if (Number.isNaN(n) || onConfirmar(n) === false) return setTexto(txtNum(inicial));
        if (!texto.trim()) setTexto(txtNum(0));
      }}
    />
  );
}

function TarifasTransportadora({
  codigo,
  tarifas,
  rsKmHistorico,
  gravar,
}: {
  codigo: number;
  tarifas: Tarifa[];
  rsKmHistorico: number | null;
  gravar: (p: PromiseLike<{ error: any }>) => void;
}) {
  const [veiculo, setVeiculo] = useState("");
  const [rsKm, setRsKm] = useState(rsKmHistorico ? txtNum(rsKmHistorico) : "");
  const [minimo, setMinimo] = useState("");
  const livres = VEICULOS.filter((v) => !tarifas.some((t) => t.tipo_veiculo === v));
  const { confirmar } = useDialogos();
  return (
    <div>
      <p className="text-xs font-bold uppercase text-slate-500 mb-2">Tarifa por tipo de veículo</p>
      <ul className="border rounded-lg divide-y bg-white mb-2">
        {tarifas.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">Nenhuma tarifa.</li>}
        {tarifas.map((t) => (
          <li key={t.id} className="px-3 py-2 text-sm flex items-center gap-2">
            <span className="flex-1 font-semibold">{t.tipo_veiculo}</span>
            <CampoTarifa
              inicial={t.valor_km}
              rotulo={`R$/km ${t.tipo_veiculo}`}
              className="border rounded px-2 py-1 w-20 text-right text-sm tabular-nums"
              onConfirmar={(v) => {
                if (!(v > 0)) return false; // R$/km zerado nao grava: volta o valor gravado
                if (v !== Number(t.valor_km)) gravar(supabase.from("fretes_transp_tarifas").update({ valor_km: v, atualizado_em: new Date().toISOString() }).eq("id", t.id));
              }}
            />
            <span className="text-xs text-slate-500">R$/km · mín.</span>
            <CampoTarifa
              inicial={t.valor_minimo}
              rotulo={`Valor mínimo ${t.tipo_veiculo}`}
              className="border rounded px-2 py-1 w-24 text-right text-sm tabular-nums"
              onConfirmar={(v) => {
                if (v !== Number(t.valor_minimo)) gravar(supabase.from("fretes_transp_tarifas").update({ valor_minimo: v, atualizado_em: new Date().toISOString() }).eq("id", t.id));
              }}
            />
            <button
              type="button"
              onClick={async () => {
                const ok = await confirmar({
                  titulo: `Remover a tarifa de ${t.tipo_veiculo}?`,
                  texto: `${formatarMoeda(t.valor_km)}/km · mínimo ${formatarMoeda(t.valor_minimo)}. A tarifa deixa de ser usada nas sugestões de frete.`,
                  rotuloConfirmar: "Remover tarifa",
                  perigo: true,
                });
                if (ok) gravar(supabase.from("fretes_transp_tarifas").delete().eq("id", t.id));
              }}
              className="p-1 text-slate-400 hover:text-red-600"
              aria-label={`Remover tarifa ${t.tipo_veiculo}`}
              title="Remover tarifa"
            >
              <Trash2 size={14} />
            </button>
          </li>
        ))}
      </ul>
      {livres.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select value={veiculo} onChange={(e) => setVeiculo(e.target.value)} aria-label="Tipo de veículo" className="border rounded-lg px-2 py-1.5 text-sm bg-white">
            <option value="">Veículo…</option>
            {livres.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
          <CampoNumero valor={rsKm} onChange={setRsKm} casasMax={2} placeholder="R$/km" aria-label="R$ por km" className="border rounded-lg px-2 py-1.5 text-sm w-20" />
          <CampoNumero valor={minimo} onChange={setMinimo} casasMax={2} placeholder="Mínimo R$" aria-label="Valor mínimo" className="border rounded-lg px-2 py-1.5 text-sm w-28" />
          <button
            type="button"
            disabled={!veiculo || num(rsKm) <= 0 || invalido(minimo)}
            onClick={() => {
              gravar(
                supabase.from("fretes_transp_tarifas").insert({ transportadora_codigo: codigo, tipo_veiculo: veiculo, valor_km: num(rsKm), valor_minimo: num(minimo) }),
              );
              setVeiculo("");
              setMinimo("");
            }}
            className="px-3 py-1.5 rounded-lg bg-[#2A6377] text-white text-sm font-semibold disabled:opacity-50 flex items-center gap-1"
          >
            <Plus size={14} /> Tarifa
          </button>
          {rsKmHistorico != null && <span className="text-xs text-slate-500">histórico: {formatarMoeda(rsKmHistorico)}/km</span>}
        </div>
      )}
    </div>
  );
}
