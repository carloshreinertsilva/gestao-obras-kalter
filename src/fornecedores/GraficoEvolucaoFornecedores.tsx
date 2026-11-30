import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

// Evolucao mes a mes da avaliacao de fornecedores. Arquivo proprio para o recharts ser baixado so quando a tela abre.
export const COR_NOTA = "#1d4ed8";
export const COR_PRAZO = "#ea580c";

const pct = (v: unknown) => (v === null || v === undefined ? "—" : `${Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}`);

export default function GraficoEvolucaoFornecedores({
  dados,
}: {
  dados: { rotulo: string; notaMedia: number | null; pctNoPrazo: number | null }[];
}) {
  const valores = dados.flatMap((d) => [d.notaMedia, d.pctNoPrazo]).filter((v): v is number => v !== null);
  const minimo = valores.length ? Math.max(0, Math.floor((Math.min(...valores) - 2) / 5) * 5) : 0;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={dados} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" />
        <XAxis dataKey="rotulo" axisLine={false} tickLine={false} tick={{ fontSize: 12 }} />
        <YAxis domain={[minimo, 100]} axisLine={false} tickLine={false} tick={{ fontSize: 11 }} width={36} />
        <Tooltip formatter={(v: unknown, nome: unknown) => [nome === "% no prazo" ? `${pct(v)}%` : pct(v), String(nome)]} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Line type="monotone" dataKey="notaMedia" name="Nota média" stroke={COR_NOTA} strokeWidth={2.5} dot={{ r: 3 }} />
        <Line type="monotone" dataKey="pctNoPrazo" name="% no prazo" stroke={COR_PRAZO} strokeWidth={2.5} dot={{ r: 3 }} />
      </LineChart>
    </ResponsiveContainer>
  );
}
