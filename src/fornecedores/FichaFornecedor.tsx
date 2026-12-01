import { useState } from "react";
import { Modal } from "../Modal";
import { formatarMoeda } from "../utils";
import { CRITERIOS, TIPO_DIVERGENCIA, temAvaria, temDivergencia, type Classe, type DetalheFornecedor, type LinhaRanking, type Pesos } from "./calculoAvaliacao";
import { SeloClasse } from "./visual";
import { corIndicador, dataErp, numero } from "./formatosFornecedores";

// Ficha do fornecedor (fase 1, so consulta): os quatro criterios, os itens fora do prazo, nao conformidades,
// divergencias e o recebimento no BeeStock. Justificar atraso, Serasa e bloqueio entram na fase 2.
const NOME_CRITERIO = { prazo: "Prazo", quantidade: "Quantidade", qualidade: "Qualidade", preco: "Preço" } as const;

const SITUACAO_COR: Record<string, string> = {
  "Não entregue (vencido)": "bg-red-50 text-red-700 border-red-200",
  "Entregue com atraso": "bg-orange-50 text-orange-800 border-orange-200",
  "Atraso justificado": "bg-indigo-50 text-indigo-700 border-indigo-200",
  "Em aberto (no prazo)": "bg-slate-50 text-slate-600 border-slate-200",
  "No prazo": "bg-emerald-50 text-emerald-700 border-emerald-200",
};

export default function FichaFornecedor({
  linha,
  detalhe,
  pesos,
  historico,
  onFechar,
}: {
  linha: LinhaRanking;
  detalhe: DetalheFornecedor;
  pesos: Pesos;
  historico: { rotulo: string; nota: number | null; classe: Classe }[];
  onFechar: () => void;
}) {
  const [todosItens, setTodosItens] = useState(false);
  const base: Record<string, string> = {
    prazo: `${linha.itensNoPrazo} de ${linha.itens} itens no prazo${linha.pendVencidos ? ` · ${linha.pendVencidos} vencido(s) sem entrega` : ""}`,
    quantidade: `${linha.itensQtdOk} de ${linha.itensQtd} entregas entre 98% e 110%`,
    qualidade: `${linha.nfs - linha.nfsProblema} de ${linha.nfs} NF-e sem problema`,
    preco: `${linha.nfs - linha.nfsPrecoMaior} de ${linha.nfs} NF-e sem valor a maior`,
  };
  const foraDoPrazo = detalhe.itens.filter((i) => !["No prazo", "Em aberto (no prazo)", "Sem data de entrega", "Data de entrega inválida"].includes(i.situacao));
  const itens = todosItens ? detalhe.itens : foraDoPrazo;

  return (
    <Modal
      largura="5xl"
      onFechar={onFechar}
      rotulo={`Ficha de ${linha.nome}`}
      titulo={
        <span className="flex items-center gap-3">
          <SeloClasse classe={linha.classe} grande />
          <span>{linha.nome}</span>
        </span>
      }
      subtitulo={`Cód. ${linha.cod}${linha.cidade ? ` · ${linha.cidade}/${linha.uf}` : ""} · nota ${linha.nota === null ? "—" : numero(linha.nota)} · comprado ${formatarMoeda(linha.valor)}`}
    >
      <div className="space-y-5">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {CRITERIOS.map((k) => {
            const v = linha.ind[k];
            return (
              <div key={k} className="rounded-xl border border-slate-200 p-3 space-y-2">
                <div className="flex justify-between items-baseline text-sm">
                  <span className="font-semibold text-slate-800">{NOME_CRITERIO[k]}</span>
                  <span className="text-xs text-slate-500">peso {pesos[k]}</span>
                </div>
                <div className={`text-2xl font-bold ${corIndicador(v).texto}`}>{v === null ? "—" : `${numero(v)}%`}</div>
                <div className="h-2 rounded bg-slate-100 overflow-hidden">
                  <div className={`h-full ${corIndicador(v).barra}`} style={{ width: `${v ?? 0}%` }} />
                </div>
                <div className="text-xs text-slate-600">{v === null ? "Sem base no período" : base[k]}</div>
              </div>
            );
          })}
        </div>

        {historico.length > 0 && (
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="text-sm font-semibold text-slate-800 mb-2">Nota de 12 meses no fim de cada mês</div>
            <div className="flex flex-wrap gap-2">
              {historico.map((h) => (
                <div key={h.rotulo} className="flex flex-col items-center gap-1 min-w-[56px]">
                  <span className="text-xs text-slate-500">{h.rotulo}</span>
                  <SeloClasse classe={h.classe} />
                  <span className="text-xs font-semibold text-slate-700">{h.nota === null ? "—" : numero(h.nota)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <section className="space-y-2">
          <div className="flex flex-wrap justify-between items-baseline gap-2">
            <h3 className="text-sm font-bold text-slate-800">
              {todosItens ? `Todos os itens (${detalhe.itens.length})` : `Itens fora do prazo (${foraDoPrazo.length})`}
            </h3>
            <button type="button" onClick={() => setTodosItens((t) => !t)} className="text-sm text-blue-700 hover:underline min-h-[32px]">
              {todosItens ? "Só os fora do prazo" : "Ver todos os itens"}
            </button>
          </div>
          <p className="text-xs text-slate-500">Compromisso = entrega original do pedido · entrega = emissão da 1ª NF (lançamento quando a emissão falta).</p>
          {itens.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhum item fora do prazo no período.</p>
          ) : (
            <div className="overflow-x-auto border rounded-lg">
              <table className="w-full text-sm min-w-[760px]">
                <thead className="bg-slate-50 text-xs text-slate-600 text-left">
                  <tr>
                    <th className="p-2">Pedido / SC</th>
                    <th className="p-2">Material</th>
                    <th className="p-2">Projeto</th>
                    <th className="p-2">Compromisso</th>
                    <th className="p-2">Entrega</th>
                    <th className="p-2 text-right">Atraso</th>
                    <th className="p-2">Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {itens.slice(0, 300).map((i) => (
                    <tr key={`${i.pedido}-${i.sc}`} className="border-t">
                      <td className="p-2 whitespace-nowrap">{i.pedido} / {i.sc}</td>
                      <td className="p-2">
                        <div className="font-medium text-slate-800">{i.material}</div>
                        <div className="text-xs text-slate-500">{i.descricao}</div>
                      </td>
                      <td className="p-2 text-xs">{i.projeto}</td>
                      <td className="p-2 whitespace-nowrap">
                        {dataErp(i.dtCompromisso)}
                        {i.reprogramado && <div className="text-xs text-slate-500">reprogramado p/ {dataErp(i.dtAtual)}</div>}
                      </td>
                      <td className="p-2 whitespace-nowrap">{dataErp(i.dtEmissao ?? i.dtEntrada)}</td>
                      <td className="p-2 text-right font-semibold text-red-700 whitespace-nowrap">
                        {i.atraso !== null && i.atraso > 0 ? `${i.atraso} d` : ""}
                      </td>
                      <td className="p-2">
                        <span className={`inline-block whitespace-nowrap text-xs font-semibold px-2 py-0.5 rounded-full border ${SITUACAO_COR[i.situacao] ?? "bg-slate-50 text-slate-600 border-slate-200"}`}>
                          {i.situacao}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {itens.length > 300 && <p className="text-xs text-slate-500 p-2">Mostrando 300 de {itens.length}.</p>}
            </div>
          )}
        </section>

        <div className="grid md:grid-cols-2 gap-4">
          <section className="space-y-2">
            <h3 className="text-sm font-bold text-slate-800">Não conformidades ({detalhe.rnc.length})</h3>
            {detalhe.rnc.length === 0 ? (
              <p className="text-sm text-slate-500">Nenhuma no período.</p>
            ) : (
              <ul className="text-sm space-y-2">
                {detalhe.rnc.map((r) => (
                  <li key={`${r.dt}-${r.cod_mater}-${r.sequencial}`} className="border rounded-lg p-2">
                    <div className="font-medium">{dataErp(r.dt)} · NF {r.nf ?? "—"} · {r.material}</div>
                    <div className="text-xs text-slate-600">{r.observacao || r.descricao}</div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-bold text-slate-800">Divergências no lançamento ({detalhe.divergencias.length})</h3>
            {detalhe.divergencias.length === 0 ? (
              <p className="text-sm text-slate-500">Nenhuma no período.</p>
            ) : (
              <ul className="text-sm space-y-2">
                {detalhe.divergencias.slice(0, 50).map((d) => (
                  <li key={`${d.ad}-${d.linha}`} className="border rounded-lg p-2">
                    <div className={`font-medium ${d.tipo === 4 ? "text-red-700" : ""}`}>
                      {TIPO_DIVERGENCIA[d.tipo ?? -1] ?? d.tipoDesc} · NF {d.nf ?? "—"} · {dataErp(d.dt_entrada)}
                    </div>
                    <div className="text-xs text-slate-600">
                      Pedido: {d.no_pedido} · NF: {d.na_nf}{d.variacao ? ` · variação ${d.variacao}` : ""}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section className="space-y-2">
          <h3 className="text-sm font-bold text-slate-800">Recebimento no BeeStock</h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            {[
              ["NF-e recebidas", linha.beeNfs, ""],
              ["com avaria", linha.beeAvaria, linha.beeAvaria ? "text-red-700" : ""],
              ["com divergência", linha.beeDiverg, linha.beeDiverg ? "text-orange-700" : ""],
              ["mediana até conferir", linha.beeHorasConfMediana === null ? "—" : `${numero(linha.beeHorasConfMediana)} h`, ""],
            ].map(([rotulo, valor, cor]) => (
              <div key={rotulo as string} className="rounded-lg border p-2">
                <div className={`text-xl font-bold ${cor}`}>{valor}</div>
                <div className="text-xs text-slate-600">{rotulo}</div>
              </div>
            ))}
          </div>
          {detalhe.bee.filter((b) => b.qtd_avaria > 0 || b.qtd_divergencia > 0).length > 0 && (
            <ul className="text-sm space-y-1">
              {detalhe.bee
                .filter((b) => b.qtd_avaria > 0 || b.qtd_divergencia > 0)
                .map((b) => (
                  <li key={b.doc_id} className="text-xs text-slate-700">
                    NF {b.nf}: {[...(b.itens_avaria ?? []).map((x) => `avaria ${x}`), ...(b.itens_divergencia ?? []).map((x) => `divergência ${x}`)].join(", ")}
                    {b.observacao ? ` — ${b.observacao}` : ""}
                    {!temAvaria(b) && !temDivergencia(b) && (
                      <span className="text-slate-500"> (abaixo de 1 unidade: não conta na nota)</span>
                    )}
                  </li>
                ))}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  );
}
