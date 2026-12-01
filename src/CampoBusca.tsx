// Campo com busca numa lista (combobox): digita parte do codigo ou do texto ("MED") e escolhe na lista.
// Usado na conferencia de NFS-e (conta contabil e projeto). Teclado: setas, Enter escolhe, Esc fecha.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { buscarOpcoes, type OpcaoBusca } from "./calculoNfsePortal";

export function CampoBusca({
  opcoes,
  valor,
  onEscolher,
  placeholder,
  rotuloAria,
  carregando = false,
}: {
  opcoes: OpcaoBusca[];
  valor: string;
  onEscolher: (valor: string) => void;
  placeholder?: string;
  rotuloAria: string;
  carregando?: boolean;
}) {
  const idLista = useId();
  const caixa = useRef<HTMLDivElement>(null);
  const [aberto, setAberto] = useState(false);
  const [termo, setTermo] = useState("");
  const [ativo, setAtivo] = useState(0);
  const escolhida = opcoes.find((o) => o.valor === valor);
  const achadas = useMemo(() => buscarOpcoes(opcoes, termo), [opcoes, termo]);

  useEffect(() => {
    const fora = (ev: MouseEvent) => {
      if (caixa.current && !caixa.current.contains(ev.target as Node)) setAberto(false);
    };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, []);

  const escolher = (o: OpcaoBusca) => {
    onEscolher(o.valor);
    setTermo("");
    setAberto(false);
  };

  const textoFechado = escolhida ? `${escolhida.valor} — ${escolhida.rotulo}` : valor;

  return (
    <div ref={caixa} className="relative">
      <div className="flex items-center border rounded-lg bg-white focus-within:ring-2 focus-within:ring-indigo-200">
        <input
          role="combobox"
          aria-label={rotuloAria}
          aria-expanded={aberto}
          aria-controls={idLista}
          aria-autocomplete="list"
          className="flex-1 min-w-0 px-2 py-1.5 rounded-lg outline-none bg-transparent"
          placeholder={carregando ? "Carregando lista…" : placeholder}
          value={aberto ? termo : textoFechado}
          onFocus={() => {
            setTermo("");
            setAtivo(0);
            setAberto(true);
          }}
          onChange={(e) => {
            setTermo(e.target.value);
            setAtivo(0);
            setAberto(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setAberto(true);
              setAtivo((i) => Math.min(i + 1, achadas.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setAtivo((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter" && aberto) {
              e.preventDefault();
              if (achadas[ativo]) escolher(achadas[ativo]);
            } else if (e.key === "Escape" && aberto) {
              e.stopPropagation();
              setAberto(false);
            } else if (e.key === "Tab") {
              setAberto(false);
            }
          }}
        />
        {valor && !aberto ? (
          <button type="button" aria-label={`Limpar ${rotuloAria}`} className="px-2 text-slate-400 hover:text-slate-700" onClick={() => onEscolher("")}>
            <X size={14} />
          </button>
        ) : (
          <ChevronDown size={14} className="mx-2 text-slate-400" />
        )}
      </div>
      {aberto && (
        <ul id={idLista} role="listbox" className="absolute z-20 mt-1 w-full max-h-72 overflow-y-auto rounded-lg border bg-white shadow-lg text-sm">
          {achadas.length === 0 && <li className="px-3 py-2 text-slate-500">{carregando ? "Carregando…" : "Nada encontrado."}</li>}
          {achadas.map((o, i) => (
            <li
              key={o.valor}
              role="option"
              aria-selected={i === ativo}
              className={`px-3 py-1.5 cursor-pointer ${i === ativo ? "bg-indigo-50" : ""} ${o.valor === valor ? "font-semibold" : ""}`}
              onMouseEnter={() => setAtivo(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                escolher(o);
              }}
            >
              <span className="font-mono text-slate-600 mr-2">{o.valor}</span>
              {o.rotulo}
              {o.detalhe && <span className="block text-xs text-slate-500">{o.detalhe}</span>}
            </li>
          ))}
          {achadas.length === 50 && <li className="px-3 py-1.5 text-xs text-slate-500">Mostrando 50; digite mais para filtrar.</li>}
        </ul>
      )}
    </div>
  );
}
