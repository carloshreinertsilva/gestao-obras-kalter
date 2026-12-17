import { linhaClicavel } from "./teclado";
import { useAviso } from "./aviso";
import { ErroCarga, useDialogos } from "./Dialogos";
import { useEffect, useMemo, useState } from "react";
import { formatarNumero, lerNumero } from "./numero";
import { CampoNumero } from "./CampoNumero";
import { CampoMoeda } from "./CampoMoeda";
import {
  aplicarSugestao,
  calcularSugestao,
  faltasEstoque,
  pesoMuitoDiferente,
  temSugestao,
  textoConfianca,
  type BasesConferencia,
} from "./calculoConferencia";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileText,
  Lightbulb,
  Loader2,
  Package,
  Paperclip,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Send,
  Truck,
  X,
  XCircle,
} from "lucide-react";
import { supabase } from "./supabase";
import { exportarCsv, formatarDataSegura, formatarMoeda, normalizarNomeArquivo } from "./utils";
import { Modal } from "./Modal";
import { BotaoExportar, SeloDiasParados, diasUteisDesde, maisRecente, numCsv, useFiltroSalvo } from "./modulos_lista";
import type { Usuario } from "./types";
import EntradaArquivos from "./EntradaArquivos";
import { semDuplicados, textoProgresso } from "./arquivosRegras";
import { mensagemErro } from "./erros";
import { VEICULOS } from "./Fretes";

// Solicitacao de faturamento (2026-10-15): gestor pede -> logistica (flag aprova_faturamento)
// confere e informa o transporte -> fiscal (perfil "fiscal") emite a NF no ERP -> o robo liga a NF.
// Toda gravacao passa pelas funcoes do banco (faturamento_salvar, faturamento_logistica_aprovar,
// faturamento_devolver, faturamento_cancelar), que validam saldo, etapa e permissao.

export type StatusSolicitacaoFaturamento =
  | "rascunho"
  | "aguardando_logistica"
  | "aguardando_previsao" // p48: conferida pela logistica, sem verba de frete; segue sozinha ao fiscal quando a previsao entra
  | "devolvida"
  | "aguardando_fiscal"
  | "faturada_parcial"
  | "faturada"
  | "cancelada";

export interface SolicitacaoFaturamento {
  id: string;
  numero: number;
  id_obra: string;
  codigo_obra: string;
  tipo: "produto" | "servico";
  status: StatusSolicitacaoFaturamento;
  data_desejada: string | null;
  observacao: string | null;
  anexos: { nome: string; caminho: string; tamanho: number }[];
  valor_solicitado: number;
  valor_aprovado: number | null;
  id_solicitante: string | null;
  nome_solicitante: string | null;
  enviado_em: string | null;
  nome_aprovador: string | null;
  aprovado_em: string | null;
  peso_bruto: number | null;
  peso_liquido: number | null;
  volumes: number | null;
  especie_volumes: string | null;
  codigo_transportadora: number | null;
  transportadora: string | null;
  observacao_logistica: string | null;
  motivo_devolucao: string | null;
  devolvido_em: string | null;
  nome_devolveu: string | null;
  motivo_cancelamento: string | null;
  faturado_em: string | null;
  pendencia_previsao?: PendenciaPrevisao | null; // so com status aguardando_previsao
  id_frete: string | null; // frete da entrega (p37): criado ou escolhido na conferencia da logistica
  created_at: string;
  romaneios?: Pick<RomaneioSolicitacao, "numero_romaneio" | "situacao" | "erro">[]; // so nas listas (SELECT_LISTA)
}

// retrato do momento em que a SF ficou pendente: quem foi avisado, quando e quanto falta
interface PendenciaPrevisao {
  desde: string;
  avisado_em: string | null;
  avisados: string[];
  frete: number;
  familia: string;
  valor: number;
  disponivel: number;
}

interface ItemSolicitacao {
  sequencia: number;
  codigo_material: string | null;
  descricao: string | null;
  codigo_familia: string | null;
  unidade: string | null;
  valor_unitario_ipi: number;
  quantidade_pedido: number;
  quantidade_solicitada: number;
  valor_solicitado: number;
  quantidade_aprovada: number | null;
  valor_aprovado: number | null;
  numero_nf: string | null;
  quantidade_faturada: number | null;
  valor_faturado: number | null;
  volumes: number | null;
}

// romaneio gerado no ERP pelo robo (sync_romaneios.py) quando a logistica aprova um faturamento de produto
interface RomaneioSolicitacao {
  id: string;
  situacao: "pendente" | "criado" | "faturado" | "cancelar" | "cancelado" | "descartado" | "erro";
  numero_romaneio: number | null;
  login_erp: string;
  erro: string | null;
  created_at: string;
}

const textoRomaneio: Record<RomaneioSolicitacao["situacao"], string> = {
  pendente: "sendo gerado no ERP (alguns minutos)",
  criado: "liberado para faturar no ERP",
  faturado: "faturado",
  cancelar: "sendo cancelado no ERP",
  cancelado: "cancelado no ERP",
  descartado: "descartado (não chegou a ser gerado)",
  erro: "erro",
};

interface ItemDisponivel {
  sequencia: number;
  codigo_material: string;
  descricao: string | null;
  codigo_familia: string | null;
  descricao_familia: string | null;
  unidade: string | null;
  quantidade_pedido: number;
  quantidade_faturada: number;
  saldo: number;
  valor_unitario_ipi: number;
  valor_pedido: number;
  valor_saldo: number;
}

const STATUS: Record<StatusSolicitacaoFaturamento, { rotulo: string; classe: string }> = {
  rascunho: { rotulo: "Rascunho", classe: "bg-slate-100 text-slate-600 border-slate-200" },
  aguardando_logistica: { rotulo: "Aguardando logística", classe: "bg-amber-50 text-amber-700 border-amber-200" },
  aguardando_previsao: { rotulo: "Pendente: aguardando previsão", classe: "bg-orange-50 text-orange-800 border-orange-300" },
  devolvida: { rotulo: "Devolvida para ajuste", classe: "bg-red-50 text-red-700 border-red-200" },
  aguardando_fiscal: { rotulo: "Aguardando fiscal", classe: "bg-blue-50 text-blue-700 border-blue-200" },
  faturada_parcial: { rotulo: "Faturada em parte", classe: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  faturada: { rotulo: "Faturada", classe: "bg-emerald-100 text-emerald-800 border-emerald-300" },
  cancelada: { rotulo: "Cancelada", classe: "bg-slate-100 text-slate-500 border-slate-200" },
};

const EVENTO: Record<string, string> = {
  criada: "Criou a solicitação",
  enviada: "Enviou para a logística",
  aprovada: "Logística aprovou",
  devolvida: "Devolveu ao solicitante",
  devolvida_logistica: "Devolveu à logística",
  cancelada: "Cancelou",
  nf_vinculada: "NF emitida e ligada",
  lembrete: "Lembrete enviado",
  frete_bloqueado: "Logística conferiu; pendente por falta de previsão de frete",
  previsao_liberada: "Previsão liberada",
  romaneio_criado: "Romaneio gerado no ERP",
  romaneio_cancelado: "Romaneio cancelado no ERP",
  romaneio_erro: "Erro no romaneio",
};

const num = (v: unknown) => Number(v || 0);
const fmtQtd = (v: unknown) => num(v).toLocaleString("pt-BR", { maximumFractionDigits: 4 });
const fmtPct = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
const fmtDataHora = (v?: string | null) =>
  v ? new Date(v).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
const arred4 = (v: number) => Math.round(v * 10000) / 10000;
const tipoTexto = (t: string) => (t === "produto" ? "Produto" : "Serviço");

// SF ainda andando (alguem precisa agir)
const SF_ABERTA: StatusSolicitacaoFaturamento[] = ["rascunho", "aguardando_logistica", "aguardando_previsao", "devolvida", "aguardando_fiscal", "faturada_parcial"];
// desde quando a SF esta na etapa atual (cada passagem grava a sua data; updated_at muda tambem com lembretes)
const desdeEtapaSf = (s: SolicitacaoFaturamento) => {
  switch (s.status) {
    case "rascunho":
      return s.created_at;
    case "aguardando_logistica": // enviada, reenviada ou devolvida pelo fiscal para a logistica
      return maisRecente(s.enviado_em, s.devolvido_em) || s.created_at;
    case "aguardando_previsao":
      return s.pendencia_previsao?.desde || s.enviado_em || s.created_at;
    case "devolvida":
      return s.devolvido_em || s.enviado_em || s.created_at;
    case "aguardando_fiscal":
      return s.aprovado_em || s.enviado_em || s.created_at;
    case "faturada_parcial":
      return maisRecente(s.faturado_em, s.aprovado_em) || s.created_at;
    default:
      return null;
  }
};

export const BadgeStatusFaturamento = ({ status }: { status: StatusSolicitacaoFaturamento }) => (
  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${STATUS[status]?.classe}`}>
    {STATUS[status]?.rotulo || status}
  </span>
);

// Item que estava na solicitacao (rascunho/devolvida) e agora tem saldo menor ou nenhum: outra solicitacao aberta
// usou o saldo ou o pedido mudou no ERP (faturado/cancelado). A regra de saldo continua no banco (sf_saldo_item).
interface ItemForaDoSaldo {
  sequencia: number;
  codigo_material: string | null;
  descricao: string | null;
  unidade: string | null;
  antes: number;
  agora: number;
}

const itensForaDoSaldo = (salvos: ItemSolicitacao[], disponiveis: ItemDisponivel[]): ItemForaDoSaldo[] => {
  const saldo = new Map(disponiveis.map((d) => [d.sequencia, num(d.saldo)]));
  return salvos.flatMap((s) => {
    const antes = num(s.quantidade_solicitada);
    if (antes <= 0) return [];
    const agora = Math.min(antes, saldo.get(s.sequencia) ?? 0);
    if (agora >= antes - 0.00005) return [];
    return [{ sequencia: s.sequencia, codigo_material: s.codigo_material, descricao: s.descricao, unidade: s.unidade, antes, agora }];
  });
};

const motivoForaDoSaldo = (i: ItemForaDoSaldo) =>
  i.agora > 0
    ? `quantidade reduzida de ${fmtQtd(i.antes)} para ${fmtQtd(i.agora)} ${i.unidade || ""} (é o saldo a faturar agora)`
    : `ficou de fora: sem saldo a faturar agora (estava com ${fmtQtd(i.antes)} ${i.unidade || ""})`;

function ListaForaDoSaldo({ itens }: { itens: ItemForaDoSaldo[] }) {
  return (
    <ul className="mt-1 space-y-0.5 list-disc pl-5">
      {itens.map((i) => (
        <li key={i.sequencia}>
          <b>
            Seq. {i.sequencia} · {i.codigo_material}
          </b>
          {i.descricao ? ` – ${i.descricao}` : ""}: {motivoForaDoSaldo(i)}
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------------------------------------------
// Modal do gestor: escolhe itens do pedido com saldo (por % ou R$) e envia para a logistica (produto) ou direto ao fiscal
// (servico, desde 02/12/2026 - p36)
// ------------------------------------------------------------------------------------------------
function ModalSolicitarFaturamento({
  idObra,
  codigoObra,
  tipo,
  existente,
  onFechar,
  onSalvo,
}: {
  idObra: string;
  codigoObra: string;
  tipo: "produto" | "servico";
  existente?: { solicitacao: SolicitacaoFaturamento; itens: ItemSolicitacao[] } | null;
  onFechar: () => void;
  onSalvo: (id: string) => void;
}) {
  const [itens, setItens] = useState<ItemDisponivel[] | null>(null);
  const [qtd, setQtd] = useState<Record<number, number>>({});
  // servico: o valor exato e que vale (o fiscal fatura numa linha nova do pedido, qtde 1); a quantidade e so referencia
  const [valores, setValores] = useState<Record<number, number>>({});
  const [entrada, setEntrada] = useState<Record<number, { pct?: string; valor?: string }>>({});
  const [dataDesejada, setDataDesejada] = useState(existente?.solicitacao.data_desejada || "");
  const [observacao, setObservacao] = useState(existente?.solicitacao.observacao || "");
  const [anexos, setAnexos] = useState(existente?.solicitacao.anexos || []);
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [pctTodos, setPctTodos] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  // alteracoes nao salvas (pergunta antes de fechar); a carga dos itens nao conta
  const [sujo, setSujo] = useState(false);
  const aviso = useAviso();
  const { confirmar } = useDialogos();
  // itens da solicitacao salva que nao cabem mais no saldo (calculado na carga; nao muda com o que a pessoa digita)
  const [foraDoSaldo, setForaDoSaldo] = useState<ItemForaDoSaldo[]>([]);
  const [progresso, setProgresso] = useState("");
  const [campoErro, setCampoErro] = useState<"" | "itens" | "data">("");

  // carrega 1x por solicitacao aberta. Depende da id, NAO do objeto `existente`: o App redesenha a cada 60 s (sino) e
  // ao voltar para a aba; com o objeto como dependencia a quantidade voltava ao valor salvo enquanto o campo de % seguia
  // mostrando o que foi digitado, e o "salvar" gravava o valor antigo (SF 531, obra 2126, 11/11/2026).
  const idExistente = existente?.solicitacao.id ?? null;
  useEffect(() => {
    let ativo = true;
    supabase
      .rpc("sf_itens_disponiveis", { p_id_obra: idObra, p_tipo: tipo, p_ignorar: idExistente })
      .then(({ data, error }) => {
        if (!ativo) return;
        if (error) setErro(mensagemErro(error));
        const disponiveis = (data as ItemDisponivel[]) || [];
        setItens(disponiveis);
        if (existente) {
          // so os itens que ainda tem saldo, limitados ao saldo de agora; o que ficou de fora ou diminuiu vai para o
          // aviso (antes sumia do envio sem aviso nenhum e o gestor reenviava achando que mandou tudo)
          const saldoPorSeq = new Map(disponiveis.map((d) => [d.sequencia, num(d.saldo)]));
          const q: Record<number, number> = {};
          existente.itens.forEach((i) => {
            if (saldoPorSeq.has(i.sequencia))
              q[i.sequencia] = Math.min(num(i.quantidade_solicitada), saldoPorSeq.get(i.sequencia) || 0);
          });
          setQtd(q);
          if (tipo === "servico") {
            const v: Record<number, number> = {};
            existente.itens.forEach((i) => {
              const d = disponiveis.find((x) => x.sequencia === i.sequencia);
              if (d) v[i.sequencia] = Math.min(num(i.valor_solicitado), num(d.valor_saldo));
            });
            setValores(v);
          }
          setForaDoSaldo(error ? [] : itensForaDoSaldo(existente.itens, disponiveis));
        }
      });
    return () => {
      ativo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idObra, tipo, idExistente]);

  const porFamilia = useMemo(() => {
    const mapa = new Map<string, ItemDisponivel[]>();
    (itens || []).forEach((i) => {
      const k = i.codigo_familia || "-";
      mapa.set(k, [...(mapa.get(k) || []), i]);
    });
    return [...mapa.entries()];
  }, [itens]);

  const servico = tipo === "servico";
  const valorDe = (i: ItemDisponivel) =>
    servico ? num(valores[i.sequencia]) : Math.round(num(qtd[i.sequencia]) * num(i.valor_unitario_ipi) * 100) / 100;
  const valorNoSaldo = (i: ItemDisponivel, v: number) => Math.max(0, Math.min(Math.round(v * 100) / 100, num(i.valor_saldo)));
  // mesma conta do banco (sf_gravar_itens): 4 casas, dentro do saldo
  const qtdDoValor = (i: ItemDisponivel, v: number) =>
    v > 0 && num(i.valor_unitario_ipi) > 0 ? Math.min(Math.max(arred4(v / num(i.valor_unitario_ipi)), 0.0001), num(i.saldo)) : 0;
  const definirValor = (i: ItemDisponivel, v: number) => {
    const valor = valorNoSaldo(i, v);
    setValores((p) => ({ ...p, [i.sequencia]: valor }));
    setQtd((p) => ({ ...p, [i.sequencia]: qtdDoValor(i, valor) }));
  };
  const total = (itens || []).reduce((a, i) => a + valorDe(i), 0);
  const nItens = (itens || []).filter((i) => num(qtd[i.sequencia]) > 0).length;

  const definirQtd = (i: ItemDisponivel, q: number) => {
    const limitado = Math.max(0, Math.min(arred4(q), num(i.saldo)));
    setQtd((p) => ({ ...p, [i.sequencia]: limitado }));
    return limitado;
  };
  const porPct = (i: ItemDisponivel, txt: string) => {
    setEntrada((p) => ({ ...p, [i.sequencia]: { pct: txt } }));
    // % : ponto unico e decimal ("12.5" = 12,5%), como antes
    const v = lerNumero(txt, { medida: true });
    if (servico) return definirValor(i, Number.isFinite(v) ? (v / 100) * num(i.valor_pedido) : 0);
    definirQtd(i, Number.isFinite(v) ? (v / 100) * num(i.quantidade_pedido) : 0);
  };
  const porValor = (i: ItemDisponivel, txt: string) => {
    setEntrada((p) => ({ ...p, [i.sequencia]: { valor: txt } }));
    // R$: leitura unica ("850.00" = 850, antes 85.000 e cortado no saldo)
    const v = lerNumero(txt);
    if (servico) return definirValor(i, Number.isFinite(v) ? v : 0);
    definirQtd(i, Number.isFinite(v) && num(i.valor_unitario_ipi) > 0 ? v / num(i.valor_unitario_ipi) : 0);
  };
  const saldoTotal = (lista: ItemDisponivel[]) => {
    setSujo(true);
    const q: Record<number, number> = {};
    lista.forEach((i) => (q[i.sequencia] = num(i.saldo)));
    setQtd((p) => ({ ...p, ...q }));
    setValores((p) => ({ ...p, ...Object.fromEntries(lista.map((i) => [i.sequencia, num(i.valor_saldo)])) }));
    setEntrada((p) => {
      const n = { ...p };
      lista.forEach((i) => delete n[i.sequencia]);
      return n;
    });
  };
  const aplicarPctTodos = () => {
    const v = lerNumero(pctTodos, { medida: true });
    if (!Number.isFinite(v) || v <= 0) return;
    setSujo(true);
    const q: Record<number, number> = {};
    const vs: Record<number, number> = {};
    (itens || []).forEach((i) => {
      vs[i.sequencia] = valorNoSaldo(i, (v / 100) * num(i.valor_pedido));
      q[i.sequencia] = servico ? qtdDoValor(i, vs[i.sequencia]) : Math.min(arred4((v / 100) * num(i.quantidade_pedido)), num(i.saldo));
    });
    setQtd(q);
    setValores(vs);
    setEntrada({});
  };

  // tamanho (10 MB) e tipo ja sao conferidos pela EntradaArquivos; aqui o limite de 5 com os ja salvos
  const escolherArquivos = (lista: File[]) => {
    setSujo(true);
    const novos = semDuplicados([...arquivos, ...lista]);
    const cabem = Math.max(0, 5 - anexos.length);
    if (novos.length > cabem) {
      aviso.erro(`Anexe no máximo 5 arquivos. Ficaram de fora: ${novos.slice(cabem).map((f) => f.name).join(", ")}.`);
    }
    setArquivos(novos.slice(0, cabem));
  };

  const salvar = async (enviar: boolean) => {
    setErro("");
    setCampoErro("");
    if (nItens === 0) {
      setCampoErro("itens");
      return setErro("Informe o % ou o valor de ao menos um item.");
    }
    if (enviar && !dataDesejada) {
      setCampoErro("data");
      return setErro("Informe a data desejada de faturamento.");
    }
    if (
      foraDoSaldo.length &&
      !(await confirmar({
        titulo: enviar ? "Enviar sem estes itens?" : "Salvar sem estes itens?",
        texto: (
          <>
            Estes itens estavam na solicitação e não cabem mais no saldo a faturar (outra solicitação aberta usou o saldo ou o
            pedido mudou no ERP):
            <ListaForaDoSaldo itens={foraDoSaldo} />
            <span className="block mt-2">
              {enviar ? `${tipo === "servico" ? "O fiscal" : "A logística"} vai receber a solicitação sem eles (ou com a quantidade reduzida).` : "O rascunho fica sem eles (ou com a quantidade reduzida)."}
            </span>
          </>
        ),
        rotuloConfirmar: enviar ? "Enviar assim" : "Salvar assim",
      }))
    )
      return;
    setEnviando(true);
    const enviados: string[] = [];
    try {
      const novosAnexos = [...anexos];
      for (const [k, arq] of arquivos.entries()) {
        setProgresso(arquivos.length > 1 ? textoProgresso(k + 1, arquivos.length) : "");
        const caminho = `obras/${idObra}/faturamento/${Date.now()}_${normalizarNomeArquivo(arq.name)}`;
        const { error } = await supabase.storage.from("previsao-anexos").upload(caminho, arq);
        if (error)
          throw new Error(
            `Não foi possível enviar o anexo ${arq.name}: ${mensagemErro(error)} Os anexos continuam na lista; tente de novo ou tire este anexo.`,
          );
        enviados.push(caminho);
        novosAnexos.push({ nome: arq.name, caminho, tamanho: arq.size });
      }
      setProgresso("");
      const { data, error } = await supabase.rpc("faturamento_salvar", {
        p_id: existente?.solicitacao.id ?? null,
        p_id_obra: idObra,
        p_tipo: tipo,
        p_data_desejada: dataDesejada || null,
        p_observacao: observacao,
        p_itens: (itens || []).filter((i) => num(qtd[i.sequencia]) > 0).map((i) => ({ sequencia: i.sequencia, quantidade: qtd[i.sequencia], ...(servico ? { valor: valorDe(i) } : {}) })),
        p_enviar: enviar,
        p_anexos: novosAnexos,
      });
      if (error) throw error;
      const sf = existente ? `SF ${existente.solicitacao.numero}` : `Solicitação de faturamento de ${tipoTexto(tipo).toLowerCase()} (${formatarMoeda(total)})`;
      aviso.sucesso(enviar ? (tipo === "servico" ? `${sf} enviada ao fiscal para emitir a NF.` : `${sf} enviada à logística para conferência.`) : `${sf} salva como rascunho (ainda não foi enviada).`);
      onSalvo(data as string);
    } catch (e) {
      if (enviados.length) await supabase.storage.from("previsao-anexos").remove(enviados);
      setErro(mensagemErro(e));
    } finally {
      setEnviando(false);
      setProgresso("");
    }
  };

  return (
    <Modal
      titulo={`${existente ? `Editar solicitação SF ${existente.solicitacao.numero}` : "Solicitar faturamento"} · ${tipoTexto(tipo)}`}
      subtitulo={
        <>
          Obra {codigoObra} · itens do pedido de {tipo === "produto" ? "produto" : "serviço"} com saldo a faturar. Informe o % (do total do item) ou o valor.
          {existente?.solicitacao.status === "devolvida" && existente.solicitacao.motivo_devolucao && (
            <span className="block mt-2 text-xs bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2">
              <b>Devolvida por {existente.solicitacao.nome_devolveu}:</b> {existente.solicitacao.motivo_devolucao}
            </span>
          )}
        </>
      }
      onFechar={onFechar}
      sujo={sujo && !enviando}
      largura="5xl"
      rodape={
        <>
          <div className="md:mr-auto">
            <p className="text-xs text-slate-500">{nItens} item(ns) · {tipoTexto(tipo)} · valor com IPI</p>
            <p className="text-2xl font-bold text-slate-800">{formatarMoeda(total)}</p>
            {erro && <p className="text-sm text-red-600 mt-1">{erro}</p>}
          </div>
          <button disabled={enviando} onClick={() => salvar(false)} className="px-4 py-2 rounded-lg border font-semibold text-slate-600 hover:bg-white disabled:opacity-60">
            Salvar rascunho
          </button>
          <button
            disabled={enviando}
            onClick={() => salvar(true)}
            className="px-4 py-2 rounded-lg bg-[#2A6377] text-white font-bold flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {enviando ? <Loader2 className="animate-spin" size={16} /> : <Send size={16} />}{" "}
            {enviando && progresso ? progresso : tipo === "servico" ? "Enviar para o fiscal" : "Enviar para a logística"}
          </button>
        </>
      }
    >
        <div className="space-y-4" onChange={() => setSujo(true)}>
          {foraDoSaldo.length > 0 && (
            <div role="alert" className="text-sm bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-2">
              <p className="font-bold flex items-center gap-1.5">
                <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
                {foraDoSaldo.length === 1 ? "1 item da solicitação não cabe mais" : `${foraDoSaldo.length} itens da solicitação não cabem mais`} no saldo a faturar
              </p>
              <p className="text-xs mt-0.5">Outra solicitação aberta usou o saldo ou o pedido mudou no ERP. Confira antes de enviar:</p>
              <div className="text-xs">
                <ListaForaDoSaldo itens={foraDoSaldo} />
              </div>
            </div>
          )}
          {erro && campoErro === "itens" && (
            <p className="text-sm font-semibold text-red-600 flex items-center gap-1.5">
              <AlertTriangle size={15} className="shrink-0" aria-hidden="true" /> {erro}
            </p>
          )}
          {itens === null ? (
            <p className="text-sm text-slate-500 flex items-center gap-2">
              <Loader2 className="animate-spin" size={16} /> Carregando itens do pedido…
            </p>
          ) : itens.length === 0 ? (
            <p className="text-sm text-slate-500 bg-slate-50 border rounded-lg p-4">
              Nenhum item de {tipo === "produto" ? "produto" : "serviço"} com saldo a faturar nesta obra (ou o saldo já está em outras solicitações abertas).
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-slate-500">Aplicar em todos:</span>
                <CampoNumero valor={pctTodos} onChange={setPctTodos} casas={0} medida placeholder="%" className="border rounded-lg px-2 py-1 w-20 text-right" />
                <button onClick={aplicarPctTodos} className="px-3 py-1 rounded-lg border hover:bg-slate-50 font-semibold text-slate-600">
                  Aplicar %
                </button>
                <button onClick={() => saldoTotal(itens)} className="px-3 py-1 rounded-lg border hover:bg-slate-50 font-semibold text-slate-600">
                  Saldo total de tudo
                </button>
                <button
                  onClick={() => {
                    setSujo(true);
                    setQtd({});
                    setValores({});
                    setEntrada({});
                  }}
                  className="px-3 py-1 rounded-lg text-slate-500 hover:text-slate-700"
                >
                  Limpar
                </button>
              </div>

              <div className="overflow-x-auto border rounded-lg">
                <table className="w-full text-[13px] min-w-[820px]">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left">Seq.</th>
                      <th className="px-3 py-2 text-left">Item do pedido</th>
                      <th className="px-3 py-2 text-right">Pedido</th>
                      <th className="px-3 py-2 text-right">Saldo</th>
                      <th className="px-3 py-2 text-center w-24">%</th>
                      <th className="px-3 py-2 text-center w-52">Valor (R$)</th>
                      <th className="px-3 py-2 text-right">Qtd.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {porFamilia.map(([fam, lista]) => (
                      <FragmentoFamilia key={fam} familia={fam} descricao={lista[0]?.descricao_familia} onSaldo={() => saldoTotal(lista)}>
                        {lista.map((i) => {
                          const q = num(qtd[i.sequencia]);
                          const pct = num(i.quantidade_pedido) > 0 ? (q / num(i.quantidade_pedido)) * 100 : 0;
                          const ent = entrada[i.sequencia] || {};
                          return (
                            <tr key={i.sequencia} className={`border-t ${q > 0 ? "bg-blue-50/40" : ""}`}>
                              <td className="px-3 py-2 text-slate-500">{i.sequencia}</td>
                              <td className="px-3 py-2">
                                <span className="font-semibold">{i.codigo_material}</span>
                                <span className="block text-xs text-slate-500">{i.descricao}</span>
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap">
                                {formatarMoeda(i.valor_pedido)}
                                <span className="block text-xs text-slate-500">
                                  {fmtQtd(i.quantidade_pedido)} {i.unidade}
                                  {num(i.quantidade_faturada) > 0 && ` · faturado ${fmtQtd(i.quantidade_faturada)}`}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap text-amber-700 font-semibold">
                                {formatarMoeda(i.valor_saldo)}
                                <span className="block text-xs text-slate-500 font-normal">{fmtPct((num(i.saldo) / num(i.quantidade_pedido)) * 100)}</span>
                              </td>
                              <td className="px-3 py-2">
                                <CampoNumero
                                  valor={ent.pct ?? (q > 0 ? String(Math.round(pct * 100) / 100).replace(".", ",") : "")}
                                  onChange={(t) => porPct(i, t)}
                                  casas={0}
                                  medida
                                  className="border rounded px-2 py-1 w-full text-right"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <div className="flex gap-1">
                                  <CampoMoeda
                                    valor={ent.valor ?? (q > 0 ? valorDe(i).toFixed(2).replace(".", ",") : "")}
                                    onChange={(t) => porValor(i, t)}
                                    className="border rounded px-2 py-1 w-full min-w-36 text-right"
                                  />
                                  <button
                                    title="Faturar o saldo todo deste item"
                                    onClick={() => saldoTotal([i])}
                                    className="text-xs font-bold px-1.5 rounded border text-slate-500 hover:bg-slate-50"
                                  >
                                    tudo
                                  </button>
                                </div>
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap">
                                {q > 0 ? (
                                  <>
                                    {fmtQtd(q)} {i.unidade}
                                    <span className="block text-xs text-slate-500">{formatarMoeda(valorDe(i))}</span>
                                    {ent.valor !== undefined &&
                                      Math.abs(valorDe(i) - (lerNumero(ent.valor) || 0)) >= 0.01 && (
                                        <span
                                          className="block text-xs text-amber-700"
                                          title={
                                            servico
                                              ? "O valor digitado passa do saldo a faturar deste item"
                                              : "O ERP trabalha com 4 casas decimais na quantidade; o valor é o mais próximo possível do digitado"
                                          }
                                        >
                                          {servico ? "limitado ao saldo" : "ajustado (qtd. com 4 casas)"}
                                        </span>
                                      )}
                                  </>
                                ) : (
                                  <span className="text-slate-500">-</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </FragmentoFamilia>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label htmlFor="sf-faturar-ate" className="block text-sm font-semibold mb-1">Faturar até *</label>
              <input
                id="sf-faturar-ate"
                type="date"
                value={dataDesejada}
                onChange={(e) => setDataDesejada(e.target.value)}
                aria-invalid={(erro && campoErro === "data") || undefined}
                className={`border rounded-lg px-3 py-2 w-full ${erro && campoErro === "data" ? "border-red-400" : ""}`}
              />
              {erro && campoErro === "data" && <p className="text-xs font-semibold text-red-600 mt-1">{erro}</p>}
              <p className="text-xs text-slate-500 mt-1">Lembretes diários começam 3 dias antes. * obrigatório para enviar.</p>
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm font-semibold mb-1">Observação para logística e fiscal</label>
              <textarea
                value={observacao}
                onChange={(e) => setObservacao(e.target.value)}
                rows={2}
                className="border rounded-lg px-3 py-2 w-full text-sm"
                placeholder="Ex.: entrega parcial do skid, faturar junto com…"
              />
            </div>
          </div>

          <div>
            <EntradaArquivos
              rotulo="Anexar romaneio, fotos, aceite…"
              accept=".pdf,image/*"
              maxMb={10}
              desabilitado={enviando || arquivos.length + anexos.length >= 5}
              onArquivos={escolherArquivos}
            />
            <p className="text-xs text-slate-500 mt-1">PDF ou imagem, até 5 arquivos de 10 MB.</p>
            <ul className="mt-2 space-y-1">
              {anexos.map((a, k) => (
                <li key={a.caminho} className="text-xs text-slate-600 flex items-center gap-2">
                  <Paperclip size={12} /> {a.nome}
                  <button onClick={() => (setSujo(true), setAnexos((p) => p.filter((_, j) => j !== k)))} className="text-red-500" aria-label={`Remover ${a.nome}`}>
                    <X size={13} />
                  </button>
                </li>
              ))}
              {arquivos.map((a, k) => (
                <li key={k} className="text-xs text-slate-600 flex items-center gap-2">
                  <Paperclip size={12} /> {a.name} <span className="text-slate-500">(novo)</span>
                  <button onClick={() => (setSujo(true), setArquivos((p) => p.filter((_, j) => j !== k)))} className="text-red-500" aria-label={`Remover ${a.name}`}>
                    <X size={13} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>

    </Modal>
  );
}

function FragmentoFamilia({
  familia,
  descricao,
  onSaldo,
  children,
}: {
  familia: string;
  descricao?: string | null;
  onSaldo: () => void;
  children: React.ReactNode;
}) {
  return (
    <>
      <tr className="bg-slate-100/70 border-t">
        <td colSpan={7} className="px-3 py-1.5 text-xs font-bold text-slate-600">
          Família {familia}
          {descricao ? ` – ${descricao}` : ""}
          <button onClick={onSaldo} className="ml-3 text-xs font-bold text-[#2A6377] hover:underline">
            faturar saldo da família
          </button>
        </td>
      </tr>
      {children}
    </>
  );
}

const KALTER_IBGE = 4209102; // Joinville: origem do frete de faturamento
interface FreteObra {
  id: string;
  numero: number;
  status: string;
  valor_cotado: number;
  tipo_veiculo: string | null;
  transportadora_nome: string | null;
  tipo_documento: string | null;
  numero_documento: string | null;
}
interface SugestaoFrete {
  transportadora_codigo: number;
  transportadora_nome: string;
  km: number | null;
  preco: number;
  atende: boolean;
}

// ------------------------------------------------------------------------------------------------
// Conferencia da logistica: quantidades aprovadas + transporte
// ------------------------------------------------------------------------------------------------
// Saldo do local PROPRIO da obra no ERP, espelhado pelo robo (sync_estoque_obras), para a trava de estoque (p46).
// null = carregando, falhou ou leitura do robo com mais de 30 min (robo parado): a tela nao trava e o banco decide.
// local null = obra sem local proprio (o banco recusa a aprovacao).
interface EstoqueObra {
  local: { cod_local: number; nome: string | null } | null;
  saldos: Record<string, number>;
  leitura: string | null;
}
function useEstoqueObra(ligado: boolean, idObra: string, itens: { codigo_material: string | null }[]): EstoqueObra | null {
  const [estoque, setEstoque] = useState<EstoqueObra | null>(null);
  const chave = [...new Set(itens.map((i) => i.codigo_material).filter(Boolean))].sort().join("|");
  useEffect(() => {
    setEstoque(null);
    if (!ligado || !chave) return;
    let ativo = true;
    const materiais = chave.split("|");
    (async () => {
      // tabelas novas (p46): ainda fora de database.types.ts
      const [loc, sal, sync] = await Promise.all([
        (supabase as any).from("obra_local_estoque").select("cod_local, nome").eq("id_obra", idObra).maybeSingle(),
        (supabase as any).from("obra_estoque").select("codigo_material, saldo").eq("id_obra", idObra).in("codigo_material", materiais),
        supabase.from("sync_status").select("terminou_em").eq("id", "estoque_obras").maybeSingle(),
      ]);
      if (!ativo || loc.error || sal.error) return;
      const leitura = (sync.data as { terminou_em: string | null } | null)?.terminou_em ?? null;
      if (!leitura || Date.now() - new Date(leitura).getTime() > 30 * 60 * 1000) return;
      setEstoque({
        local: loc.data || null,
        saldos: Object.fromEntries(((sal.data as { codigo_material: string; saldo: unknown }[]) || []).map((s) => [s.codigo_material, num(s.saldo)])),
        leitura,
      });
    })();
    return () => {
      ativo = false;
    };
  }, [ligado, idObra, chave]);
  return estoque;
}

function ModalConferencia({
  solicitacao,
  itens,
  onFechar,
  onFeito,
}: {
  solicitacao: SolicitacaoFaturamento;
  itens: ItemSolicitacao[];
  onFechar: () => void;
  onFeito: () => void;
}) {
  const produto = solicitacao.tipo === "produto";
  // pendente de previsao: ja foi conferida, entao a correcao abre com o que a logistica tinha informado
  const pendente = solicitacao.status === "aguardando_previsao" ? solicitacao : null;
  const txt = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(num(v)).replace(".", ","));
  const [qtd, setQtd] = useState<Record<number, string>>(() =>
    Object.fromEntries(itens.map((i) => [i.sequencia, txt(pendente ? i.quantidade_aprovada ?? 0 : num(i.quantidade_solicitada))])),
  );
  const [transportadoras, setTransportadoras] = useState<{ codigo: number; nome: string; cidade: string | null; uf: string | null }[]>([]);
  const [codTransp, setCodTransp] = useState<string>(pendente?.codigo_transportadora ? String(pendente.codigo_transportadora) : "");
  const [pesoBruto, setPesoBruto] = useState(txt(pendente?.peso_bruto));
  const [pesoLiquido, setPesoLiquido] = useState(txt(pendente?.peso_liquido));
  // volumes por item, como no romaneio do ERP; o total do romaneio e a soma
  const [volumes, setVolumes] = useState<Record<number, string>>(() =>
    pendente ? Object.fromEntries(itens.map((i) => [i.sequencia, txt(i.volumes)])) : {},
  );
  const [especie, setEspecie] = useState(pendente?.especie_volumes || "");
  const [obs, setObs] = useState(pendente?.observacao_logistica || "");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [sujo, setSujo] = useState(false);
  const aviso = useAviso();
  const { confirmar } = useDialogos();

  // frete da entrega (p37): a logistica informa veiculo e valor; o banco compara com a verba da .510 da obra.
  // Sem verba a SF fica pendente (p48), o gestor e os assistentes sao avisados e ela segue sozinha quando a previsao entrar.
  const [veiculo, setVeiculo] = useState("");
  const [valorFrete, setValorFrete] = useState("");
  const [freteExistente, setFreteExistente] = useState(""); // id de um frete ja liberado da obra (mesmo caminhao)
  const [fretesObra, setFretesObra] = useState<FreteObra[]>([]);
  const [verba, setVerba] = useState<number | null>(null);
  const [cidadeObra, setCidadeObra] = useState<number | null>(null);
  const [sugestoesFrete, setSugestoesFrete] = useState<SugestaoFrete[] | null>(null);

  useEffect(() => {
    if (!produto) return;
    let ativo = true;
    (async () => {
      const [obra, fretes, saldo] = await Promise.all([
        supabase.from("obras").select("cidade_ibge").eq("id", solicitacao.id_obra).maybeSingle(),
        (supabase as any)
          .from("fretes")
          .select("id, numero, status, valor_cotado, tipo_veiculo, transportadora_nome, tipo_documento, numero_documento")
          .eq("id_obra", solicitacao.id_obra)
          .in("status", ["liberado", "bloqueado"])
          .order("numero", { ascending: false }),
        (supabase as any).rpc("frete_saldo", { p_id_obra: solicitacao.id_obra, p_excluir: solicitacao.id_frete }),
      ]);
      if (!ativo) return;
      setCidadeObra((obra.data as { cidade_ibge: number | null } | null)?.cidade_ibge ?? null);
      const lista = ((fretes.data as FreteObra[]) || []);
      const proprio = lista.find((f) => f.id === solicitacao.id_frete);
      // frete desta SF (tentativa sem verba ou devolucao do fiscal): volta preenchido
      if (proprio && proprio.tipo_documento === "sf") {
        setVeiculo(proprio.tipo_veiculo || "");
        setValorFrete(proprio.valor_cotado ? String(proprio.valor_cotado).replace(".", ",") : "");
      } else if (proprio) setFreteExistente(proprio.id);
      setFretesObra(lista.filter((f) => f.status === "liberado" && (f.id === solicitacao.id_frete || f.tipo_documento !== "sf" || f.numero_documento !== String(solicitacao.numero))));
      setVerba(saldo.error ? null : Number(saldo.data));
    })();
    return () => {
      ativo = false;
    };
  }, [produto, solicitacao.id_obra, solicitacao.id_frete, solicitacao.numero]);

  // sugestao da tabela de fretes (tarifas por transportadora e veiculo + historico de CT-e); o valor e o da logistica
  useEffect(() => {
    if (!produto || !veiculo || !cidadeObra) {
      setSugestoesFrete(null);
      return;
    }
    let ativo = true;
    (supabase as any)
      .rpc("frete_sugestoes", { p_origem: KALTER_IBGE, p_destino: cidadeObra, p_tipo_veiculo: veiculo })
      .then(({ data, error }: { data: SugestaoFrete[] | null; error: unknown }) => {
        if (ativo) setSugestoesFrete(error ? [] : (data || []).filter((x) => x.atende && x.preco > 0).sort((a, b) => a.preco - b.preco).slice(0, 3));
      });
    return () => {
      ativo = false;
    };
  }, [produto, veiculo, cidadeObra]);

  useEffect(() => {
    if (produto)
      supabase
        .from("transportadoras")
        .select("codigo, nome, cidade, uf")
        .order("nome")
        .then(({ data, error }) => {
          if (error) setErro("Não foi possível carregar as transportadoras: " + mensagemErro(error) + ". Feche e abra a conferência de novo.");
          setTransportadoras((data as any[]) || []);
        });
  }, [produto]);

  // bases da sugestao de peso/volumes (conferencias aprovadas da obra, packing list da exportacao). So mostra:
  // nada e preenchido sem a logistica pedir (botao "Usar sugestao"). Falha aqui nao atrapalha a conferencia.
  const [bases, setBases] = useState<BasesConferencia | null>(null);
  const [erroSugestao, setErroSugestao] = useState(false);
  useEffect(() => {
    if (!produto) return;
    let ativo = true;
    // funcao nova (pacote 4): ainda fora de database.types.ts
    (supabase as any)
      .rpc("sf_sugestao_conferencia", { p_id: solicitacao.id })
      .then(({ data, error }: { data: unknown; error: unknown }) => {
        if (!ativo) return;
        if (error) setErroSugestao(true);
        else setBases((data as BasesConferencia) || null);
      });
    return () => {
      ativo = false;
    };
  }, [produto, solicitacao.id]);

  // trava de estoque (p46): o banco confere de novo na aprovacao; aqui so mostra e avisa antes
  const estoque = useEstoqueObra(produto, solicitacao.id_obra, itens);

  // leitura unica (src/numero.ts): peso "850.5" e 850,5 (antes virava 8505 no romaneio)
  const n = (t: string) => lerNumero(t);
  // quantidade: ponto unico e decimal (como antes), e o campo mostra a leitura ao sair
  const qtdNum = (i: ItemSolicitacao) => {
    const v = lerNumero(qtd[i.sequencia] || "0", { medida: true });
    return Number.isFinite(v) ? arred4(v) : 0;
  };
  const total = itens.reduce((a, i) => a + Math.round(qtdNum(i) * num(i.valor_unitario_ipi) * 100) / 100, 0);
  const volNum = (i: ItemSolicitacao) => {
    const t = (volumes[i.sequencia] ?? "").trim();
    return t === "" ? null : parseInt(t, 10);
  };
  const totalVolumes = itens.reduce((a, i) => a + (qtdNum(i) > 0 ? volNum(i) || 0 : 0), 0);
  const faltas = estoque?.local ? faltasEstoque(itens.map((i) => ({ codigo_material: i.codigo_material, quantidade: qtdNum(i) })), estoque.saldos) : [];
  const faltaDe = new Map(faltas.map((f) => [f.codigo_material, f]));

  // sugestao acompanha a quantidade aprovada digitada (peso proporcional; volumes so com a mesma quantidade)
  const sugestao = calcularSugestao(
    itens.map((i) => ({ sequencia: i.sequencia, codigo_material: i.codigo_material, quantidade: qtdNum(i) })),
    bases,
  );
  const fontesVolumes = [...new Set(Object.values(sugestao.volumes).map((v) => v.fonte))];
  const podeUsarSugestao = Boolean(sugestao.peso) || fontesVolumes.length > 0;
  const rotuloItem = (s: number) => {
    const i = itens.find((x) => x.sequencia === s);
    return `item ${s}${i?.codigo_material ? ` (${i.codigo_material})` : ""}`;
  };
  const kg = (v: number) => formatarNumero(v, 0, 2);

  const usarSugestao = async () => {
    const campos = { pesoBruto, pesoLiquido, volumes };
    let r = aplicarSugestao(campos, sugestao, false, rotuloItem);
    // campo ja digitado com outro valor: so substitui se a pessoa confirmar (os vazios sao preenchidos de todo jeito)
    if (
      r.conflitos.length &&
      (await confirmar({
        titulo: "Substituir o que já foi digitado?",
        texto: `Estes campos já têm outro valor: ${r.conflitos.join(", ")}.\n\nOs campos vazios são preenchidos com a sugestão de qualquer forma.`,
        rotuloConfirmar: "Substituir pela sugestão",
        rotuloCancelar: "Manter o digitado",
      }))
    )
      r = aplicarSugestao(campos, sugestao, true, rotuloItem);
    setPesoBruto(r.campos.pesoBruto);
    setPesoLiquido(r.campos.pesoLiquido);
    setVolumes(r.campos.volumes);
    if (r.preenchidos) setSujo(true);
  };

  const freteSel = fretesObra.find((f) => f.id === freteExistente) || null;
  const semVerba = produto && !freteSel && verba !== null && n(valorFrete) > 0 && n(valorFrete) > verba + 0.005;

  const aprovar = async () => {
    setErro("");
    let transportadora = "";
    let codigo: number | null = null;
    if (produto) {
      codigo = codTransp ? Number(codTransp) : null;
      transportadora = transportadoras.find((t) => t.codigo === codigo)?.nome || "";
      if (!transportadora) return setErro("Escolha a transportadora.");
      const semVolume = itens.find((i) => qtdNum(i) > 0 && (volNum(i) === null || !Number.isInteger(volNum(i)) || (volNum(i) as number) < 0));
      if (semVolume) return setErro(`Informe os volumes do item ${semVolume.sequencia} (0 se vai junto com outro item).`);
      if (totalVolumes <= 0) return setErro("Informe ao menos 1 volume.");
      // peso digitado que nao da para entender nao some em silencio
      if ([pesoBruto, pesoLiquido].some((t) => t.trim() !== "" && Number.isNaN(n(t))))
        return setErro("Peso inválido: use só números (ex.: 850,5).");
      if (!freteExistente) {
        if (!veiculo) return setErro("Informe o tipo de veículo do frete.");
        if (!(n(valorFrete) > 0)) return setErro("Informe o valor do frete.");
      }
    }
    const qtdInvalida = itens.find((i) => (qtd[i.sequencia] ?? "").trim() !== "" && Number.isNaN(lerNumero(qtd[i.sequencia], { medida: true })));
    if (qtdInvalida) return setErro(`Quantidade inválida no item ${qtdInvalida.sequencia}: use só números (ex.: 1,5).`);
    // trava de estoque (p46): o banco confere de novo; aqui evita o vaivem quando a tela ja sabe que falta
    if (produto && estoque) {
      if (!estoque.local)
        return setErro(`A obra ${solicitacao.codigo_obra} não tem local de estoque próprio no ERP. Peça para criar o local (descrição começando por "${solicitacao.codigo_obra} - ") antes de aprovar.`);
      if (faltas.length)
        return setErro(
          `Sem estoque no local ${estoque.local.cod_local} para: ${faltas
            .map((f) => `${f.codigo_material} (aprovado ${fmtQtd(f.aprovado)}, saldo ${fmtQtd(f.saldo)})`)
            .join("; ")}. Transfira o material para o local da obra no ERP ou reduza a quantidade.`,
        );
    }
    // peso muito longe da sugestao (mais de 30%): costuma ser erro de digitacao (kg x t, casa decimal); pergunta antes
    if (produto && sugestao.peso) {
      const diferencas = [
        pesoMuitoDiferente(n(pesoBruto), sugestao.peso.bruto)
          ? `O peso bruto informado (${kg(n(pesoBruto))} kg) é bem diferente do sugerido (${kg(sugestao.peso.bruto)} kg).`
          : "",
        pesoMuitoDiferente(n(pesoLiquido), sugestao.peso.liquido)
          ? `O peso líquido informado (${kg(n(pesoLiquido))} kg) é bem diferente do sugerido (${kg(sugestao.peso.liquido as number)} kg).`
          : "",
      ].filter(Boolean);
      if (
        diferencas.length &&
        !(await confirmar({
          titulo: "Peso bem diferente do sugerido",
          texto: `${diferencas.join("\n")}\n\nSugestão: ${sugestao.peso.fonte}.\n\nConfirmar o peso informado?`,
          rotuloConfirmar: "Confirmar peso",
          rotuloCancelar: "Voltar e corrigir",
        }))
      )
        return;
    }
    // resumo do que vai para o ERP (o robo gera o romaneio com exatamente estes dados)
    const aprovados = itens.filter((i) => qtdNum(i) > 0);
    const foraConferencia = itens.filter((i) => qtdNum(i) <= 0);
    if (
      !(await confirmar({
        titulo: `Aprovar o faturamento SF ${solicitacao.numero}?`,
        texto: (
          <>
            <span className="block">
              {produto ? "Confira o que vai para o romaneio do ERP (gerado automaticamente em alguns minutos):" : "Confira o resumo da aprovação:"}
            </span>
            <span className="block mt-2">
              <b>Obra:</b> {solicitacao.codigo_obra} · SF {solicitacao.numero} · {formatarMoeda(total)}
            </span>
            <span className="block mt-1">
              <b>Itens e quantidades:</b>
            </span>
            <ul className="list-disc pl-5 whitespace-normal">
              {aprovados.slice(0, 15).map((i) => (
                <li key={i.sequencia}>
                  Seq. {i.sequencia} · {i.codigo_material}: {fmtQtd(qtdNum(i))} {i.unidade || ""}
                  {produto ? ` · ${volNum(i) ?? 0} vol.` : ""}
                </li>
              ))}
              {aprovados.length > 15 && <li>e mais {aprovados.length - 15} item(ns)</li>}
            </ul>
            {foraConferencia.length > 0 && (
              <span className="block">Ficam de fora (quantidade 0): {foraConferencia.map((i) => `seq. ${i.sequencia}`).join(", ")}.</span>
            )}
            {produto && (
              <>
                <span className="block mt-1">
                  <b>Peso:</b> bruto {n(pesoBruto) > 0 ? `${kg(n(pesoBruto))} kg` : "não informado"} · líquido{" "}
                  {n(pesoLiquido) > 0 ? `${kg(n(pesoLiquido))} kg` : "não informado"}
                </span>
                <span className="block">
                  <b>Volumes:</b> {totalVolumes}
                  {especie.trim() ? ` (${especie.trim()})` : ""}
                </span>
                <span className="block">
                  <b>Transportadora:</b> {transportadora}
                </span>
                <span className="block">
                  <b>Frete:</b>{" "}
                  {freteSel
                    ? `frete ${freteSel.numero} já liberado (${formatarMoeda(freteSel.valor_cotado)})`
                    : `${veiculo} · ${formatarMoeda(n(valorFrete))}`}
                  {verba !== null && !freteSel && ` · verba de frete disponível ${formatarMoeda(Math.max(verba, 0))}`}
                </span>
                {semVerba && (
                  <span className="block mt-1 text-red-700 font-semibold">
                    O frete passa da verba disponível. Sua conferência fica salva, a SF fica pendente aguardando previsão e o gestor e os
                    assistentes da obra são avisados. Quando a previsão entrar, ela segue sozinha para o fiscal.
                  </span>
                )}
                <span className="block">
                  <b>Data do romaneio:</b> hoje, {new Date().toLocaleDateString("pt-BR")}
                  {solicitacao.data_desejada ? ` · faturar até ${formatarDataSegura(solicitacao.data_desejada)}` : ""}
                </span>
              </>
            )}
            {!semVerba && <span className="block mt-2">A solicitação segue para o fiscal emitir a NF.</span>}
          </>
        ),
        rotuloConfirmar: semVerba ? "Concluir e avisar o gestor" : "Aprovar e enviar ao fiscal",
        rotuloCancelar: "Voltar",
      }))
    )
      return;
    setEnviando(true);
    const { data, error } = await supabase.rpc("faturamento_logistica_aprovar", {
      p_id: solicitacao.id,
      p_itens: itens.map((i) => ({ sequencia: i.sequencia, quantidade: qtdNum(i), volumes: produto ? volNum(i) : null })),
      p_peso_bruto: produto ? n(pesoBruto) || null : null,
      p_peso_liquido: produto ? n(pesoLiquido) || null : null,
      p_volumes: produto ? totalVolumes : null,
      p_especie: produto ? especie : null,
      p_codigo_transportadora: codigo,
      p_transportadora: produto ? transportadora : null,
      p_observacao: obs,
      p_frete: produto ? (freteSel ? { id_frete: freteSel.id } : { tipo_veiculo: veiculo, valor: n(valorFrete) }) : null,
    });
    setEnviando(false);
    if (error) return setErro(mensagemErro(error));
    if (data === "frete_bloqueado") {
      aviso.sucesso(
        `Sua parte está concluída. A SF ${solicitacao.numero} ficou pendente aguardando previsão de frete e o gestor da obra foi avisado.`,
      );
      onFeito();
      return;
    }
    aviso.sucesso(
      `SF ${solicitacao.numero} aprovada e enviada ao fiscal.` + (produto ? " O romaneio será gerado no ERP em alguns minutos." : ""),
    );
    onFeito();
  };

  return (
    <Modal
      titulo={`Conferir SF ${solicitacao.numero} · obra ${solicitacao.codigo_obra}`}
      subtitulo="Ajuste as quantidades se precisar (0 tira o item) e informe os dados do transporte."
      onFechar={onFechar}
      sujo={sujo && !enviando}
      largura="4xl"
      rodape={
        <>
          <div className="md:mr-auto">
            <p className="text-xs text-slate-500">Total aprovado (com IPI)</p>
            <p className="text-2xl font-bold">{formatarMoeda(total)}</p>
            {erro && <p className="text-sm text-red-600">{erro}</p>}
          </div>
          <button
            disabled={enviando}
            onClick={aprovar}
            className="px-4 py-2 rounded-lg bg-emerald-700 text-white font-bold flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {enviando ? <Loader2 className="animate-spin" size={16} /> : <CheckCircle2 size={16} />} {semVerba ? "Concluir e avisar o gestor" : "Aprovar e enviar ao fiscal"}
          </button>
        </>
      }
    >
        <div className="space-y-4" onChange={() => setSujo(true)}>
          {produto && estoque && !estoque.local && (
            <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-red-800 text-sm flex gap-2">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
              <span>
                A obra {solicitacao.codigo_obra} não tem local de estoque próprio no ERP, e o faturamento só sai do local da obra. Peça para
                criar o local (descrição começando por "{solicitacao.codigo_obra} - ") e transferir o material antes de aprovar.
              </span>
            </div>
          )}
          {produto && estoque?.local && faltas.length > 0 && (
            <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-red-800 text-sm flex gap-2">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
              <span>
                Sem estoque suficiente no local {estoque.local.cod_local} ({estoque.local.nome}) para{" "}
                {faltas.length === 1 ? "1 material" : `${faltas.length} materiais`}. Transfira o material para o local da obra no ERP ou
                reduza a quantidade aprovada.
              </span>
            </div>
          )}
          {produto && estoque?.local && (
            <p className="text-xs text-slate-500">
              Estoque do local {estoque.local.cod_local} ({estoque.local.nome}) no ERP
              {estoque.leitura ? `, lido às ${new Date(estoque.leitura).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : ""}.
            </p>
          )}
          <div className="overflow-x-auto border rounded-lg">
          <table className="w-full text-[13px] min-w-[560px]">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left">Seq.</th>
                <th className="px-3 py-2 text-left">Item</th>
                <th className="px-3 py-2 text-right">Solicitado</th>
                <th className="px-3 py-2 text-center w-32">Qtd. aprovada</th>
                {produto && <th className="px-3 py-2 text-center w-24">Volumes *</th>}
                <th className="px-3 py-2 text-right">Valor</th>
              </tr>
            </thead>
            <tbody>
              {itens.map((i) => (
                <tr key={i.sequencia} className="border-t">
                  <td className="px-3 py-2 text-slate-500">{i.sequencia}</td>
                  <td className="px-3 py-2">
                    <b>{i.codigo_material}</b> <span className="text-xs text-slate-500">{i.descricao}</span>
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {fmtQtd(i.quantidade_solicitada)} {i.unidade}
                    <span className="block text-xs text-slate-500">{formatarMoeda(i.valor_solicitado)}</span>
                    {produto && estoque?.local && i.codigo_material && (
                      <span
                        className={`block text-xs ${faltaDe.has(i.codigo_material) ? "text-red-700 font-semibold" : "text-emerald-700"}`}
                        title={`Saldo no local ${estoque.local.cod_local} (${estoque.local.nome || ""}) no ERP`}
                      >
                        estoque: {fmtQtd(estoque.saldos[i.codigo_material] || 0)} {i.unidade}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <CampoNumero
                      valor={qtd[i.sequencia] ?? ""}
                      onChange={(t) => setQtd((p) => ({ ...p, [i.sequencia]: t }))}
                      casas={0}
                      casasMax={4}
                      medida
                      className="border rounded px-2 py-1 w-full text-right"
                    />
                  </td>
                  {produto && (
                    <td className="px-3 py-2">
                      <input
                        value={volumes[i.sequencia] ?? ""}
                        onChange={(e) => setVolumes((p) => ({ ...p, [i.sequencia]: e.target.value.replace(/\D/g, "") }))}
                        disabled={qtdNum(i) <= 0}
                        className="border rounded px-2 py-1 w-full text-right disabled:bg-slate-50"
                        inputMode="numeric"
                        aria-label={`Volumes do item ${i.sequencia}`}
                      />
                      {qtdNum(i) > 0 && sugestao.volumes[i.sequencia] && (
                        <span className="block text-[11px] text-slate-500 text-right mt-0.5" title={`Sugestão: ${sugestao.volumes[i.sequencia].fonte}, mesma quantidade`}>
                          sugerido: {sugestao.volumes[i.sequencia].volumes}
                        </span>
                      )}
                    </td>
                  )}
                  <td className="px-3 py-2 text-right whitespace-nowrap font-semibold">
                    {formatarMoeda(Math.round(qtdNum(i) * num(i.valor_unitario_ipi) * 100) / 100)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>

          {produto && temSugestao(sugestao) && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/60 px-3 py-2 text-sm">
              <div className="flex flex-col sm:flex-row sm:items-start gap-2 sm:justify-between">
                <div className="min-w-0 space-y-0.5">
                  <p className="font-bold text-slate-700 flex items-center gap-1.5">
                    <Lightbulb size={15} className="shrink-0 text-[#2A6377]" aria-hidden="true" /> Sugestão
                  </p>
                  {sugestao.peso && (
                    <>
                      <p className="text-slate-700">
                        Peso bruto <b>{kg(sugestao.peso.bruto)} kg</b>
                        {sugestao.peso.liquido !== null && (
                          <>
                            {" "}
                            · líquido <b>{kg(sugestao.peso.liquido)} kg</b>
                          </>
                        )}{" "}
                        <span className="text-xs text-slate-500">({textoConfianca(sugestao.peso.confianca)})</span>
                      </p>
                      <p className="text-xs text-slate-500">Fonte: {sugestao.peso.fonte}.</p>
                    </>
                  )}
                  {fontesVolumes.length > 0 && (
                    <p className="text-xs text-slate-600">
                      Volumes de {Object.keys(sugestao.volumes).length} item(ns): mesma quantidade na {fontesVolumes.join(", ")}.
                    </p>
                  )}
                  {sugestao.volumesTotalExportacao && (
                    <p className="text-xs text-slate-600">
                      {sugestao.volumesTotalExportacao.fonte}: {sugestao.volumesTotalExportacao.volumes} volumes no total do embarque (distribua por item).
                    </p>
                  )}
                </div>
                {podeUsarSugestao && (
                  <button
                    type="button"
                    onClick={usarSugestao}
                    className="px-3 py-1.5 rounded-lg border border-[#2A6377] text-[#2A6377] font-semibold text-sm hover:bg-white shrink-0"
                  >
                    Usar sugestão
                  </button>
                )}
              </div>
            </div>
          )}
          {produto && bases && !temSugestao(sugestao) && (
            <p className="text-xs text-slate-500">
              Sem sugestão de peso e volumes: nenhuma conferência anterior desta obra com os mesmos itens nem packing list de exportação.
            </p>
          )}
          {produto && erroSugestao && (
            <p className="text-xs text-slate-500">Não foi possível carregar a sugestão de peso e volumes; preencha normalmente.</p>
          )}
          {produto ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Campo
                rotulo="Peso bruto (kg) *"
                valor={pesoBruto}
                onChange={setPesoBruto}
                numero
                dica={sugestao.peso ? `sugerido: ${kg(sugestao.peso.bruto)} kg` : undefined}
              />
              <Campo
                rotulo="Peso líquido (kg) *"
                valor={pesoLiquido}
                onChange={setPesoLiquido}
                numero
                dica={sugestao.peso?.liquido != null ? `sugerido: ${kg(sugestao.peso.liquido)} kg` : undefined}
              />
              <div>
                <label className="block text-xs font-semibold mb-1">Volumes (soma dos itens)</label>
                <p className="border rounded-lg px-2 py-2 w-full text-sm bg-slate-50 font-semibold">{totalVolumes}</p>
                {sugestao.volumesTotalExportacao && (
                  <p className="text-[11px] text-slate-500 mt-0.5">packing list: {sugestao.volumesTotalExportacao.volumes}</p>
                )}
              </div>
              <Campo rotulo="Espécie" valor={especie} onChange={setEspecie} placeholder="caixa, palete…" />
              <div className="col-span-2 md:col-span-4">
                <label className="block text-xs font-semibold mb-1">Transportadora *</label>
                <select
                  value={codTransp}
                  onChange={(e) => setCodTransp(e.target.value)}
                  aria-invalid={erro === "Escolha a transportadora." || undefined}
                  className={`border rounded-lg px-2 py-2 w-full bg-white text-sm ${erro === "Escolha a transportadora." ? "border-red-400" : ""}`}
                >
                  <option value="">Selecione…</option>
                  {transportadoras.map((t) => (
                    <option key={t.codigo} value={t.codigo}>
                      {t.nome}
                      {t.cidade ? ` (${t.cidade}/${t.uf})` : ""}
                    </option>
                  ))}
                </select>
                {erro === "Escolha a transportadora." && <p className="text-xs font-semibold text-red-600 mt-1">{erro}</p>}
                <p className="text-xs text-slate-500 mt-1">
                  * obrigatório. Lista do cadastro do ERP (o romaneio exige o código). Não achou? Cadastre no ERP; aparece aqui na próxima sincronização.
                </p>
              </div>
              <div className="col-span-2 md:col-span-4 rounded-xl border p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-slate-700 flex items-center gap-1.5">
                    <Truck size={15} className="text-[#2A6377]" aria-hidden="true" /> Frete *
                  </p>
                  <p className="text-xs text-slate-600">
                    Verba de frete disponível ({solicitacao.codigo_obra}.510):{" "}
                    <b className={verba !== null && verba <= 0 ? "text-red-600" : ""}>{verba === null ? "…" : formatarMoeda(Math.max(verba, 0))}</b>
                  </p>
                </div>
                {fretesObra.length > 0 && (
                  <div>
                    <label className="block text-xs font-semibold mb-1">Vai no mesmo caminhão de outro frete já liberado?</label>
                    <select value={freteExistente} onChange={(e) => setFreteExistente(e.target.value)} className="border rounded-lg px-2 py-2 w-full bg-white text-sm">
                      <option value="">Não, frete novo para esta SF</option>
                      {fretesObra.map((f) => (
                        <option key={f.id} value={f.id}>
                          Frete {f.numero} · {f.tipo_veiculo || "veículo não informado"} · {f.transportadora_nome || "sem transportadora"} ·{" "}
                          {formatarMoeda(f.valor_cotado)}
                          {f.tipo_documento === "sf" ? ` (SF ${f.numero_documento})` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {!freteSel && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Tipo de veículo *</label>
                      <select value={veiculo} onChange={(e) => setVeiculo(e.target.value)} className="border rounded-lg px-2 py-2 w-full bg-white text-sm">
                        <option value="">Selecione…</option>
                        {VEICULOS.map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Valor do frete (R$) *</label>
                      <CampoMoeda valor={valorFrete} onChange={setValorFrete} className="border rounded-lg px-2 py-2 w-full text-right text-sm" />
                    </div>
                  </div>
                )}
                {!freteSel && veiculo && sugestoesFrete && sugestoesFrete.length > 0 && (
                  <div className="text-xs text-slate-600">
                    <p className="font-semibold">Sugestão da tabela de fretes ({veiculo}):</p>
                    <ul className="mt-1 space-y-0.5">
                      {sugestoesFrete.map((x) => (
                        <li key={x.transportadora_codigo}>
                          <button
                            type="button"
                            onClick={() => {
                              setValorFrete(String(x.preco).replace(".", ","));
                              if (transportadoras.some((t) => t.codigo === x.transportadora_codigo)) setCodTransp(String(x.transportadora_codigo));
                              setSujo(true);
                            }}
                            className="text-[#2A6377] hover:underline"
                          >
                            {x.transportadora_nome}: {formatarMoeda(x.preco)}
                            {x.km ? ` · ${formatarNumero(x.km, 0, 0)} km` : ""}
                          </button>
                        </li>
                      ))}
                    </ul>
                    <p className="text-slate-500 mt-1">Clique para usar; o valor pode ser ajustado para este frete.</p>
                  </div>
                )}
                {!freteSel && veiculo && sugestoesFrete && sugestoesFrete.length === 0 && (
                  <p className="text-xs text-slate-500">Sem tarifa cadastrada para {veiculo} nesta rota. Informe o valor cotado.</p>
                )}
                {!freteSel && veiculo && !cidadeObra && (
                  <p className="text-xs text-slate-500">A obra não tem cidade cadastrada: sem sugestão de preço. Informe o valor cotado.</p>
                )}
                {semVerba && (
                  <p className="text-sm bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2">
                    O valor passa da verba de frete disponível. Ao concluir, a SF fica pendente aguardando previsão e o gestor e os assistentes
                    da obra são avisados.
                  </p>
                )}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 bg-slate-50 border rounded-lg p-3">Faturamento de serviço: sem dados de transporte.</p>
          )}
          <div>
            <label className="block text-xs font-semibold mb-1">Observação da logística</label>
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
  numero,
  dica,
}: {
  rotulo: string;
  valor: string;
  onChange: (v: string) => void;
  placeholder?: string;
  numero?: boolean;
  dica?: string; // sugestao em texto discreto (conferencia da logistica)
}) => (
  <div>
    <label className="block text-xs font-semibold mb-1">{rotulo}</label>
    {numero ? (
      // peso vai para o romaneio do ERP: ao sair do campo mostra como foi lido ("850.5" -> "850,50", nao 8505)
      <CampoNumero valor={valor} onChange={onChange} placeholder={placeholder} className="border rounded-lg px-2 py-2 w-full text-sm" />
    ) : (
      <input value={valor} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="border rounded-lg px-2 py-2 w-full text-sm" />
    )}
    {dica && <p className="text-[11px] text-slate-500 mt-0.5">{dica}</p>}
  </div>
);

// ------------------------------------------------------------------------------------------------
// Detalhe: itens (solicitado x aprovado x faturado), transporte, NFs, historico e acoes
// ------------------------------------------------------------------------------------------------
export function DetalheSolicitacaoFaturamento({
  id,
  usuario,
  podeSolicitar,
  somenteConsulta = false,
  onFechar,
  onAlterada,
}: {
  id: string;
  usuario: Usuario | null;
  podeSolicitar: boolean;
  // obra finalizada, vista pelo painel dela: so ler e imprimir
  somenteConsulta?: boolean;
  onFechar: () => void;
  onAlterada: () => void;
}) {
  const [sol, setSol] = useState<SolicitacaoFaturamento | null>(null);
  const [itens, setItens] = useState<ItemSolicitacao[]>([]);
  const [nfs, setNfs] = useState<any[]>([]);
  const [romaneios, setRomaneios] = useState<RomaneioSolicitacao[]>([]);
  const [eventos, setEventos] = useState<any[]>([]);
  const [erro, setErro] = useState("");
  const [editando, setEditando] = useState(false);
  const [conferindo, setConferindo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const aviso = useAviso();
  const { pedirMotivo } = useDialogos();

  const carregar = async () => {
    const [s, i, n, e, r] = await Promise.all([
      supabase.from("solicitacoes_faturamento").select("*").eq("id", id).maybeSingle(),
      supabase.from("solicitacoes_faturamento_itens").select("*").eq("id_solicitacao", id).order("sequencia"),
      supabase.from("solicitacoes_faturamento_nfs").select("*").eq("id_solicitacao", id).order("data_emissao"),
      supabase.from("solicitacoes_faturamento_eventos").select("*").eq("id_solicitacao", id).order("id"),
      supabase.from("solicitacoes_faturamento_romaneios").select("*").eq("id_solicitacao", id).order("created_at"),
    ]);
    if (s.error) setErro("Não foi possível carregar a solicitação: " + mensagemErro(s.error));
    else if (!s.data) setErro("Solicitação não encontrada ou sem acesso.");
    else if (i.error || n.error || e.error || r.error)
      setErro("Parte dos dados (itens, NFs, histórico ou romaneio) não carregou. Feche e abra a solicitação de novo.");
    else setErro("");
    setSol(s.data as SolicitacaoFaturamento);
    setItens((i.data as ItemSolicitacao[]) || []);
    setNfs(n.data || []);
    setEventos(e.data || []);
    setRomaneios((r.data as RomaneioSolicitacao[]) || []);
  };
  useEffect(() => {
    carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  // mesmo objeto entre redesenhos (o formulario de edicao nao deve recarregar as quantidades sozinho)
  const existenteEdicao = useMemo(() => (sol ? { solicitacao: sol, itens } : null), [sol, itens]);
  // trava de estoque (p46) ja no detalhe: sem saldo no local da obra para a quantidade solicitada, nem abre a conferencia
  const estoqueDet = useEstoqueObra(sol?.tipo === "produto" && sol?.status === "aguardando_logistica", sol?.id_obra ?? "", itens);
  const faltasDet = estoqueDet?.local
    ? faltasEstoque(itens.map((i) => ({ codigo_material: i.codigo_material, quantidade: num(i.quantidade_solicitada) })), estoqueDet.saldos)
    : [];
  const faltaDet = new Map(faltasDet.map((f) => [f.codigo_material, f]));
  const travaEstoque = Boolean(estoqueDet && (!estoqueDet.local || faltasDet.length > 0));

  const acao = async (fn: string, args: Record<string, unknown>, sucesso: string) => {
    setOcupado(true);
    setErro("");
    const { error } = await supabase.rpc(fn, args);
    setOcupado(false);
    if (error) {
      aviso.erro(mensagemErro(error));
      return setErro(mensagemErro(error));
    }
    aviso.sucesso(sucesso);
    await carregar();
    onAlterada();
  };
  const comMotivo = async (
    fn: string,
    pergunta: string,
    sucesso: string,
    extra: { rotuloConfirmar?: string; perigo?: boolean; motivosRapidos?: string[] } = {},
  ) => {
    const motivo = await pedirMotivo({ titulo: pergunta, ...extra });
    if (motivo && motivo.trim()) acao(fn, { p_id: id, p_motivo: motivo.trim() }, sucesso);
  };
  const abrirAnexo = async (caminho: string) => {
    const { data, error } = await supabase.storage.from("previsao-anexos").createSignedUrl(caminho, 300);
    if (error || !data?.signedUrl) return setErro("Não foi possível abrir o anexo.");
    window.open(data.signedUrl, "_blank");
  };

  if (!sol)
    return (
      <Modal titulo="Solicitação de faturamento" onFechar={onFechar} largura="4xl">
        <p className="text-sm text-slate-500">{erro || "Carregando…"}</p>
      </Modal>
    );

  const aprovou = sol.aprovado_em !== null;
  const ehAprovador = !somenteConsulta && Boolean(usuario?.aprova_faturamento);
  const ehFiscal = !somenteConsulta && usuario?.perfil === "fiscal";
  // servico nao passa pela logistica (p36): o fiscal devolve direto ao solicitante
  const destinoDevolucao = sol.tipo === "servico" ? "ao solicitante" : "à logística";
  const souSolicitante = !somenteConsulta && sol.id_solicitante === usuario?.id;
  const podeEditar = (souSolicitante || podeSolicitar) && ["rascunho", "devolvida"].includes(sol.status);
  const podeCancelar = (souSolicitante || podeSolicitar) && ["rascunho", "devolvida", "aguardando_logistica", "aguardando_previsao", "aguardando_fiscal"].includes(sol.status);
  const atrasada =
    ["aguardando_logistica", "aguardando_previsao", "aguardando_fiscal"].includes(sol.status) && sol.data_desejada && sol.data_desejada < new Date().toISOString().slice(0, 10);

  // edicao e conferencia abrem no lugar do detalhe (uma janela por vez: Esc e foco ficam na janela da frente)
  if (editando || conferindo)
    return (
      <>
          {editando && (
            <ModalSolicitarFaturamento
              idObra={sol.id_obra}
              codigoObra={sol.codigo_obra}
              tipo={sol.tipo}
              existente={existenteEdicao}
              onFechar={() => setEditando(false)}
              onSalvo={() => {
                setEditando(false);
                carregar();
                onAlterada();
              }}
            />
          )}
          {conferindo && (
            <ModalConferencia
              solicitacao={sol}
              itens={itens}
              onFechar={() => setConferindo(false)}
              onFeito={() => {
                setConferindo(false);
                carregar();
                onAlterada();
              }}
            />
          )}
      </>
    );

  return (
    <Modal
      titulo={
        <span className="flex items-center gap-2 flex-wrap">
          SF {sol.numero} <BadgeStatusFaturamento status={sol.status} />
          <span className="text-xs font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-600">{tipoTexto(sol.tipo)}</span>
          <RomaneioResumo romaneios={romaneios} grande />
        </span>
      }
      rotulo={`Solicitação de faturamento SF ${sol.numero}`}
      onFechar={onFechar}
      largura="4xl"
      rodape={
        <div className="w-full space-y-2">
          {erro && <p className="text-sm text-red-600">{erro}</p>}
          <div className="flex flex-col-reverse sm:flex-row sm:flex-wrap gap-2 sm:justify-end">
            <button onClick={() => window.print()} className="px-3 py-2 rounded-lg border text-slate-600 flex items-center justify-center gap-1.5 text-sm">
              <Printer size={15} /> Imprimir
            </button>
            {podeCancelar && (
              <button
                disabled={ocupado}
                onClick={() =>
                  comMotivo("faturamento_cancelar", `Cancelar a solicitação SF ${sol.numero}?`, `SF ${sol.numero} cancelada.`, {
                    rotuloConfirmar: "Cancelar solicitação",
                    perigo: true,
                  })
                }
                className="px-3 py-2 rounded-lg border border-red-200 text-red-700 flex items-center justify-center gap-1.5 text-sm"
              >
                <XCircle size={15} /> Cancelar solicitação
              </button>
            )}
            {podeEditar && (
              <button onClick={() => setEditando(true)} className="px-4 py-2 rounded-lg bg-[#2A6377] text-white font-bold text-sm flex items-center justify-center gap-1.5">
                <FileText size={15} /> {sol.status === "devolvida" ? "Corrigir e reenviar" : "Editar e enviar"}
              </button>
            )}
            {sol.status === "aguardando_logistica" && ehAprovador && (
              <>
                <button
                  disabled={ocupado}
                  onClick={() =>
                    comMotivo("faturamento_devolver", "Motivo da devolução ao solicitante", `SF ${sol.numero} devolvida ao solicitante.`, {
                      rotuloConfirmar: "Devolver ao solicitante",
                    })
                  }
                  className="px-3 py-2 rounded-lg border text-slate-700 flex items-center justify-center gap-1.5 text-sm"
                >
                  <RotateCcw size={15} /> Devolver ao solicitante
                </button>
                <button
                  disabled={travaEstoque}
                  title={travaEstoque ? "Sem saldo em estoque no local da obra para a quantidade solicitada" : undefined}
                  onClick={() => setConferindo(true)}
                  className="px-4 py-2 rounded-lg bg-emerald-700 text-white font-bold text-sm flex items-center justify-center gap-1.5 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed"
                >
                  <CheckCircle2 size={15} /> Conferir e aprovar
                </button>
              </>
            )}
            {sol.status === "aguardando_previsao" && ehAprovador && (
              <>
                <button
                  disabled={ocupado}
                  onClick={() =>
                    comMotivo("faturamento_devolver", "Motivo da devolução ao solicitante", `SF ${sol.numero} devolvida ao solicitante.`, {
                      rotuloConfirmar: "Devolver ao solicitante",
                    })
                  }
                  className="px-3 py-2 rounded-lg border text-slate-700 flex items-center justify-center gap-1.5 text-sm"
                >
                  <RotateCcw size={15} /> Devolver ao solicitante
                </button>
                <button
                  onClick={() => setConferindo(true)}
                  className="px-3 py-2 rounded-lg border text-slate-700 flex items-center justify-center gap-1.5 text-sm"
                >
                  <Truck size={15} /> Corrigir conferência ou frete
                </button>
              </>
            )}
            {sol.status === "aguardando_previsao" && podeSolicitar && (
              <a
                href={`/obras/${sol.codigo_obra}/previsoes`}
                className="px-4 py-2 rounded-lg bg-[#2A6377] text-white font-bold text-sm flex items-center justify-center gap-1.5"
              >
                Solicitar previsão
              </a>
            )}
            {sol.status === "aguardando_fiscal" && (ehFiscal || ehAprovador) && (
              <button
                disabled={ocupado}
                onClick={() =>
                  comMotivo("faturamento_devolver", `Motivo da devolução ${destinoDevolucao}`, `SF ${sol.numero} devolvida ${destinoDevolucao}.`, {
                    rotuloConfirmar: `Devolver ${destinoDevolucao}`,
                  })
                }
                className="px-3 py-2 rounded-lg border text-slate-700 flex items-center justify-center gap-1.5 text-sm"
              >
                <RotateCcw size={15} /> Devolver {destinoDevolucao}
              </button>
            )}
          </div>
          {sol.status === "aguardando_fiscal" && (
            <p className="text-xs text-slate-500 text-right">
              Depois de emitir a NF no Prosyst, não precisa fazer nada aqui: o sistema liga a nota a esta solicitação em até 5 minutos.
            </p>
          )}
        </div>
      }
    >
      <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b">
        <div>
          <p className="text-sm text-slate-500">
            Obra{" "}
            <a href={`/obras/${sol.codigo_obra}/faturamento`} className="text-[#2A6377] font-semibold hover:underline">
              {sol.codigo_obra}
            </a>{" "}
            · solicitado por {sol.nome_solicitante} {sol.enviado_em ? `em ${fmtDataHora(sol.enviado_em)}` : "(rascunho)"}
          </p>
          <p className={`text-sm ${atrasada ? "text-red-600 font-semibold" : "text-slate-500"}`}>
            Faturar até {sol.data_desejada ? formatarDataSegura(sol.data_desejada) : "-"}
            {atrasada && <AlertTriangle size={13} className="inline ml-1 -mt-0.5" />}
          </p>
        </div>
        <div className="text-right">
          <p className="text-xs text-slate-500">{aprovou ? "Valor aprovado" : "Valor solicitado"} (com IPI)</p>
          <p className="text-2xl font-bold">{formatarMoeda(num(sol.valor_aprovado ?? sol.valor_solicitado))}</p>
          {aprovou && num(sol.valor_aprovado) !== num(sol.valor_solicitado) && (
            <p className="text-xs text-slate-500">solicitado {formatarMoeda(sol.valor_solicitado)}</p>
          )}
        </div>
      </div>
        {sol.status === "aguardando_previsao" && <AvisoPendentePrevisao sol={sol} logistica={ehAprovador} />}
        {sol.motivo_devolucao && ["devolvida", "aguardando_logistica"].includes(sol.status) && (
          <p className="text-sm bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2">
            <b>Devolvida por {sol.nome_devolveu}:</b> {sol.motivo_devolucao}
          </p>
        )}
        {estoqueDet && !estoqueDet.local && (
          <p className="text-sm bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2">
            <b>Não será possível conferir e aprovar:</b> a obra {sol.codigo_obra} não tem local de estoque próprio no ERP. Peça para criar o local
            (descrição começando por "{sol.codigo_obra} - ") e aguarde alguns minutos.
          </p>
        )}
        {estoqueDet?.local && faltasDet.length > 0 && (
          <div className="text-sm bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2">
            <p>
              <b>Não será possível conferir e aprovar:</b>{" "}
              {faltasDet.length === 1 ? "o item não tem" : "os itens abaixo não têm"} saldo em estoque no local {estoqueDet.local.cod_local}
              {estoqueDet.local.nome ? ` (${estoqueDet.local.nome})` : ""} para atender a quantidade solicitada.
            </p>
            <ul className="mt-1 list-disc pl-5">
              {faltasDet.map((f) => (
                <li key={f.codigo_material}>
                  {f.codigo_material}: solicitado {fmtQtd(f.aprovado)}, saldo {fmtQtd(f.saldo)}
                </li>
              ))}
            </ul>
            <p className="mt-1">Transfira o material para o local da obra no ERP. O saldo é atualizado a cada 5 minutos.</p>
          </div>
        )}
        {sol.status === "cancelada" && (
          <p className="text-sm bg-slate-100 border rounded-lg px-3 py-2 text-slate-600">
            <b>Cancelada:</b> {sol.motivo_cancelamento}
          </p>
        )}

        <div className="overflow-x-auto border rounded-lg">
          <table className="w-full text-[13px] min-w-[760px]">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left">Seq.</th>
                <th className="px-3 py-2 text-left">Item do pedido</th>
                <th className="px-3 py-2 text-right">Solicitado</th>
                <th className="px-3 py-2 text-right">Aprovado</th>
                <th className="px-3 py-2 text-right">Faturado</th>
              </tr>
            </thead>
            <tbody>
              {itens.map((i) => {
                const pctSol = num(i.quantidade_pedido) > 0 ? (num(i.quantidade_solicitada) / num(i.quantidade_pedido)) * 100 : 0;
                const diferente =
                  i.quantidade_aprovada !== null && Math.abs(num(i.quantidade_aprovada) - num(i.quantidade_solicitada)) > 0.00005;
                return (
                  <tr key={i.sequencia} className="border-t align-top">
                    <td className="px-3 py-2 text-slate-500">{i.sequencia}</td>
                    <td className="px-3 py-2">
                      <b>{i.codigo_material}</b>
                      <span className="block text-xs text-slate-500">
                        {i.descricao} · família {i.codigo_familia}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {num(i.quantidade_solicitada) > 0 ? (
                        <>
                          {fmtQtd(i.quantidade_solicitada)} {i.unidade} <span className="text-slate-500">({fmtPct(pctSol)})</span>
                          <span className="block text-xs text-slate-500">{formatarMoeda(i.valor_solicitado)}</span>
                          {estoqueDet?.local && i.codigo_material && (
                            <span className={`block text-xs ${faltaDet.has(i.codigo_material) ? "text-red-700 font-semibold" : "text-emerald-700"}`}>
                              saldo no local {estoqueDet.local.cod_local}: {fmtQtd(estoqueDet.saldos[i.codigo_material] || 0)}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-slate-500 text-xs">incluído pela logística</span>
                      )}
                    </td>
                    <td className={`px-3 py-2 text-right whitespace-nowrap ${diferente ? "text-amber-700 font-semibold" : ""}`}>
                      {i.quantidade_aprovada === null ? (
                        <span className="text-slate-500">-</span>
                      ) : (
                        <>
                          {fmtQtd(i.quantidade_aprovada)} {i.unidade}
                          <span className="block text-xs">
                            {formatarMoeda(num(i.valor_aprovado))}
                            {i.volumes !== null && num(i.quantidade_aprovada) > 0 && ` · ${i.volumes} vol.`}
                          </span>
                        </>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {i.numero_nf ? (
                        <span className="text-emerald-700">
                          NF {i.numero_nf}
                          <span className="block text-xs">
                            {fmtQtd(i.quantidade_faturada)} · {formatarMoeda(num(i.valor_faturado))}
                          </span>
                        </span>
                      ) : (
                        <span className="text-slate-500">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
          {sol.observacao && (
            <Bloco titulo="Observação do solicitante">
              <p className="whitespace-pre-wrap">{sol.observacao}</p>
            </Bloco>
          )}
          {(aprovou || sol.status === "aguardando_previsao") && (
            <Bloco
              titulo={`Logística · ${sol.nome_aprovador} · ${fmtDataHora(sol.status === "aguardando_previsao" ? sol.pendencia_previsao?.desde ?? null : sol.aprovado_em)}`}
              icone={<Truck size={14} />}>
              {sol.tipo === "produto" ? (
                <p>
                  <b>{sol.transportadora}</b>
                  <br />
                  Peso bruto {fmtQtd(sol.peso_bruto)} kg · líquido {fmtQtd(sol.peso_liquido)} kg · {sol.volumes} volume(s)
                  {sol.especie_volumes ? ` (${sol.especie_volumes})` : ""}
                </p>
              ) : (
                <p className="text-slate-500">Serviço: sem transporte.</p>
              )}
              {sol.id_frete && (
                <p className="mt-1">
                  <a href={`/fretes/${sol.id_frete}`} className="text-[#2A6377] font-semibold hover:underline">
                    Ver o frete desta entrega
                  </a>
                </p>
              )}
              {sol.observacao_logistica && <p className="mt-1 whitespace-pre-wrap text-slate-600">{sol.observacao_logistica}</p>}
            </Bloco>
          )}
          {romaneios.length > 0 && (
            <Bloco titulo="Romaneio no ERP" icone={<Package size={14} />}>
              {romaneios.map((r) => (
                <p
                  key={r.id}
                  className={
                    r.situacao === "erro"
                      ? "text-red-700"
                      : ["cancelado", "descartado"].includes(r.situacao)
                        ? "text-slate-500"
                        : r.situacao === "pendente" || r.situacao === "cancelar"
                          ? "text-amber-700"
                          : "text-emerald-700"
                  }
                >
                  <b>{r.numero_romaneio ? `Romaneio ${r.numero_romaneio}` : "Romaneio"}</b> · {textoRomaneio[r.situacao]}
                  {r.situacao !== "descartado" && <span className="text-slate-500"> · usuário ERP {r.login_erp}</span>}
                  {r.erro && <span className="block text-xs">{r.erro}</span>}
                </p>
              ))}
            </Bloco>
          )}
          {nfs.length > 0 && (
            <Bloco titulo="Notas fiscais" icone={<Receipt size={14} />}>
              {nfs.map((n) => (
                <p key={n.id} className={n.divergente ? "text-amber-700" : "text-emerald-700"}>
                  <b>NF {n.numero_nf}</b> (série {n.serie_nf}) · {formatarDataSegura(n.data_emissao)} · {formatarMoeda(n.valor)}
                  {n.divergente && (
                    <span className="block text-xs">Diferente do aprovado: {(n.detalhe?.divergencias || []).join("; ")}</span>
                  )}
                </p>
              ))}
            </Bloco>
          )}
          {sol.anexos?.length > 0 && (
            <Bloco titulo="Anexos" icone={<Paperclip size={14} />}>
              <div className="flex flex-wrap gap-2">
                {sol.anexos.map((a) => (
                  <button key={a.caminho} onClick={() => abrirAnexo(a.caminho)} className="text-xs px-2 py-1 rounded border bg-slate-50 text-[#2A6377] font-semibold">
                    {a.nome}
                  </button>
                ))}
              </div>
            </Bloco>
          )}
        </div>

        <Bloco titulo="Histórico" icone={<Clock size={14} />}>
          <ol className="space-y-1">
            {eventos.map((e) => (
              <li key={e.id} className="text-[13px]">
                <span className="text-slate-500">{fmtDataHora(e.em)}</span> · <b>{e.nome_usuario}</b> · {EVENTO[e.evento] || e.evento}
                {e.detalhe ? <span className="text-slate-500"> — {e.detalhe}</span> : null}
              </li>
            ))}
          </ol>
        </Bloco>
      </div>
    </Modal>
  );
}

// SF conferida e parada por falta de previsao de frete: diz com quem esta, quem foi avisado e o que acontece depois
function AvisoPendentePrevisao({ sol, logistica }: { sol: SolicitacaoFaturamento; logistica: boolean }) {
  const p = sol.pendencia_previsao;
  return (
    <div className="text-sm bg-orange-50 border border-orange-300 text-orange-900 rounded-lg px-3 py-2 space-y-1">
      <p className="font-bold">
        {logistica ? "A parte da logística está concluída. " : ""}Pendente com o gestor da obra: falta previsão de frete.
      </p>
      {p && (
        <>
          <p>
            Frete {p.frete} de <b>{formatarMoeda(p.valor)}</b> · disponível na {p.familia}: {formatarMoeda(p.disponivel)} · falta{" "}
            <b>{formatarMoeda(Math.max(num(p.valor) - num(p.disponivel), 0))}</b>
          </p>
          <p>
            {p.avisados.length ? (
              <>
                <b>Aviso enviado</b>
                {p.avisado_em ? ` em ${fmtDataHora(p.avisado_em)}` : ""} para {p.avisados.join(", ")}.
              </>
            ) : (
              <b>A obra não tem gestor ativo no app: ninguém foi avisado. Peça ao administrador para definir o responsável.</b>
            )}
          </p>
        </>
      )}
      <p>Quando a previsão entrar no ERP, a solicitação segue sozinha para o fiscal em alguns minutos. Não é preciso aprovar de novo.</p>
    </div>
  );
}

const Bloco = ({ titulo, icone, children }: { titulo: string; icone?: React.ReactNode; children: React.ReactNode }) => (
  <div className="border rounded-lg p-3">
    <p className="text-xs font-bold uppercase text-slate-500 mb-1 flex items-center gap-1">
      {icone} {titulo}
    </p>
    <div className="text-sm text-slate-700">{children}</div>
  </div>
);

// romaneio ativo da solicitacao (o gerado no ERP; pendente = robo ainda vai gerar)
const SELECT_LISTA = "*, romaneios:solicitacoes_faturamento_romaneios(numero_romaneio, situacao, erro, created_at)";
function RomaneioResumo({ romaneios, grande = false }: { romaneios?: Pick<RomaneioSolicitacao, "numero_romaneio" | "situacao" | "erro">[]; grande?: boolean }) {
  const ativo = (romaneios || []).find((r) => ["criado", "faturado", "pendente", "erro"].includes(r.situacao));
  if (!ativo) return grande ? null : <span className="text-slate-500">-</span>;
  const tam = grande ? "text-xs px-2 py-0.5" : "text-[11px] px-2 py-0.5";
  if (ativo.situacao === "pendente")
    return <span className={`${tam} font-bold rounded-full border bg-amber-50 text-amber-700 border-amber-200 whitespace-nowrap`}>Romaneio: gerando…</span>;
  if (ativo.situacao === "erro")
    return (
      <span title={ativo.erro || ""} className={`${tam} font-bold rounded-full border bg-red-50 text-red-700 border-red-200 whitespace-nowrap`}>
        Romaneio: erro
      </span>
    );
  return (
    <span className={`${tam} font-bold rounded-full border bg-emerald-50 text-emerald-700 border-emerald-200 whitespace-nowrap`}>
      Romaneio {ativo.numero_romaneio}
    </span>
  );
}

// ------------------------------------------------------------------------------------------------
// Lista (usada na aba Faturamento da obra e na tela geral)
// ------------------------------------------------------------------------------------------------
function TabelaSolicitacoes({
  lista,
  mostrarObra,
  onAbrir,
}: {
  lista: SolicitacaoFaturamento[];
  mostrarObra: boolean;
  onAbrir: (id: string) => void;
}) {
  const hoje = new Date().toISOString().slice(0, 10);
  return (
    <>
    {/* celular: cartoes */}
    <ul className="md:hidden divide-y">
      {lista.map((s) => {
        const atrasada = ["aguardando_logistica", "aguardando_previsao", "aguardando_fiscal"].includes(s.status) && s.data_desejada && s.data_desejada < hoje;
        return (
          <li key={s.id}>
            <button type="button" onClick={() => onAbrir(s.id)} className="w-full text-left px-3 py-3 hover:bg-slate-50 active:bg-slate-100">
              <div className="flex items-start justify-between gap-2">
                <p className="font-bold text-[#2A6377]">
                  SF {s.numero}
                  {mostrarObra && <span className="text-slate-700 font-semibold"> · obra {s.codigo_obra}</span>}
                  <span className="text-slate-500 font-normal"> · {tipoTexto(s.tipo)}</span>
                </p>
                <span className="font-bold tabular-nums whitespace-nowrap">{formatarMoeda(num(s.valor_aprovado ?? s.valor_solicitado))}</span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {s.nome_solicitante} ·{" "}
                <span className={atrasada ? "text-red-600 font-semibold" : ""}>
                  faturar até {s.data_desejada ? formatarDataSegura(s.data_desejada) : "-"}
                </span>
              </p>
              <div className="flex flex-wrap items-center gap-2 mt-2">
                <BadgeStatusFaturamento status={s.status} />
                <RomaneioResumo romaneios={s.romaneios} grande />
                <SeloDiasParados desde={desdeEtapaSf(s)} aberto={SF_ABERTA.includes(s.status)} />
                <span className="ml-auto text-xs font-semibold text-[#2A6377] flex items-center">
                  Abrir <ChevronRight size={14} aria-hidden="true" />
                </span>
              </div>
            </button>
          </li>
        );
      })}
    </ul>
    {/* computador: tabela */}
    <div className="hidden md:block overflow-x-auto">
      <table className="w-full text-[13px] min-w-[720px]">
        <thead className="bg-slate-50 text-slate-600">
          <tr>
            <th className="px-3 py-2 text-left">SF</th>
            {mostrarObra && <th className="px-3 py-2 text-left">Obra</th>}
            <th className="px-3 py-2 text-left">Tipo</th>
            <th className="px-3 py-2 text-left">Solicitante</th>
            <th className="px-3 py-2 text-center">Faturar até</th>
            <th className="px-3 py-2 text-right">Valor</th>
            <th className="px-3 py-2 text-center">Romaneio</th>
            <th className="px-3 py-2 text-center">Situação</th>
            <th className="px-3 py-2 text-center">Na etapa</th>
          </tr>
        </thead>
        <tbody>
          {lista.map((s) => {
            const atrasada = ["aguardando_logistica", "aguardando_previsao", "aguardando_fiscal"].includes(s.status) && s.data_desejada && s.data_desejada < hoje;
            return (
              <tr key={s.id} {...linhaClicavel(() => onAbrir(s.id))} className="border-t hover:bg-slate-50 cursor-pointer">
                <td className="px-3 py-2 font-bold text-[#2A6377]">SF {s.numero}</td>
                {mostrarObra && <td className="px-3 py-2">{s.codigo_obra}</td>}
                <td className="px-3 py-2">{tipoTexto(s.tipo)}</td>
                <td className="px-3 py-2 text-slate-600">{s.nome_solicitante}</td>
                <td className={`px-3 py-2 text-center whitespace-nowrap ${atrasada ? "text-red-600 font-semibold" : ""}`}>
                  {s.data_desejada ? formatarDataSegura(s.data_desejada) : "-"}
                  {atrasada && <AlertTriangle size={12} className="inline ml-1 -mt-0.5" />}
                </td>
                <td className="px-3 py-2 text-right font-semibold whitespace-nowrap">{formatarMoeda(num(s.valor_aprovado ?? s.valor_solicitado))}</td>
                <td className="px-3 py-2 text-center whitespace-nowrap">
                  <RomaneioResumo romaneios={s.romaneios} />
                </td>
                <td className="px-3 py-2 text-center">
                  <BadgeStatusFaturamento status={s.status} />
                </td>
                <td className="px-3 py-2 text-center">
                  <SeloDiasParados desde={desdeEtapaSf(s)} aberto={SF_ABERTA.includes(s.status)} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    </>
  );
}

// Bloco no topo da aba Faturamento da obra: botoes de solicitar + historico da obra
export function SolicitacoesFaturamentoObra({
  idObra,
  codigoObra,
  usuario,
  podeSolicitar,
  somenteConsulta = false,
}: {
  idObra: string;
  codigoObra: string;
  usuario: Usuario | null;
  podeSolicitar: boolean;
  somenteConsulta?: boolean;
}) {
  const [lista, setLista] = useState<SolicitacaoFaturamento[] | null>(null);
  const [novo, setNovo] = useState<"produto" | "servico" | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);
  const [verTodas, setVerTodas] = useState(false);
  const [erroCarga, setErroCarga] = useState("");

  const carregar = () =>
    supabase
      .from("solicitacoes_faturamento")
      .select(SELECT_LISTA)
      .eq("id_obra", idObra)
      .order("created_at", { ascending: false })
      .then(({ data, error }) => {
        if (error) return setErroCarga(mensagemErro(error));
        setErroCarga("");
        setLista((data as SolicitacaoFaturamento[]) || []);
      });
  useEffect(() => {
    carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idObra]);

  const ativas = (lista || []).filter((s) => !["faturada", "cancelada"].includes(s.status));
  const mostradas = verTodas ? lista || [] : ativas;

  return (
    <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
      <div className="p-4 border-b flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-lg flex items-center gap-2">
            <Receipt size={18} className="text-[#2A6377]" /> Solicitações de faturamento
          </h3>
          <p className="text-xs text-slate-500">Pedido do gestor → conferência da logística → emissão da NF pelo fiscal → NF ligada automaticamente.</p>
        </div>
        {podeSolicitar && (
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setNovo("produto")} className="px-3 py-2 rounded-lg bg-[#2A6377] text-white text-sm font-bold flex items-center gap-1.5">
              <Plus size={15} /> Faturar produto
            </button>
            <button onClick={() => setNovo("servico")} className="px-3 py-2 rounded-lg border border-[#2A6377] text-[#2A6377] text-sm font-bold flex items-center gap-1.5">
              <Plus size={15} /> Faturar serviço
            </button>
          </div>
        )}
      </div>
      {erroCarga && lista !== null && (
        <ErroCarga compacto mensagem="Não foi possível atualizar a lista (mostrando a última carregada)." detalhe={erroCarga} onTentar={carregar} />
      )}
      {lista === null && erroCarga ? (
        <ErroCarga mensagem="Não foi possível carregar as solicitações de faturamento." detalhe={erroCarga} onTentar={carregar} />
      ) : lista === null ? (
        <p className="p-4 text-sm text-slate-500">Carregando…</p>
      ) : mostradas.length === 0 ? (
        <p className="p-4 text-sm text-slate-500">
          {lista.length === 0 ? "Nenhuma solicitação de faturamento nesta obra." : "Nenhuma solicitação em andamento."}
        </p>
      ) : (
        <TabelaSolicitacoes lista={mostradas} mostrarObra={false} onAbrir={setAberto} />
      )}
      {lista && lista.length > ativas.length && (
        <button onClick={() => setVerTodas((v) => !v)} className="w-full text-xs font-bold text-[#2A6377] py-2 border-t hover:bg-slate-50">
          {verTodas ? "Mostrar só as em andamento" : `Ver histórico completo (${lista.length})`}
        </button>
      )}

      {novo && (
        <ModalSolicitarFaturamento
          idObra={idObra}
          codigoObra={codigoObra}
          tipo={novo}
          onFechar={() => setNovo(null)}
          onSalvo={(id) => {
            setNovo(null);
            carregar();
            setAberto(id);
          }}
        />
      )}
      {aberto && (
        <DetalheSolicitacaoFaturamento
          id={aberto}
          usuario={usuario}
          podeSolicitar={podeSolicitar}
          somenteConsulta={somenteConsulta}
          onFechar={() => setAberto(null)}
          onAlterada={carregar}
        />
      )}
    </div>
  );
}

// Tela geral (menu "Faturamento"): fila da logistica e do fiscal + historico de todas as obras
const FILTROS: [string, string, StatusSolicitacaoFaturamento[] | null][] = [
  ["andamento", "Em andamento", ["aguardando_logistica", "aguardando_previsao", "aguardando_fiscal", "devolvida", "faturada_parcial"]],
  ["logistica", "Aguardando logística", ["aguardando_logistica"]],
  ["previsao", "Pendentes de previsão", ["aguardando_previsao"]],
  ["fiscal", "Aguardando fiscal", ["aguardando_fiscal"]],
  ["faturadas", "Faturadas", ["faturada", "faturada_parcial"]],
  ["todas", "Todas", null],
];

export function TelaFaturamento({
  usuario,
  idAberto,
  onAbrir,
  podeGerenciar = false,
}: {
  usuario: Usuario | null;
  idAberto: string | null;
  onAbrir: (id: string | null) => void;
  podeGerenciar?: boolean; // admin/coordenador: edita e cancela como o gestor
}) {
  const padrao = usuario?.perfil === "fiscal" ? "fiscal" : usuario?.aprova_faturamento ? "logistica" : "andamento";
  const [filtro, setFiltro] = useFiltroSalvo<string>("faturamento.filtro", padrao, (v) => FILTROS.some((f) => f[0] === v));
  const [obra, setObra] = useFiltroSalvo<string>("faturamento.obra", "todas", (v) => typeof v === "string" && v.length <= 40);
  const [lista, setLista] = useState<SolicitacaoFaturamento[] | null>(null);
  const [erroCarga, setErroCarga] = useState("");

  const carregar = () =>
    supabase
      .from("solicitacoes_faturamento")
      .select(SELECT_LISTA)
      .neq("status", "rascunho")
      .order("created_at", { ascending: false })
      .limit(500)
      .then(({ data, error }) => {
        if (error) return setErroCarga(mensagemErro(error));
        setErroCarga("");
        setLista((data as SolicitacaoFaturamento[]) || []);
      });
  useEffect(() => {
    carregar();
  }, []);

  const statusFiltro = FILTROS.find((f) => f[0] === filtro)?.[2];
  const obras = [...new Set((lista || []).map((s) => s.codigo_obra))].sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true }));
  const filtradas = (lista || []).filter(
    (s) => (!statusFiltro || statusFiltro.includes(s.status)) && (obra === "todas" || !obras.includes(obra) || s.codigo_obra === obra),
  );
  const conta = (st: StatusSolicitacaoFaturamento[]) => (lista || []).filter((s) => st.includes(s.status)).length;
  // obra lembrada que saiu da lista (sem solicitacoes): mostra todas
  const obraValida = obra === "todas" || obras.includes(obra) || lista === null;

  const exportar = () =>
    exportarCsv(
      "faturamento",
      ["SF", "Obra", "Tipo", "Situação", "Dias úteis na etapa", "Solicitante", "Enviada em", "Faturar até", "Valor solicitado", "Valor aprovado",
        "Aprovada por", "Aprovada em", "Transportadora", "Volumes", "Peso bruto (kg)", "Romaneio", "Faturada em", "Devolvida por", "Motivo da devolução", "Observação"],
      filtradas.map((s) => {
        const rom = (s.romaneios || []).find((r) => ["criado", "faturado", "pendente", "erro"].includes(r.situacao));
        return [
          s.numero, s.codigo_obra, tipoTexto(s.tipo), STATUS[s.status]?.rotulo || s.status,
          SF_ABERTA.includes(s.status) ? diasUteisDesde(desdeEtapaSf(s)) ?? "" : "", s.nome_solicitante || "", fmtDataHora(s.enviado_em),
          s.data_desejada ? formatarDataSegura(s.data_desejada) : "", numCsv(s.valor_solicitado), numCsv(s.valor_aprovado), s.nome_aprovador || "",
          fmtDataHora(s.aprovado_em), s.transportadora || "", s.volumes ?? "", numCsv(s.peso_bruto),
          rom ? (rom.numero_romaneio ? String(rom.numero_romaneio) : textoRomaneio[rom.situacao]) : "", fmtDataHora(s.faturado_em), s.nome_devolveu || "",
          s.motivo_devolucao || "", s.observacao || "",
        ];
      }),
    );

  return (
    <div className="animate-in fade-in space-y-4 max-w-full">
      <div>
        <h2 className="text-2xl md:text-3xl font-bold text-slate-800">Faturamento</h2>
        <p className="text-sm text-slate-500 mt-1">
          Solicitações de faturamento das obras: conferência da logística, emissão da NF pelo fiscal e histórico. Para pedir um novo faturamento, abra
          a obra na aba Faturamento.
        </p>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {(
          [
            ["Aguardando logística", conta(["aguardando_logistica"]), "text-amber-700", "logistica"],
            ["Pendentes de previsão", conta(["aguardando_previsao"]), "text-orange-700", "previsao"],
            ["Aguardando fiscal", conta(["aguardando_fiscal"]), "text-blue-700", "fiscal"],
            ["Devolvidas", conta(["devolvida"]), "text-red-600", "andamento"],
            ["Faturadas em parte", conta(["faturada_parcial"]), "text-emerald-700", "faturadas"],
          ] as [string, number, string, string][]
        ).map(([rot, n, cor, f]) => (
          <button key={rot} onClick={() => setFiltro(f)} className="bg-white p-4 rounded-xl shadow-sm border text-left hover:bg-slate-50">
            <p className="text-xs text-slate-500 font-bold uppercase">{rot}</p>
            <p className={`text-2xl font-bold mt-1 ${cor}`}>{n}</p>
          </button>
        ))}
      </div>
      <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
        <div className="p-3 border-b flex flex-wrap items-center gap-2 text-sm">
          <div className="inline-flex rounded-lg border overflow-hidden flex-wrap">
            {FILTROS.map(([v, rot]) => (
              <button
                key={v}
                onClick={() => setFiltro(v)}
                className={`px-3 py-1.5 font-semibold ${filtro === v ? "bg-[#2A6377] text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
              >
                {rot}
              </button>
            ))}
          </div>
          <select
            value={obraValida ? obra : "todas"}
            onChange={(e) => setObra(e.target.value)}
            aria-label="Filtrar por obra"
            className="border rounded-lg px-2 py-1.5 bg-white"
          >
            <option value="todas">Todas as obras</option>
            {obras.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
          <div className="md:ml-auto">
            <BotaoExportar onClick={exportar} disabled={!filtradas.length} />
          </div>
        </div>
        {erroCarga && lista !== null && (
          <ErroCarga compacto mensagem="Não foi possível atualizar a lista (mostrando a última carregada)." detalhe={erroCarga} onTentar={carregar} />
        )}
        {lista === null && erroCarga ? (
          <ErroCarga mensagem="Não foi possível carregar as solicitações de faturamento." detalhe={erroCarga} onTentar={carregar} />
        ) : lista === null ? (
          <p className="p-4 text-sm text-slate-500">Carregando…</p>
        ) : filtradas.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">Nenhuma solicitação com esse filtro.</p>
        ) : (
          <TabelaSolicitacoes lista={filtradas} mostrarObra onAbrir={(id) => onAbrir(id)} />
        )}
      </div>
      {idAberto && (
        <DetalheSolicitacaoFaturamento id={idAberto} usuario={usuario} podeSolicitar={podeGerenciar} onFechar={() => onAbrir(null)} onAlterada={carregar} />
      )}
    </div>
  );
}
