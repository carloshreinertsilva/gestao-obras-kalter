// Ditado do Kaltinho (22/12/2026): usa o reconhecimento de voz do próprio navegador (Chrome, Edge, Safari).
// O texto cai no campo para o usuário conferir; nada é enviado sozinho. Navegador sem o recurso: `disponivel` = false.
import { useCallback, useEffect, useRef, useState } from "react";

type Evento = { results: ArrayLike<ArrayLike<{ transcript: string }>> };
type Reconhecedor = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: Evento) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

function classeReconhecedor(): (new () => Reconhecedor) | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as Record<string, (new () => Reconhecedor) | undefined>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

/** Palavras que o navegador costuma ouvir errado e que não se usam no app. Só entra aqui o que não tem outro sentido no dia a dia. */
const TROCAS: [RegExp, string][] = [
  [/\bdivis(ão|ões)(?![\p{L}])/giu, "previs$1"], // caso real de 22/12/2026
];

/** Códigos de obra e família falados: "2115 ponto 470" vira "2115.470". Também corrige as TROCAS. */
export function arrumarFala(fala: string): string {
  const texto = fala.replace(/\s+/g, " ").trim().replace(/(\d)\s*ponto\s*(?=\d)/gi, "$1.");
  return TROCAS.reduce(
    (t, [de, para]) => t.replace(de, (achado, fim) => {
      const novo = para.replace("$1", fim);
      return /^\p{Lu}/u.test(achado) ? novo[0].toUpperCase() + novo.slice(1) : novo;
    }),
    texto,
  );
}

const VOCABULARIO =
  /(?<!\p{L})(previs(ão|ões)|obras?|famílias?|saldos?|pedidos?|solicitaç(ão|ões)|fornecedor(es)?|clientes?|estoque|materia(l|is)|notas?|fisca(l|is)|fretes?|romaneios?|faturamentos?|rentabilidade|margem|tarefas?|diário|cotaç(ão|ões)|parcelas?|vencimentos?)(?!\p{L})/giu;

/**
 * O navegador manda mais de um palpite por trecho: fica o que tem mais palavras do ERP (empate = o primeiro).
 * Palpite com números diferentes do primeiro não entra, para não trocar o código da obra.
 */
export function escolherFala(palpites: string[]): string {
  const numeros = (t: string) => (arrumarFala(t).match(/\d+/g) ?? []).join(" ");
  const pontos = (t: string) => (t.match(VOCABULARIO) ?? []).length;
  const primeiro = palpites[0] ?? "";
  return palpites.reduce((melhor, p) => (numeros(p) === numeros(primeiro) && pontos(p) > pontos(melhor) ? p : melhor), primeiro);
}

/** Junta o que já estava no campo com o que foi falado. */
export function juntarFala(antes: string, fala: string): string {
  const dito = arrumarFala(fala);
  if (!dito) return antes;
  return antes.trim() ? `${antes.trimEnd()} ${dito}` : dito;
}

/** Mensagem para o usuário, ou null quando não há o que avisar. */
export function erroDitado(codigo: string): string | null {
  switch (codigo) {
    case "aborted":
      return null;
    case "not-allowed":
    case "service-not-allowed":
      return "O microfone está bloqueado. Libere o microfone para este site nas permissões do navegador.";
    case "audio-capture":
      return "Não encontrei um microfone neste aparelho.";
    case "no-speech":
      return "Não ouvi nada. Toque no microfone e fale de novo.";
    case "network":
      return "O reconhecimento de voz precisa de internet e não respondeu. Tente de novo.";
    default:
      return "Não consegui usar o microfone. Tente de novo ou digite.";
  }
}

export function useDitado({ onTexto, onErro }: { onTexto: (texto: string) => void; onErro: (mensagem: string) => void }) {
  const [ouvindo, setOuvindo] = useState(false);
  const atual = useRef<Reconhecedor | null>(null);
  const avisar = useRef({ onTexto, onErro });
  useEffect(() => {
    avisar.current = { onTexto, onErro };
  });

  /** Para na hora e ignora o que ainda chegaria (envio, edição à mão, fechar o balão). */
  const cancelar = useCallback(() => {
    const r = atual.current;
    if (!r) return;
    atual.current = null;
    r.onresult = r.onerror = r.onend = null;
    r.abort();
    setOuvindo(false);
  }, []);

  /** Para de ouvir e aproveita o final da fala. */
  const parar = useCallback(() => atual.current?.stop(), []);

  const iniciar = useCallback(
    (antes: string) => {
      const Classe = classeReconhecedor();
      if (!Classe) return;
      cancelar();
      const r = new Classe();
      r.lang = "pt-BR";
      r.interimResults = true;
      r.maxAlternatives = 5;
      r.continuous = !/Android/i.test(navigator.userAgent); // no Android o modo contínuo repete as palavras
      r.onresult = (e) => {
        const fala = Array.from(e.results, (x) => escolherFala(Array.from(x, (a) => a.transcript))).join(" ");
        avisar.current.onTexto(juntarFala(antes, fala));
      };
      r.onerror = (e) => {
        const m = erroDitado(e.error);
        if (m) avisar.current.onErro(m);
      };
      r.onend = () => {
        atual.current = null;
        setOuvindo(false);
      };
      atual.current = r;
      try {
        r.start();
        setOuvindo(true);
      } catch {
        atual.current = null;
        avisar.current.onErro(erroDitado("")!);
      }
    },
    [cancelar],
  );

  useEffect(() => cancelar, [cancelar]);
  return { disponivel: !!classeReconhecedor(), ouvindo, iniciar, parar, cancelar };
}
