// Kaltinho, o assistente do ERP: balão de chat no canto da tela (p51, pedido do Carlos em 21/12/2026).
// O app só grava a pergunta (status 'pendente'). O agente no servidor 192.168.1.252 recebe o aviso na hora,
// consulta o ERP com a API do Claude e grava a resposta aos pedaços; aqui ela aparece pelo realtime.
// Só aparece para quem está em assistente_usuarios (rpc assistente_liberado).
// Solicitações (p52, 22/12/2026): o agente só propõe (assistente_acoes); o cartão mostra o que será gravado e a
// gravação acontece no clique em Confirmar, com o login do usuário (rpc assistente_confirmar_acao).
import { Check, Download, FileText, Loader2, LogOut, MessageSquarePlus, Mic, Paperclip, Send, Square, X, History, AlertTriangle } from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { baixarArquivoKaltinho } from "./arquivoKaltinho";
import { useDitado } from "./ditado";
import { mensagemErro } from "./erros";
import Kaltinho from "./Kaltinho";
import { poseKaltinho } from "./kaltinhoPose";
import { supabase } from "./supabase";

type Mensagem = {
  id: number;
  conversa_id: string;
  papel: "usuario" | "assistente";
  conteudo: string;
  status: string;
  etapa: string | null;
  criada_em: string;
  // pergunta: arquivos que o usuário mandou; resposta: planilhas geradas pelo Kaltinho (arquivo_id, p57)
  anexos?: { nome: string; arquivo_id?: string }[] | null;
};

export type AcaoAssistente = {
  id: string;
  mensagem_id: number;
  tipo: "tarefa" | "diario" | "previsao" | "pedido_compra" | "sma";
  titulo: string;
  resumo: { rotulo: string; valor: string }[];
  dados: Record<string, unknown>;
  status: "aguardando" | "confirmada" | "cancelada" | "substituida" | "erro";
  erro: string | null;
  registro_id: string | null;
  expira_em: string;
};

function BotaoArquivo({ nome, arquivoId }: { nome: string; arquivoId: string }) {
  const [baixando, setBaixando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const baixar = async () => {
    setBaixando(true);
    setErro(null);
    try {
      await baixarArquivoKaltinho(arquivoId);
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setBaixando(false);
    }
  };
  return (
    <div className="mt-1.5 max-w-[92%]">
      <button
        type="button"
        onClick={baixar}
        disabled={baixando}
        className="flex max-w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-50 disabled:opacity-60"
        title="Baixar a planilha"
      >
        {baixando ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <Download className="h-4 w-4 shrink-0" style={{ color: "#2A6377" }} />}
        <span className="truncate">{nome}</span>
      </button>
      {erro && <p className="mt-1 text-xs text-red-600">{erro}</p>}
    </div>
  );
}

type Conversa = { id: string; titulo: string | null; atualizada_em: string };

const COR = "#2A6377";
const BUCKET = "assistente-anexos";
const MAX_ANEXOS = 3;
const TIPOS_ANEXO = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const COLUNAS = "id, conversa_id, papel, conteudo, status, etapa, criada_em, anexos";

// Motivo da recusa, ou null se o arquivo serve (limites iguais aos do agente, mcp-prosyst/anexos.py).
function problemaAnexo(f: File): string | null {
  if (!TIPOS_ANEXO.includes(f.type)) return `${f.name}: só PDF, JPG, PNG ou WEBP.`;
  if (f.type === "application/pdf" && f.size > 10 * 1024 * 1024) return `${f.name}: o PDF pode ter até 10 MB.`;
  if (f.type !== "application/pdf" && f.size > 3_700_000) return `${f.name}: a foto pode ter até 3,5 MB.`;
  return null;
}

const SUGESTOES = [
  "Quais previsões estão em aberto na obra 2115?",
  "Qual o saldo da família 2115.470?",
  "O que aconteceu com a previsão 2475?",
];

// ---------------------------------------------------------------- markdown simples (sem HTML)

function inline(texto: string): ReactNode[] {
  return texto.split(/(\*\*[^*]+\*\*)/g).map((p, i) =>
    p.startsWith("**") && p.endsWith("**") && p.length > 4 ? <strong key={i}>{p.slice(2, -2)}</strong> : <Fragment key={i}>{p}</Fragment>,
  );
}

function Markdown({ texto }: { texto: string }) {
  const linhas = texto.replace(/\r/g, "").split("\n");
  const blocos: ReactNode[] = [];
  let i = 0;
  while (i < linhas.length) {
    const l = linhas[i];
    if (l.trim().startsWith("|")) {
      const tab: string[][] = [];
      while (i < linhas.length && linhas[i].trim().startsWith("|")) {
        const cel = linhas[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        if (!cel.every((c) => /^:?-{2,}:?$/.test(c))) tab.push(cel);
        i++;
      }
      const [cab, ...corpo] = tab;
      blocos.push(
        <div key={blocos.length} className="overflow-x-auto my-2">
          <table className="text-xs border-collapse min-w-full">
            <thead>
              <tr>{cab?.map((c, k) => <th key={k} className="text-left font-semibold px-2 py-1 border-b border-slate-300 whitespace-nowrap">{inline(c)}</th>)}</tr>
            </thead>
            <tbody>
              {corpo.map((r, j) => (
                <tr key={j} className="even:bg-slate-50">{r.map((c, k) => <td key={k} className="px-2 py-1 border-b border-slate-100 whitespace-nowrap">{inline(c)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
      const numerada = /^\s*\d+\./.test(l);
      const itens: string[] = [];
      while (i < linhas.length && /^\s*([-*]|\d+\.)\s+/.test(linhas[i])) {
        itens.push(linhas[i].replace(/^\s*([-*]|\d+\.)\s+/, ""));
        i++;
      }
      const Lista = numerada ? "ol" : "ul";
      blocos.push(
        <Lista key={blocos.length} className={`${numerada ? "list-decimal" : "list-disc"} pl-5 my-1 space-y-0.5`}>
          {itens.map((t, k) => <li key={k}>{inline(t)}</li>)}
        </Lista>,
      );
      continue;
    }
    if (/^#{1,4}\s/.test(l)) {
      blocos.push(<p key={blocos.length} className="font-semibold mt-2">{inline(l.replace(/^#+\s/, ""))}</p>);
    } else if (l.trim()) {
      blocos.push(<p key={blocos.length} className="my-1">{inline(l)}</p>);
    }
    i++;
  }
  return <div className="text-sm leading-relaxed break-words">{blocos}</div>;
}

// ---------------------------------------------------------------- cartão da solicitação

const FEITO: Record<AcaoAssistente["tipo"], string> = {
  tarefa: "Tarefa criada.",
  diario: "Registrado no diário.",
  previsao: "Solicitação enviada. O robô simula no ERP e ela segue para aprovação.",
  pedido_compra: "Enviado. O robô gera o pedido no ERP em até 5 minutos; acompanhe em Pedidos de compra (cotações aprovadas).",
  sma: "SMA incluída. Os itens com verba seguem para o ERP; os pendentes seguem sozinhos quando a família tiver verba (veja na Lista de Materiais da obra).",
};

function CartaoAcao({ acao, agora, ocupado, onDecidir }: { acao: AcaoAssistente; agora: number; ocupado: boolean; onDecidir: (a: AcaoAssistente, confirmar: boolean) => void }) {
  const vencida = acao.status === "aguardando" && new Date(acao.expira_em).getTime() < agora;
  return (
    <div className="mt-2 max-w-[92%] rounded-xl border border-slate-300 bg-white overflow-hidden">
      <p className="px-3 py-2 text-sm font-semibold text-slate-800 border-b border-slate-200 bg-slate-50">{acao.titulo}</p>
      <dl className="px-3 py-2 space-y-1.5 text-sm">
        {acao.resumo.map((r, i) => (
          <div key={i}>
            <dt className="text-xs text-slate-500">{r.rotulo}</dt>
            <dd className="text-slate-800 whitespace-pre-wrap break-words">{r.valor}</dd>
          </div>
        ))}
      </dl>
      <div className="px-3 py-2 border-t border-slate-200 text-sm">
        {acao.status === "aguardando" && !vencida && (
          <div className="flex gap-2">
            <button
              onClick={() => onDecidir(acao, true)}
              disabled={ocupado}
              className="flex-1 min-h-10 rounded-lg text-white font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
              style={{ background: COR }}
            >
              {ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Confirmar
            </button>
            <button
              onClick={() => onDecidir(acao, false)}
              disabled={ocupado}
              className="min-h-10 px-4 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancelar
            </button>
          </div>
        )}
        {vencida && <p className="text-slate-500">Venceu sem confirmação. Peça de novo ao assistente.</p>}
        {acao.status === "confirmada" && (
          <p className="flex items-start gap-1.5 text-emerald-700"><Check className="h-4 w-4 mt-0.5 shrink-0" /> {FEITO[acao.tipo]}</p>
        )}
        {acao.status === "cancelada" && <p className="text-slate-500">Cancelada. Nada foi gravado.</p>}
        {acao.status === "substituida" && <p className="text-slate-500">Trocada por uma solicitação mais nova.</p>}
        {acao.status === "erro" && <p className="text-red-600">Não foi gravada: {acao.erro}</p>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- componente

export default function AssistenteErp({
  usuarioId,
  onConfirmada,
  janela = false,
  onSair,
}: {
  usuarioId: string | undefined;
  onConfirmada?: (acao: AcaoAssistente) => void;
  // Janela própria (/kaltinho, usada pelo Kaltinho do computador): o chat ocupa a tela toda e não fecha.
  janela?: boolean;
  onSair?: () => void;
}) {
  const [liberado, setLiberado] = useState<boolean | null>(null); // null = ainda conferindo
  const [aberto, setAberto] = useState(janela);
  const [verHistorico, setVerHistorico] = useState(false);
  const [conversas, setConversas] = useState<Conversa[]>([]);
  const [conversaId, setConversaId] = useState<string | null>(null);
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [acoes, setAcoes] = useState<AcaoAssistente[]>([]);
  const [decidindo, setDecidindo] = useState<string | null>(null);
  const [texto, setTexto] = useState("");
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [aceitaAnexo, setAceitaAnexo] = useState(false); // só depois da p53
  const seletor = useRef<HTMLInputElement>(null);
  const [arrastando, setArrastando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const [agora, setAgora] = useState(Date.now());
  const fim = useRef<HTMLDivElement>(null);
  const { disponivel: temDitado, ouvindo, iniciar: ouvir, parar: pararDeOuvir, cancelar: cancelarDitado } = useDitado({
    onTexto: (t) => setTexto(t.slice(0, 4000)),
    onErro: setErro,
  });
  useEffect(() => cancelarDitado, [aberto, conversaId, cancelarDitado]);

  useEffect(() => {
    if (!usuarioId) return;
    supabase.rpc("assistente_liberado").then(({ data, error }) => setLiberado(!error && data === true));
    supabase.from("assistente_mensagens").select("anexos").limit(1).then(({ error }) => setAceitaAnexo(!error));
  }, [usuarioId]);

  const carregarConversas = useCallback(async () => {
    const { data } = await supabase
      .from("assistente_conversas")
      .select("id, titulo, atualizada_em")
      .order("atualizada_em", { ascending: false })
      .limit(30);
    setConversas(data ?? []);
  }, []);

  useEffect(() => {
    if (aberto && liberado) carregarConversas();
  }, [aberto, liberado, carregarConversas]);

  // Mensagens da conversa aberta.
  const conversaRef = useRef<string | null>(null);
  conversaRef.current = conversaId;
  const recarregar = useCallback(async () => {
    const id = conversaRef.current;
    if (!id) return;
    const { data } = await supabase
      .from("assistente_mensagens")
      .select(aceitaAnexo ? COLUNAS : COLUNAS.replace(", anexos", ""))
      .eq("conversa_id", id)
      .order("id");
    if (conversaRef.current === id && data) setMensagens(data as unknown as Mensagem[]);
  }, [aceitaAnexo]);

  useEffect(() => {
    if (!conversaId) setMensagens([]);
    else recarregar();
  }, [conversaId, recarregar]);

  // Cartões: o agente grava as propostas antes de concluir a resposta, então basta buscar quando uma termina.
  const respostasProntas = mensagens.filter((m) => m.papel === "assistente" && m.status === "concluida").length;
  useEffect(() => {
    setAcoes([]);
  }, [conversaId]);
  useEffect(() => {
    if (!conversaId || !respostasProntas) return;
    supabase
      .from("assistente_acoes")
      .select("id, mensagem_id, tipo, titulo, resumo, dados, status, erro, registro_id, expira_em")
      .eq("conversa_id", conversaId)
      .order("criada_em")
      .then(({ data }) => {
        if (conversaRef.current === conversaId && data) {
          setAgora(Date.now());
          setAcoes(data as AcaoAssistente[]);
        }
      });
  }, [conversaId, respostasProntas]);

  const decidir = async (acao: AcaoAssistente, confirmar: boolean) => {
    if (decidindo) return;
    setDecidindo(acao.id);
    setErro("");
    try {
      const { data, error } = await supabase.rpc(confirmar ? "assistente_confirmar_acao" : "assistente_cancelar_acao", { p_id: acao.id });
      if (error) throw error;
      const nova = data as AcaoAssistente;
      setAcoes((atual) => atual.map((x) => (x.id === nova.id ? { ...x, ...nova } : x)));
      if (confirmar && nova.status === "confirmada") onConfirmada?.(nova);
    } catch (e) {
      setErro(mensagemErro(e, confirmar ? "Não foi possível confirmar." : "Não foi possível cancelar."));
    } finally {
      setDecidindo(null);
    }
  };

  // Realtime: um canal por usuário, aberto junto com o balão (antes da primeira pergunta, para não perder o
  // começo da resposta). Insert e update: o texto vem aos pedaços. Ao conectar, recarrega para cobrir o intervalo.
  useEffect(() => {
    if (!aberto || !liberado || !usuarioId) return;
    const canal = supabase
      .channel(`assistente-${usuarioId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "assistente_mensagens", filter: `usuario_id=eq.${usuarioId}` },
        (payload) => {
          const m = payload.new as Mensagem;
          if (!m?.id || m.conversa_id !== conversaRef.current) return;
          ultimoEvento.current = Date.now();
          setMensagens((atual) => {
            const i = atual.findIndex((x) => x.id === m.id);
            if (i < 0) return [...atual, m].sort((a, b) => a.id - b.id);
            const copia = [...atual];
            copia[i] = { ...copia[i], ...m };
            return copia;
          });
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") recarregar();
      });
    return () => {
      supabase.removeChannel(canal);
    };
  }, [aberto, liberado, usuarioId, recarregar]);
  const ultimoEvento = useRef(0);

  useEffect(() => {
    fim.current?.scrollIntoView({ block: "end" });
  }, [mensagens, acoes, aberto]);

  // Relógio para avisar quando a pergunta fica parada (agente fora do ar).
  const temPendente = mensagens.some((m) => m.papel === "usuario" && m.status === "pendente");
  const temCartaoAberto = acoes.some((a) => a.status === "aguardando"); // cartão vence em 1 hora
  useEffect(() => {
    if (!temPendente && !temCartaoAberto) return;
    const t = setInterval(() => setAgora(Date.now()), temPendente ? 2000 : 30000);
    return () => clearInterval(t);
  }, [temPendente, temCartaoAberto]);

  const respondendo = mensagens.some(
    (m) => (m.papel === "usuario" && (m.status === "pendente" || m.status === "processando")) || (m.papel === "assistente" && m.status === "gerando"),
  );
  // Rede de segurança: se o realtime ficar mudo durante uma resposta, confere o banco a cada 3 s.
  useEffect(() => {
    if (!aberto || !respondendo) return;
    const t = setInterval(() => {
      if (Date.now() - ultimoEvento.current > 3000) recarregar();
    }, 3000);
    return () => clearInterval(t);
  }, [aberto, respondendo, recarregar]);

  // Pose do Kaltinho: comemora por alguns segundos quando a resposta termina com ele à vista (abrir conversa antiga não conta).
  const [acabouDeResponder, setAcabouDeResponder] = useState(false);
  const respondiaEm = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (respondendo) {
      respondiaEm.current = conversaId;
      setAcabouDeResponder(false);
      return;
    }
    const terminou = !!conversaId && respondiaEm.current === conversaId;
    respondiaEm.current = null;
    setAcabouDeResponder(terminou);
    if (!terminou) return;
    const t = setTimeout(() => setAcabouDeResponder(false), 8000);
    return () => clearTimeout(t);
  }, [respondendo, conversaId]);
  const pose = poseKaltinho({ mensagens, respondendo, enviando, digitando: !!texto.trim() || arquivos.length > 0 || arrastando || ouvindo, acabouDeResponder });
  const gerando = mensagens.find((m) => m.papel === "assistente" && m.status === "gerando");
  const situacao = gerando ? (pose === "escrevendo" ? "Escrevendo…" : gerando.etapa || "Pensando…") : respondendo ? "Enviando ao Kaltinho…" : ouvindo ? "Ouvindo… pode falar" : null;

  const parada = mensagens.find((m) => m.papel === "usuario" && m.status === "pendente" && agora - new Date(m.criada_em).getTime() > 20000);

  const escolherArquivos = (novos: File[]) => {
    if (!aceitaAnexo || !novos.length) return;
    const problema = novos.map(problemaAnexo).find(Boolean) ?? (arquivos.length + novos.length > MAX_ANEXOS ? `Até ${MAX_ANEXOS} arquivos por mensagem.` : null);
    setErro(problema ?? "");
    if (!problema) setArquivos((atual) => [...atual, ...novos]);
  };

  // Arrastar do Explorer: com o balão aberto, solte em qualquer lugar da tela (sem isso o navegador sai do app e abre o
  // arquivo). Áreas da tela que já recebem arquivo continuam valendo.
  const soltar = useRef<(novos: File[]) => void>(() => {});
  useEffect(() => {
    soltar.current = (novos) => {
      if (enviando || respondendo) setErro("Aguarde a resposta para anexar.");
      else escolherArquivos(novos);
    };
  });
  useEffect(() => {
    if (!aberto || !aceitaAnexo) return;
    const nosso = (e: DragEvent) =>
      !e.defaultPrevented && !!e.dataTransfer?.types.includes("Files") && !(e.target instanceof Element && e.target.closest('input[type="file"]'));
    const sobre = (e: DragEvent) => {
      if (!nosso(e)) return setArrastando(false);
      e.preventDefault();
      setArrastando(true);
    };
    const saiu = (e: DragEvent) => {
      if (!e.relatedTarget) setArrastando(false);
    };
    const solto = (e: DragEvent) => {
      setArrastando(false);
      if (!nosso(e)) return;
      e.preventDefault();
      soltar.current(Array.from(e.dataTransfer?.files ?? []));
    };
    window.addEventListener("dragover", sobre);
    window.addEventListener("dragleave", saiu);
    window.addEventListener("drop", solto);
    return () => {
      window.removeEventListener("dragover", sobre);
      window.removeEventListener("dragleave", saiu);
      window.removeEventListener("drop", solto);
      setArrastando(false);
    };
  }, [aberto, aceitaAnexo]);

  // Guarda na pasta do usuário e devolve o link assinado que o agente usa para ler o arquivo (24 horas).
  const subirAnexos = async (lista: File[]) => {
    const enviados: { nome: string; caminho: string; url: string }[] = [];
    for (const f of lista) {
      const ext = f.type === "application/pdf" ? "pdf" : f.type.split("/")[1];
      const caminho = `${usuarioId}/${crypto.randomUUID()}.${ext}`;
      const { error } = await supabase.storage.from(BUCKET).upload(caminho, f, { contentType: f.type });
      if (error) throw error;
      const { data, error: erroLink } = await supabase.storage.from(BUCKET).createSignedUrl(caminho, 24 * 60 * 60);
      if (erroLink) throw erroLink;
      enviados.push({ nome: f.name.slice(0, 200), caminho, url: data.signedUrl });
    }
    return enviados;
  };

  const enviar = async (pergunta?: string) => {
    const anexar = pergunta ? [] : arquivos;
    const conteudo = (pergunta ?? texto).trim() || (anexar.length ? "Veja o anexo." : "");
    if (!conteudo || !usuarioId || enviando || respondendo) return;
    cancelarDitado();
    setEnviando(true);
    setErro("");
    try {
      const anexos = anexar.length ? await subirAnexos(anexar) : null;
      let id = conversaId;
      if (!id) {
        const { data, error } = await supabase.from("assistente_conversas").insert({ usuario_id: usuarioId }).select("id").single();
        if (error) throw error;
        id = data.id as string;
        setConversaId(id);
      }
      const { data: msg, error } = await supabase
        .from("assistente_mensagens")
        .insert({ conversa_id: id, usuario_id: usuarioId, papel: "usuario", conteudo, status: "pendente", ...(anexos ? { anexos } : {}) })
        .select(aceitaAnexo ? COLUNAS : COLUNAS.replace(", anexos", ""))
        .single();
      if (error) throw error;
      const nova = msg as unknown as Mensagem;
      setMensagens((atual) => (atual.some((x) => x.id === nova.id) ? atual : [...atual, nova]));
      setTexto("");
      if (anexos) setArquivos([]);
    } catch (e) {
      setErro("Não foi possível enviar: " + ((e as { message?: string })?.message ?? "erro desconhecido"));
    } finally {
      setEnviando(false);
    }
  };

  const novaConversa = () => {
    setConversaId(null);
    setArquivos([]);
    setVerHistorico(false);
    setErro("");
  };

  if (!liberado) {
    if (!janela || liberado === null) return null;
    return (
      <div className="fixed inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center bg-white">
        <Kaltinho largura={90} />
        <p className="text-sm text-slate-600">O Kaltinho ainda não foi liberado para o seu usuário. Fale com o administrador.</p>
        {onSair && (
          <button onClick={onSair} className="text-sm underline text-slate-500 hover:text-slate-700">
            Sair
          </button>
        )}
      </div>
    );
  }

  return (
    <>
      {!aberto && (
        <button
          onClick={() => setAberto(true)}
          className="fixed bottom-5 right-5 z-40 h-14 w-14 rounded-full shadow-lg text-white flex items-center justify-center hover:scale-105 transition"
          style={{ background: COR }}
          title="Kaltinho, o assistente do ERP"
          aria-label="Abrir o Kaltinho, assistente do ERP"
        >
          <Kaltinho largura={46} />
        </button>
      )}

      {aberto && (
        <div className={`fixed z-50 inset-0 bg-white flex flex-col overflow-hidden ${janela ? "" : "md:inset-auto md:bottom-5 md:right-5 md:w-[420px] md:h-[640px] md:max-h-[calc(100vh-2.5rem)] md:rounded-2xl shadow-2xl border border-slate-200"}`}>
          <div className="flex items-center gap-2 px-4 py-3 text-white" style={{ background: COR }}>
            <Kaltinho largura={34} />
            <div className="flex-1 min-w-0">
              <p className="font-semibold leading-tight">Kaltinho</p>
              <p className="text-xs text-white/80 leading-tight">Assistente do ERP • nada é gravado sem você confirmar</p>
            </div>
            <button onClick={() => setVerHistorico((v) => !v)} className="p-1.5 rounded hover:bg-white/15" title="Conversas anteriores">
              <History className="h-4 w-4" />
            </button>
            <button onClick={novaConversa} className="p-1.5 rounded hover:bg-white/15" title="Nova conversa">
              <MessageSquarePlus className="h-4 w-4" />
            </button>
            {!janela && (
              <button onClick={() => setAberto(false)} className="p-1.5 rounded hover:bg-white/15" title="Fechar">
                <X className="h-4 w-4" />
              </button>
            )}
            {janela && onSair && (
              <button onClick={onSair} className="p-1.5 rounded hover:bg-white/15" title="Sair da conta">
                <LogOut className="h-4 w-4" />
              </button>
            )}
          </div>

          {arrastando && (
            <div className="absolute inset-0 z-10 m-2 rounded-xl border-2 border-dashed border-slate-400 bg-white/95 flex flex-col items-center justify-center gap-2 text-slate-700 pointer-events-none">
              <Paperclip className="h-7 w-7" />
              <p className="font-medium">Solte para anexar</p>
              <p className="text-xs text-slate-500">PDF ou foto, até {MAX_ANEXOS} arquivos</p>
            </div>
          )}
          {verHistorico ? (
            <div className="flex-1 overflow-y-auto">
              {conversas.length === 0 && <p className="p-4 text-sm text-slate-500">Nenhuma conversa ainda.</p>}
              {conversas.map((c) => (
                <button
                  key={c.id}
                  onClick={() => {
                    setConversaId(c.id);
                    setVerHistorico(false);
                  }}
                  className={`w-full text-left px-4 py-2.5 border-b border-slate-100 hover:bg-slate-50 ${c.id === conversaId ? "bg-slate-50" : ""}`}
                >
                  <p className="text-sm text-slate-800 truncate">{c.titulo || "Conversa"}</p>
                  <p className="text-xs text-slate-400">{new Date(c.atualizada_em).toLocaleString("pt-BR")}</p>
                </button>
              ))}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3 bg-slate-50/60">
              {mensagens.length === 0 && (
                <div className="text-sm text-slate-600 space-y-3 p-2">
                  <p>Oi, eu sou o Kaltinho! Pergunte sobre o ERP e as obras em linguagem normal. Também preparo tarefas, registros no diário, solicitações de previsão{aceitaAnexo ? " e pedidos de compra a partir do PDF da cotação" : ""} para você confirmar.</p>
                  <div className="space-y-2">
                    {SUGESTOES.map((s) => (
                      <button key={s} onClick={() => enviar(s)} className="block w-full text-left text-sm px-3 py-2 rounded-lg border border-slate-200 bg-white hover:border-slate-400">
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {mensagens.map((m) =>
                m.papel === "usuario" ? (
                  <div key={m.id} className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-br-sm px-3 py-2 text-sm text-white whitespace-pre-wrap" style={{ background: COR }}>
                      {m.conteudo}
                      {m.anexos?.map((a, i) => (
                        <p key={i} className="mt-1 flex items-center gap-1.5 text-xs text-white/90">
                          <FileText className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{a.nome}</span>
                        </p>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div key={m.id} className="flex flex-col items-start">
                    {(m.conteudo || m.status === "erro") && (
                      <div className={`max-w-[92%] rounded-2xl rounded-bl-sm px-3 py-2 bg-white border ${m.status === "erro" ? "border-red-200" : "border-slate-200"} text-slate-800`}>
                        {m.conteudo ? <Markdown texto={m.conteudo} /> : <p className="text-sm text-red-600">Não consegui responder. Tente de novo.</p>}
                      </div>
                    )}
                    {m.status === "concluida" && m.anexos?.filter((a) => a.arquivo_id).map((a) => (
                      <BotaoArquivo key={a.arquivo_id} nome={a.nome} arquivoId={a.arquivo_id!} />
                    ))}
                    {acoes.filter((a) => a.mensagem_id === m.id).map((a) => (
                      <CartaoAcao key={a.id} acao={a} agora={agora} ocupado={decidindo === a.id} onDecidir={decidir} />
                    ))}
                  </div>
                ),
              )}
              {parada && (
                <p className="flex items-start gap-1.5 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" /> O Kaltinho não respondeu ainda. Ele pode estar fora do ar no servidor; a pergunta fica guardada e é respondida quando ele voltar.
                </p>
              )}
              <div className="flex items-center gap-2 pt-2">
                <Kaltinho pose={pose} largura={80} todas />
                <p className="text-xs text-slate-500" role="status">{situacao}</p>
              </div>
              <div ref={fim} />
            </div>
          )}

          {erro && <p className="px-3 py-1.5 text-xs text-red-600 bg-red-50 border-t border-red-100">{erro}</p>}
          {arquivos.length > 0 && (
            <div className="px-3 pt-2 flex flex-wrap gap-1.5 border-t border-slate-200 bg-white">
              {arquivos.map((f, i) => (
                <span key={i} className="flex items-center gap-1.5 max-w-full rounded-lg bg-slate-100 pl-2 pr-1 py-1 text-xs text-slate-700">
                  <FileText className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{f.name}</span>
                  <button type="button" onClick={() => setArquivos((atual) => atual.filter((_, k) => k !== i))} disabled={enviando} className="p-1 rounded hover:bg-slate-200" aria-label={`Tirar ${f.name}`}>
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              enviar();
            }}
            className="flex items-end gap-2 p-3 border-t border-slate-200 bg-white"
          >
            {aceitaAnexo && (
              <>
                <input
                  ref={seletor}
                  type="file"
                  multiple
                  accept={TIPOS_ANEXO.join(",")}
                  className="hidden"
                  onChange={(e) => {
                    escolherArquivos(Array.from(e.target.files ?? []));
                    e.target.value = "";
                  }}
                />
                <button type="button" onClick={() => seletor.current?.click()} disabled={enviando || respondendo} className="h-9 w-9 rounded-full text-slate-600 hover:bg-slate-100 flex items-center justify-center disabled:opacity-40" title="Anexar PDF ou foto (ou arraste o arquivo para a tela)" aria-label="Anexar PDF ou foto">
                  <Paperclip className="h-5 w-5" />
                </button>
              </>
            )}
            <textarea
              value={texto}
              onChange={(e) => {
                cancelarDitado();
                setTexto(e.target.value);
              }}
              onPaste={(e) => {
                // célula do Excel vem com texto e imagem: aí vale o texto
                const colados = Array.from(e.clipboardData.files);
                if (!aceitaAnexo || !colados.length || e.clipboardData.types.includes("text/plain")) return;
                e.preventDefault();
                soltar.current(colados);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  enviar();
                }
              }}
              rows={1}
              maxLength={4000}
              placeholder={respondendo ? "Aguarde a resposta…" : ouvindo ? "Pode falar…" : "Pergunte sobre o ERP…"}
              className="flex-1 resize-none rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-slate-500 max-h-32"
            />
            {temDitado && (
              <button
                type="button"
                onClick={() => {
                  if (ouvindo) return pararDeOuvir();
                  setErro("");
                  ouvir(texto);
                }}
                disabled={enviando || respondendo}
                className={`h-9 w-9 shrink-0 rounded-full flex items-center justify-center disabled:opacity-40 ${ouvindo ? "bg-red-600 text-white motion-safe:animate-pulse" : "text-slate-600 hover:bg-slate-100"}`}
                title={ouvindo ? "Parar de ouvir" : "Falar em vez de digitar"}
                aria-label={ouvindo ? "Parar de ouvir" : "Falar em vez de digitar"}
                aria-pressed={ouvindo}
              >
                {ouvindo ? <Square className="h-4 w-4 fill-current" /> : <Mic className="h-5 w-5" />}
              </button>
            )}
            <button
              type="submit"
              disabled={(!texto.trim() && !arquivos.length) || enviando || respondendo}
              className="h-9 w-9 rounded-full text-white flex items-center justify-center disabled:opacity-40"
              style={{ background: COR }}
              aria-label="Enviar"
            >
              {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </form>
        </div>
      )}
    </>
  );
}
