// Entrada do HTML avulso (npm run build:estoque-html): o gerador em C:\Kalter\estoque troca o marcador pelos dados do ERP.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../index.css";
import type { DadosEstoque } from "./calculoEstoque";
import PainelEstoque from "./PainelEstoque";

const dados: DadosEstoque | null = JSON.parse(document.getElementById("dados")!.textContent || "null");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <main className="max-w-[1500px] mx-auto p-3 sm:p-5">
      <header className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
        <h1 className="text-2xl font-bold text-slate-900">Estoque Kalter</h1>
        {dados && <p className="text-sm text-slate-600">Posição do ERP em {new Date(dados.gerado).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</p>}
      </header>
      {dados ? <PainelEstoque dados={dados} /> : <p>Rode "Atualizar painel.bat" para gerar os dados.</p>}
    </main>
  </StrictMode>,
);
