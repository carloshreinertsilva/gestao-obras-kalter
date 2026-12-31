// Kaltinho em janela própria (/kaltinho), aberta pelo Kaltinho do computador (C:\Kalter\kaltinho-desktop).
// Só o chat: mesmo login do app (senha + código do aplicativo, quando exigido) e nenhum dado das obras é carregado.
// Criar conta, trocar senha e ativar a verificação em duas etapas continuam no app.
import { AlertTriangle, Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import AssistenteErp from "./AssistenteErp";
import { decidirEtapaMfa, nivelDaSessao, temFatorVerificado, type EtapaMfa } from "./calculoDuasEtapas";
import { TelaAtivarObrigatoria, TelaCodigoLogin, mfaExigidoParaMim } from "./DuasEtapas";
import Kaltinho from "./Kaltinho";
import { supabase } from "./supabase";

export default function JanelaKaltinho() {
  const [sessao, setSessao] = useState<Session | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [etapa, setEtapaEstado] = useState<EtapaMfa>("verificando");
  const etapaRef = useRef<EtapaMfa>("verificando");
  const setEtapa = (e: EtapaMfa) => {
    etapaRef.current = e;
    setEtapaEstado(e);
  };
  const [usuarioId, setUsuarioId] = useState<string | undefined>();
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");

  useEffect(() => {
    document.title = "Kaltinho";
  }, []);

  useEffect(() => {
    // Mesma ordem do App: antes de buscar o cadastro, decide se falta o código do aplicativo.
    const aposSessao = async (s: Session, evento?: string) => {
      if ((evento === "TOKEN_REFRESHED" || evento === "USER_UPDATED") && etapaRef.current === "ok") return;
      const aal = nivelDaSessao(s.access_token);
      const temFator = temFatorVerificado(s);
      const exigido = aal !== "aal2" && !temFator ? await mfaExigidoParaMim() : false;
      const nova = decidirEtapaMfa({ aal, temFator, exigido });
      setEtapa(nova);
      if (nova !== "ok") {
        setUsuarioId(undefined);
        return setCarregando(false);
      }
      const { data } = await supabase.from("usuarios").select("id, ativo").eq("email", s.user?.email).maybeSingle();
      if (!data || data.ativo === false) {
        await supabase.auth.signOut();
        setErro("Seu acesso ainda não foi liberado (ou foi desativado). Fale com o administrador.");
      } else setUsuarioId(data.id as string);
      setCarregando(false);
    };
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSessao(session);
      if (session) void aposSessao(session);
      else setCarregando(false);
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((evento, session) => {
      setSessao(session);
      // sem await: esperar o Supabase dentro deste callback pode travar o supabase-js
      if (session) void aposSessao(session, evento);
      else {
        setEtapa("verificando");
        setUsuarioId(undefined);
        setCarregando(false);
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  const entrar = async (e: FormEvent) => {
    e.preventDefault();
    setCarregando(true);
    setErro("");
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: senha });
    if (error) {
      setErro(error.message.includes("Invalid login credentials") ? "E-mail ou senha incorretos." : error.message);
      setCarregando(false);
    } else setSenha("");
  };

  const sair = () => void supabase.auth.signOut();

  if (carregando || (sessao && etapa === "verificando"))
    return (
      <div className="h-screen flex items-center justify-center bg-white">
        <Loader2 className="animate-spin text-[#2A6377]" size={36} />
      </div>
    );
  if (sessao && etapa === "codigo") return <TelaCodigoLogin email={sessao.user?.email} onSair={sair} />;
  if (sessao && etapa === "ativar_obrigatorio") return <TelaAtivarObrigatoria onSair={sair} />;
  if (sessao && usuarioId) return <AssistenteErp usuarioId={usuarioId} janela onSair={sair} />;

  return (
    <div className="h-screen flex flex-col bg-white">
      <div className="bg-[#2A6377] text-white px-5 py-5 flex items-center gap-3">
        <Kaltinho largura={56} />
        <div>
          <p className="font-semibold text-lg leading-tight">Kaltinho</p>
          <p className="text-xs text-white/80">Entre com o seu login do Gestão de Obras</p>
        </div>
      </div>
      <form onSubmit={entrar} className="p-5 space-y-4">
        {erro && (
          <p className="flex items-start gap-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" /> {erro}
          </p>
        )}
        <label className="block text-sm text-slate-700">
          E-mail
          <input
            type="email"
            required
            autoFocus
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 focus:outline-none focus:border-slate-500"
          />
        </label>
        <label className="block text-sm text-slate-700">
          Senha
          <input
            type="password"
            required
            autoComplete="current-password"
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 focus:outline-none focus:border-slate-500"
          />
        </label>
        <button type="submit" className="w-full bg-[#2A6377] hover:bg-[#1e4857] text-white p-2.5 rounded-lg font-semibold">
          Entrar
        </button>
        <p className="text-xs text-slate-500">Para criar a conta ou trocar a senha, use o app Gestão de Obras.</p>
      </form>
    </div>
  );
}
