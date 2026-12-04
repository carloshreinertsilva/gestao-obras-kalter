import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, Loader2, Paperclip, Plus, RotateCcw, Search, Send, XCircle } from "lucide-react";
import { supabase } from "./supabase";
import { linhaClicavel } from "./teclado";
import { avisar, useAviso } from "./aviso";
import { ErroCarga, confirmar, useDialogos } from "./Dialogos";
import { Modal } from "./Modal";
import { SeloDiasParados, useFiltroSalvo } from "./modulos_lista";
import type { Usuario } from "./types";
import { mensagemErro } from "./erros";
import { ArquivosEscolhidos, SecaoAnexosMaterial, enviarAnexosMaterial, juntarEscolhidos, textoFalhas } from "./AnexosMaterial";
import { contarAnexosPorSolicitacao } from "./calculoAnexosMaterial";

// Solicitacao de cadastro de material (04/11/2026, fase 1). Qualquer usuario pede um item novo; o app mostra os
// itens parecidos que ja existem no ERP (espelho materiais_erp, robo sync_materiais_erp.py). O responsavel pelo
// cadastro (usuarios.cadastra_materiais) padroniza descricao/unidade/classe e aprova; o fiscal
// (usuarios.revisa_fiscal_material) define NCM/tipo/IPI e cria o item no ERP pela tela; o robo liga o codigo
// criado (mesma descricao) ou o fiscal informa. Gravacoes so pelas funcoes do banco mat_*.

type Origem = "comprado" | "produzido" | "servico";
export const ORIGENS: [Origem, string][] = [
  ["comprado", "Comprado"],
  ["produzido", "Produzido"],
  ["servico", "Serviço"],
];
const origemTxt = (o?: string | null) => ORIGENS.find(([k]) => k === o)?.[1] || "";
// no ERP fica em MATERPCP.mpcp_tipo_item (FD MATERPCP do Prosyst): 0 normal (produzido), 1 fantasma, 2 comprado,
// 3 servico, 4 revenda, 5 consumo, 6 requisicao, 7 producao externa / beneficiado (informado pelo Carlos, nao esta na FD de 2024)
export const PCP_DA_ORIGEM: Record<Origem, number> = { comprado: 2, produzido: 0, servico: 3 };
const TIPOS_PCP: Record<number, string> = { 0: "Produzido", 1: "Fantasma", 2: "Comprado", 3: "Serviço", 4: "Revenda", 5: "Consumo", 6: "Requisição", 7: "Produção externa" };
const pcpTxt = (t?: number | null) => (t == null ? "" : TIPOS_PCP[t] || `tipo PCP ${t}`);

type StatusMat = "cadastro" | "fiscal" | "erp" | "concluida" | "devolvida" | "recusada" | "cancelada";

interface SolicitacaoMaterial {
  id: string;
  numero: number;
  status: StatusMat;
  urgente: boolean;
  id_solicitante: string | null;
  nome_solicitante: string | null;
  descricao_solicitada: string;
  descricao: string;
  classe_tipo: number;
  unidade: string;
  aplicacao: string | null;
  ncm_sugerido: string | null;
  similares: Similar[] | null;
  origem: Origem | null;
  nome_cadastro: string | null;
  cadastro_em: string | null;
  obs_cadastro: string | null;
  ncm: string | null;
  tipo_item: number | null;
  genero: number | null;
  pct_ipi: number | null;
  obs_fiscal: string | null;
  nome_fiscal: string | null;
  fiscal_em: string | null;
  codigo_erp: number | null;
  codigo_edit: string | null;
  concluida_em: string | null;
  nome_concluiu: string | null;
  motivo: string | null;
  nome_motivo: string | null;
  codigo_existente: number | null;
  codigo_edit_proposto: string | null;
  codigo_edit_automatico: boolean | null;
  erp_erro: string | null;
  created_at: string;
  updated_at?: string | null;
}

interface Similar {
  origem: "erp" | "solicitacao";
  codigo: number | null;
  codigo_edit: string | null;
  descricao: string;
  unidade: string | null;
  ncm: string | null;
  classe: string | null;
  id_solicitacao: string | null;
  numero_solicitacao: number | null;
  situacao: string;
  semelhanca: number;
  tipo_pcp: number | null;
}

interface Classe {
  classe_tipo: number;
  descricao: string;
}
interface Unidade {
  unidade: string;
  descricao: string;
}

const STATUS: Record<StatusMat, { rotulo: string; classe: string }> = {
  cadastro: { rotulo: "Com o cadastro", classe: "bg-blue-50 text-blue-700 border-blue-200" },
  fiscal: { rotulo: "Com o fiscal", classe: "bg-amber-50 text-amber-700 border-amber-200" },
  erp: { rotulo: "Criar no ERP", classe: "bg-violet-50 text-violet-700 border-violet-200" },
  concluida: { rotulo: "Cadastrado", classe: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  devolvida: { rotulo: "Devolvida", classe: "bg-red-50 text-red-700 border-red-200" },
  recusada: { rotulo: "Recusada", classe: "bg-slate-100 text-slate-600 border-slate-300" },
  cancelada: { rotulo: "Cancelada", classe: "bg-slate-100 text-slate-500 border-slate-200" },
};

// Tipo do item (registro 0200 do SPED)
export const TIPOS_ITEM: [number, string][] = [
  [0, "00 - Mercadoria para revenda"],
  [1, "01 - Matéria-prima"],
  [2, "02 - Embalagem"],
  [3, "03 - Produto em processo"],
  [4, "04 - Produto acabado"],
  [5, "05 - Subproduto"],
  [6, "06 - Produto intermediário"],
  [7, "07 - Material de uso e consumo"],
  [8, "08 - Ativo imobilizado"],
  [9, "09 - Serviços"],
  [10, "10 - Outros insumos"],
  [99, "99 - Outras"],
];

const EVENTO: Record<string, string> = {
  solicitada: "Solicitou",
  reenviada: "Corrigiu e reenviou",
  aprovada_cadastro: "Aprovou o cadastro",
  aprovada_fiscal: "Aprovou a parte fiscal",
  concluida: "Cadastrado no ERP",
  devolvida: "Devolveu ao solicitante",
  devolvida_cadastro: "Devolveu ao cadastro",
  reaberta_fiscal: "Voltou para a revisão fiscal",
  recusada: "Recusou",
  cancelada: "Cancelou",
  codigo_alterado: "Alterou o código do ERP",
  erro_erp: "Robô não conseguiu criar no ERP",
  anexo_incluido: "Anexou arquivo",
  anexo_excluido: "Excluiu anexo",
};

// 100230 -> "10/230"; rotulo "10/230 · MATERIA PRIMA / TUBULACOES E CONEXOES" (a classe-mae e a linha xx0000 do CLASTIP)
export const codigoClasse = (c: number) => `${Math.floor(c / 10000)}/${String(c % 10000).padStart(3, "0")}`;
export function rotuloClasse(c: number | null | undefined, classes: { classe_tipo: number; descricao: string }[]) {
  if (c == null) return "";
  const mae = classes.find((x) => x.classe_tipo === Math.floor(c / 10000) * 10000)?.descricao;
  const tipo = c % 10000 ? classes.find((x) => x.classe_tipo === c)?.descricao : undefined;
  const nome = [mae, tipo].filter(Boolean).join(" / ");
  return nome ? `${codigoClasse(c)} · ${nome}` : codigoClasse(c);
}
export const formatarNcm = (n?: string | null) => (n && n.length === 8 ? `${n.slice(0, 4)}.${n.slice(4, 6)}.${n.slice(6)}` : n || "");
const fmtDataHora = (v?: string | null) =>
  v ? new Date(v).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
const msgErro = (e: any) => mensagemErro(e, "Tente de novo em instantes.");
const pct = (v: number) => `${Math.round(v * 100)}%`;

const Badge = ({ status, urgente }: { status: StatusMat; urgente?: boolean }) => (
  <span className="inline-flex items-center gap-1 flex-wrap">
    <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${STATUS[status]?.classe}`}>{STATUS[status]?.rotulo || status}</span>
    {urgente && ["cadastro", "fiscal", "erp"].includes(status) && (
      <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-red-600 text-white">URGENTE</span>
    )}
  </span>
);

// listas do ERP (classes 114, unidades 36): carregadas uma vez por sessao
let cacheListas: { classes: Classe[]; unidades: Unidade[] } | null = null;
function useListas() {
  const [listas, setListas] = useState(cacheListas);
  useEffect(() => {
    if (cacheListas) return;
    Promise.all([
      supabase.from("materiais_erp_classes").select("classe_tipo, descricao").order("classe_tipo"),
      supabase.from("materiais_erp_unidades").select("unidade, descricao").order("unidade"),
    ]).then(([c, u]) => {
      if (c.error || u.error) avisar.erro("Não foi possível carregar as classes/unidades do ERP. Feche e abra a tela de novo.");
      const l = { classes: (c.data as Classe[]) || [], unidades: (u.data as Unidade[]) || [] };
      if (l.classes.length) cacheListas = l;
      setListas(l);
    });
  }, []);
  return listas || { classes: [], unidades: [] };
}

// itens parecidos (ERP e solicitacoes em andamento) enquanto digita
function useSimilares(texto: string, excluir?: string) {
  const [lista, setLista] = useState<Similar[] | null>(null);
  const [buscando, setBuscando] = useState(false);
  useEffect(() => {
    const t = texto.trim();
    if (t.length < 4) {
      setLista(null);
      setBuscando(false);
      return;
    }
    let vivo = true;
    setBuscando(true);
    const h = setTimeout(async () => {
      const { data, error } = await supabase.rpc("mat_similares", { p_texto: t, p_limite: 10, p_excluir: excluir || null });
      if (!vivo) return;
      if (error) avisar.erro("Não foi possível buscar os itens parecidos: " + msgErro(error));
      // com erro fica "sem lista" (nao mostra "nenhum parecido", que seria enganoso)
      setLista(error ? null : (data as Similar[]) || []);
      setBuscando(false);
    }, 450);
    return () => {
      vivo = false;
      clearTimeout(h);
    };
  }, [texto, excluir]);
  return { lista, buscando };
}

function ListaSimilares({
  lista,
  buscando,
  titulo,
  onUsar,
}: {
  lista: Similar[] | null;
  buscando?: boolean;
  titulo: string;
  onUsar?: (s: Similar) => void;
}) {
  if (lista === null && !buscando) return null;
  const forte = (lista || []).some((s) => s.semelhanca >= 0.6);
  return (
    <div className={`border rounded-lg ${forte ? "border-amber-300 bg-amber-50/50" : ""}`}>
      <p className="px-3 py-2 text-[12px] font-bold text-slate-600 flex items-center gap-2 border-b">
        {buscando ? <Loader2 size={13} className="animate-spin" /> : forte ? <AlertTriangle size={13} className="text-amber-600" /> : <Search size={13} />}
        {titulo}
        {!buscando && lista && <span className="font-normal text-slate-500">({lista.length === 0 ? "nenhum parecido" : lista.length})</span>}
      </p>
      {forte && (
        <p className="px-3 pt-2 text-[12px] text-amber-800">Confira se um destes itens não serve antes de pedir um novo, para não duplicar o cadastro.</p>
      )}
      {lista && lista.length > 0 && (
        <ul className="divide-y max-h-60 overflow-y-auto text-[12px]">
          {lista.map((s, i) => (
            <li key={i} className="px-3 py-1.5 flex items-start gap-2">
              <span className="font-mono text-slate-500 whitespace-nowrap w-24 shrink-0">
                {s.origem === "erp" ? s.codigo_edit || s.codigo : `Pedido nº ${s.numero_solicitacao}`}
              </span>
              <span className="flex-1">
                <b className="text-slate-700">{s.descricao}</b>
                <span className="block text-xs text-slate-500">
                  {[s.unidade, pcpTxt(s.tipo_pcp), s.classe, s.ncm ? `NCM ${formatarNcm(s.ncm)}` : "", s.origem === "solicitacao" ? `solicitação ${STATUS[s.situacao as StatusMat]?.rotulo.toLowerCase() || s.situacao}` : ""]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <span className="text-xs text-slate-500 whitespace-nowrap">{pct(s.semelhanca)}</span>
              {onUsar && s.origem === "erp" && (
                <button onClick={() => onUsar(s)} className="text-xs font-bold text-[#2A6377] hover:underline whitespace-nowrap">
                  Usar este
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const Rotulo = ({ children }: { children: React.ReactNode }) => <label className="block text-xs font-semibold mb-1">{children}</label>;
const entrada = "border rounded-lg px-2 py-2 w-full text-sm";

function SelecaoClasse({ valor, onChange, classes }: { valor: string; onChange: (v: string) => void; classes: Classe[] }) {
  return (
    <select value={valor} onChange={(e) => onChange(e.target.value)} className={`${entrada} bg-white`}>
      <option value="">Escolha…</option>
      {classes
        .filter((m) => m.classe_tipo % 10000 === 0)
        .map((m) => (
          <optgroup key={m.classe_tipo} label={`${Math.floor(m.classe_tipo / 10000)} · ${m.descricao}`}>
            {classes
              .filter((c) => c.classe_tipo % 10000 !== 0 && Math.floor(c.classe_tipo / 10000) === Math.floor(m.classe_tipo / 10000))
              .map((c) => (
                <option key={c.classe_tipo} value={c.classe_tipo}>
                  {codigoClasse(c.classe_tipo)} · {c.descricao}
                </option>
              ))}
          </optgroup>
        ))}
    </select>
  );
}

function SelecaoUnidade({ valor, onChange, unidades }: { valor: string; onChange: (v: string) => void; unidades: Unidade[] }) {
  return (
    <select value={valor} onChange={(e) => onChange(e.target.value)} className={`${entrada} bg-white`}>
      <option value="">Escolha…</option>
      {unidades.map((u) => (
        <option key={u.unidade} value={u.unidade}>
          {u.unidade} - {u.descricao}
        </option>
      ))}
    </select>
  );
}

function SelecaoOrigem({ valor, onChange }: { valor: string; onChange: (v: Origem) => void }) {
  return (
    <div className="flex gap-2 flex-wrap" role="radiogroup" aria-label="Origem do item">
      {ORIGENS.map(([k, t]) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={valor === k}
          onClick={() => onChange(k)}
          className={`px-3 py-1.5 rounded-lg border text-sm font-semibold ${valor === k ? "bg-[#2A6377] text-white border-[#2A6377]" : "bg-white text-slate-600 hover:bg-slate-50"}`}
        >
          {t}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
// Nova solicitacao (ou correcao de uma devolvida)
// ------------------------------------------------------------------------------------------------
function ModalSolicitar({ devolvida, onFechar, onFeito }: { devolvida?: SolicitacaoMaterial | null; onFechar: () => void; onFeito: (id: string) => void }) {
  const { classes, unidades } = useListas();
  const [descricao, setDescricao] = useState(devolvida?.descricao || "");
  const [classe, setClasse] = useState(devolvida ? String(devolvida.classe_tipo) : "");
  const [unidade, setUnidade] = useState(devolvida?.unidade || "");
  const [aplicacao, setAplicacao] = useState(devolvida?.aplicacao || "");
  const [ncm, setNcm] = useState(devolvida?.ncm_sugerido || "");
  const [urgente, setUrgente] = useState(Boolean(devolvida?.urgente));
  const [origem, setOrigem] = useState<string>(devolvida?.origem || "");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  // arquivos escolhidos agora: vao para o Storage depois que a solicitacao e gravada (precisa do id)
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [progresso, setProgresso] = useState("");
  // alteracao feita pela pessoa (campos e botoes de origem); efeitos automaticos nao marcam
  const [sujo, setSujo] = useState(false);
  const { lista, buscando } = useSimilares(descricao, devolvida?.id);
  const aviso = useAviso();

  const enviar = async () => {
    setErro("");
    if (descricao.trim().length < 5) return setErro("Descreva o item.");
    if (!origem) return setErro("Marque se o item é comprado, produzido ou serviço.");
    if (!classe) return setErro("Escolha a classe/tipo.");
    if (!unidade) return setErro("Escolha a unidade de medida.");
    const n = ncm.replace(/\D/g, "");
    if (n && n.length !== 8) return setErro("O NCM tem 8 dígitos (ou deixe em branco).");
    setEnviando(true);
    const { data, error } = await supabase.rpc("mat_solicitar", {
      p_id: devolvida?.id || null,
      p_descricao: descricao,
      p_classe_tipo: Number(classe),
      p_unidade: unidade,
      p_aplicacao: aplicacao || null,
      p_ncm: n || null,
      p_urgente: urgente,
      p_origem: origem,
    });
    if (error) {
      setEnviando(false);
      return setErro(msgErro(error));
    }
    const idSol = data as string;
    aviso.sucesso(
      devolvida
        ? `Solicitação de material nº ${devolvida.numero} corrigida e reenviada ao cadastro.`
        : `Solicitação de material “${descricao.trim()}” enviada ao cadastro.`,
    );
    // a solicitacao ja foi gravada: anexo que falhar nao desfaz o pedido, a pessoa anexa de novo no detalhe
    if (arquivos.length && idSol) {
      const { enviados, falhas } = await enviarAnexosMaterial(idSol, arquivos, setProgresso);
      if (falhas.length)
        aviso.erro(
          (enviados ? `${enviados} de ${arquivos.length} arquivos anexados. ` : "") +
            textoFalhas(falhas) +
            " Abra a solicitação e anexe de novo.",
        );
    }
    setEnviando(false);
    setProgresso("");
    onFeito(idSol);
  };

  // fechar pelo "Cancelar" do rodape tambem pergunta quando ha alteracao (o X / Esc / fundo o Modal ja trata)
  const cancelar = async () => {
    if (sujo) {
      const ok = await confirmar({
        titulo: "Descartar as alterações?",
        texto: "O que você preencheu nesta janela será perdido.",
        rotuloConfirmar: "Descartar",
        rotuloCancelar: "Continuar editando",
        perigo: true,
      });
      if (!ok) return;
    }
    onFechar();
  };

  return (
    <Modal
      titulo={devolvida ? `Corrigir solicitação nº ${devolvida.numero}` : "Solicitar cadastro de material"}
      subtitulo="O responsável pelo cadastro revisa, o fiscal completa as informações fiscais e o item é criado no ERP."
      onFechar={onFechar}
      sujo={sujo && !enviando}
      largura="2xl"
      rodape={
        <>
          <button type="button" onClick={cancelar} className="px-3 py-2 rounded-lg border text-slate-600 font-semibold text-sm">
            Cancelar
          </button>
          <button
            type="button"
            disabled={enviando}
            onClick={enviar}
            className="px-4 py-2 rounded-lg bg-[#2A6377] text-white font-bold flex items-center justify-center gap-1 text-sm disabled:opacity-60"
          >
            {enviando ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}{" "}
            {enviando && progresso ? `Anexando: ${progresso}` : devolvida ? "Reenviar" : "Enviar para o cadastro"}
          </button>
        </>
      }
    >
      <div className="space-y-3 text-sm" onChange={() => setSujo(true)}>
        <p className="text-xs text-slate-500">* obrigatório</p>
        {devolvida?.motivo && (
          <p className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2">
            <b>Devolvida por {devolvida.nome_motivo}:</b> {devolvida.motivo}
          </p>
        )}
        <div>
          <Rotulo>Descrição do item *</Rotulo>
          <input
            value={descricao}
            onChange={(e) => setDescricao(e.target.value)}
            maxLength={120}
            placeholder="Ex.: VÁLVULA ESFERA INOX 316 1/2 POL ROSCA NPT"
            className={entrada}
            autoFocus
          />
          <p className="text-xs text-slate-500 mt-1">Nome técnico: tipo do item, material, medidas, norma/padrão e acabamento. {descricao.length}/120</p>
        </div>
        <ListaSimilares lista={lista} buscando={buscando} titulo="Itens parecidos já cadastrados ou pedidos" />
        <div>
          <Rotulo>O item é *</Rotulo>
          <SelecaoOrigem
              valor={origem}
              onChange={(v) => {
                setOrigem(v);
                setSujo(true);
              }}
            />
        </div>
        <div className="grid md:grid-cols-3 gap-3">
          <div className="md:col-span-2">
            <Rotulo>Classe / tipo *</Rotulo>
            <SelecaoClasse valor={classe} onChange={setClasse} classes={classes} />
          </div>
          <div>
            <Rotulo>Unidade de medida *</Rotulo>
            <SelecaoUnidade valor={unidade} onChange={setUnidade} unidades={unidades} />
          </div>
        </div>
        <div>
          <Rotulo>Aplicação (opcional)</Rotulo>
          <textarea
            value={aplicacao}
            onChange={(e) => setAplicacao(e.target.value)}
            rows={3}
            placeholder="Para que serve e onde vai ser usado - ajuda o fiscal a classificar o item."
            className={entrada}
          />
        </div>
        <div className="grid md:grid-cols-3 gap-3 items-end">
          <div>
            <Rotulo>NCM (opcional)</Rotulo>
            <input value={ncm} onChange={(e) => setNcm(e.target.value)} inputMode="numeric" placeholder="0000.00.00" className={entrada} />
          </div>
          <label className="md:col-span-2 flex items-start gap-2 cursor-pointer pb-2">
            <input type="checkbox" checked={urgente} onChange={(e) => setUrgente(e.target.checked)} className="mt-0.5 accent-red-600" />
            <span>
              <b>Urgente</b>
              <span className="block text-xs text-slate-500">Compra parada esperando o código - o cadastro e o fiscal veem destacado.</span>
            </span>
          </label>
        </div>
        <div>
          <Rotulo>Anexos (opcional)</Rotulo>
          <p className="text-xs text-slate-500 mb-1">
            Fotos, desenhos, catálogo, ficha técnica, planilha… vários arquivos de até 25 MB cada.
            {devolvida ? " Os arquivos já anexados continuam na solicitação." : ""}
          </p>
          <ArquivosEscolhidos
            arquivos={arquivos}
            desabilitado={enviando}
            onAdicionar={(novos) => {
              setArquivos(juntarEscolhidos(arquivos, novos));
              setSujo(true);
            }}
            onRemover={(i) => setArquivos((atuais) => atuais.filter((_, k) => k !== i))}
          />
        </div>
        {erro && <p className="text-red-600">{erro}</p>}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------
// Detalhe: dados, parecidos, revisao do cadastro, revisao fiscal, codigo do ERP, historico
// ------------------------------------------------------------------------------------------------
const Info = ({ rotulo, valor }: { rotulo: string; valor: React.ReactNode }) => (
  <div>
    <p className="text-xs text-slate-500">{rotulo}</p>
    <div>{valor ?? "-"}</div>
  </div>
);

function DetalheMaterial({
  id,
  usuario,
  onFechar,
  onAlterada,
  onCorrigir,
}: {
  id: string;
  usuario: Usuario | null;
  onFechar: () => void;
  onAlterada: () => void;
  onCorrigir: (s: SolicitacaoMaterial) => void;
}) {
  const { classes, unidades } = useListas();
  const [s, setS] = useState<SolicitacaoMaterial | null>(null);
  const [eventos, setEventos] = useState<any[]>([]);
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  // revisao do cadastro
  const [descricao, setDescricao] = useState("");
  const [classe, setClasse] = useState("");
  const [unidade, setUnidade] = useState("");
  const [obs, setObs] = useState("");
  const [origem, setOrigem] = useState<string>("");
  const [aplicacao, setAplicacao] = useState("");
  // revisao fiscal
  const [ncm, setNcm] = useState("");
  const [ncmDesc, setNcmDesc] = useState<string | null>(null);
  const [tipoItem, setTipoItem] = useState("");
  const [ipi, setIpi] = useState("");
  const [obsFiscal, setObsFiscal] = useState("");
  const [codigo, setCodigo] = useState("");
  // fase 2: codigo editado sugerido (sequencia da classe/tipo + 1) e se o robo ja cria o item no ERP
  const [codigoEdit, setCodigoEdit] = useState("");
  const [sugestao, setSugestao] = useState("");
  const [robo, setRobo] = useState(false);
  // alteracao feita pela pessoa nos campos de revisao (efeitos automaticos, como o codigo sugerido, nao marcam)
  const [sujo, setSujo] = useState(false);

  const admin = usuario?.perfil === "admin";
  const ehCadastro = admin || Boolean(usuario?.cadastra_materiais);
  const ehFiscal = admin || Boolean(usuario?.revisa_fiscal_material);
  const ehSolicitante = Boolean(s && s.id_solicitante && s.id_solicitante === usuario?.id);
  const revisandoCadastro = s?.status === "cadastro" && ehCadastro;
  const revisandoFiscal = s?.status === "fiscal" && ehFiscal;
  const { lista, buscando } = useSimilares(revisandoCadastro ? descricao : "", id);
  const aviso = useAviso();
  const { pedirMotivo } = useDialogos();

  const carregar = async () => {
    const [r, e] = await Promise.all([
      supabase.from("solicitacoes_material").select("*").eq("id", id).maybeSingle(),
      supabase.from("solicitacoes_material_eventos").select("*").eq("id_solicitacao", id).order("id"),
    ]);
    if (r.error || !r.data) return setErro("Solicitação não encontrada ou sem acesso.");
    const d = r.data as SolicitacaoMaterial;
    setS(d);
    setEventos(e.data || []);
    setDescricao(d.descricao);
    setClasse(String(d.classe_tipo));
    setUnidade(d.unidade);
    setObs(d.obs_cadastro || "");
    setOrigem(d.origem || "");
    setAplicacao(d.aplicacao || "");
    setNcm(d.ncm || d.ncm_sugerido || "");
    setTipoItem(d.tipo_item != null ? String(d.tipo_item) : d.status === "fiscal" && d.origem === "servico" ? "9" : "");
    setIpi(d.pct_ipi != null ? String(d.pct_ipi).replace(".", ",") : "");
    setObsFiscal(d.obs_fiscal || "");
  };
  useEffect(() => {
    carregar();
    supabase.rpc("mat_criacao_erp_ligada").then(({ data }) => setRobo(data === true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // codigo sugerido para a revisao fiscal (ou para trocar o codigo de uma aprovada)
  useEffect(() => {
    if (!s || !ehFiscal || (s.status !== "fiscal" && s.status !== "erp")) return;
    supabase.rpc("mat_proximo_codigo_edit", { p_classe_tipo: s.classe_tipo, p_excluir: s.id }).then(({ data, error }) => {
      if (error) aviso.erro("Não foi possível sugerir o próximo código do ERP: " + msgErro(error));
      const sug = typeof data === "string" ? data : "";
      setSugestao(sug);
      setCodigoEdit(s.status === "erp" ? s.codigo_edit_proposto || sug : sug);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s?.id, s?.status, s?.codigo_edit_proposto, ehFiscal]);

  // descricao do NCM digitado (tabela do ERP)
  useEffect(() => {
    const n = ncm.replace(/\D/g, "");
    if (n.length !== 8) {
      setNcmDesc(null);
      return;
    }
    supabase
      .from("materiais_erp_ncm")
      .select("descricao")
      .eq("ncm", n)
      .maybeSingle()
      .then(({ data }) => setNcmDesc(data ? (data as { descricao: string }).descricao : ""));
  }, [ncm]);

  const nSol = s ? `nº ${s.numero}` : "";
  const rpc = async (fn: string, args: Record<string, unknown>, sucesso?: string) => {
    setOcupado(true);
    setErro("");
    const { error } = await supabase.rpc(fn, { p_id: id, ...args });
    setOcupado(false);
    if (error) {
      setErro(msgErro(error));
      aviso.erro(msgErro(error));
      return false;
    }
    if (sucesso) aviso.sucesso(sucesso);
    // gravou: os campos voltam a refletir o banco, nada pendente para descartar
    setSujo(false);
    await carregar();
    onAlterada();
    return true;
  };
  const comMotivo = async (
    fn: string,
    pergunta: string,
    sucesso: string,
    extra: { rotuloConfirmar?: string; perigo?: boolean; motivosRapidos?: string[] } = {},
  ) => {
    const motivo = await pedirMotivo({ titulo: pergunta, ...extra });
    if (motivo && motivo.trim()) rpc(fn, { p_motivo: motivo.trim() }, sucesso);
  };
  const recusar = async (codigoExistente?: string) => {
    const motivo = await pedirMotivo({
      titulo: codigoExistente ? `Recusar e indicar o item ${codigoExistente} ao solicitante` : "Motivo da recusa",
      texto: codigoExistente ? undefined : 'Se o item já existe, use "Usar este" na lista de parecidos.',
      valorInicial: codigoExistente ? "Item já cadastrado no ERP" : "",
      rotuloConfirmar: "Recusar solicitação",
      perigo: true,
    });
    if (motivo && motivo.trim())
      rpc(
        "mat_recusar",
        { p_motivo: motivo.trim(), p_codigo_existente: codigoExistente || null },
        codigoExistente
          ? `Solicitação de material ${nSol} recusada: o solicitante foi avisado para usar o item ${codigoExistente}.`
          : `Solicitação de material ${nSol} recusada.`,
      );
  };

  const nomeClasse = (c?: number | null) => rotuloClasse(c, classes);
  const nomeUnidade = (u?: string | null) => {
    const k = unidades.find((x) => x.unidade === u);
    return u ? `${u}${k ? ` - ${k.descricao}` : ""}` : "";
  };
  const tipoTxt = (t?: number | null) => TIPOS_ITEM.find(([k]) => k === t)?.[1] || "";

  const resumoErp = s
    ? [
        `Código: ${s.codigo_edit_proposto || ""}`,
        `Descrição: ${s.descricao}`,
        `Tipo do item no PCP (MATERPCP): ${s.origem ? `${PCP_DA_ORIGEM[s.origem]} - ${origemTxt(s.origem)}` : ""}`,
        `Unidade: ${s.unidade}`,
        `Classe/tipo: ${nomeClasse(s.classe_tipo)}`,
        `NCM: ${formatarNcm(s.ncm)}`,
        `Gênero: ${s.genero ?? ""}`,
        `Tipo do item: ${tipoTxt(s.tipo_item)}`,
        `IPI: ${String(s.pct_ipi ?? "").replace(".", ",")}%`,
      ].join("\n")
    : "";
  // sem nenhum botao (ex.: cadastrada, recusada) nao mostra a faixa do rodape
  const temAcoes = Boolean(
    s &&
      ((["cadastro", "fiscal", "devolvida"].includes(s.status) && (ehSolicitante || admin)) ||
        revisandoCadastro ||
        revisandoFiscal ||
        (s.status === "erp" && ehFiscal)),
  );

  return (
    <Modal
      titulo={
        s ? (
          <span className="flex items-center gap-2 flex-wrap">
            Material nº {s.numero} <Badge status={s.status} urgente={s.urgente} />
          </span>
        ) : (
          "Material"
        )
      }
      rotulo={s ? `Material nº ${s.numero}` : "Material"}
      subtitulo={
        s ? (
          <>
            <span className="block text-slate-700 font-semibold">{s.descricao}</span>
            <span className="block text-xs">
              Solicitado por {s.nome_solicitante} em {fmtDataHora(s.created_at)}
            </span>
          </>
        ) : undefined
      }
      onFechar={onFechar}
      sujo={sujo && !ocupado}
      largura="3xl"
      rodape={
        s && temAcoes ? (
          <div className="flex flex-col-reverse md:flex-row md:flex-wrap md:justify-end gap-2 w-full">
            {["cadastro", "fiscal", "devolvida"].includes(s.status) && (ehSolicitante || admin) && (
              <button
                disabled={ocupado}
                onClick={() =>
                  comMotivo("mat_cancelar", "Motivo do cancelamento", `Solicitação de material ${nSol} cancelada.`, {
                    rotuloConfirmar: "Cancelar pedido",
                    perigo: true,
                  })
                }
                className="px-3 py-2 rounded-lg border text-slate-600 font-semibold flex items-center gap-1 text-sm"
              >
                <XCircle size={14} /> Cancelar pedido
              </button>
            )}
            {s.status === "devolvida" && (ehSolicitante || admin) && (
              <button onClick={() => onCorrigir(s)} className="px-3 py-2 rounded-lg bg-[#2A6377] text-white font-bold flex items-center gap-1 text-sm">
                <Send size={14} /> Corrigir e reenviar
              </button>
            )}
            {(revisandoCadastro || revisandoFiscal) && (
              <>
                <button
                  disabled={ocupado}
                  onClick={() => recusar()}
                  className="px-3 py-2 rounded-lg border border-slate-300 text-slate-700 font-semibold flex items-center gap-1 text-sm"
                >
                  <XCircle size={14} /> Recusar
                </button>
                <button
                  disabled={ocupado}
                  onClick={() =>
                    comMotivo(
                      "mat_devolver",
                      revisandoCadastro ? "O que o solicitante precisa corrigir?" : "Motivo da devolução ao cadastro",
                      revisandoCadastro
                        ? `Solicitação de material ${nSol} devolvida ao solicitante para correção.`
                        : `Solicitação de material ${nSol} devolvida ao cadastro.`,
                      { rotuloConfirmar: "Devolver" },
                    )
                  }
                  className="px-3 py-2 rounded-lg border border-red-200 text-red-700 font-semibold flex items-center gap-1 text-sm"
                >
                  <RotateCcw size={14} /> {revisandoCadastro ? "Devolver ao solicitante" : "Devolver ao cadastro"}
                </button>
              </>
            )}
            {s.status === "erp" && ehFiscal && (
              <button
                disabled={ocupado}
                onClick={() =>
                  comMotivo("mat_devolver", "Por que voltar para a revisão fiscal?", `Solicitação de material ${nSol} voltou para a revisão fiscal.`, {
                    rotuloConfirmar: "Voltar para revisão fiscal",
                  })
                }
                className="px-3 py-2 rounded-lg border text-slate-600 font-semibold flex items-center gap-1 text-sm"
              >
                <RotateCcw size={14} /> Voltar para revisão fiscal
              </button>
            )}
            {revisandoCadastro && (
              <button
                disabled={ocupado}
                onClick={() =>
                  rpc(
                    "mat_aprovar_cadastro",
                    {
                      p_descricao: descricao,
                      p_classe_tipo: Number(classe),
                      p_unidade: unidade,
                      p_obs: obs || null,
                      p_origem: origem || null,
                      p_aplicacao: aplicacao, // vazio apaga; nulo manteria a do pedido
                    },
                    `Solicitação de material ${nSol} aprovada e enviada ao fiscal.`,
                  )
                }
                className="px-4 py-2 rounded-lg bg-blue-700 text-white font-bold flex items-center gap-1 text-sm disabled:opacity-60"
              >
                <CheckCircle2 size={14} /> Aprovar e enviar ao fiscal
              </button>
            )}
            {revisandoFiscal && (
              <button
                disabled={ocupado}
                onClick={async () => {
                  // depois desta aprovacao o item vai para o ERP (pelo robo ou criado pelo fiscal): confirma com o resumo
                  const ok = await confirmar({
                    titulo: robo ? "Aprovar e criar o item no ERP?" : "Aprovar e liberar para criar no ERP?",
                    texto: [
                      `Código: ${(codigoEdit.trim() || sugestao).toUpperCase()}`,
                      `Descrição: ${s.descricao}`,
                      `Unidade: ${nomeUnidade(s.unidade)}`,
                      `Classe/tipo: ${nomeClasse(s.classe_tipo)}`,
                      `NCM: ${formatarNcm(ncm.replace(/\D/g, ""))}${ncmDesc ? ` - ${ncmDesc}` : ""}`,
                      `Tipo do item: ${tipoTxt(tipoItem === "" ? null : Number(tipoItem))}`,
                      `IPI: ${ipi.trim() || "0"}%`,
                      "",
                      robo
                        ? "O robô cria o item no ERP em até 5 minutos. Até lá ainda dá para trocar o código ou voltar para a revisão fiscal; depois de criado no ERP o código não pode ser alterado por aqui."
                        : "Em seguida crie o item no ERP com estes dados. Depois de criado no ERP o código não pode ser alterado por aqui.",
                    ].join("\n"),
                    rotuloConfirmar: robo ? "Aprovar e criar no ERP" : "Aprovar e liberar",
                    rotuloCancelar: "Voltar",
                  });
                  if (!ok) return;
                  rpc(
                    "mat_aprovar_fiscal",
                    {
                      p_ncm: ncm,
                      p_tipo_item: tipoItem === "" ? null : Number(tipoItem),
                      p_pct_ipi: ipi.trim() === "" ? null : Number(ipi.replace(",", ".")),
                      p_obs: obsFiscal || null,
                      p_codigo_edit: codigoEdit.trim() && codigoEdit.trim().toUpperCase() !== sugestao ? codigoEdit.trim() : null,
                    },
                    robo
                      ? `Solicitação de material ${nSol} aprovada pelo fiscal: o robô cria o item no ERP em até 5 minutos.`
                      : `Solicitação de material ${nSol} aprovada pelo fiscal: crie o item no ERP com os dados mostrados.`,
                  );
                }}
                className="px-4 py-2 rounded-lg bg-amber-600 text-white font-bold flex items-center gap-1 text-sm disabled:opacity-60"
              >
                <CheckCircle2 size={14} /> Aprovar (criar no ERP)
              </button>
            )}
          </div>
        ) : undefined
      }
    >
      {!s ? (
        <p className="text-sm text-slate-500">{erro || "Carregando…"}</p>
      ) : (
        // onChange no envoltorio: qualquer campo alterado pela pessoa marca a janela como "com alteracoes"
        <div className="space-y-4 text-sm" onChange={() => setSujo(true)}>
          {s.motivo && ["devolvida", "recusada", "cancelada", "cadastro", "fiscal"].includes(s.status) && (
            <p className={`rounded-lg px-3 py-2 border ${s.status === "cancelada" ? "bg-slate-100 text-slate-600" : "bg-red-50 border-red-200 text-red-700"}`}>
              <b>
                {s.status === "recusada" ? "Recusada" : s.status === "cancelada" ? "Cancelada" : "Devolvida"} por {s.nome_motivo}:
              </b>{" "}
              {s.motivo}
            </p>
          )}
          {s.status === "recusada" && s.codigo_existente && (
            <p className="rounded-lg px-3 py-2 border bg-emerald-50 border-emerald-200 text-emerald-800">
              Use o item já cadastrado <b className="font-mono">{s.codigo_edit || s.codigo_existente}</b>.
            </p>
          )}
          {s.status === "concluida" && (
            <p className="rounded-lg px-3 py-2 border bg-emerald-50 border-emerald-200 text-emerald-800 flex items-center gap-2 flex-wrap">
              <CheckCircle2 size={16} /> Cadastrado no ERP com o código <b className="font-mono">{s.codigo_edit || s.codigo_erp}</b>
              <span className="text-[12px] text-emerald-700">
                ({s.nome_concluiu}, {fmtDataHora(s.concluida_em)})
              </span>
            </p>
          )}

          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <Info rotulo="Origem" valor={origemTxt(s.origem) || "-"} />
            <Info rotulo="Classe / tipo" valor={nomeClasse(s.classe_tipo)} />
            <Info rotulo="Unidade" valor={nomeUnidade(s.unidade)} />
            <Info rotulo="NCM sugerido" valor={s.ncm_sugerido ? formatarNcm(s.ncm_sugerido) : "-"} />
            {s.descricao !== s.descricao_solicitada && <Info rotulo="Pedido como" valor={s.descricao_solicitada} />}
            {s.nome_cadastro && <Info rotulo="Cadastro" valor={`${s.nome_cadastro} · ${fmtDataHora(s.cadastro_em)}`} />}
            {s.nome_fiscal && <Info rotulo="Fiscal" valor={`${s.nome_fiscal} · ${fmtDataHora(s.fiscal_em)}`} />}
          </div>
          {s.aplicacao && !revisandoCadastro && (
            <div>
              <p className="text-xs text-slate-500">Aplicação</p>
              <p className="whitespace-pre-wrap border rounded-lg p-3">{s.aplicacao}</p>
            </div>
          )}
          {s.obs_cadastro && <Info rotulo="Observação do cadastro" valor={s.obs_cadastro} />}
          {s.ncm && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 border rounded-lg p-3">
              <Info rotulo="NCM" valor={<b>{formatarNcm(s.ncm)}</b>} />
              <Info rotulo="Gênero" valor={s.genero} />
              <Info rotulo="Tipo do item" valor={tipoTxt(s.tipo_item)} />
              <Info rotulo="IPI" valor={`${String(s.pct_ipi ?? 0).replace(".", ",")}%`} />
              {s.obs_fiscal && (
                <div className="col-span-2 md:col-span-4">
                  <Info rotulo="Observação fiscal" valor={s.obs_fiscal} />
                </div>
              )}
            </div>
          )}

          {/* ---------------- revisao do cadastro ---------------- */}
          {revisandoCadastro && (
            <div className="border-2 border-blue-200 rounded-xl p-3 space-y-3 bg-blue-50/30">
              <p className="font-bold text-blue-800">Revisão do cadastro</p>
              <div>
                <Rotulo>Descrição padronizada *</Rotulo>
                <input value={descricao} onChange={(e) => setDescricao(e.target.value)} maxLength={120} className={entrada} />
              </div>
              <div>
                <Rotulo>O item é *</Rotulo>
                <SelecaoOrigem
                  valor={origem}
                  onChange={(v) => {
                    setOrigem(v);
                    setSujo(true);
                  }}
                />
              </div>
              <ListaSimilares
                lista={lista}
                buscando={buscando}
                titulo="Parecidos no ERP e pedidos em andamento"
                onUsar={(x) => recusar(x.codigo_edit || String(x.codigo))}
              />
              <div className="grid md:grid-cols-3 gap-3">
                <div className="md:col-span-2">
                  <Rotulo>Classe / tipo *</Rotulo>
                  <SelecaoClasse valor={classe} onChange={setClasse} classes={classes} />
                </div>
                <div>
                  <Rotulo>Unidade *</Rotulo>
                  <SelecaoUnidade valor={unidade} onChange={setUnidade} unidades={unidades} />
                </div>
              </div>
              <div>
                <Rotulo>Aplicação (opcional)</Rotulo>
                <textarea value={aplicacao} onChange={(e) => setAplicacao(e.target.value)} rows={3} className={entrada} />
              </div>
              <div>
                <Rotulo>Observação para o fiscal (opcional)</Rotulo>
                <input value={obs} onChange={(e) => setObs(e.target.value)} className={entrada} />
              </div>
            </div>
          )}

          {/* ---------------- revisao fiscal ---------------- */}
          {revisandoFiscal && (
            <div className="border-2 border-amber-200 rounded-xl p-3 space-y-3 bg-amber-50/30">
              <p className="font-bold text-amber-800">Revisão fiscal</p>
              {(s.similares || []).length > 0 && <ListaSimilares lista={s.similares} titulo="Parecidos no ERP no momento do pedido (veja o NCM usado)" />}
              <div className="grid md:grid-cols-3 gap-3">
                <div>
                  <Rotulo>NCM *</Rotulo>
                  <input value={ncm} onChange={(e) => setNcm(e.target.value)} inputMode="numeric" placeholder="0000.00.00" className={entrada} />
                  {ncmDesc !== null && (
                    <p className={`text-xs mt-1 ${ncmDesc ? "text-slate-500" : "text-red-600"}`}>{ncmDesc || "NCM não está na tabela do ERP"}</p>
                  )}
                </div>
                <div>
                  <Rotulo>Tipo do item (SPED) *</Rotulo>
                  <select value={tipoItem} onChange={(e) => setTipoItem(e.target.value)} className={`${entrada} bg-white`}>
                    <option value="">Escolha…</option>
                    {TIPOS_ITEM.map(([k, t]) => (
                      <option key={k} value={k}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Rotulo>% IPI *</Rotulo>
                  <input value={ipi} onChange={(e) => setIpi(e.target.value)} inputMode="decimal" placeholder="0" className={entrada} />
                </div>
              </div>
              <p className="text-xs text-slate-500">
                O gênero é o capítulo do NCM (2 primeiros dígitos) e é preenchido sozinho. Item de serviço usa sempre o tipo 09 (e o tipo 09 só serve
                para serviço) - é ele que faz o pedido aparecer na seção de serviços do app.
              </p>
              <div className="grid md:grid-cols-3 gap-3">
                <div>
                  <Rotulo>Código no ERP *</Rotulo>
                  <input value={codigoEdit} onChange={(e) => setCodigoEdit(e.target.value)} placeholder={sugestao} className={`${entrada} font-mono`} />
                </div>
                <p className="md:col-span-2 text-xs text-slate-500 self-end">
                  Sugerido: <b className="font-mono">{sugestao || "…"}</b> (próximo da sequência da classe/tipo). Pode trocar; tem que começar com a
                  classe/tipo e não pode existir no ERP.
                </p>
              </div>
              <div>
                <Rotulo>Observação fiscal (opcional)</Rotulo>
                <input value={obsFiscal} onChange={(e) => setObsFiscal(e.target.value)} placeholder="Ex.: CEST, origem, benefício…" className={entrada} />
              </div>
            </div>
          )}

          {/* ---------------- criar no ERP ---------------- */}
          {s.status === "erp" && (
            <div className="border-2 border-violet-200 rounded-xl p-3 space-y-3 bg-violet-50/30">
              <p className="font-bold text-violet-800">
                {robo ? "Aprovado - o robô está criando o item no ERP" : "Aprovado - falta criar o item no ERP"}
              </p>
              {robo && (
                <p className="text-[12px] text-slate-600">
                  O robô cria o item no ERP com o código <b className="font-mono">{s.codigo_edit_proposto}</b> em até 5 minutos e avisa o solicitante, o
                  cadastro e a coordenação.
                </p>
              )}
              {s.erp_erro && (
                <p className="rounded-lg px-3 py-2 border bg-red-50 border-red-200 text-red-700 text-[12px]">
                  <b>O robô não conseguiu criar:</b> {s.erp_erro}
                </p>
              )}
              {ehFiscal && (
                <div className="flex gap-2 items-end">
                  <div className="flex-1">
                    <Rotulo>Código no ERP</Rotulo>
                    <input value={codigoEdit} onChange={(e) => setCodigoEdit(e.target.value)} placeholder={sugestao} className={`${entrada} font-mono`} />
                  </div>
                  <button
                    disabled={ocupado || !codigoEdit.trim() || codigoEdit.trim().toUpperCase() === s.codigo_edit_proposto}
                    onClick={async () => {
                      // com o robo ligado o codigo novo e o que vai ser gravado no ERP: confirma
                      if (
                        robo &&
                        !(await confirmar({
                          titulo: "Trocar o código que vai para o ERP?",
                          texto: `${s.codigo_edit_proposto || "-"} → ${codigoEdit.trim().toUpperCase()}\n${s.descricao}\n\nO robô cria o item no ERP com o código novo em até 5 minutos. Depois de criado, o código não pode ser alterado por aqui.`,
                          rotuloConfirmar: "Trocar código",
                          rotuloCancelar: "Voltar",
                        }))
                      )
                        return;
                      rpc(
                        "mat_alterar_codigo_proposto",
                        { p_codigo_edit: codigoEdit.trim().toUpperCase() === sugestao ? null : codigoEdit.trim() },
                        `Código proposto da solicitação ${nSol} trocado para ${codigoEdit.trim().toUpperCase()}.`,
                      );
                    }}
                    className="px-3 py-2 rounded-lg border border-violet-300 text-violet-800 font-bold text-sm disabled:opacity-50"
                  >
                    Trocar código
                  </button>
                </div>
              )}
              <pre className="text-[12px] bg-white border rounded-lg p-2 whitespace-pre-wrap">{resumoErp}</pre>
              <button
                onClick={() => navigator.clipboard?.writeText(resumoErp)}
                className="text-[12px] font-semibold text-violet-700 flex items-center gap-1 hover:underline"
              >
                <Copy size={12} /> Copiar os dados
              </button>
              {!robo && (
                <p className="text-[12px] text-slate-600">
                  Crie o item na tela de materiais do ERP com <b>exatamente esta descrição</b> e o código acima: o robô liga o código sozinho em até 5
                  minutos. Se a descrição ficou diferente, informe o código abaixo.
                </p>
              )}
              {(ehFiscal || ehCadastro) && !robo && (
                <div className="flex gap-2 items-end">
                  <div className="flex-1">
                    <Rotulo>Código criado no ERP</Rotulo>
                    <input value={codigo} onChange={(e) => setCodigo(e.target.value)} placeholder="10.230.0001" className={entrada} />
                  </div>
                  <button
                    disabled={ocupado || !codigo.trim()}
                    onClick={() => rpc("mat_informar_codigo", { p_codigo: codigo.trim() }, `Código ${codigo.trim()} ligado à solicitação de material ${nSol}.`)}
                    className="px-3 py-2 rounded-lg bg-violet-700 text-white font-bold text-sm disabled:opacity-50"
                  >
                    Informar código
                  </button>
                </div>
              )}
            </div>
          )}

          <SecaoAnexosMaterial
            solicitacao={s}
            usuario={usuario}
            onMudou={() => {
              // so o historico: recarregar a solicitacao inteira apagaria o que esta sendo revisado nos campos
              supabase
                .from("solicitacoes_material_eventos")
                .select("*")
                .eq("id_solicitacao", id)
                .order("id")
                .then(({ data }) => data && setEventos(data));
              onAlterada();
            }}
          />

          <div>
            <p className="text-xs font-bold uppercase text-slate-500 mb-1">Histórico</p>
            <ul className="space-y-1">
              {eventos.map((e) => (
                <li key={e.id} className="text-[12px] text-slate-600">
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

// ------------------------------------------------------------------------------------------------
// Tela "Materiais": solicitacoes de cadastro (todos veem; cada um ve destacado o que e com ele)
// ------------------------------------------------------------------------------------------------
const FILTROS = ["comigo", "minhas", "andamento", "concluida", "encerradas", "todas"];

// desde quando o item esta na etapa atual (para o selo de dias parados). updated_at so muda em troca de etapa
// enquanto esta com o cadastro, com o fiscal ou devolvida (mat_solicitar / mat_aprovar_cadastro / mat_devolver);
// em "erp" ele muda tambem com erro do robo e troca de codigo, entao ali vale fiscal_em (regravado ao reaprovar).
function desdeEtapa(s: SolicitacaoMaterial): string | null {
  switch (s.status) {
    case "cadastro":
    case "devolvida":
      return s.updated_at || s.created_at;
    case "fiscal":
      return s.updated_at || s.cadastro_em || s.created_at;
    case "erp":
      return s.fiscal_em || s.updated_at || s.created_at;
    default:
      return null;
  }
}
const ABERTAS: StatusMat[] = ["cadastro", "fiscal", "erp", "devolvida"];

// clipe com a quantidade de anexos ao lado da descricao (nada quando nao tem)
const SeloAnexos = ({ n }: { n?: number }) =>
  n ? (
    <span
      className="ml-1.5 inline-flex items-center gap-0.5 text-xs font-normal text-slate-500 whitespace-nowrap align-middle"
      title={n === 1 ? "1 anexo" : `${n} anexos`}
    >
      <Paperclip size={12} aria-hidden="true" />
      {n}
      <span className="sr-only">{n === 1 ? " anexo" : " anexos"}</span>
    </span>
  ) : null;

export function TelaMateriais({ usuario, idAberto, onAbrir }: { usuario: Usuario | null; idAberto: string | null; onAbrir: (id: string | null) => void }) {
  const { classes } = useListas();
  const [lista, setLista] = useState<SolicitacaoMaterial[] | null>(null);
  // filtro lembrado entre visitas (valor antigo que nao existe mais volta para "comigo")
  const [filtro, setFiltro] = useFiltroSalvo<string>("materiais.filtro", "comigo", (v) => typeof v === "string" && FILTROS.includes(v));
  const [busca, setBusca] = useState("");
  const [nova, setNova] = useState(false);
  const [corrigir, setCorrigir] = useState<SolicitacaoMaterial | null>(null);
  const [erroCarga, setErroCarga] = useState("");
  const [qtdAnexos, setQtdAnexos] = useState<Record<string, number>>({});

  const admin = usuario?.perfil === "admin";
  const ehCadastro = admin || Boolean(usuario?.cadastra_materiais);
  const ehFiscal = admin || Boolean(usuario?.revisa_fiscal_material);

  const carregar = async () => {
    const { data, error } = await supabase
      .from("solicitacoes_material")
      .select(
        "id, numero, status, urgente, id_solicitante, nome_solicitante, descricao, descricao_solicitada, classe_tipo, unidade, origem, codigo_erp, codigo_edit, codigo_existente, cadastro_em, fiscal_em, created_at, updated_at",
      )
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) {
      setErroCarga(msgErro(error));
      return;
    }
    setErroCarga("");
    setLista((data as SolicitacaoMaterial[]) || []);
    // quantidade de anexos por solicitacao (so o indicador da lista: se falhar, a lista segue sem ele)
    const anexos = await supabase.from("solicitacoes_material_anexos").select("id_solicitacao").limit(5000);
    setQtdAnexos(anexos.error ? {} : contarAnexosPorSolicitacao((anexos.data as { id_solicitacao: string }[]) || []));
  };
  useEffect(() => {
    carregar();
  }, []);

  const comigo = (s: SolicitacaoMaterial) =>
    (s.status === "cadastro" && ehCadastro) ||
    ((s.status === "fiscal" || s.status === "erp") && ehFiscal) ||
    (s.status === "devolvida" && s.id_solicitante === usuario?.id);

  const nomeClasse = useMemo(() => (c: number) => rotuloClasse(c, classes), [classes]);

  // quem nao tem nada pendente comeca vendo as proprias solicitacoes (so quando o filtro ainda e "comigo")
  useEffect(() => {
    if (lista && filtro === "comigo" && !lista.some(comigo)) setFiltro("minhas");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lista === null]);

  if (lista === null && erroCarga)
    return (
      <div className="bg-white rounded-xl shadow-sm border m-4">
        <ErroCarga mensagem="Não foi possível carregar as solicitações de material." detalhe={erroCarga} onTentar={carregar} />
      </div>
    );
  if (lista === null)
    return (
      <p className="text-sm text-slate-500 flex items-center gap-2 p-6">
        <Loader2 className="animate-spin" size={16} /> Carregando as solicitações de material…
      </p>
    );

  const termo = busca.trim().toLowerCase();
  const andamento = ABERTAS;
  const vazio = filtro === "comigo" ? "Nada esperando por você." : "Nenhuma solicitação com esse filtro.";
  const codigoTxt = (s: SolicitacaoMaterial) =>
    s.status === "concluida" ? s.codigo_edit || s.codigo_erp : s.status === "recusada" && s.codigo_existente ? `usar ${s.codigo_edit || s.codigo_existente}` : "";
  const filtradas = lista
    .filter((s) => {
      if (filtro === "comigo" && !comigo(s)) return false;
      if (filtro === "minhas" && s.id_solicitante !== usuario?.id) return false;
      if (filtro === "andamento" && !andamento.includes(s.status)) return false;
      if (filtro === "concluida" && s.status !== "concluida") return false;
      if (filtro === "encerradas" && !["recusada", "cancelada"].includes(s.status)) return false;
      if (termo && ![s.numero, s.descricao, s.descricao_solicitada, s.nome_solicitante, s.codigo_edit].join(" ").toLowerCase().includes(termo)) return false;
      return true;
    })
    .sort((a, b) => Number(b.urgente && andamento.includes(b.status)) - Number(a.urgente && andamento.includes(a.status)));
  const conta = (st: StatusMat) => lista.filter((s) => s.status === st).length;
  const indicadores: [string, number, string][] = [
    ["Com o cadastro", conta("cadastro"), "text-blue-700"],
    ["Com o fiscal", conta("fiscal"), "text-amber-700"],
    ["Aguardando criar no ERP", conta("erp"), "text-violet-700"],
    ["Devolvidas ao solicitante", conta("devolvida"), "text-red-600"],
  ];
  const qtdComigo = lista.filter(comigo).length;

  return (
    <div className="animate-in fade-in dash-main-wrapper space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl md:text-3xl font-bold text-slate-800">Materiais</h2>
          <p className="text-sm text-slate-500">Solicitações de cadastro de material novo no ERP: o cadastro revisa, o fiscal completa e o item é criado.</p>
        </div>
        <button onClick={() => setNova(true)} className="px-4 py-2 rounded-lg bg-[#2A6377] text-white font-bold flex items-center gap-1 text-sm">
          <Plus size={16} /> Solicitar material novo
        </button>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {indicadores.map(([rotulo, n, cor]) => (
          <div key={rotulo} className="bg-white p-4 rounded-xl shadow-sm border">
            <p className="text-xs text-slate-500 font-bold uppercase">{rotulo}</p>
            <p className={`text-2xl font-bold mt-1 ${cor}`}>{n}</p>
          </div>
        ))}
      </div>
      <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
        <div className="p-4 border-b flex flex-wrap items-center gap-2 justify-end text-sm">
          <select value={filtro} onChange={(e) => setFiltro(e.target.value)} className="border rounded-lg px-2 py-1.5 bg-white">
            <option value="comigo">Comigo ({qtdComigo})</option>
            <option value="minhas">Minhas solicitações</option>
            <option value="andamento">Em andamento</option>
            <option value="concluida">Cadastradas</option>
            <option value="encerradas">Recusadas / canceladas</option>
            <option value="todas">Todas</option>
          </select>
          <div className="relative">
            <Search size={14} aria-hidden="true" className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Item, nº, solicitante, código…" className="border rounded-lg pl-7 pr-2 py-1.5 w-56" />
          </div>
        </div>
        {erroCarga && <ErroCarga compacto mensagem="Não foi possível atualizar a lista (mostrando a última carregada)." detalhe={erroCarga} onTentar={carregar} />}
        {/* celular: cartoes */}
        <ul className="md:hidden divide-y">
          {filtradas.length === 0 && <li className="p-6 text-center text-sm text-slate-500">{vazio}</li>}
          {filtradas.map((s) => {
            const meu = comigo(s);
            const cod = codigoTxt(s);
            return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onAbrir(s.id)}
                  className={`w-full text-left px-4 py-3 space-y-1.5 hover:bg-slate-50 ${meu ? "bg-blue-50/30" : ""}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-500">Nº {s.numero}</span>
                    <Badge status={s.status} urgente={s.urgente} />
                  </div>
                  <p className="text-sm font-bold text-slate-800 leading-snug">
                    {s.descricao}
                    <SeloAnexos n={qtdAnexos[s.id]} />
                  </p>
                  <p className="text-xs text-slate-500">
                    {[s.unidade, origemTxt(s.origem), s.nome_solicitante].filter(Boolean).join(" · ")}
                    {cod ? <span className="font-mono"> · {cod}</span> : null}
                  </p>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <SeloDiasParados desde={desdeEtapa(s)} aberto={ABERTAS.includes(s.status)} />
                    <span className={`ml-auto text-sm font-bold ${meu ? "text-[#2A6377]" : "text-slate-600"}`}>{meu ? "Revisar ›" : "Ver detalhes ›"}</span>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
        {/* computador: tabela */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-[13px] min-w-[760px]">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left w-14">Nº</th>
                <th className="px-3 py-2 text-left">Item</th>
                <th className="px-3 py-2 text-center">Un.</th>
                <th className="px-3 py-2 text-left">Solicitante</th>
                <th className="px-3 py-2 text-center">Situação</th>
                <th className="px-3 py-2 text-left">Código ERP</th>
              </tr>
            </thead>
            <tbody>
              {filtradas.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-500">
                    {vazio}
                  </td>
                </tr>
              )}
              {filtradas.map((s) => (
                <tr key={s.id} className={`border-t hover:bg-slate-50 cursor-pointer ${comigo(s) ? "bg-blue-50/30" : ""}`} {...linhaClicavel(() => onAbrir(s.id))}>
                  <td className="px-3 py-2 text-slate-500">{s.numero}</td>
                  <td className="px-3 py-2">
                    <b>{s.descricao}</b>
                    <SeloAnexos n={qtdAnexos[s.id]} />
                    <span className="block text-xs text-slate-500">{[origemTxt(s.origem), nomeClasse(s.classe_tipo)].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td className="px-3 py-2 text-center">{s.unidade}</td>
                  <td className="px-3 py-2 text-[12px] text-slate-500">
                    {s.nome_solicitante}
                    <span className="block text-xs text-slate-500">{fmtDataHora(s.created_at)}</span>
                  </td>
                  <td className="px-3 py-2 text-center">
                    <Badge status={s.status} urgente={s.urgente} />
                    {ABERTAS.includes(s.status) && (
                      <div className="mt-1 flex justify-center">
                        <SeloDiasParados desde={desdeEtapa(s)} />
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-[12px]">{codigoTxt(s)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {idAberto && (
        <DetalheMaterial
          id={idAberto}
          usuario={usuario}
          onFechar={() => onAbrir(null)}
          onAlterada={carregar}
          onCorrigir={(s) => {
            onAbrir(null);
            setCorrigir(s);
          }}
        />
      )}
      {(nova || corrigir) && (
        <ModalSolicitar
          devolvida={corrigir}
          onFechar={() => {
            setNova(false);
            setCorrigir(null);
          }}
          onFeito={(id) => {
            setNova(false);
            setCorrigir(null);
            carregar();
            onAbrir(id);
          }}
        />
      )}
    </div>
  );
}
