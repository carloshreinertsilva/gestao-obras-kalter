// Botao "Corrigir no ERP" do aviso do robo "NF com cabecalho sem pedido" (04/12/2026, so admin). O pedido vai para a fila
// nf_pedido_correcoes; o robo confere a NF de novo, grava e o aviso some na rodada seguinte.
import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { confirmar } from "./Dialogos";
import { avisar } from "./aviso";
import { mensagemErro } from "./erros";
import type { AvisoRobo } from "./types";

export default function CorrigirNfPedido({ acao }: { acao: NonNullable<AvisoRobo["acao"]> }) {
  const { nota, serie, pedido } = acao;
  const [situacao, setSituacao] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    let ativo = true;
    // cast: tabela nova ainda fora do database.types.ts gerado
    void (supabase as any)
      .from("nf_pedido_correcoes")
      .select("situacao, erro")
      .eq("nota", nota)
      .eq("serie", serie)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }: { data: { situacao: string; erro: string | null } | null }) => {
        if (!ativo || !data) return;
        setSituacao(data.situacao);
        setErro(data.erro);
      });
    return () => {
      ativo = false;
    };
  }, [nota, serie]);

  const corrigir = async () => {
    const ok = await confirmar({
      titulo: `Corrigir a NF ${nota}/${serie} no ERP?`,
      texto: `O robô vai preencher o pedido ${pedido} no cabeçalho da nota. Valores e itens não mudam.`,
      rotuloConfirmar: "Corrigir no ERP",
    });
    if (!ok) return;
    setEnviando(true);
    const { error } = await (supabase as any).rpc("nf_pedido_corrigir_solicitar", { p_nota: nota, p_serie: serie, p_pedido: pedido });
    setEnviando(false);
    if (error) {
      avisar.erro(mensagemErro(error, "Não foi possível pedir a correção."));
      return;
    }
    setSituacao("pendente");
    setErro(null);
    avisar.sucesso(`Correção da NF ${nota} pedida. O robô grava na próxima rodada.`);
  };

  if (situacao === "pendente") {
    return <span className="block mt-1.5 text-white/75">{erro || "Correção pedida; o robô grava na próxima rodada."}</span>;
  }
  return (
    <>
      {situacao === "erro" && erro && <span className="block mt-1.5 text-red-200">{erro}</span>}
      <button
        type="button"
        onClick={() => void corrigir()}
        disabled={enviando}
        className="mt-1.5 rounded bg-white/90 px-2 py-1 font-semibold text-[#2A6377] hover:bg-white disabled:opacity-60"
      >
        {enviando ? "Enviando…" : "Corrigir no ERP"}
      </button>
    </>
  );
}
