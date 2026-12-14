import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { mensagemErro } from "../erros";
import {
  VERSAO_RASCUNHO,
  apagarRascunho,
  chaveRascunho,
  conteudoVazio,
  decidirRestauracao,
  formatarMomentoRascunho,
  gravarRascunho,
  lerRascunho,
  limparRascunhosVencidos,
  listarRascunhosDoUsuario,
  montarConteudo,
  obterArmazenamento,
  serializarConteudo,
  temAlteracao,
  type ConteudoAta,
  type RascunhoAta,
} from "../rascunhoAta";
import TimelineObra from "../TimelineObra";
import ReunioesHistorico from "../ReunioesHistorico";
import { formatarDataSegura, formatarMoeda, dataHojeISO, labelFase, labelOcorrencia } from "../utils";
import { Save, Clock, User, Loader2, Trash2, Edit2, Mail, CheckCheck, Send, FileText, Mic } from "lucide-react";
import type { Usuario, Obra } from "../types";
import { useDialogos } from "../Dialogos";
import { Modal } from "../Modal";

// Reunioes: historico (ReunioesHistorico), nova reuniao (formulario por obra com
// ocorrencias e tarefas, sessao do dia, contexto da obra, gravacao Plaud) e a ata
// (texto, PDF e e-mail). Fica sempre montado no App e so desenha a tela quando
// ativa, para o rascunho da reuniao nao se perder ao trocar de tela.
const TAREFA_VAZIA = {
  titulo: "",
  descricao: "",
  data_vencimento: "",
  id_responsavel: "",
  prioridade: "normal",
};

// p44: a gravacao deixou alguma sugestao (resumo, ocorrencia ou tarefa)?
const temItensSugestao = (s: any) =>
  !!s && (!!s.resumo || (s.ocorrencias || []).length > 0 || (s.tarefas || []).length > 0);

interface Props {
  ativa: boolean;
  usuarioAtual: Usuario | null;
  listaUsuarios: Usuario[];
  obrasLista: Obra[];
  abaReunioes: "historico" | "nova";
  setAbaReunioes: (aba: "historico" | "nova") => void;
  dataReuniaoSelecionada: string | null;
  setDataReuniaoSelecionada: (data: string | null) => void;
  podeEditarObra: (obra: any) => boolean;
  enviarEmailAtribuicaoTarefa: (idTarefa: string, dados: any) => Promise<void>;
  carregando: boolean;
  setCarregando: (valor: boolean) => void;
  setTelaAtiva: (tela: string) => void;
  falhaAoCarregar: (oque: string, error: unknown) => void;
  onAviso: (mensagem: string, tipo?: string) => void;
}

export default function TelaReunioes({
  ativa,
  usuarioAtual,
  listaUsuarios,
  obrasLista,
  abaReunioes,
  setAbaReunioes,
  dataReuniaoSelecionada,
  setDataReuniaoSelecionada,
  podeEditarObra,
  enviarEmailAtribuicaoTarefa,
  carregando,
  setCarregando,
  setTelaAtiva,
  falhaAoCarregar,
  onAviso,
}: Props) {
  const { confirmar } = useDialogos();
  const [reuniaoForm, setReuniaoForm] = useState<any>({
    id_obra: "",
    data_reuniao: new Date().toISOString().split("T")[0],
    resumo_geral: "",
  });
  const [novaOcorrencia, setNovaOcorrencia] = useState<any>({
    tipo: "avanco",
    descricao: "",
  });
  const [listaOcorrencias, setListaOcorrencias] = useState<any[]>([]);
  const [novaTarefa, setNovaTarefa] = useState<any>({
    titulo: "",
    descricao: "",
    data_vencimento: "",
    id_responsavel: "",
    prioridade: "normal",
  });
  const [listaTarefas, setListaTarefas] = useState<any[]>([]);
  // obra ja gravada aberta para edicao: o banco continua com a versao gravada ate salvar
  // (salvar_ata troca tudo numa transacao so; a versao recusa a gravacao se outra pessoa alterou antes)
  const [ataEmEdicao, setAtaEmEdicao] = useState<{
    idReuniao: string;
    versao: string;
    nomeObra: string;
  } | null>(null);
  const refDescricaoOcorrencia = useRef<HTMLTextAreaElement>(null);
  const refTituloTarefa = useRef<HTMLInputElement>(null);
  const refResponsavelTarefa = useRef<HTMLSelectElement>(null);
  const refFormulario = useRef<HTMLDivElement>(null);
  // p44: o que a gravacao da reuniao sugeriu para a obra aberta (so entra na ata se for adicionado e salvo)
  const [sugestaoGravacao, setSugestaoGravacao] = useState<{
    resumo?: string | null;
    ocorrencias: any[];
    tarefas: any[];
  } | null>(null);
  const [ataGerada, setAtaGerada] = useState<string>("");
  const [modalAtaAberto, setModalAtaAberto] = useState<boolean>(false);
  const [obrasNaAtaAtual, setObrasNaAtaAtual] = useState<any[]>([]);
  const [idSessaoAtaAtual, setIdSessaoAtaAtual] = useState<string | null>(
    null,
  );
  const [gestorSelecionadoAta, setGestorSelecionadoAta] =
    useState<string>("");
  const [versaoHistoricoReunioes, setVersaoHistoricoReunioes] =
    useState<number>(0);
  const [gravacaoAta, setGravacaoAta] = useState<{
    resumo: string;
    duracaoSeg: number | null;
  } | null>(null);
  const [resumoGravacaoAberto, setResumoGravacaoAberto] =
    useState<boolean>(false);
  const [contextoObraAta, setContextoObraAta] = useState<any>(null);
  const [carregandoContextoAta, setCarregandoContextoAta] =
    useState<boolean>(false);
  const [enviandoEmailAta, setEnviandoEmailAta] = useState<boolean>(false);
  const [statusEnvioEmailAta, setStatusEnvioEmailAta] = useState<{
    ok: boolean;
    erro?: string;
    destinatarios?: string[];
  } | null>(null);
  // campos obrigatorios que faltaram (erro mostrado junto do campo)
  const [errosCampos, setErrosCampos] = useState<{
    obra?: string;
    ocorrencia?: string;
    tituloTarefa?: string;
    responsavelTarefa?: string;
  }>({});
  const limparErroCampo = (campo: "obra" | "ocorrencia" | "tituloTarefa" | "responsavelTarefa") =>
    setErrosCampos((prev) => (prev[campo] ? { ...prev, [campo]: undefined } : prev));

  // Rascunho automatico (C3): o que foi digitado e nao salvo fica no navegador (src/rascunhoAta.ts).
  // Os efeitos dependem so de textos (chave e conteudo serializado): o App re-renderiza a cada 60 s
  // recriando props, e isso nao pode restaurar nada por cima do que a pessoa esta digitando.
  type AvisoRascunho = {
    chave: string;
    tipo: "restaurado" | "perguntar";
    motivo?: "alterada_no_banco" | "formulario_com_conteudo";
    rascunho: RascunhoAta;
    anterior: ConteudoAta; // o que estava na tela antes (para "Descartar rascunho" voltar)
  };
  const [avisoRascunho, setAvisoRascunho] = useState<AvisoRascunho | null>(null);
  const avisoRascunhoRef = useRef<AvisoRascunho | null>(null);
  const definirAvisoRascunho = (a: AvisoRascunho | null) => {
    avisoRascunhoRef.current = a;
    setAvisoRascunho(a);
  };
  const [ultimoRascunho, setUltimoRascunho] = useState<{ chave: string; em: number } | null>(null);
  const armazenamentoRef = useRef(obterArmazenamento());
  // conteudo da ata gravada aberta para edicao (base para saber se algo mudou); obra nova = null
  const baseRascunhoRef = useRef<{ chave: string | null; json: string | null }>({ chave: null, json: null });
  // gravacao agendada (debounce); null = nada a gravar
  const pendenteRascunhoRef = useRef<{ chave: string; rascunho: RascunhoAta | null } | null>(null);
  const chaveAnteriorRascunhoRef = useRef<string | null>(null);
  const usuarioIdAtual = usuarioAtual?.id || null;
  const chaveRascunhoAtual = chaveRascunho({
    usuario: usuarioIdAtual,
    idObra: reuniaoForm.id_obra,
    dataReuniao: reuniaoForm.data_reuniao,
    idReuniao: ataEmEdicao?.idReuniao || null,
  });
  const conteudoRascunhoAtual = montarConteudo({
    data_reuniao: reuniaoForm.data_reuniao,
    resumo_geral: reuniaoForm.resumo_geral,
    ocorrencias: listaOcorrencias,
    tarefas: listaTarefas,
    novaOcorrencia,
    novaTarefa,
  });
  const conteudoRascunhoJson = serializarConteudo(conteudoRascunhoAtual);
  const baseRascunhoDa = (chave: string | null) =>
    chave && baseRascunhoRef.current.chave === chave ? baseRascunhoRef.current.json : null;
  const rascunhoPausado =
    !!avisoRascunho && avisoRascunho.tipo === "perguntar" && avisoRascunho.chave === chaveRascunhoAtual;

  // grava (ou apaga, se nao ha nada alem da base) o que esta agendado; so usa refs (chamado por eventos da pagina)
  const gravarRascunhoPendente = () => {
    const p = pendenteRascunhoRef.current;
    pendenteRascunhoRef.current = null;
    if (!p) return;
    const aviso = avisoRascunhoRef.current;
    // pergunta aberta sobre o rascunho desta obra: nao sobrescreve o rascunho antes da resposta
    if (aviso && aviso.tipo === "perguntar" && aviso.chave === p.chave) return;
    if (p.rascunho) {
      if (gravarRascunho(armazenamentoRef.current, p.chave, p.rascunho))
        setUltimoRascunho({ chave: p.chave, em: p.rascunho.salvoEm });
    } else {
      apagarRascunho(armazenamentoRef.current, p.chave);
      setUltimoRascunho((prev) => (prev?.chave === p.chave ? null : prev));
    }
  };

  // salvou, cancelou ou descartou: apaga o rascunho e cancela o que estava agendado
  const descartarRascunho = (chave: string | null) => {
    pendenteRascunhoRef.current = null;
    apagarRascunho(armazenamentoRef.current, chave);
    definirAvisoRascunho(null);
    setUltimoRascunho(null);
  };

  const aplicarConteudoRascunho = (c: ConteudoAta) => {
    setReuniaoForm((prev: any) => ({
      ...prev,
      data_reuniao: c.data_reuniao || prev.data_reuniao,
      resumo_geral: c.resumo_geral,
    }));
    setListaOcorrencias(c.ocorrencias);
    setListaTarefas(c.tarefas);
    setNovaOcorrencia(c.novaOcorrencia);
    setNovaTarefa(c.novaTarefa);
  };

  // texto digitado pelos usuarios vai escapado no HTML da ata (a ata e aberta numa
  // janela do proprio app para imprimir e vai por e-mail)
  const escHtml = (t: any) =>
    String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  const montarHtmlAta = (
    listaObrasParaAta: any[],
    dataAta: string,
    resumoGravacao?: string | null,
    linkApp?: string, // so no e-mail: botao "Ver ata no app" (no PDF nao aparece)
  ) => {
    let html = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Ata de Reunião Kalter - ${dataAta}</title>
          <style>
            body { font-family: 'Segoe UI', Arial, sans-serif; padding: 40px; color: #1e293b; line-height: 1.5; }
            .header { text-align: center; border-bottom: 2px solid #2A6377; padding-bottom: 20px; margin-bottom: 30px; }
            .header img { display: block; margin: 0 auto 12px auto; width: 260px; max-width: 100%; height: auto; border-radius: 6px; }
            .data { font-size: 14px; color: #64748b; font-weight: bold; text-transform: uppercase; }
            .gestor-title { color: #2A6377; font-size: 19px; font-weight: bold; margin: 35px 0 15px 0; border-bottom: 3px solid #2A6377; padding-bottom: 8px; }
            .gestor-title:first-of-type { margin-top: 0; }
            .obra-section { margin-bottom: 40px; page-break-inside: avoid; }
            .obra-title { background: #2A6377; color: white; padding: 12px 15px; font-size: 16px; font-weight: bold; margin-bottom: 15px; border-radius: 4px; }
            .info-box { background: #f8fafc; border: 1px solid #e2e8f0; padding: 15px; border-radius: 4px; margin-bottom: 20px; }
            .info-box p { margin: 5px 0; }
            h4 { color: #0f172a; border-bottom: 1px solid #cbd5e1; padding-bottom: 5px; margin-bottom: 10px; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
            th, td { border: 1px solid #cbd5e1; padding: 10px; text-align: left; font-size: 13px; }
            th { background: #f1f5f9; color: #334155; font-weight: bold; }
            .footer { margin-top: 50px; text-align: center; font-size: 12px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 20px; page-break-inside: avoid; }
          </style>
        </head>
        <body>
          <div class="header">
             <img src="https://gestaoobraskalter.vercel.app/logo2.png" alt="KALTER - Refrigeração Industrial" />
             <div class="data">Gestão de Obras • Ata de Reunião • ${dataAta}</div>
             ${
               linkApp
                 ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:16px auto 0 auto; width:auto;"><tr><td style="border:0; padding:0; border-radius:8px; background:#2A6377;"><a href="${linkApp}" target="_blank" style="display:inline-block; padding:10px 20px; font-family:'Segoe UI',Arial,sans-serif; font-size:14px; font-weight:bold; color:#ffffff; text-decoration:none; border-radius:8px;">Ver ata no app</a></td></tr></table>`
                 : ""
             }
          </div>
    `;

    agruparObrasPorGestor(listaObrasParaAta).forEach(({ nomeGestor, obras }) => {
      html += `<div class="gestor-title">GESTOR: ${escHtml(nomeGestor.toUpperCase())}</div>`;
      obras.forEach((obra: any) => {
        html += `
          <div class="obra-section">
            <div class="obra-title">OBRA: ${escHtml(obra.nome_obra.toUpperCase())}</div>
            <div class="info-box">
              <p><strong>Resumo da Reunião:</strong><br/>${obra.resumo ? escHtml(obra.resumo).replace(/\n/g, "<br/>") : "Nenhum resumo registrado."}</p>
            </div>
        `;

        if (obra.ocorrencias && obra.ocorrencias.length > 0) {
          html += `
            <h4>Ocorrências Registradas</h4>
            <table>
              <tr><th width="20%">Tipo</th><th>Descrição</th></tr>
              ${obra.ocorrencias.map((o: any) => `<tr><td><strong>${labelOcorrencia(o.tipo).toUpperCase()}</strong></td><td style="white-space:pre-wrap">${escHtml(o.descricao)}</td></tr>`).join("")}
            </table>
          `;
        }

        if (obra.tarefas && obra.tarefas.length > 0) {
          html += `
            <h4>Tarefas e Prazos Definidos</h4>
            <table>
              <tr><th width="45%">Tarefa</th><th width="30%">Responsável</th><th width="25%">Prazo</th></tr>
              ${obra.tarefas.map((t: any) => `<tr><td>${escHtml(t.titulo)}</td><td>${escHtml(t.nome_responsavel || t.usuarios?.nome || "Geral")}</td><td>${formatarDataSegura(t.data_vencimento)}</td></tr>`).join("")}
            </table>
          `;
        }
        html += `</div>`;
      });
    });

    if (resumoGravacao) {
      const textoSeguro = resumoGravacao
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\n/g, "<br/>");
      html += `
          <div class="obra-section">
            <div class="obra-title">RESUMO DA GRAVAÇÃO DA REUNIÃO</div>
            <div class="info-box">${textoSeguro}</div>
          </div>
      `;
    }

    html += `
          <div class="footer">Gerado via Kalter Sistema de Gestão de Obras</div>
        </body>
      </html>
    `;
    return html;
  };

  const gerarVisualPDF = (
    listaObrasParaPDF: any[],
    dataAta: string,
    resumoGravacao?: string | null,
  ) => {
    const janela = window.open("", "", "width=900,height=900");
    if (!janela)
      return onAviso(
        "Seu navegador bloqueou o PDF. Permita os pop-ups!",
        "erro",
      );

    const html = montarHtmlAta(listaObrasParaPDF, dataAta, resumoGravacao);

    janela.document.write(html);
    janela.document.close();
    // a impressao e chamada daqui (e nao por <script> dentro da janela): a politica de seguranca (CSP,
    // vercel.json) bloqueia script inline, e a janela em branco herda essa politica
    const imprimir = () => setTimeout(() => janela.print(), 300);
    if (janela.document.readyState === "complete") imprimir();
    else janela.addEventListener("load", imprimir, { once: true });
  };

  const buscarContextoObraAta = async (idDaObra: any) => {
    if (!idDaObra) return setContextoObraAta(null);
    setCarregandoContextoAta(true);
    try {
      const hoje = dataHojeISO();
      const [tarefasResp, parcelasResp, cronogramaResp] = await Promise.all([
        supabase
          .from("tarefas")
          .select("id, titulo, data_vencimento, status")
          .eq("id_obra", idDaObra)
          .not("status", "in", "(concluida,cancelada)"),
        supabase
          .from("parcelas_cliente")
          .select("valor_previsto, valor_realizado, data_prevista")
          .eq("id_obra", idDaObra),
        supabase
          .from("cronograma_obra")
          .select("fase, status, fim_previsto")
          .eq("id_obra", idDaObra),
      ]);
      // erro numa das consultas: nao mostra o contexto como se estivesse tudo em dia
      const falha = tarefasResp.error || parcelasResp.error || cronogramaResp.error;
      if (falha) throw falha;

      const tarefasAtrasadas = (tarefasResp.data || []).filter(
        (t: any) =>
          t.data_vencimento &&
          String(t.data_vencimento).split("T")[0] < hoje,
      );
      const valorVencido = (parcelasResp.data || []).reduce(
        (acc: number, p: any) => {
          const saldo = Math.max(
            Number(p.valor_previsto || 0) - Number(p.valor_realizado || 0),
            0,
          );
          if (saldo > 0 && p.data_prevista && p.data_prevista < hoje)
            return acc + saldo;
          return acc;
        },
        0,
      );
      const fasesAtrasadas = (cronogramaResp.data || []).filter(
        (f: any) =>
          f.status !== "concluido" &&
          f.status !== "cancelado" &&
          f.fim_previsto &&
          f.fim_previsto < hoje,
      );

      setContextoObraAta({
        tarefasAtrasadas,
        valorVencido,
        fasesAtrasadas,
      });
    } catch (error) {
      falhaAoCarregar("os dados da obra para a reunião", error);
      setContextoObraAta(null);
    } finally {
      setCarregandoContextoAta(false);
    }
  };

  // silencioso: recarga ao voltar para a tela (pega o rascunho que o robo da gravacao gravou nesse meio tempo)
  const iniciarOuRetomarSessaoAta = async (silencioso = false) => {
    try {
      const { data: sessaoAberta, error: errSessao } = await supabase
        .from("reunioes_sessoes")
        .select("id, data_reuniao")
        .eq("status", "em_andamento")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (errSessao) throw errSessao;

      if (!sessaoAberta) return;
      if (!silencioso && String(sessaoAberta.data_reuniao).slice(0, 10) === new Date().toLocaleDateString("sv-SE"))
        setAbaReunioes("nova");

      const { data: reunioesDaSessao, error: errReunioes } = await supabase
        .from("reunioes")
        .select(
          `id, id_obra, data_reuniao, resumo_geral, rascunho_gravacao, sugestao_gravacao, obras(codigo_externo, nome, id_responsavel, usuarios(nome)), ocorrencias(id, tipo, descricao), tarefas(id, titulo, descricao, data_vencimento, id_responsavel, prioridade, usuarios(nome))`,
        )
        .eq("id_sessao", sessaoAberta.id);
      if (errReunioes) throw errReunioes;

      if (!reunioesDaSessao || reunioesDaSessao.length === 0) {
        setIdSessaoAtaAtual(sessaoAberta.id);
        setReuniaoForm((prev: any) => ({
          ...prev,
          data_reuniao: sessaoAberta.data_reuniao,
        }));
        return;
      }

      const obrasRecuperadas = reunioesDaSessao.map((r: any) => ({
        id_reuniao: r.id,
        id_obra: r.id_obra,
        id_gestor: r.obras?.id_responsavel || null,
        nome_gestor: r.obras?.usuarios?.nome || "Sem gestor definido",
        data_reuniao: r.data_reuniao,
        nome_obra: r.obras
          ? `${r.obras.codigo_externo} - ${r.obras.nome}`
          : "Obra Não Identificada",
        resumo: r.resumo_geral,
        rascunho_gravacao: !!r.rascunho_gravacao,
        tem_sugestao: temItensSugestao(r.sugestao_gravacao),
        ocorrencias: r.ocorrencias || [],
        tarefas: (r.tarefas || []).map((t: any) => ({
          ...t,
          nome_responsavel: t.usuarios?.nome || "Geral",
        })),
      }));

      setIdSessaoAtaAtual(sessaoAberta.id);
      setReuniaoForm((prev: any) => ({
        ...prev,
        data_reuniao: sessaoAberta.data_reuniao,
      }));
      setObrasNaAtaAtual(obrasRecuperadas);
      const emRascunho = obrasRecuperadas.filter((o: any) => o.rascunho_gravacao).length;
      if (!silencioso || emRascunho > 0) onAviso(
        `Retomando ata em andamento (${obrasRecuperadas.length} obra(s) já registrada(s)).` +
          (emRascunho > 0 ? ` ${emRascunho} vieram da gravação e aguardam sua revisão.` : ""),
      );
    } catch (error) {
      falhaAoCarregar("a reunião", error);
    }
  };

  const adicionarOcorrencia = () => {
    if (!String(novaOcorrencia.descricao || "").trim()) {
      // o banco recusa descricao em branco
      setErrosCampos((prev) => ({ ...prev, ocorrencia: "Descreva a ocorrência." }));
      refDescricaoOcorrencia.current?.focus();
      return;
    }
    setListaOcorrencias([...listaOcorrencias, novaOcorrencia]);
    setNovaOcorrencia({ tipo: "avanco", descricao: "" });
  };

  // responsavel padrao das tarefas da ata = gestor da obra (decisao do Carlos em 14/12/2026); pode ser trocado
  const idGestorObra: string = (() => {
    const id = obrasLista.find((o) => o.id === reuniaoForm.id_obra)?.id_responsavel || "";
    return listaUsuarios.some((u) => u.id === id) ? String(id) : "";
  })();
  const responsavelNovaTarefa: string = novaTarefa.id_responsavel || idGestorObra;
  const nomeUsuario = (id: string) => listaUsuarios.find((u) => u.id === id)?.nome || "";

  // sugestao da gravacao: entra direto na lista da ata (antes so preenchia o formulario, e a segunda apagava a primeira)
  const responsavelSugestao = (t: any): string => t.responsavel_escolhido ?? idGestorObra;
  const tarefaDaSugestao = (t: any) => ({
    ...TAREFA_VAZIA,
    titulo: t.titulo || "",
    descricao: t.descricao || "",
    data_vencimento: t.data_vencimento || "",
    id_responsavel: responsavelSugestao(t),
    nome_responsavel: nomeUsuario(responsavelSugestao(t)),
    prioridade: t.prioridade || "normal",
  });
  const tarefasSugeridas: any[] = sugestaoGravacao?.tarefas ?? [];
  const definirTarefasSugeridas = (tarefas: any[]) => setSugestaoGravacao((atual) => (atual ? { ...atual, tarefas } : atual));
  const tirarTarefaSugerida = (i: number) => definirTarefasSugeridas(tarefasSugeridas.filter((_, j) => j !== i));
  const mudarTarefaSugerida = (i: number, campos: any) =>
    definirTarefasSugeridas(tarefasSugeridas.map((t, j) => (j === i ? { ...t, ...campos } : t)));
  const adicionarTarefaSugerida = (i: number) => {
    setListaTarefas([...listaTarefas, tarefaDaSugestao(tarefasSugeridas[i])]);
    tirarTarefaSugerida(i);
  };
  const adicionarTodasTarefasSugeridas = () => {
    const prontas = tarefasSugeridas.filter((t) => responsavelSugestao(t));
    setListaTarefas([...listaTarefas, ...prontas.map(tarefaDaSugestao)]);
    // sem responsavel (obra sem gestor) continua na sugestao para ser escolhido
    definirTarefasSugeridas(tarefasSugeridas.filter((t) => !responsavelSugestao(t)));
    if (prontas.length < tarefasSugeridas.length) onAviso("Escolha o responsável das tarefas que ficaram na sugestão.", "erro");
  };
  // leva uma tarefa para o formulario, sem apagar a que ja estiver sendo digitada nele
  const editarNoFormulario = (tarefa: any): boolean => {
    if (tarefaPendente()) {
      onAviso("Há uma tarefa no formulário ainda não adicionada. Adicione ou limpe antes de editar outra.", "erro");
      refTituloTarefa.current?.focus();
      return false;
    }
    setNovaTarefa({
      titulo: tarefa.titulo || "",
      descricao: tarefa.descricao || "",
      data_vencimento: tarefa.data_vencimento || "",
      id_responsavel: tarefa.id_responsavel || "",
      prioridade: tarefa.prioridade || "normal",
    });
    setTimeout(() => refTituloTarefa.current?.focus(), 0);
    return true;
  };

  const adicionarTarefa = () => {
    const faltaTitulo = !String(novaTarefa.titulo || "").trim();
    const faltaResp = !responsavelNovaTarefa;
    if (faltaTitulo || faltaResp) {
      setErrosCampos((prev) => ({
        ...prev,
        tituloTarefa: faltaTitulo ? "Informe o título." : undefined,
        responsavelTarefa: faltaResp ? "Escolha o responsável." : undefined,
      }));
      (faltaTitulo ? refTituloTarefa : refResponsavelTarefa).current?.focus();
      return;
    }
    setListaTarefas([
      ...listaTarefas,
      { ...novaTarefa, id_responsavel: responsavelNovaTarefa, nome_responsavel: nomeUsuario(responsavelNovaTarefa) },
    ]);
    setNovaTarefa(TAREFA_VAZIA);
  };

  // texto digitado nos campos de nova ocorrencia / nova tarefa sem clicar em "Adicionar"
  const ocorrenciaPendente = () => !!String(novaOcorrencia.descricao || "").trim();
  const tarefaPendente = () =>
    !!(String(novaTarefa.titulo || "").trim() || String(novaTarefa.descricao || "").trim());
  const formularioTemConteudo = () =>
    !!String(reuniaoForm.resumo_geral || "").trim() ||
    listaOcorrencias.length > 0 ||
    listaTarefas.length > 0 ||
    ocorrenciaPendente() ||
    tarefaPendente();

  const limparFormularioObra = () => {
    setReuniaoForm((prev: any) => ({
      ...prev,
      id_obra: "",
      resumo_geral: "",
    }));
    setListaOcorrencias([]);
    setListaTarefas([]);
    setNovaOcorrencia({ tipo: "avanco", descricao: "" });
    setNovaTarefa(TAREFA_VAZIA);
    setAtaEmEdicao(null);
    setSugestaoGravacao(null);
    setContextoObraAta(null);
    setErrosCampos({});
  };

  // Antes de salvar: o que ficou digitado e nao foi adicionado nao some calado (A9).
  // Devolve as listas a gravar, ou null para voltar ao formulario.
  const resolverItensPendentes = async (): Promise<{ ocorrencias: any[]; tarefas: any[] } | null> => {
    const temOc = ocorrenciaPendente();
    const temTar = tarefaPendente();
    if (!temOc && !temTar)
      return { ocorrencias: listaOcorrencias, tarefas: listaTarefas };
    const oque =
      temOc && temTar
        ? "uma ocorrência e uma tarefa digitadas que ainda não foram adicionadas"
        : temOc
          ? "uma ocorrência digitada que ainda não foi adicionada"
          : "uma tarefa digitada que ainda não foi adicionada";
    const faltaTitulo = temTar && !String(novaTarefa.titulo || "").trim();
    const faltaResponsavel = temTar && !responsavelNovaTarefa;
    const tarefaIncompleta = faltaTitulo || faltaResponsavel;
    const adicionar = await confirmar({
      titulo: `Há ${oque}`,
      texto: tarefaIncompleta
        ? `Para adicionar a tarefa falta ${faltaTitulo && faltaResponsavel ? "o título e o responsável" : faltaTitulo ? "o título" : "o responsável"}.`
        : "Você pode adicionar e salvar tudo junto.",
      rotuloConfirmar: tarefaIncompleta ? "Completar a tarefa" : "Adicionar e salvar",
      rotuloCancelar: "Não adicionar",
    });
    if (adicionar) {
      if (tarefaIncompleta) {
        setErrosCampos((prev) => ({
          ...prev,
          tituloTarefa: faltaTitulo ? "Informe o título." : undefined,
          responsavelTarefa: faltaResponsavel ? "Escolha o responsável." : undefined,
        }));
        (faltaTitulo ? refTituloTarefa : refResponsavelTarefa).current?.focus();
        return null;
      }
      const ocorrencias = temOc ? [...listaOcorrencias, novaOcorrencia] : listaOcorrencias;
      const tarefas = temTar
        ? [
            ...listaTarefas,
            {
              ...novaTarefa,
              id_responsavel: responsavelNovaTarefa,
              nome_responsavel: nomeUsuario(responsavelNovaTarefa),
            },
          ]
        : listaTarefas;
      // ja entra na lista da tela: se a gravacao falhar, o item continua visivel
      setListaOcorrencias(ocorrencias);
      setListaTarefas(tarefas);
      if (temOc) setNovaOcorrencia({ tipo: "avanco", descricao: "" });
      if (temTar) setNovaTarefa(TAREFA_VAZIA);
      return { ocorrencias, tarefas };
    }
    // descartar exige clique explicito (Esc / fechar no dialogo = voltar)
    const descartar = await confirmar({
      titulo: "Salvar sem o que não foi adicionado?",
      texto: "O texto digitado e não adicionado será descartado.",
      rotuloConfirmar: "Salvar sem adicionar",
      rotuloCancelar: "Voltar",
      perigo: true,
    });
    if (!descartar) {
      (temOc ? refDescricaoOcorrencia : refTituloTarefa).current?.focus();
      return null;
    }
    return { ocorrencias: listaOcorrencias, tarefas: listaTarefas };
  };

  async function salvarReuniaoObra() {
    if (!reuniaoForm.id_obra) {
      setErrosCampos((prev) => ({ ...prev, obra: "Selecione a obra." }));
      return onAviso("Selecione uma obra.", "erro");
    }
    const itens = await resolverItensPendentes();
    if (!itens) return;
    const emEdicao = ataEmEdicao;
    // chave do rascunho desta obra (a tela muda depois de salvar)
    const chaveRascunhoSalvando = chaveRascunhoAtual;
    setCarregando(true);
    try {
      const obraSelecionada = obrasLista.find(
        (o) => o.id === reuniaoForm.id_obra,
      );

      // uma transacao no banco (salvar_ata): sessao (se for a 1a obra), reuniao, ocorrencias e tarefas
      // gravam juntas ou nada grava. Editando, a reuniao e atualizada no lugar; tarefa tirada da ata
      // continua ativa no quadro (so desligada da ata) e as ja criadas nao sao duplicadas.
      const { data: salva, error: errSalvar } = await supabase.rpc("salvar_ata", {
        p_ata: {
          id_reuniao: emEdicao?.idReuniao || null,
          versao: emEdicao?.versao || null,
          id_sessao: idSessaoAtaAtual,
          id_obra: reuniaoForm.id_obra,
          data_reuniao: reuniaoForm.data_reuniao,
          resumo_geral: reuniaoForm.resumo_geral,
          ocorrencias: itens.ocorrencias.map((o) => ({
            id: o.id || null,
            tipo: o.tipo,
            descricao: o.descricao,
          })),
          tarefas: itens.tarefas.map((t) => ({
            id: t.id || null,
            titulo: t.titulo,
            descricao: t.descricao || null,
            data_vencimento: t.data_vencimento || null,
            id_responsavel: t.id_responsavel || null,
            prioridade: t.prioridade || "normal",
          })),
        },
      });
      if (errSalvar) {
        // a obra sumiu da ata (reaberta pelo app antigo em outra tela): sai do modo edicao; o texto fica
        // na tela e o proximo "Salvar" grava como obra nova
        if (emEdicao && errSalvar.code === "P0002") {
          setAtaEmEdicao(null);
          setObrasNaAtaAtual((prev: any) =>
            prev.filter((ob: any) => ob.id_reuniao !== emEdicao.idReuniao),
          );
          onAviso(`${mensagemErro(errSalvar)} Clique em salvar de novo para gravar o que está na tela.`, "erro");
          return;
        }
        throw errSalvar;
      }
      if (!salva?.id_reuniao) throw new Error("A gravação não retornou a reunião.");
      setIdSessaoAtaAtual(salva.id_sessao);
      // gravado no banco: o rascunho deste navegador nao serve mais
      descartarRascunho(chaveRascunhoSalvando);

      const nomeObra = obraSelecionada
        ? `${obraSelecionada.codigo_externo} - ${obraSelecionada.nome}`
        : "Obra Não Identificada";
      const idsNovas: string[] = salva.tarefas_novas || [];
      (salva.tarefas || [])
        .filter((t: any) => idsNovas.includes(t.id))
        .forEach((tarefaCriada: any) => {
          enviarEmailAtribuicaoTarefa(tarefaCriada.id, {
            titulo: tarefaCriada.titulo,
            descricao: tarefaCriada.descricao,
            data_vencimento: tarefaCriada.data_vencimento,
            id_responsavel: tarefaCriada.id_responsavel,
            nome_obra: obraSelecionada ? nomeObra : undefined,
          });
        });

      // o registro vem do banco (com ids): reabrir de novo reaproveita ocorrencias e tarefas
      const registroObraAta = {
        id_reuniao: salva.id_reuniao,
        id_obra: obraSelecionada?.id || salva.id_obra,
        id_gestor: obraSelecionada?.id_responsavel || null,
        nome_gestor: obraSelecionada?.usuarios?.nome || "Sem gestor definido",
        data_reuniao: salva.data_reuniao,
        nome_obra: nomeObra,
        resumo: salva.resumo_geral,
        rascunho_gravacao: false,
        tem_sugestao: false,
        ocorrencias: salva.ocorrencias || [],
        tarefas: salva.tarefas || [],
      };
      setObrasNaAtaAtual((prev: any[]) =>
        prev.some((ob: any) => ob.id_reuniao === registroObraAta.id_reuniao)
          ? prev.map((ob: any) =>
              ob.id_reuniao === registroObraAta.id_reuniao ? registroObraAta : ob,
            )
          : [...prev, registroObraAta],
      );

      const naoReligadas = Number(salva.tarefas_nao_religadas || 0);
      if (naoReligadas > 0)
        onAviso(
          `${obraSelecionada?.nome || "Obra"} salva, mas ${naoReligadas} tarefa(s) já criada(s) não voltaram para a ata (elas continuam no quadro de tarefas).`,
          "erro",
        );
      else
        onAviso(
          emEdicao
            ? `${obraSelecionada?.nome || "Obra"}: alterações salvas!`
            : `${obraSelecionada?.nome || "Obra"} salva! Vá para a próxima.`,
        );
      limparFormularioObra();
      setTelaAtiva("reunioes");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error: any) {
      // nada foi gravado (transacao unica): o que esta na tela continua para tentar de novo
      onAviso("Não foi possível salvar: " + mensagemErro(error, "erro desconhecido."), "erro");
    } finally {
      setCarregando(false);
    }
  }

  // Reabrir so carrega a ata gravada no formulario: nada e apagado no banco. A versao gravada continua
  // valendo ate salvar (recarregar a pagina ou cancelar nao perde nada).
  const editarRegistroAta = async (registro: any) => {
    if (ataEmEdicao?.idReuniao === registro.id_reuniao) return;
    if (formularioTemConteudo()) {
      const emAndamento = ataEmEdicao
        ? ataEmEdicao.nomeObra
        : (() => {
            const o = obrasLista.find((ob) => ob.id === reuniaoForm.id_obra);
            return o ? `${o.codigo_externo} - ${o.nome}` : "";
          })();
      if (
        !(await confirmar({
          titulo: `Abrir ${registro.nome_obra} para edição?`,
          texto: `O que está digitado agora${emAndamento ? ` (${emAndamento})` : ""} ainda não foi salvo e será descartado.`,
          rotuloConfirmar: "Descartar e abrir",
          rotuloCancelar: "Voltar",
          perigo: true,
        }))
      )
        return;
      descartarRascunho(chaveRascunhoAtual);
    }
    setCarregando(true);
    try {
      const { data: ata, error } = await supabase.rpc("ata_para_edicao", {
        p_id_reuniao: registro.id_reuniao,
      });
      if (error) throw error;

      // base do rascunho = versao gravada (antes do setState: o efeito do rascunho le isto ao trocar a chave)
      baseRascunhoRef.current = {
        chave: chaveRascunho({
          usuario: usuarioAtual?.id,
          idObra: ata.id_obra,
          dataReuniao: ata.data_reuniao,
          idReuniao: ata.id_reuniao,
        }),
        json: serializarConteudo(
          montarConteudo({
            data_reuniao: ata.data_reuniao || new Date().toISOString().split("T")[0],
            resumo_geral: ata.resumo_geral || "",
            ocorrencias: ata.ocorrencias || [],
            tarefas: ata.tarefas || [],
            novaOcorrencia: { tipo: "avanco", descricao: "" },
            novaTarefa: TAREFA_VAZIA,
          }),
        ),
      };

      setGestorSelecionadoAta(registro.id_gestor || "");
      setReuniaoForm({
        id_obra: ata.id_obra,
        data_reuniao: ata.data_reuniao || new Date().toISOString().split("T")[0],
        resumo_geral: ata.resumo_geral || "",
      });
      setListaOcorrencias(ata.ocorrencias || []);
      setListaTarefas(ata.tarefas || []);
      setNovaOcorrencia({ tipo: "avanco", descricao: "" });
      setNovaTarefa(TAREFA_VAZIA);
      setAtaEmEdicao({
        idReuniao: ata.id_reuniao,
        versao: ata.versao,
        nomeObra: registro.nome_obra,
      });
      // traz o comeco do formulario para a tela (lista clicada com a pagina rolada, ou celular)
      setTimeout(() => {
        const topo = refFormulario.current?.getBoundingClientRect().top;
        if (topo !== undefined && (topo < 0 || topo > window.innerHeight * 0.6))
          refFormulario.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 0);
      const sug = ata.sugestao_gravacao;
      setSugestaoGravacao(
        temItensSugestao(sug)
          ? { resumo: sug.resumo || null, ocorrencias: sug.ocorrencias || [], tarefas: sug.tarefas || [] }
          : null,
      );
      onAviso(
        ata.rascunho_gravacao
          ? "Rascunho da gravação aberto. Confira o resumo, adicione as sugestões que valem e salve."
          : "Obra aberta para edição. A versão gravada continua valendo até você salvar.",
      );
    } catch (error: any) {
      onAviso("Não foi possível abrir a obra para edição: " + mensagemErro(error), "erro");
    } finally {
      setCarregando(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const cancelarEdicaoAta = async () => {
    if (
      !(await confirmar({
        titulo: "Cancelar a edição?",
        texto: "As alterações feitas na tela são descartadas. A versão gravada continua como estava.",
        rotuloConfirmar: "Descartar alterações",
        rotuloCancelar: "Continuar editando",
        perigo: true,
      }))
    )
      return;
    descartarRascunho(chaveRascunhoAtual);
    limparFormularioObra();
  };

  const agruparObrasPorGestor = (lista: any[]) => {
    const grupos = new Map<string, any[]>();
    lista.forEach((obra) => {
      const chave = obra.nome_gestor || "Sem gestor definido";
      if (!grupos.has(chave)) grupos.set(chave, []);
      grupos.get(chave)!.push(obra);
    });
    return Array.from(grupos.entries())
      .sort((a, b) => a[0].localeCompare(b[0], "pt-BR"))
      .map(([nomeGestor, obras]) => ({ nomeGestor, obras }));
  };

  // logistica nao recebe a ata (pedido do Carlos em 26/10/2026)
  const destinatariosAta = () => {
    const emails = listaUsuarios
      .filter((u) =>
        ["admin", "coordenador", "engenheiro", "gestor"].includes(u.perfil || ""),
      )
      .map((u) => u.email)
      .filter(Boolean);
    return [...new Set(emails)] as string[];
  };

  const enviarAtaPorEmailResend = async (
    listaObras: any[],
    dataAta: string,
    resumoGravacao?: string | null,
  ) => {
    const destinatarios = destinatariosAta();
    if (destinatarios.length === 0)
      return { ok: false, erro: "Nenhum destinatário com e-mail cadastrado." };
    try {
      // dataAta vem como DD/MM/AAAA; o endereco da reuniao usa AAAA-MM-DD
      const [dia, mes, ano] = dataAta.split("/");
      const html = montarHtmlAta(
        listaObras,
        dataAta,
        resumoGravacao === undefined ? gravacaoAta?.resumo : resumoGravacao,
        ano && mes && dia ? `${window.location.origin}/reunioes/${ano}-${mes}-${dia}` : window.location.origin,
      );
      // Vai para a fila; o robo envia pelo Gmail do Gestao de Obras na proxima rodada.
      const { error } = await supabase.rpc("enfileirar_email", {
        p_para: destinatarios,
        p_assunto: `Ata de Reunião de Obras - ${dataAta}`,
        p_html: html,
        p_origem: "ata",
      });
      if (error) throw error;
      return { ok: true, destinatarios };
    } catch (error: any) {
      return {
        ok: false,
        erro: mensagemErro(error, "Erro ao enviar e-mail."),
        destinatarios,
      };
    }
  };

  const gerarAtaFinal = async () => {
    if (obrasNaAtaAtual.length === 0)
      return onAviso("Você não salvou obras.", "erro");
    // a ata sai com o que esta gravado: avisa se ha edicao ou obra digitada e nao salva
    if (ataEmEdicao || formularioTemConteudo()) {
      if (
        !(await confirmar({
          titulo: "Há uma obra na tela que não foi salva",
          texto: ataEmEdicao
            ? `As alterações em ${ataEmEdicao.nomeObra} não foram salvas: a ata sai com a versão gravada antes.`
            : "O que está digitado no formulário não entra na ata.",
          rotuloConfirmar: "Fechar a ata assim mesmo",
          rotuloCancelar: "Voltar",
          perigo: true,
        }))
      )
        return;
      descartarRascunho(chaveRascunhoAtual);
      limparFormularioObra();
    }
    const semRevisar = obrasNaAtaAtual.filter((ob: any) => ob.rascunho_gravacao || ob.tem_sugestao);
    if (semRevisar.length > 0) {
      if (
        !(await confirmar({
          titulo: `${semRevisar.length} obra(s) da gravação ainda sem revisão`,
          texto:
            semRevisar.map((ob: any) => ob.nome_obra).join("; ") +
            ". Os rascunhos entram na ata só com o resumo; as ocorrências e tarefas sugeridas ficam de fora.",
          rotuloConfirmar: "Fechar a ata assim mesmo",
          rotuloCancelar: "Voltar e revisar",
          perigo: true,
        }))
      )
        return;
    }
    const dataHj = formatarDataSegura(reuniaoForm.data_reuniao);
    let textoAta = `ATA DE REUNIÃO DE OBRAS - KALTER\nData: ${dataHj}\n\n`;
    agruparObrasPorGestor(obrasNaAtaAtual).forEach(({ nomeGestor, obras }) => {
      textoAta += `\n##########################################\nGESTOR: ${nomeGestor.toUpperCase()}\n##########################################\n`;
      obras.forEach((obra) => {
        textoAta += `\n==========================================\nOBRA: ${obra.nome_obra.toUpperCase()}\n==========================================\n`;
        if (obra.resumo) textoAta += `Resumo: ${obra.resumo}\n\n`;
        if (obra.ocorrencias.length > 0) {
          textoAta += `[ Ocorrências ]\n`;
          obra.ocorrencias.forEach(
            (oc: any) =>
              (textoAta += `- (${labelOcorrencia(oc.tipo).toUpperCase()}): ${oc.descricao}\n`),
          );
          textoAta += `\n`;
        }
        if (obra.tarefas.length > 0) {
          textoAta += `[ Tarefas ]\n`;
          obra.tarefas.forEach(
            (t: any) =>
              (textoAta += `- ${t.titulo} (Resp: ${t.nome_responsavel} | Prazo: ${formatarDataSegura(t.data_vencimento)})\n`),
          );
          textoAta += `\n`;
        }
      });
    });
    setAtaGerada(textoAta);
    setModalAtaAberto(true);
    setStatusEnvioEmailAta(null);

    if (idSessaoAtaAtual) {
      const { error: errFechar } = await supabase
        .from("reunioes_sessoes")
        .update({ status: "fechada", fechada_at: new Date().toISOString() })
        .eq("id", idSessaoAtaAtual);
      if (errFechar)
        onAviso(`A ata foi gerada, mas a sessão da reunião não foi fechada no banco: ${mensagemErro(errFechar)}`, "erro");
    }

    setEnviandoEmailAta(true);
    const resultado = await enviarAtaPorEmailResend(obrasNaAtaAtual, dataHj);
    setEnviandoEmailAta(false);
    setStatusEnvioEmailAta(resultado);
    if (resultado.ok) {
      onAviso("Ata enviada por e-mail automaticamente!");
    } else {
      onAviso(
        `Ata gerada, mas o envio automático falhou: ${resultado.erro}`,
        "erro",
      );
    }
  };

  const reenviarAtaPorEmail = async () => {
    setEnviandoEmailAta(true);
    const dataHj = formatarDataSegura(reuniaoForm.data_reuniao);
    const resultado = await enviarAtaPorEmailResend(obrasNaAtaAtual, dataHj);
    setEnviandoEmailAta(false);
    setStatusEnvioEmailAta(resultado);
    onAviso(
      resultado.ok ? "Ata reenviada!" : `Falha ao reenviar: ${resultado.erro}`,
      resultado.ok ? "sucesso" : "erro",
    );
  };

  const fecharModalAta = () => {
    setModalAtaAberto(false);
    setObrasNaAtaAtual([]);
    setIdSessaoAtaAtual(null);
    setGestorSelecionadoAta("");
    setStatusEnvioEmailAta(null);
    setAbaReunioes("historico");
    setVersaoHistoricoReunioes((v) => v + 1);
  };

  const gestoresComObrasAta: [string, string][] = Array.from(
    new Map(
      obrasLista
        .filter((o: any) => o.id_responsavel)
        .map((o: any) => [
          o.id_responsavel as string,
          (o.usuarios?.nome || "Sem nome") as string,
        ]),
    ).entries(),
  ).sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));

  // rascunho: grava ~800 ms depois da ultima mudanca; trocar de obra/data grava o que estava agendado na chave antiga
  useEffect(() => {
    if (!chaveRascunhoAtual || !usuarioIdAtual || rascunhoPausado) return;
    const obra = obrasLista.find((o) => o.id === reuniaoForm.id_obra);
    pendenteRascunhoRef.current = {
      chave: chaveRascunhoAtual,
      rascunho: temAlteracao(conteudoRascunhoAtual, baseRascunhoDa(chaveRascunhoAtual))
        ? {
            v: VERSAO_RASCUNHO,
            usuario: usuarioIdAtual,
            idObra: reuniaoForm.id_obra,
            nomeObra: ataEmEdicao?.nomeObra || (obra ? `${obra.codigo_externo} - ${obra.nome}` : ""),
            dataReuniao: reuniaoForm.data_reuniao,
            idReuniao: ataEmEdicao?.idReuniao || null,
            versaoBase: ataEmEdicao?.versao || null,
            salvoEm: Date.now(),
            conteudo: conteudoRascunhoAtual,
          }
        : null,
    };
    const t = setTimeout(gravarRascunhoPendente, 800);
    return () => {
      clearTimeout(t);
      gravarRascunhoPendente();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaveRascunhoAtual, conteudoRascunhoJson, rascunhoPausado]);

  // Ao abrir uma obra/ata (a chave mudou): procura rascunho e decide restaurar, perguntar ou nada.
  // Declarado DEPOIS do efeito de gravar: zera o que ele acabou de agendar quando restaura/pergunta.
  useEffect(() => {
    const anterior = chaveAnteriorRascunhoRef.current;
    if (chaveRascunhoAtual) chaveAnteriorRascunhoRef.current = chaveRascunhoAtual;
    if (avisoRascunhoRef.current && avisoRascunhoRef.current.chave !== chaveRascunhoAtual)
      definirAvisoRascunho(null);
    if (!chaveRascunhoAtual) return;
    const arm = armazenamentoRef.current;
    const agora = Date.now();
    const r = lerRascunho(arm, chaveRascunhoAtual, agora);
    setUltimoRascunho(r ? { chave: chaveRascunhoAtual, em: r.salvoEm } : null);
    const decisao = decidirRestauracao({
      rascunho: r,
      conteudoAtual: conteudoRascunhoAtual,
      baseJson: baseRascunhoDa(chaveRascunhoAtual),
      versaoBanco: ataEmEdicao?.versao || null,
    });
    if (decisao.acao === "nenhuma" || !r) {
      // texto levado para outra obra/data (trocou no seletor): o rascunho vai junto, nao fica copia na antiga
      if (anterior && anterior !== chaveRascunhoAtual && !conteudoVazio(conteudoRascunhoAtual)) {
        const velho = lerRascunho(arm, anterior, agora);
        if (
          velho &&
          serializarConteudo({ ...velho.conteudo, data_reuniao: conteudoRascunhoAtual.data_reuniao }) ===
            conteudoRascunhoJson
        )
          apagarRascunho(arm, anterior);
      }
      return;
    }
    pendenteRascunhoRef.current = null;
    if (decisao.acao === "restaurar") {
      aplicarConteudoRascunho(r.conteudo);
      definirAvisoRascunho({
        chave: chaveRascunhoAtual,
        tipo: "restaurado",
        rascunho: r,
        anterior: conteudoRascunhoAtual,
      });
    } else {
      definirAvisoRascunho({
        chave: chaveRascunhoAtual,
        tipo: "perguntar",
        motivo: decisao.motivo,
        rascunho: r,
        anterior: conteudoRascunhoAtual,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaveRascunhoAtual]);

  // sair da pagina / trocar de app no celular: grava na hora o que estava esperando o debounce
  useEffect(() => {
    const aoEsconder = () => {
      if (document.visibilityState === "hidden") gravarRascunhoPendente();
    };
    window.addEventListener("pagehide", gravarRascunhoPendente);
    document.addEventListener("visibilitychange", aoEsconder);
    return () => {
      window.removeEventListener("pagehide", gravarRascunhoPendente);
      document.removeEventListener("visibilitychange", aoEsconder);
    };
  }, []);

  // rascunhos com mais de 14 dias somem ao abrir a tela
  useEffect(() => {
    if (ativa) limparRascunhosVencidos(armazenamentoRef.current, Date.now());
  }, [ativa]);

  // outros rascunhos deste usuario na mesma reuniao (para achar depois de recarregar a pagina)
  const outrosRascunhos = useMemo(
    () =>
      listarRascunhosDoUsuario(armazenamentoRef.current, usuarioIdAtual, Date.now())
        .filter((x) => x.chave !== chaveRascunhoAtual)
        .filter((x) =>
          x.rascunho.idReuniao
            ? obrasNaAtaAtual.some((ob: any) => ob.id_reuniao === x.rascunho.idReuniao)
            : x.rascunho.dataReuniao === reuniaoForm.data_reuniao,
        ),
    // ultimoRascunho/avisoRascunho: rele depois de gravar ou descartar
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [usuarioIdAtual, chaveRascunhoAtual, reuniaoForm.data_reuniao, obrasNaAtaAtual, ultimoRascunho, avisoRascunho],
  );

  const abrirOutroRascunho = (r: RascunhoAta) => {
    if (r.idReuniao) {
      const registro = obrasNaAtaAtual.find((ob: any) => ob.id_reuniao === r.idReuniao);
      if (registro) editarRegistroAta(registro);
      return;
    }
    setGestorSelecionadoAta("");
    setErrosCampos((prev) => ({ ...prev, obra: undefined }));
    setReuniaoForm((prev: any) => ({ ...prev, id_obra: r.idObra }));
  };

  const descartarRascunhoDoAviso = () => {
    const aviso = avisoRascunhoRef.current;
    if (!aviso) return;
    pendenteRascunhoRef.current = null;
    apagarRascunho(armazenamentoRef.current, aviso.chave);
    setUltimoRascunho(null);
    // restaurado: volta ao que estava antes; pergunta: a tela ja esta com o que estava antes
    if (aviso.tipo === "restaurado") aplicarConteudoRascunho(aviso.anterior);
    definirAvisoRascunho(null);
  };

  const usarRascunhoDoAviso = () => {
    const aviso = avisoRascunhoRef.current;
    if (!aviso) return;
    aplicarConteudoRascunho(aviso.rascunho.conteudo);
    definirAvisoRascunho({ ...aviso, tipo: "restaurado", motivo: undefined });
  };

  useEffect(() => {
    if (!ativa || !usuarioAtual) return;
    if (!idSessaoAtaAtual && obrasNaAtaAtual.length === 0) iniciarOuRetomarSessaoAta();
    // ja tinha sessao: relê sem mexer no que esta sendo digitado
    else if (!ataEmEdicao && !formularioTemConteudo()) iniciarOuRetomarSessaoAta(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ativa, usuarioAtual]);

  useEffect(() => {
    if (!ativa || !reuniaoForm.data_reuniao) return;
    let cancelado = false;
    supabase
      .from("reunioes_sessoes")
      .select("resumo_gravacao, gravacao_duracao_seg")
      .eq("data_reuniao", reuniaoForm.data_reuniao)
      .not("resumo_gravacao", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelado) return;
        setGravacaoAta(
          data?.resumo_gravacao
            ? {
                resumo: data.resumo_gravacao,
                duracaoSeg: data.gravacao_duracao_seg ?? null,
              }
            : null,
        );
      });
    return () => {
      cancelado = true;
    };
  }, [ativa, reuniaoForm.data_reuniao]);

  // obra pre-selecionada no formulario (antes feito no buscarObras do App)
  useEffect(() => {
    if (obrasLista.length > 0 && !reuniaoForm.id_obra)
      setReuniaoForm((prev: any) => ({ ...prev, id_obra: obrasLista[0].id }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [obrasLista]);

  // contexto da obra escolhida (tarefas, parcelas, cronograma) para a conversa
  useEffect(() => {
    if (ativa && reuniaoForm.id_obra) buscarContextoObraAta(reuniaoForm.id_obra);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reuniaoForm.id_obra, ativa]);

  const salvarDesabilitado =
    carregando ||
    !reuniaoForm.id_obra ||
    (!ataEmEdicao && obrasNaAtaAtual.some((ob) => ob.id_obra === reuniaoForm.id_obra));
  const sugestoesPendentes = sugestaoGravacao
    ? (sugestaoGravacao.resumo ? 1 : 0) + sugestaoGravacao.ocorrencias.length + sugestaoGravacao.tarefas.length
    : 0;
  // as que ainda tem algo da gravacao para revisar vem primeiro
  const paraRevisar = (ob: { rascunho_gravacao?: boolean; tem_sugestao?: boolean }) => !!(ob.rascunho_gravacao || ob.tem_sugestao);
  const obrasDaAtaOrdenadas = [...obrasNaAtaAtual].sort((a, b) => Number(paraRevisar(b)) - Number(paraRevisar(a)));
  const obrasParaRevisar = obrasNaAtaAtual.filter(paraRevisar).length;

  return (
    <>
      {ativa && (
        <div className={`animate-in fade-in dash-main-wrapper max-w-full flex flex-col items-start gap-4 ${abaReunioes === "historico" ? "xl:h-full xl:min-h-0" : ""}`}>
          <div className="w-full flex flex-wrap items-end justify-between gap-3 shrink-0">
            <h2 className="text-2xl md:text-3xl font-bold text-slate-800">
              Reuniões
            </h2>
            <div className="inline-flex rounded-lg border overflow-hidden text-sm bg-white">
              {(
                [
                  ["historico", "Reuniões anteriores"],
                  ["nova", "Nova reunião"],
                ] as const
              ).map(([valor, rotulo]) => (
                <button
                  key={valor}
                  onClick={() => setAbaReunioes(valor)}
                  className={`px-4 py-2 font-semibold transition ${abaReunioes === valor ? "bg-[#2A6377] text-white" : "text-slate-600 hover:bg-slate-50"}`}
                >
                  {rotulo}
                  {valor === "nova" && idSessaoAtaAtual ? " •" : ""}
                </button>
              ))}
            </div>
          </div>
          {abaReunioes === "historico" ? (
            <ReunioesHistorico
              recarregar={versaoHistoricoReunioes}
              selecao={dataReuniaoSelecionada}
              onSelecionar={setDataReuniaoSelecionada}
              onBaixarPdf={gerarVisualPDF}
              onReenviarEmail={enviarAtaPorEmailResend}
              onAviso={onAviso}
            />
          ) : (
            <>
          <div className="bg-white p-4 md:p-6 rounded-xl shadow-sm border mb-2 border-l-4 border-l-[#2A6377] w-full max-w-full">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 max-w-full">
              <div className="flex-1 max-w-full grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-2 max-w-full">
                    1. Selecione o Gestor
                  </label>
                  <select
                    className="w-full border rounded-lg p-3 outline-none focus:border-[#2A6377] font-bold bg-gray-50 max-w-full"
                    value={gestorSelecionadoAta}
                    disabled={!!ataEmEdicao}
                    onChange={(e) => {
                      setGestorSelecionadoAta(e.target.value);
                      setReuniaoForm({ ...reuniaoForm, id_obra: "" });
                    }}
                  >
                    <option value="">Todos os gestores</option>
                    {gestoresComObrasAta.map(([id, nome]) => (
                      <option key={id} value={id}>
                        {nome}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="reuniao-obra" className="block text-sm font-medium mb-2 max-w-full">
                    2. Selecione a Obra <span className="text-red-600" aria-hidden="true">*</span>
                  </label>
                  <select
                    id="reuniao-obra"
                    className={`w-full border rounded-lg p-3 outline-none focus:border-[#2A6377] font-bold bg-gray-50 max-w-full ${errosCampos.obra ? "border-red-500" : ""}`}
                    value={reuniaoForm.id_obra}
                    disabled={!!ataEmEdicao}
                    aria-required="true"
                    aria-invalid={!!errosCampos.obra}
                    onChange={(e) => {
                      limparErroCampo("obra");
                      setReuniaoForm({
                        ...reuniaoForm,
                        id_obra: e.target.value,
                      });
                    }}
                  >
                    <option value="">
                      {gestorSelecionadoAta
                        ? "Selecione…"
                        : "Selecione um gestor primeiro (ou escolha aqui)"}
                    </option>
                    {obrasLista
                      .filter(
                        (obra) =>
                          !gestorSelecionadoAta ||
                          obra.id_responsavel === gestorSelecionadoAta,
                      )
                      .map((obra) => {
                        const jaSalva = obrasNaAtaAtual.some(
                          (ob: any) => ob.id_obra === obra.id,
                        );
                        return (
                          <option key={obra.id} value={obra.id}>
                            {jaSalva ? "✅ [SALVA] " : ""}
                            {obra.codigo_externo} - {obra.nome}
                          </option>
                        );
                      })}
                  </select>
                  {errosCampos.obra && (
                    <p className="text-red-600 text-xs mt-1 font-semibold">{errosCampos.obra}</p>
                  )}
                  {!ataEmEdicao && obrasNaAtaAtual.some(
                    (ob: any) => ob.id_obra === reuniaoForm.id_obra,
                  ) && (
                    <p className="text-amber-600 text-xs mt-1 font-bold w-full">
                      ⚠️ Esta obra já foi registrada. Para alterar, clique
                      nela na lista Obras desta ata.
                    </p>
                  )}
                </div>
              </div>
              <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto max-w-full">
                <button
                  onClick={salvarReuniaoObra}
                  disabled={salvarDesabilitado}
                  className="bg-[#2A6377]/10 text-[#2A6377] px-6 py-3 rounded-lg font-bold flex justify-center items-center gap-2 disabled:opacity-50 flex-1 w-full sm:w-auto max-w-full"
                >
                  <Loader2
                    className={`animate-spin shrink-0 ${carregando ? "block" : "hidden"}`}
                    size={18}
                  />
                  <Save
                    size={18}
                    className={`shrink-0 ${carregando ? "hidden" : "block"}`}
                  />{" "}
                  {ataEmEdicao ? "Salvar Alterações" : "Salvar Obra na Ata"}
                </button>
                <button
                  onClick={gerarAtaFinal}
                  disabled={obrasNaAtaAtual.length === 0}
                  className="bg-[#2A6377] text-white px-6 py-3 rounded-lg font-bold flex justify-center items-center gap-2 shadow-md disabled:opacity-50 flex-1 w-full sm:w-auto max-w-full"
                >
                  <Mail size={18} className="shrink-0" /> Fechar Ata & PDF
                </button>
              </div>
            </div>
            {ataEmEdicao && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-3 py-2 text-sm">
                <span>
                  Editando <strong>{ataEmEdicao.nomeObra}</strong>. A versão gravada continua valendo até você salvar.
                </span>
                <button
                  onClick={cancelarEdicaoAta}
                  disabled={carregando}
                  className="text-xs font-bold px-3 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 disabled:opacity-50"
                >
                  Cancelar edição
                </button>
              </div>
            )}
            {avisoRascunho && avisoRascunho.chave === chaveRascunhoAtual && (() => {
              const quando = formatarMomentoRascunho(avisoRascunho.rascunho.salvoEm);
              const perguntando = avisoRascunho.tipo === "perguntar";
              return (
                <div
                  role="status"
                  className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm border ${perguntando ? "bg-amber-50 border-amber-300 text-amber-900" : "bg-sky-50 border-sky-200 text-sky-900"}`}
                >
                  <span className="min-w-0">
                    {perguntando
                      ? avisoRascunho.motivo === "alterada_no_banco"
                        ? `Você tem um rascunho desta obra de ${quando.dia} às ${quando.hora}, mas a ata gravada foi alterada por outra pessoa depois dele. A tela mostra a versão gravada atual. Se usar o rascunho, ao salvar ele substitui essa versão.`
                        : `Há um rascunho desta obra de ${quando.dia} às ${quando.hora} que ainda não foi salvo, diferente do que está na tela agora.`
                      : `Recuperamos o que você tinha digitado em ${quando.dia} às ${quando.hora} e ainda não foi salvo.`}
                    <span className="block text-xs opacity-80">
                      O rascunho fica só neste navegador (não aparece em outro computador ou celular).
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-2 shrink-0">
                    {perguntando ? (
                      <button
                        onClick={usarRascunhoDoAviso}
                        className="text-xs font-bold px-3 py-1.5 rounded-lg border border-amber-400 bg-white hover:bg-amber-100"
                      >
                        Usar o rascunho
                      </button>
                    ) : (
                      <button
                        onClick={() => definirAvisoRascunho(null)}
                        className="text-xs font-bold px-3 py-1.5 rounded-lg border border-sky-300 bg-white hover:bg-sky-100"
                      >
                        Manter
                      </button>
                    )}
                    <button
                      onClick={descartarRascunhoDoAviso}
                      className="text-xs font-bold px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100"
                    >
                      Descartar rascunho
                    </button>
                  </span>
                </div>
              );
            })()}
            {chaveRascunhoAtual && !(avisoRascunho && avisoRascunho.chave === chaveRascunhoAtual) && (
              <p className="mt-3 text-xs text-slate-500">
                {ultimoRascunho && ultimoRascunho.chave === chaveRascunhoAtual
                  ? `Rascunho salvo neste computador às ${formatarMomentoRascunho(ultimoRascunho.em).hora}. `
                  : "O que você digitar fica guardado como rascunho até salvar. "}
                Ele fica só neste navegador (não aparece em outro computador ou celular).
              </p>
            )}
            {outrosRascunhos.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <span>Também há rascunho não salvo de:</span>
                {outrosRascunhos.map(({ chave, rascunho: r }) => (
                  <button
                    key={chave}
                    onClick={() => abrirOutroRascunho(r)}
                    disabled={carregando || (!r.idReuniao && !!ataEmEdicao)}
                    className="px-2 py-1 rounded-full border border-slate-300 bg-white hover:bg-slate-50 font-semibold disabled:opacity-50"
                    title={r.idReuniao ? "Reabrir esta obra para edição" : "Abrir esta obra"}
                  >
                    {r.nomeObra || "Obra"}
                    {r.idReuniao ? " (edição)" : ""}
                  </button>
                ))}
              </div>
            )}
            <p className="mt-2 text-xs text-slate-500">
              <span className="text-red-600" aria-hidden="true">*</span> obrigatório
            </p>
          </div>

          {/* 14/12/2026: a pagina rola inteira. Antes, em tela grande, o formulario ficava so com a altura que sobrava do
              quadro de cima e sumia quando havia sugestoes da gravacao e muitas obras na ata. */}
          <div
            className={`w-full grid grid-cols-1 gap-4 items-start ${
              obrasNaAtaAtual.length > 0
                ? "xl:grid-cols-[minmax(0,1fr)_360px] xl:grid-rows-[auto_1fr] 2xl:grid-cols-[270px_minmax(0,1fr)_400px] 2xl:grid-rows-1"
                : "xl:grid-cols-[minmax(0,1fr)_400px]"
            }`}
          >
            {obrasNaAtaAtual.length > 0 && (
              <section
                aria-label="Obras desta ata"
                className="bg-white p-3 rounded-xl shadow-sm border min-w-0 flex flex-col max-h-64 xl:col-start-2 xl:row-start-1 xl:max-h-72 2xl:col-start-1 2xl:sticky 2xl:top-2 2xl:max-h-[calc(100vh-3rem)]"
              >
                <h3 className="text-sm font-bold shrink-0">Obras desta ata ({obrasNaAtaAtual.length})</h3>
                <p className="text-xs text-slate-500 mb-2 shrink-0">
                  {obrasParaRevisar > 0
                    ? `${obrasParaRevisar} com sugestão da gravação para revisar`
                    : "Clique em uma obra para reabrir"}
                </p>
                <ul className="flex flex-col gap-1.5 overflow-y-auto min-h-0 pr-1">
                  {obrasDaAtaOrdenadas.map((ob) => {
                    const emEdicao = ataEmEdicao?.idReuniao === ob.id_reuniao;
                    const revisar = ob.rascunho_gravacao || ob.tem_sugestao;
                    return (
                      <li key={ob.id_reuniao}>
                        <button
                          type="button"
                          onClick={() => editarRegistroAta(ob)}
                          disabled={carregando || emEdicao}
                          aria-current={emEdicao ? "true" : undefined}
                          title={emEdicao ? "Em edição" : revisar ? "Abrir para revisar" : "Reabrir para edição"}
                          className={`w-full text-left rounded-lg border px-2.5 py-2 flex items-start gap-2 transition ${
                            emEdicao
                              ? "border-[#2A6377] bg-[#2A6377]/10 ring-1 ring-[#2A6377]"
                              : revisar
                                ? "border-violet-200 bg-violet-50 hover:bg-violet-100 disabled:opacity-60"
                                : "border-green-200 bg-green-50 hover:bg-green-100 disabled:opacity-60"
                          }`}
                        >
                          {revisar ? (
                            <Mic size={14} className="mt-0.5 shrink-0 text-violet-700" aria-hidden="true" />
                          ) : (
                            <CheckCheck size={14} className="mt-0.5 shrink-0 text-green-700" aria-hidden="true" />
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-bold text-slate-800 break-words">{ob.nome_obra}</span>
                            <span className="block text-xs text-slate-600">{ob.nome_gestor}</span>
                            {(emEdicao || revisar) && (
                              <span className={`block text-xs font-semibold ${emEdicao ? "text-[#2A6377]" : "text-violet-800"}`}>
                                {emEdicao ? "Em edição" : ob.rascunho_gravacao ? "Rascunho da gravação" : "Sugestões da gravação"}
                              </span>
                            )}
                          </span>
                          {!emEdicao && <Edit2 size={12} className="mt-1 shrink-0 text-slate-500" aria-hidden="true" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            <div
              ref={refFormulario}
              className={`flex flex-col gap-4 min-w-0 scroll-mt-2 ${obrasNaAtaAtual.length > 0 ? "xl:col-start-1 xl:row-start-1 xl:row-span-2 2xl:col-start-2 2xl:row-span-1" : ""}`}
            >
              {gravacaoAta && (
                <div className="w-full bg-white border border-l-4 border-l-violet-500 rounded-xl shadow-sm shrink-0">
                  <button
                    onClick={() => setResumoGravacaoAberto((aberto) => !aberto)}
                    className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left"
                  >
                    <span className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-700">
                      <Mic size={16} className="text-violet-600" />
                      Resumo da gravação da reunião (Plaud)
                      {gravacaoAta.duracaoSeg ? (
                        <span className="text-xs font-normal text-slate-500">
                          · {Math.floor(gravacaoAta.duracaoSeg / 3600)}h
                          {String(
                            Math.floor((gravacaoAta.duracaoSeg % 3600) / 60),
                          ).padStart(2, "0")}
                          min
                        </span>
                      ) : null}
                    </span>
                    <span className="text-xs text-violet-700 font-semibold shrink-0">
                      {resumoGravacaoAberto ? "Ocultar" : "Ver resumo"}
                    </span>
                  </button>
                  {resumoGravacaoAberto && (
                    <div className="px-4 pb-3 border-t">
                      <p className="text-sm text-slate-700 whitespace-pre-wrap max-h-72 overflow-y-auto pt-3">
                        {gravacaoAta.resumo}
                      </p>
                    </div>
                  )}
                </div>
              )}
              <div className="bg-white p-4 rounded-xl shadow-sm border w-full flex flex-col items-start">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 mb-3 w-full">
                  <h3 className="text-base font-bold">3. Resumo</h3>
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-slate-500">
                      Data da Reunião
                    </label>
                    <input
                      type="date"
                      className="border rounded-lg p-1.5 text-sm outline-none focus:border-[#2A6377]"
                      value={reuniaoForm.data_reuniao}
                      onChange={(e) =>
                        setReuniaoForm({
                          ...reuniaoForm,
                          data_reuniao: e.target.value,
                        })
                      }
                    />
                  </div>
                </div>
                {reuniaoForm.id_obra && (
                  <div className="w-full mb-3 bg-slate-50 border rounded-lg p-2.5">
                    {carregandoContextoAta ? (
                      <p className="text-xs text-slate-500 flex items-center gap-2">
                        <Loader2 className="animate-spin" size={14} />{" "}
                        Carregando contexto da obra…
                      </p>
                    ) : contextoObraAta &&
                      (contextoObraAta.tarefasAtrasadas.length > 0 ||
                        contextoObraAta.valorVencido > 0 ||
                        contextoObraAta.fasesAtrasadas.length > 0) ? (
                      <div className="flex flex-col gap-1">
                        <p className="text-xs font-bold text-slate-500 uppercase tracking-wide">
                          Contexto para a conversa
                        </p>
                        {contextoObraAta.valorVencido > 0 && (
                          <p className="text-xs text-red-600 font-semibold">
                            🔴 Financeiro vencido:{" "}
                            {formatarMoeda(contextoObraAta.valorVencido)}
                          </p>
                        )}
                        {contextoObraAta.fasesAtrasadas.length > 0 && (
                          <p className="text-xs text-red-600 font-semibold">
                            🔴 {contextoObraAta.fasesAtrasadas.length}{" "}
                            fase(s) de cronograma atrasada(s):{" "}
                            {contextoObraAta.fasesAtrasadas
                              .map((f: any) => labelFase(f.fase))
                              .join(", ")}
                          </p>
                        )}
                        {contextoObraAta.tarefasAtrasadas.length > 0 && (
                          <p className="text-xs text-amber-600 font-semibold">
                            🟡 {contextoObraAta.tarefasAtrasadas.length}{" "}
                            tarefa(s) atrasada(s):{" "}
                            {contextoObraAta.tarefasAtrasadas
                              .map((t: any) => t.titulo)
                              .join(", ")}
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-green-600 font-semibold">
                        🟢 Nenhum ponto de atenção (financeiro, cronograma
                        ou tarefas) para esta obra.
                      </p>
                    )}
                  </div>
                )}
                {ataEmEdicao && sugestaoGravacao && sugestaoGravacao.resumo && (
                  <div className="w-full mb-3 rounded-lg border border-violet-200 bg-violet-50/60 p-2 text-sm text-slate-800">
                    <p className="flex items-center gap-2 text-xs font-bold text-violet-900 mb-2">
                      <Mic size={14} aria-hidden="true" /> Sugestão da gravação
                    </p>
                  <div className="flex flex-wrap items-start justify-between gap-2 bg-white rounded-lg border border-violet-100 p-2">
                    <p className="flex-1 min-w-0 whitespace-pre-wrap">
                      {sugestaoGravacao.resumo}
                    </p>
                    <button
                      onClick={() => {
                        const atual = String(reuniaoForm.resumo_geral || "").trim();
                        setReuniaoForm({
                          ...reuniaoForm,
                          resumo_geral: atual ? `${atual}\n${sugestaoGravacao.resumo}` : sugestaoGravacao.resumo,
                        });
                        setSugestaoGravacao({ ...sugestaoGravacao, resumo: null });
                      }}
                      className="text-xs font-bold px-3 py-1.5 rounded-lg border border-violet-300 bg-white hover:bg-violet-100 shrink-0"
                    >
                      Acrescentar ao resumo
                    </button>
                  </div>
                  </div>
                )}
                <label className="block text-sm mb-1">Resumo Geral</label>
                <textarea
                  rows={5}
                  className="w-full border rounded-lg p-3 outline-none focus:border-[#2A6377]"
                  value={reuniaoForm.resumo_geral}
                  onChange={(e) =>
                    setReuniaoForm({
                      ...reuniaoForm,
                      resumo_geral: e.target.value,
                    })
                  }
                ></textarea>
              </div>

              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,360px),1fr))] gap-4 items-start">
                <div className="bg-white p-4 rounded-xl shadow-sm border w-full flex flex-col items-start min-w-0">
                  <h3 className="text-base font-bold mb-3 border-b pb-2 w-full">
                    4. Ocorrências
                  </h3>
                {ataEmEdicao && sugestaoGravacao && sugestaoGravacao.ocorrencias.length > 0 && (
                  <div className="w-full mb-3 rounded-lg border border-violet-200 bg-violet-50/60 p-2 text-sm text-slate-800">
                    <p className="flex items-center gap-2 text-xs font-bold text-violet-900 mb-2">
                      <Mic size={14} aria-hidden="true" /> Sugestões da gravação
                    </p>
                  <div>
                    <div className="flex items-center justify-end gap-2 mb-1">
                      {sugestaoGravacao.ocorrencias.length > 1 && (
                        <button
                          onClick={() => {
                            setListaOcorrencias([...listaOcorrencias, ...sugestaoGravacao.ocorrencias]);
                            setSugestaoGravacao({ ...sugestaoGravacao, ocorrencias: [] });
                          }}
                          className="text-xs font-bold text-violet-800 hover:underline"
                        >
                          Adicionar todas
                        </button>
                      )}
                    </div>
                    {sugestaoGravacao.ocorrencias.map((oc: any, i: number) => (
                      <div key={i} className="flex flex-wrap items-start justify-between gap-2 bg-white rounded-lg border border-violet-100 p-2 mb-1">
                        <p className="flex-1 min-w-0">
                          <span className="text-xs font-bold uppercase text-slate-500 mr-1">{labelOcorrencia(oc.tipo)}:</span>
                          {oc.descricao}
                        </p>
                        <div className="flex gap-1 shrink-0">
                          <button
                            onClick={() => {
                              setListaOcorrencias([...listaOcorrencias, { tipo: oc.tipo, descricao: oc.descricao }]);
                              setSugestaoGravacao({
                                ...sugestaoGravacao,
                                ocorrencias: sugestaoGravacao.ocorrencias.filter((_: any, j: number) => j !== i),
                              });
                            }}
                            className="text-xs font-bold px-3 py-1.5 rounded-lg border border-violet-300 bg-white hover:bg-violet-100"
                          >
                            Adicionar
                          </button>
                          <button
                            onClick={() =>
                              setSugestaoGravacao({
                                ...sugestaoGravacao,
                                ocorrencias: sugestaoGravacao.ocorrencias.filter((_: any, j: number) => j !== i),
                              })
                            }
                            className="text-xs px-2 py-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                            title="Descartar a sugestão"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  </div>
                )}
                  <div className="flex flex-col gap-2 w-full flex-1 min-h-0">
                    <div className="flex items-center gap-2 w-full">
                      <label className="text-xs text-slate-500 shrink-0">
                        Tipo
                      </label>
                      <select
                        className="border rounded-lg p-2 flex-1 outline-none focus:border-[#2A6377] text-sm"
                        value={novaOcorrencia.tipo}
                        onChange={(e) =>
                          setNovaOcorrencia({
                            ...novaOcorrencia,
                            tipo: e.target.value,
                          })
                        }
                      >
                        <option value="avanco">Avanço</option>
                        <option value="atraso">Atraso</option>
                        <option value="financeiro">Financeiro</option>
                        <option value="fornecedor">Fornecedor</option>
                        <option value="acidente">Acidente</option>
                        <option value="outros">Outros</option>
                      </select>
                    </div>
                    <label htmlFor="reuniao-ocorrencia-descricao" className="text-xs text-slate-500">
                      Descrição <span className="text-red-600" aria-hidden="true">*</span>
                    </label>
                    <textarea
                      id="reuniao-ocorrencia-descricao"
                      ref={refDescricaoOcorrencia}
                      className={`border rounded-lg p-3 w-full flex-1 min-h-[110px] outline-none focus:border-[#2A6377] text-sm resize-none ${errosCampos.ocorrencia ? "border-red-500" : ""}`}
                      placeholder="Descreva a ocorrência… (Ctrl+Enter para adicionar)"
                      aria-required="true"
                      aria-invalid={!!errosCampos.ocorrencia}
                      value={novaOcorrencia.descricao}
                      onChange={(e) => {
                        limparErroCampo("ocorrencia");
                        setNovaOcorrencia({
                          ...novaOcorrencia,
                          descricao: e.target.value,
                        });
                      }}
                      onKeyDown={(e) =>
                        e.key === "Enter" &&
                        (e.ctrlKey || e.metaKey) &&
                        adicionarOcorrencia()
                      }
                    />
                    {errosCampos.ocorrencia && (
                      <p className="text-red-600 text-xs font-semibold">{errosCampos.ocorrencia}</p>
                    )}
                    <div className="flex items-center justify-between gap-2 w-full">
                      <span className="text-xs text-slate-500">
                        <span className="text-red-600" aria-hidden="true">*</span> obrigatório
                      </span>
                      <button
                        onClick={adicionarOcorrencia}
                        className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-5 py-2 rounded-lg font-bold text-sm transition"
                      >
                        Adicionar
                      </button>
                    </div>
                  </div>
                  {listaOcorrencias.map((oc, idx) => (
                    <div
                      key={idx}
                      className="flex justify-between items-center bg-slate-50 p-2 mt-2 rounded border text-sm w-full"
                    >
                      <div className="min-w-0 whitespace-pre-wrap">
                        <span className="font-semibold text-[#2A6377] capitalize">
                          {labelOcorrencia(oc.tipo)}:
                        </span>{" "}
                        {oc.descricao}
                      </div>
                      <button
                        onClick={() =>
                          setListaOcorrencias(
                            listaOcorrencias.filter((_, i) => i !== idx),
                          )
                        }
                        className="text-red-400 hover:text-red-600 ml-2 shrink-0"
                      >
                        <Trash2 size={16} className="shrink-0" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="bg-white p-4 rounded-xl shadow-sm border w-full flex flex-col items-start min-w-0">
                  <h3 className="text-base font-bold mb-3 border-b pb-2 w-full">
                    5. Gerar Tarefas
                  </h3>
                {ataEmEdicao && sugestaoGravacao && sugestaoGravacao.tarefas.length > 0 && (
                  <div className="w-full mb-3 rounded-lg border border-violet-200 bg-violet-50/60 p-2 text-sm text-slate-800">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <p className="flex items-center gap-2 text-xs font-bold text-violet-900">
                        <Mic size={14} aria-hidden="true" /> Sugestões da gravação
                      </p>
                      {sugestaoGravacao.tarefas.length > 1 && (
                        <button
                          onClick={adicionarTodasTarefasSugeridas}
                          className="text-xs font-bold text-violet-800 hover:underline"
                        >
                          Adicionar todas ({sugestaoGravacao.tarefas.length})
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 mb-2">O responsável é o gestor da obra; troque se precisar.</p>
                    {sugestaoGravacao.tarefas.map((t: any, i: number) => {
                      const idResp = responsavelSugestao(t);
                      const citado = t.id_responsavel && t.id_responsavel !== idGestorObra ? nomeUsuario(t.id_responsavel) : "";
                      return (
                        <div key={i} className="bg-white rounded-lg border border-violet-100 p-2 mb-1.5">
                          <p className="font-semibold">
                            {t.titulo}
                            {t.prioridade && t.prioridade !== "normal" && (
                              <span className="text-xs font-normal text-slate-500"> · prioridade {t.prioridade}</span>
                            )}
                          </p>
                          {t.descricao && <p className="text-xs text-slate-600">{t.descricao}</p>}
                          {citado && <p className="text-xs text-violet-800">Citado na gravação: {citado}</p>}
                          <div className="flex flex-wrap items-center gap-2 mt-2">
                            <select
                              aria-label={`Responsável: ${t.titulo}`}
                              className="border rounded-lg p-1.5 text-xs flex-1 min-w-[130px] outline-none focus:border-[#2A6377]"
                              value={idResp}
                              onChange={(e) => mudarTarefaSugerida(i, { responsavel_escolhido: e.target.value })}
                            >
                              <option value="">Atribuir a… *</option>
                              {listaUsuarios.map((u) => (
                                <option key={u.id} value={u.id}>
                                  {u.nome}
                                </option>
                              ))}
                            </select>
                            <input
                              type="date"
                              aria-label={`Prazo: ${t.titulo}`}
                              className="border rounded-lg p-1.5 text-xs w-[130px] outline-none focus:border-[#2A6377]"
                              value={t.data_vencimento || ""}
                              onChange={(e) => mudarTarefaSugerida(i, { data_vencimento: e.target.value })}
                            />
                            <div className="flex gap-1 ml-auto">
                              <button
                                onClick={() => adicionarTarefaSugerida(i)}
                                disabled={!idResp}
                                title={idResp ? "Adicionar a tarefa à ata" : "Escolha o responsável"}
                                className="text-xs font-bold px-3 py-1.5 rounded-lg border border-violet-300 bg-white hover:bg-violet-100 disabled:opacity-50"
                              >
                                Adicionar
                              </button>
                              <button
                                onClick={() => {
                                  if (editarNoFormulario(tarefaDaSugestao(t))) tirarTarefaSugerida(i);
                                }}
                                className="text-xs px-2 py-1.5 rounded-lg text-slate-600 hover:bg-slate-100"
                                title="Editar o texto antes de adicionar"
                                aria-label={`Editar antes de adicionar: ${t.titulo}`}
                              >
                                <Edit2 size={14} />
                              </button>
                              <button
                                onClick={() => tirarTarefaSugerida(i)}
                                className="text-xs px-2 py-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                                title="Descartar a sugestão"
                                aria-label={`Descartar a sugestão: ${t.titulo}`}
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_160px] gap-2 mb-2 w-full">
                    <div className="min-w-0">
                      <input
                        ref={refTituloTarefa}
                        type="text"
                        className={`border rounded-lg p-2 w-full outline-none focus:border-[#2A6377] text-sm ${errosCampos.tituloTarefa ? "border-red-500" : ""}`}
                        placeholder="O que precisa ser feito… *"
                        aria-label="Título da tarefa (obrigatório)"
                        aria-required="true"
                        aria-invalid={!!errosCampos.tituloTarefa}
                        value={novaTarefa.titulo}
                        onChange={(e) => {
                          limparErroCampo("tituloTarefa");
                          setNovaTarefa({
                            ...novaTarefa,
                            titulo: e.target.value,
                          });
                        }}
                      />
                      {errosCampos.tituloTarefa && (
                        <p className="text-red-600 text-xs mt-1 font-semibold">{errosCampos.tituloTarefa}</p>
                      )}
                    </div>
                    <input
                      type="date"
                      className="border rounded-lg p-2 w-full outline-none focus:border-[#2A6377] text-sm"
                      value={novaTarefa.data_vencimento}
                      onChange={(e) =>
                        setNovaTarefa({
                          ...novaTarefa,
                          data_vencimento: e.target.value,
                        })
                      }
                    />
                  </div>
                  <textarea
                    rows={2}
                    className="border rounded-lg p-2 w-full outline-none focus:border-[#2A6377] text-sm mb-2"
                    placeholder="Descrição / contexto da tarefa…"
                    value={novaTarefa.descricao}
                    onChange={(e) =>
                      setNovaTarefa({
                        ...novaTarefa,
                        descricao: e.target.value,
                      })
                    }
                  />
                  <div className="flex flex-wrap gap-2 w-full items-start">
                    <div className="flex-1 min-w-[140px]">
                      <select
                        ref={refResponsavelTarefa}
                        className={`border rounded-lg p-2 w-full outline-none focus:border-[#2A6377] text-sm ${errosCampos.responsavelTarefa ? "border-red-500" : ""}`}
                        aria-label="Responsável pela tarefa (obrigatório)"
                        aria-required="true"
                        aria-invalid={!!errosCampos.responsavelTarefa}
                        value={responsavelNovaTarefa}
                        onChange={(e) => {
                          limparErroCampo("responsavelTarefa");
                          setNovaTarefa({
                            ...novaTarefa,
                            id_responsavel: e.target.value,
                          });
                        }}
                      >
                        <option value="">Atribuir a… *</option>
                        {listaUsuarios.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.nome}
                          </option>
                        ))}
                      </select>
                      {errosCampos.responsavelTarefa && (
                        <p className="text-red-600 text-xs mt-1 font-semibold">{errosCampos.responsavelTarefa}</p>
                      )}
                    </div>
                    <select
                      className="border rounded-lg p-2 flex-1 min-w-[140px] outline-none focus:border-[#2A6377] text-sm"
                      value={novaTarefa.prioridade}
                      onChange={(e) =>
                        setNovaTarefa({
                          ...novaTarefa,
                          prioridade: e.target.value,
                        })
                      }
                    >
                      <option value="baixa">Prioridade baixa</option>
                      <option value="normal">Prioridade normal</option>
                      <option value="alta">Prioridade alta</option>
                      <option value="critica">Prioridade crítica</option>
                    </select>
                    <button
                      onClick={adicionarTarefa}
                      className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-5 py-2 rounded-lg font-bold text-sm transition"
                    >
                      Adicionar
                    </button>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    <span className="text-red-600" aria-hidden="true">*</span> obrigatório (título e responsável)
                  </p>
                  {listaTarefas.map((tar, idx) => (
                    <div
                      key={idx}
                      className="flex flex-col sm:flex-row sm:justify-between sm:items-center bg-slate-50 p-2.5 mt-2 rounded border text-sm gap-2 w-full"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold block break-words">
                          {tar.titulo}
                        </span>
                        <div className="flex flex-wrap gap-2 text-xs text-gray-500 mt-1">
                          <span className="flex items-center gap-1 truncate">
                            <User size={12} className="shrink-0" />{" "}
                            {tar.nome_responsavel}
                          </span>
                          <span className="flex items-center gap-1 truncate uppercase">
                            Origem: reunião
                          </span>
                          {tar.id && (
                            <span
                              className="bg-[#2A6377]/10 text-[#2A6377] rounded px-1.5 text-[11px] font-semibold"
                              title="Tarefa já criada: ao salvar ela volta a ficar ligada a esta ata (não é duplicada)"
                            >
                              Já criada
                            </span>
                          )}
                          <span className="flex items-center gap-1 truncate uppercase">
                            Prioridade: {tar.prioridade || "normal"}
                          </span>
                          {tar.data_vencimento && (
                            <span className="flex items-center gap-1 truncate">
                              <Clock size={12} className="shrink-0" /> Prazo:{" "}
                              {formatarDataSegura(tar.data_vencimento)}
                            </span>
                          )}
                        </div>
                      </div>
                      {!tar.id && (
                        <button
                          onClick={() => {
                            if (editarNoFormulario(tar)) setListaTarefas(listaTarefas.filter((_, i) => i !== idx));
                          }}
                          className="text-slate-600 hover:text-slate-800 bg-white p-2 rounded shadow-sm border self-end sm:self-auto shrink-0 ml-auto"
                          aria-label={`Editar tarefa: ${tar.titulo}`}
                          title="Editar tarefa"
                        >
                          <Edit2 size={16} className="shrink-0" />
                        </button>
                      )}
                      <button
                        onClick={() =>
                          setListaTarefas(
                            listaTarefas.filter((_, i) => i !== idx),
                          )
                        }
                        className="text-red-600 hover:text-red-700 bg-white p-2 rounded shadow-sm border self-end sm:self-auto shrink-0 ml-auto sm:ml-0"
                        aria-label={tar.id ? "Tirar da ata (a tarefa continua no quadro)" : "Remover tarefa"}
                        title={tar.id ? "Tirar da ata (a tarefa continua no quadro)" : "Remover tarefa"}
                      >
                        <Trash2 size={16} className="shrink-0" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white p-4 rounded-xl shadow-sm border w-full flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-slate-600 min-w-0 flex-1 basis-60">
                  {ataEmEdicao ? <>Editando <strong>{ataEmEdicao.nomeObra}</strong>.</> : "Confira os campos e salve a obra na ata."}
                  {ataEmEdicao && sugestaoGravacao && (
                    <span className="block text-xs text-violet-800">
                      {sugestoesPendentes > 0
                        ? `${sugestoesPendentes} ${sugestoesPendentes === 1 ? "sugestão da gravação ainda não usada será descartada" : "sugestões da gravação ainda não usadas serão descartadas"} ao salvar.`
                        : "Todas as sugestões foram usadas ou descartadas. Salve a obra para concluir."}
                    </span>
                  )}
                </p>
                <button
                  onClick={salvarReuniaoObra}
                  disabled={salvarDesabilitado}
                  className="bg-[#2A6377] text-white px-6 py-3 rounded-lg font-bold flex justify-center items-center gap-2 shadow-sm disabled:opacity-50 w-full sm:w-auto"
                >
                  {carregando ? <Loader2 className="animate-spin shrink-0" size={18} /> : <Save size={18} className="shrink-0" />}
                  {ataEmEdicao ? "Salvar Alterações" : "Salvar Obra na Ata"}
                </button>
              </div>
            </div>

            <div className={`bg-white p-4 rounded-xl shadow-sm border flex flex-col min-w-0 xl:h-[70vh] 2xl:sticky 2xl:top-2 2xl:h-[calc(100vh-3rem)] ${obrasNaAtaAtual.length > 0 ? "xl:col-start-2 xl:row-start-2 2xl:col-start-3 2xl:row-start-1" : ""}`}>
              {reuniaoForm.id_obra ? (
                <>
                  <p className="text-xs text-slate-500 mb-2 truncate">
                    Obra:{" "}
                    {(() => {
                      const o = obrasLista.find(
                        (ob) => ob.id === reuniaoForm.id_obra,
                      );
                      return o ? `${o.codigo_externo} - ${o.nome}` : "";
                    })()}
                  </p>
                  <div className="flex flex-col xl:flex-1 xl:min-h-0">
                    <TimelineObra
                      idObra={reuniaoForm.id_obra}
                      usuarioAtualId={usuarioAtual?.id}
                      podeGerenciar={podeEditarObra(
                        obrasLista.find((o) => o.id === reuniaoForm.id_obra),
                      )}
                      mostrarFormularios={false}
                      preencherAltura
                      onAviso={onAviso}
                    />
                  </div>
                </>
              ) : (
                <div className="text-sm text-slate-500 flex flex-col items-center justify-center gap-2 py-16 text-center xl:flex-1">
                  <Clock size={28} />
                  Selecione uma obra para ver o histórico (últimas reuniões,
                  pendências e diário).
                </div>
              )}
            </div>
          </div>
            </>
          )}
        </div>
      )}
      {modalAtaAberto && (
        <Modal
          titulo={
            <span className="flex items-center gap-2">
              <Mail className="text-[#2A6377]" aria-hidden="true" /> Enviar Ata de Reunião
            </span>
          }
          rotulo="Enviar Ata de Reunião"
          onFechar={fecharModalAta}
          largura="2xl"
          rodape={
            <>
              <button
                onClick={fecharModalAta}
                className="px-6 py-2 rounded-lg font-medium bg-slate-100 hover:bg-slate-200"
              >
                Fechar
              </button>
              <button
                onClick={() =>
                  gerarVisualPDF(
                    obrasNaAtaAtual,
                    formatarDataSegura(new Date().toISOString()),
                    gravacaoAta?.resumo,
                  )
                }
                className="bg-white border border-[#2A6377] text-[#2A6377] hover:bg-[#2A6377] hover:text-white px-6 py-2 rounded-lg font-bold flex items-center justify-center gap-2 transition"
              >
                <FileText size={18} /> Baixar PDF
              </button>
            </>
          }
        >
          {enviandoEmailAta ? (
            <div className="bg-blue-50 border border-blue-200 text-blue-700 rounded-lg p-3 mb-4 text-sm flex items-center gap-2">
              <Loader2 className="animate-spin" size={16} /> Enviando e-mail automaticamente…
            </div>
          ) : statusEnvioEmailAta?.ok ? (
            <div className="bg-green-50 border border-green-200 text-green-700 rounded-lg p-3 mb-4 text-sm">
              ✅ E-mail enviado para: {statusEnvioEmailAta.destinatarios?.join(", ")}
            </div>
          ) : statusEnvioEmailAta && !statusEnvioEmailAta.ok ? (
            <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3 mb-4 text-sm flex flex-col gap-2">
              <span>❌ Falha ao enviar e-mail: {statusEnvioEmailAta.erro}</span>
              <button
                onClick={reenviarAtaPorEmail}
                className="self-start bg-red-600 hover:bg-red-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1"
              >
                <Send size={12} /> Tentar novamente
              </button>
            </div>
          ) : null}
          <pre className="text-sm font-mono whitespace-pre-wrap bg-slate-50 border rounded-lg p-3">{ataGerada}</pre>
        </Modal>
      )}
    </>
  );
}
