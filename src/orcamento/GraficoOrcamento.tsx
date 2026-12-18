import { Bar, CartesianGrid, ComposedChart, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatarMoeda } from "../utils";
import type { Mensal } from "./calculoOrcamento";

// Orçado x pago + contratado + previsão a usar, mês a mês. Arquivo próprio para o recharts só ser baixado com a tela.
export const COR_ORCADO = "#94A3B8";
export const COR_REALIZADO = "#2A6377";
export const COR_CONTRATADO = "#D97706";
export const COR_PREVISAO = "#FBD38D";

const eixoCompacto = (v: number) => {
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${(v / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`;
  if (abs >= 1_000) return `${(v / 1_000).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} mil`;
  return String(v);
};

export default function GraficoOrcamento({ dados }: { dados: Mensal[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={dados} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barGap={2}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" />
        <XAxis dataKey="rotulo" axisLine={false} tickLine={false} tick={{ fontSize: 11 }} />
        <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11 }} width={48} tickFormatter={eixoCompacto} />
        <Tooltip cursor={{ fill: "#f3f4f6" }} formatter={(valor: any, nome: any) => [formatarMoeda(valor), nome]} />
        <Legend wrapperStyle={{ fontSize: 12 }} itemSorter={null} />
        <Bar dataKey="orcado" name="Orçado" stackId="orcado" fill={COR_ORCADO} radius={[4, 4, 0, 0]} />
        <Bar dataKey="realizado" name="Pago" stackId="gasto" fill={COR_REALIZADO} />
        <Bar dataKey="contratado" name="Contratado" stackId="gasto" fill={COR_CONTRATADO} />
        <Bar dataKey="previsao" name="Previsão a usar" stackId="gasto" fill={COR_PREVISAO} radius={[4, 4, 0, 0]} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}
