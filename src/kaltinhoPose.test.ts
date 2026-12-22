import { describe, expect, it } from "vitest";
import { ehElogio, poseKaltinho } from "./kaltinhoPose";

const u = (conteudo: string, status = "respondida") => ({ papel: "usuario" as const, conteudo, status, etapa: null });
const a = (conteudo: string, status = "concluida", etapa: string | null = null) => ({ papel: "assistente" as const, conteudo, status, etapa });
const parado = { respondendo: false, enviando: false, digitando: false, acabouDeResponder: false };

describe("ehElogio", () => {
  it.each(["Obrigado!", "Muito obrigada pela ajuda", "Ficou ótimo, valeu", "Perfeito", "ficou muito bom", "Show, Kaltinho!"])("reconhece: %s", (t) => expect(ehElogio(t)).toBe(true));
  it.each(["Não ficou bom", "Não gostei", "Me mostra o saldo da 2115, obrigado", "Ótimo, agora crie a tarefa", "Ficou bom?", "Bom dia", "ok", "", "Saldo da família 2115.470"])("não confunde: %s", (t) =>
    expect(ehElogio(t)).toBe(false));
});

describe("poseKaltinho", () => {
  it("parado sem conversa e ao abrir conversa antiga", () => {
    expect(poseKaltinho({ ...parado, mensagens: [] })).toBe("base");
    expect(poseKaltinho({ ...parado, mensagens: [u("Saldo?"), a("R$ 10")] })).toBe("base");
  });
  it("segue as etapas da resposta", () => {
    const p = (m: ReturnType<typeof a>[]) => poseKaltinho({ ...parado, respondendo: true, mensagens: [u("Saldo da 2115", "processando"), ...m] });
    expect(poseKaltinho({ ...parado, digitando: true, mensagens: [] })).toBe("escutando");
    expect(p([])).toBe("pensando");
    expect(p([a("", "gerando", "Lendo a pergunta…")])).toBe("pensando");
    expect(p([a("Vou ver.", "gerando", "Consultando previsões de 2115…")])).toBe("pensando");
    expect(p([a("", "gerando", "Montando a resposta…")])).toBe("escrevendo");
    expect(p([a("O saldo", "gerando", "Montando a resposta…")])).toBe("escrevendo");
    expect(p([a("Olá", "gerando", "Lendo a pergunta…")])).toBe("escrevendo");
  });
  it("feliz ao responder, muito feliz com elogio, parado no erro", () => {
    const fim = { ...parado, acabouDeResponder: true };
    expect(poseKaltinho({ ...fim, mensagens: [u("Saldo?"), a("R$ 10")] })).toBe("feliz");
    expect(poseKaltinho({ ...fim, mensagens: [u("Obrigado!"), a("De nada")] })).toBe("muito_feliz");
    expect(poseKaltinho({ ...parado, respondendo: true, mensagens: [u("Obrigado!", "pendente")] })).toBe("muito_feliz");
    expect(poseKaltinho({ ...fim, mensagens: [u("Saldo?", "erro"), a("", "erro")] })).toBe("base");
    expect(poseKaltinho({ ...fim, digitando: true, mensagens: [u("Saldo?"), a("R$ 10")] })).toBe("escutando");
  });
});
