// "Conferir e lançar" uma NFS-e do portal nacional no ERP (p30 nfse_entradas; robo lancar_nfse_erp.py, 01/12/2026).
// O fiscal confere a sugestao (ultima entrada do fornecedor), informa data de entrada, vencimento, projeto, conta e
// descricao e aprova; o robo revalida no ERP e lanca a AD de despesa. Fase 1: sem retencao, 1 parcela, 1 projeto.
import { useMemo, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Modal } from "./Modal";
import { supabase } from "./supabase";
import { useAviso } from "./aviso";
import { mensagemErro } from "./erros";
import { formatarDataSegura, formatarMoeda } from "./utils";
import {
  formularioInicial, validarFormularioNfse, type DadosEntradaNfse, type EntradaNfse, type NfseRecebida,
} from "./calculoNfsePortal";

const hojeLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const campo = "border rounded-lg px-2 py-1.5 w-full bg-white";

export function ModalConferirNfse({
  nota,
  entrada,
  onFechar,
  onAprovada,
}: {
  nota: NfseRecebida;
  entrada: EntradaNfse;
  onFechar: () => void;
  onAprovada: () => void;
}) {
  const aviso = useAviso();
  const hoje = hojeLocal();
  const inicial = useMemo(() => formularioInicial(nota, entrada, hoje), [nota, entrada, hoje]);
  const [f, setF] = useState<DadosEntradaNfse>(inicial);
  const [enviando, setEnviando] = useState(false);
  const [tentou, setTentou] = useState(false);
  const erros = validarFormularioNfse(f, nota, entrada, hoje);
  const s = entrada.sugestao || {};
  const pedidos = s.pedidos_abertos || [];
  const alterou = JSON.stringify(f) !== JSON.stringify(inicial);
  const set = <K extends keyof DadosEntradaNfse>(k: K, v: DadosEntradaNfse[K]) => setF((x) => ({ ...x, [k]: v }));
  const cc = /^\d+\./.test(f.projeto) ? f.projeto.split(".")[0] : "";

  async function aprovar() {
    setTentou(true);
    if (erros.length) return;
    setEnviando(true);
    const { error } = await supabase.rpc("nfse_aprovar" as never, {
      p_chave: nota.chave,
      p_dados: { ...f, nr_documento: s.nr_documento ?? undefined },
    } as never);
    setEnviando(false);
    if (error) {
      aviso.erro(mensagemErro(error));
      return;
    }
    aviso.sucesso("Aprovada. O robô confere no ERP em até 5 minutos.");
    onAprovada();
  }

  return (
    <Modal
      titulo={`Conferir e lançar NFS-e ${nota.numero}`}
      subtitulo={`${nota.prestador_nome || ""} · emitida em ${formatarDataSegura(nota.emitido_em)} · ${formatarMoeda(Number(nota.valor))}`}
      onFechar={onFechar}
      sujo={alterou}
      largura="2xl"
      rodape={
        <>
          <button type="button" onClick={onFechar} className="px-4 py-2 rounded-lg border bg-white">
            Cancelar
          </button>
          <button
            type="button"
            onClick={aprovar}
            disabled={enviando}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-semibold disabled:opacity-50"
          >
            {enviando ? "Enviando…" : "Aprovar para lançar"}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="bg-slate-50 rounded-lg p-3 space-y-1">
          <p className="text-xs text-slate-500 uppercase font-bold">Serviço na nota</p>
          <p>{nota.servico || "—"}</p>
          <p className="text-xs text-slate-500">
            {nota.municipio || ""} · líquido {formatarMoeda(Number(nota.valor_liquido ?? nota.valor))} · sem retenção
          </p>
        </div>

        {entrada.status === "erro" && entrada.mensagem && (
          <div className="flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <p>
              <span className="font-semibold">O robô recusou: </span>
              {entrada.mensagem}
            </p>
          </div>
        )}

        <p className="text-xs text-slate-500">
          Lança como <b>AD de despesa</b> (sem pedido de compra), 1 parcela.{" "}
          {s.fonte ? `Sugestão: ${s.fonte}.` : "Fornecedor sem entrada anterior: preencha tudo."}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-xs font-semibold text-slate-600">Data de entrada</span>
            <input type="date" className={campo} value={f.data_entrada} min={nota.emitido_em} max={hoje}
              onChange={(e) => set("data_entrada", e.target.value)} />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-semibold text-slate-600">Vencimento</span>
            <input type="date" className={campo} value={f.vencimento} min={f.data_entrada}
              onChange={(e) => set("vencimento", e.target.value)} />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-semibold text-slate-600">Projeto (CC.família)</span>
            <input className={campo} value={f.projeto} placeholder="ex.: 1.100" inputMode="decimal"
              onChange={(e) => set("projeto", e.target.value.trim())} />
            <span className="text-xs text-slate-500">{cc ? `Centro de custo ${cc}` : "O centro de custo é o número antes do ponto."}</span>
          </label>
          <label className="space-y-1">
            <span className="text-xs font-semibold text-slate-600">Conta contábil</span>
            <input className={campo} value={f.conta} placeholder="ex.: 3051002018" inputMode="numeric"
              onChange={(e) => set("conta", e.target.value.replace(/\D/g, ""))} />
          </label>
          <label className="space-y-1 sm:col-span-2">
            <span className="text-xs font-semibold text-slate-600">Descrição no ERP ({f.descricao.length}/96)</span>
            <textarea className={campo} rows={2} maxLength={96} value={f.descricao}
              onChange={(e) => set("descricao", e.target.value.toUpperCase())} />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-semibold text-slate-600">Série</span>
            <input className={campo} value={f.serie} maxLength={3}
              onChange={(e) => set("serie", e.target.value.toUpperCase())} />
          </label>
          <div className="space-y-1">
            <span className="text-xs font-semibold text-slate-600">Número no ERP</span>
            <p className="py-1.5">{s.nr_documento ?? nota.numero}</p>
          </div>
        </div>

        {pedidos.length > 0 && (
          <label className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
            <input type="checkbox" checked={f.sem_pedido} onChange={(e) => set("sem_pedido", e.target.checked)} className="mt-0.5" />
            <span>
              O fornecedor tem pedido de compra aberto ({pedidos.join(", ")}). Confirmo que esta nota <b>não é</b> de nenhum
              deles. Se for, lance à mão pela entrada com pedido, para o pedido baixar.
            </span>
          </label>
        )}

        {tentou && erros.length > 0 && (
          <ul className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800 list-disc pl-6">
            {erros.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        <p className="text-xs text-slate-500">
          O ERP registra a entrada com o seu login. O robô confere de novo no ERP (projeto aberto, conta analítica, nota não lançada)
          antes de lançar; se algo não bater, a nota volta para você com o motivo.
        </p>
      </div>
    </Modal>
  );
}
