// Qual pose do Kaltinho aparece em cada momento do chat.

export type PoseKaltinho = "base" | "escutando" | "pensando" | "escrevendo" | "feliz" | "muito_feliz";

const ELOGIO = new Set(
  "obrigado obrigada obrigadao obg brigado brigada valeu vlw agradeco agradecido agradecida perfeito perfeita otimo otima excelente maravilha maravilhoso sensacional incrivel parabens show top adorei amei gostei bom boa legal bacana certinho arrasou mandou".split(" "),
);
const APOIO = new Set(
  "muito muitissimo mesmo ficou esta ta foi e era a o os as um uma de da do pela pelo por que isso assim tudo ai aqui demais bem sua seu ajuda resposta trabalho servico kaltinho ok ah opa oi nossa sim eu voce vc te amigo cara hein viu agora ja super bastante".split(" "),
);

// Só agradecimento ou elogio: qualquer palavra fora das listas (um pedido, um "não ficou bom") já não conta.
export function ehElogio(texto: string): boolean {
  if (texto.length > 120 || texto.includes("?")) return false;
  const palavras = texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return palavras.some((p) => ELOGIO.has(p)) && palavras.every((p) => ELOGIO.has(p) || APOIO.has(p));
}

type MensagemPose = { papel: "usuario" | "assistente"; conteudo: string; status: string; etapa: string | null; anexos?: unknown[] | null };

// Etapas gravadas pelo agente (mcp-prosyst/agente.py). As demais são consultas ao ERP e ao app.
const LENDO = "Lendo a pergunta…"; // continua gravada quando ele responde direto, sem consultar nada
const MONTANDO = "Montando a resposta…"; // resposta curta chega pronta: aqui o lápis já aparece, mesmo sem texto

export function poseKaltinho(e: { mensagens: MensagemPose[]; respondendo: boolean; enviando: boolean; digitando: boolean; acabouDeResponder: boolean }): PoseKaltinho {
  const ultima = e.mensagens[e.mensagens.length - 1];
  const pergunta = [...e.mensagens].reverse().find((m) => m.papel === "usuario");
  const elogio = !!pergunta && !pergunta.anexos?.length && ehElogio(pergunta.conteudo);
  if (e.respondendo) {
    if (elogio) return "muito_feliz";
    const escrevendo = ultima?.papel === "assistente" && (ultima.etapa === MONTANDO || (!!ultima.conteudo && (!ultima.etapa || ultima.etapa === LENDO)));
    return escrevendo ? "escrevendo" : "pensando";
  }
  if (e.enviando) return "pensando";
  if (e.digitando) return "escutando";
  if (e.acabouDeResponder && ultima?.papel === "assistente" && ultima.status === "concluida") return elogio ? "muito_feliz" : "feliz";
  return "base";
}
