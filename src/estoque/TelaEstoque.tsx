import { useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { carregarEstoque, type CargaEstoque } from "./dadosEstoque";
import PainelEstoque from "./PainelEstoque";

// Suprimentos > Estoque (p56): visão gerencial do estoque do ERP. Só consulta; mesmos perfis da tela Compras
// (logística, admin e coordenador), porque mostra custo. O painel é o mesmo do HTML avulso em C:\Kalter\estoque.

export default function TelaEstoque({ falhaAoCarregar }: { falhaAoCarregar: (oque: string, erro: unknown) => void }) {
  const [carga, setCarga] = useState<CargaEstoque | null>(null);
  const [estado, setEstado] = useState<"carregando" | "pronto" | "erro">("carregando");
  const [vez, setVez] = useState(0);
  const avisarFalha = useRef(falhaAoCarregar);
  useEffect(() => {
    avisarFalha.current = falhaAoCarregar;
  }, [falhaAoCarregar]);

  useEffect(() => {
    let vivo = true;
    carregarEstoque()
      .then((c) => {
        if (!vivo) return;
        setCarga(c);
        setEstado("pronto");
      })
      .catch((e) => {
        if (!vivo) return;
        setEstado("erro");
        avisarFalha.current("o estoque", e);
      });
    return () => {
      vivo = false;
    };
  }, [vez]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold text-slate-800">Estoque</h1>
        <div className="flex items-center gap-3 text-sm text-slate-600">
          {carga && <span>Posição do ERP em {new Date(carga.lidoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</span>}
          <button
            type="button"
            disabled={estado === "carregando"}
            onClick={() => {
              setEstado("carregando");
              setVez((v) => v + 1);
            }}
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw size={14} className={estado === "carregando" ? "animate-spin" : ""} aria-hidden="true" /> Atualizar
          </button>
        </div>
      </div>
      {carga ? (
        <PainelEstoque dados={carga.dados} />
      ) : estado === "carregando" ? (
        <p className="flex items-center gap-2 text-slate-600 py-10 justify-center">
          <Loader2 size={18} className="animate-spin" aria-hidden="true" /> Carregando o estoque...
        </p>
      ) : (
        <p className="text-slate-600 py-10 text-center">{estado === "erro" ? "Não foi possível carregar o estoque. Tente atualizar." : "O robô ainda não enviou a posição de estoque."}</p>
      )}
    </div>
  );
}
