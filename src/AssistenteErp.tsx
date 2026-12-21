// Assistente do ERP: balão de chat no canto da tela (p51, pedido do Carlos em 21/12/2026).
// O app só grava a pergunta (status 'pendente'). O agente no servidor 192.168.1.252 recebe o aviso na hora,
// consulta o ERP com a API do Claude e grava a resposta aos pedaços; aqui ela aparece pelo realtime.
// Só aparece para quem está em assistente_usuarios (rpc assistente_liberado).
import { Bot, Loader2, MessageSquarePlus, Send, X, History, AlertTriangle } from "lucide-react";
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { supabase } from "./supabase";

type Mensagem = {
  id: number;
  conversa_id: string;
  papel: "usuario" | "assistente";
  conteudo: string;
  status: string;
  etapa: string | null;
  criada_em: string;
};

type Conversa = { id: string; titulo: string | null; atualizada_em: string };

const COR = "#2A6377";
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

// ---------------------------------------------------------------- componente

export default function AssistenteErp({ usuarioId }: { usuarioId: string | undefined }) {
  const [liberado, setLiberado] = useState(false);
  const [aberto, setAberto] = useState(false);
  const [verHistorico, setVerHistorico] = useState(false);
  const [conversas, setConversas] = useState<Conversa[]>([]);
  const [conversaId, setConversaId] = useState<string | null>(null);
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const [agora, setAgora] = useState(Date.now());
  const fim = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!usuarioId) return;
    supabase.rpc("assistente_liberado").then(({ data, error }) => setLiberado(!error && data === true));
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
      .select("id, conversa_id, papel, conteudo, status, etapa, criada_em")
      .eq("conversa_id", id)
      .order("id");
    if (conversaRef.current === id && data) setMensagens(data as Mensagem[]);
  }, []);

  useEffect(() => {
    if (!conversaId) setMensagens([]);
    else recarregar();
  }, [conversaId, recarregar]);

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
  }, [mensagens, aberto]);

  // Relógio para avisar quando a pergunta fica parada (agente fora do ar).
  const temPendente = mensagens.some((m) => m.papel === "usuario" && m.status === "pendente");
  useEffect(() => {
    if (!temPendente) return;
    const t = setInterval(() => setAgora(Date.now()), 2000);
    return () => clearInterval(t);
  }, [temPendente]);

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

  const parada = mensagens.find((m) => m.papel === "usuario" && m.status === "pendente" && agora - new Date(m.criada_em).getTime() > 20000);

  const enviar = async (pergunta?: string) => {
    const conteudo = (pergunta ?? texto).trim();
    if (!conteudo || !usuarioId || enviando || respondendo) return;
    setEnviando(true);
    setErro("");
    try {
      let id = conversaId;
      if (!id) {
        const { data, error } = await supabase.from("assistente_conversas").insert({ usuario_id: usuarioId }).select("id").single();
        if (error) throw error;
        id = data.id as string;
        setConversaId(id);
      }
      const { data: msg, error } = await supabase
        .from("assistente_mensagens")
        .insert({ conversa_id: id, usuario_id: usuarioId, papel: "usuario", conteudo, status: "pendente" })
        .select("id, conversa_id, papel, conteudo, status, etapa, criada_em")
        .single();
      if (error) throw error;
      setMensagens((atual) => (atual.some((x) => x.id === msg.id) ? atual : [...atual, msg as Mensagem]));
      setTexto("");
    } catch (e) {
      setErro("Não foi possível enviar: " + ((e as { message?: string })?.message ?? "erro desconhecido"));
    } finally {
      setEnviando(false);
    }
  };

  const novaConversa = () => {
    setConversaId(null);
    setVerHistorico(false);
    setErro("");
  };

  if (!liberado) return null;

  return (
    <>
      {!aberto && (
        <button
          onClick={() => setAberto(true)}
          className="fixed bottom-5 right-5 z-40 h-14 w-14 rounded-full shadow-lg text-white flex items-center justify-center hover:scale-105 transition"
          style={{ background: COR }}
          title="Assistente do ERP"
          aria-label="Abrir o assistente do ERP"
        >
          <Bot className="h-7 w-7" />
        </button>
      )}

      {aberto && (
        <div className="fixed z-50 inset-0 md:inset-auto md:bottom-5 md:right-5 md:w-[420px] md:h-[640px] md:max-h-[calc(100vh-2.5rem)] bg-white md:rounded-2xl shadow-2xl flex flex-col overflow-hidden border border-slate-200">
          <div className="flex items-center gap-2 px-4 py-3 text-white" style={{ background: COR }}>
            <Bot className="h-5 w-5" />
            <div className="flex-1 min-w-0">
              <p className="font-semibold leading-tight">Assistente do ERP</p>
              <p className="text-xs text-white/80 leading-tight">Consultas ao ERP • somente leitura</p>
            </div>
            <button onClick={() => setVerHistorico((v) => !v)} className="p-1.5 rounded hover:bg-white/15" title="Conversas anteriores">
              <History className="h-4 w-4" />
            </button>
            <button onClick={novaConversa} className="p-1.5 rounded hover:bg-white/15" title="Nova conversa">
              <MessageSquarePlus className="h-4 w-4" />
            </button>
            <button onClick={() => setAberto(false)} className="p-1.5 rounded hover:bg-white/15" title="Fechar">
              <X className="h-4 w-4" />
            </button>
          </div>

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
                  <p>Pergunte sobre o ERP em linguagem normal. Por enquanto eu consulto previsões (saldo, parcelas, baixas) de obras e projetos.</p>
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
                    </div>
                  </div>
                ) : (
                  <div key={m.id} className="flex justify-start">
                    <div className={`max-w-[92%] rounded-2xl rounded-bl-sm px-3 py-2 bg-white border ${m.status === "erro" ? "border-red-200" : "border-slate-200"} text-slate-800`}>
                      {m.conteudo ? <Markdown texto={m.conteudo} /> : null}
                      {m.status === "gerando" && (
                        <p className="flex items-center gap-1.5 text-xs text-slate-500 mt-1">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" /> {m.etapa || "Escrevendo…"}
                        </p>
                      )}
                      {m.status === "erro" && !m.conteudo && <p className="text-sm text-red-600">Não consegui responder. Tente de novo.</p>}
                    </div>
                  </div>
                ),
              )}
              {mensagens.some((m) => m.papel === "usuario" && m.status === "pendente") && !mensagens.some((m) => m.papel === "assistente" && m.status === "gerando") && (
                <p className="flex items-center gap-1.5 text-xs text-slate-500 px-1">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Enviando ao assistente…
                </p>
              )}
              {parada && (
                <p className="flex items-start gap-1.5 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" /> O assistente não respondeu ainda. Ele pode estar fora do ar no servidor; a pergunta fica guardada e é respondida quando ele voltar.
                </p>
              )}
              <div ref={fim} />
            </div>
          )}

          {erro && <p className="px-3 py-1.5 text-xs text-red-600 bg-red-50 border-t border-red-100">{erro}</p>}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              enviar();
            }}
            className="flex items-end gap-2 p-3 border-t border-slate-200 bg-white"
          >
            <textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  enviar();
                }
              }}
              rows={1}
              maxLength={4000}
              placeholder={respondendo ? "Aguarde a resposta…" : "Pergunte sobre o ERP…"}
              className="flex-1 resize-none rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:border-slate-500 max-h-32"
            />
            <button
              type="submit"
              disabled={!texto.trim() || enviando || respondendo}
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
