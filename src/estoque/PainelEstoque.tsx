import { Fragment, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Clock, Download, HelpCircle, Search, X } from "lucide-react";
import { exportarCsv } from "../utils";
import {
  agrupar, contarMateriais, FAIXAS, FILTRO_VAZIO, filtrar, GRUPOS, INFO_GRUPO, mapaDeAreas, materiais, medir, paraData, porUnidade, preparar, referencia, somar,
  type Alerta, type DadosEstoque, type Dimensao, type Fatia, type Filtro, type Grupo, type Material, type Medida, type Saldo,
} from "./calculoEstoque";

// Painel de estoque (31/12/2026, pedido do Carlos): a mesma tela no Gestão de Obras e no HTML avulso (C:\Kalter\estoque).
// Tudo o que tem cor ou barra é clicável e filtra o resto; cada gráfico ignora o próprio filtro para continuar mostrando as opções.

const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const curto = (v: number) => {
  const a = Math.abs(v);
  if (a >= 999_500) return `R$ ${(v / 1e6).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} mi`;
  if (a >= 1000) return `R$ ${Math.round(v / 1000).toLocaleString("pt-BR")} mil`;
  return reais(v);
};
const numero = (v: number, casas = 0) => v.toLocaleString("pt-BR", { maximumFractionDigits: casas });
const pct = (p: number) => (p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`);
const plural = (n: number) => `${numero(n)} ${n === 1 ? "material" : "materiais"}`;
const dataCurta = (n: number) => (n ? paraData(n).toLocaleDateString("pt-BR") : "—");
const comMedida = (v: number, m: Medida) => (m === "valor" ? curto(v) : numero(v));
const semCodigo = (s: string) => s.replace(/^\S+( -)? /, "");

/** Número que desliza até o novo valor (respeita quem pediu menos movimento). */
function Deslizante({ valor, formato }: { valor: number; formato: (v: number) => string }) {
  const [v, setV] = useState(valor);
  const atual = useRef(valor);
  useEffect(() => {
    const de = atual.current;
    const parado = de === valor || document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const inicio = performance.now();
    let quadro = 0;
    const passo = (t: number) => {
      const p = parado ? 1 : Math.min(1, Math.max(0, (t - inicio) / 280));
      atual.current = p === 1 ? valor : de + (valor - de) * (1 - (1 - p) ** 3);
      setV(atual.current);
      if (p < 1) quadro = requestAnimationFrame(passo);
    };
    quadro = requestAnimationFrame(passo);
    // aba em segundo plano pausa os quadros: garante o valor final
    const garantia = window.setTimeout(() => {
      atual.current = valor;
      setV(valor);
    }, 400);
    return () => {
      cancelAnimationFrame(quadro);
      clearTimeout(garantia);
    };
  }, [valor]);
  return <>{formato(v)}</>;
}

function Bloco({ titulo, extra, children, className = "" }: { titulo: string; extra?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`bg-white rounded-xl border border-slate-200 shadow-sm p-4 min-w-0 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h2 className="text-sm font-bold text-slate-800">{titulo}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

function Opcoes<T extends string>({ valor, opcoes, mudar, rotulo }: { valor: T; opcoes: [T, string][]; mudar: (v: T) => void; rotulo: string }) {
  return (
    <div role="group" aria-label={rotulo} className="inline-flex rounded-lg bg-slate-100 p-0.5">
      {opcoes.map(([v, nome]) => (
        <button
          key={v}
          type="button"
          aria-pressed={valor === v}
          onClick={() => mudar(v)}
          className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${valor === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
        >
          {nome}
        </button>
      ))}
    </div>
  );
}

function fundo(f: Fatia): string {
  if (f.grupos.length < 2) return INFO_GRUPO[f.grupos[0]?.grupo ?? "proprio"].cor;
  const total = f.grupos.reduce((a, g) => a + g.total, 0);
  let p = 0;
  return `linear-gradient(90deg, ${f.grupos
    .map((g) => {
      const de = p;
      p += (g.total / total) * 100;
      return `${INFO_GRUPO[g.grupo].cor} ${de.toFixed(2)}% ${p.toFixed(2)}%`;
    })
    .join(", ")})`;
}

const composicao = (f: Fatia, m: Medida) => f.grupos.map((g) => `${INFO_GRUPO[g.grupo].nome}: ${m === "valor" ? reais(g.total) : plural(g.total)}`).join("\n");

function Mapa({ fatias, medida, marcados, alternar }: { fatias: Fatia[]; medida: Medida; marcados: string[]; alternar: (c: string) => void }) {
  const caixa = useRef<HTMLDivElement>(null);
  const [tam, setTam] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = caixa.current!;
    const ler = () => setTam({ w: el.clientWidth, h: el.clientHeight });
    ler();
    const o = new ResizeObserver(ler);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const total = fatias.reduce((a, f) => a + f.total, 0);
  const { visiveis, resto, ret } = useMemo(() => {
    const comValor = fatias.filter((f) => f.total > 0);
    const visiveis = comValor.slice(0, tam.w < 500 ? 10 : 18);
    const resto = comValor.slice(visiveis.length);
    const pesos = visiveis.map((f) => f.total);
    const somaResto = resto.reduce((a, f) => a + f.total, 0);
    if (somaResto) pesos.push(somaResto);
    // o mapa pede pesos em ordem decrescente; "Outros" entra por último mesmo quando é maior que o último bloco
    return { visiveis, resto: { n: resto.length, total: somaResto }, ret: mapaDeAreas(pesos, tam.w, tam.h) };
  }, [fatias, tam]);
  const pos = (i: number): CSSProperties => ({
    left: 0, top: 0, transform: `translate(${ret[i].x}px, ${ret[i].y}px)`, width: Math.max(0, ret[i].w - 2), height: Math.max(0, ret[i].h - 2),
  });
  return (
    <div ref={caixa} className="relative h-[340px] overflow-hidden">
      {tam.w > 0 &&
        visiveis.map((f, i) => {
          const { w, h } = ret[i];
          const apagado = marcados.length > 0 && !marcados.includes(f.chave);
          return (
            <button
              key={f.chave}
              type="button"
              onClick={() => alternar(f.chave)}
              aria-pressed={marcados.includes(f.chave)}
              aria-label={`${f.chave}: ${medida === "valor" ? reais(f.total) : plural(f.total)}`}
              title={`${f.chave}\n${reais(f.valor)} · ${plural(f.materiais)}\n${composicao(f, medida)}`}
              style={{ ...pos(i), background: fundo(f) }}
              className={`absolute rounded-md text-left text-white overflow-hidden transition-all duration-300 hover:brightness-110 ${apagado ? "opacity-30" : ""}`}
            >
              {w > 64 && h > 34 && (
                <span className="absolute inset-0 p-2 flex flex-col leading-tight">
                  <span className={`text-xs font-semibold ${h > 62 ? "line-clamp-2" : "truncate"}`}>{semCodigo(f.chave)}</span>
                  {h > 48 && <span className={`font-bold tabular-nums truncate ${w > 150 && h > 90 ? "text-lg" : "text-xs"}`}>{comMedida(f.total, medida)}</span>}
                  {w > 110 && h > 90 && <span className="text-xs">{pct((f.total / total) * 100)}</span>}
                </span>
              )}
            </button>
          );
        })}
      {tam.w > 0 && resto.total > 0 && (
        <div style={pos(visiveis.length)} title={`Outros ${resto.n}: ${comMedida(resto.total, medida)}`} className="absolute rounded-md bg-slate-200 text-slate-700 text-xs p-2 overflow-hidden transition-all duration-300">
          {ret[visiveis.length].w > 50 && ret[visiveis.length].h > 28 && `Outros ${resto.n}`}
        </div>
      )}
      {!visiveis.length && tam.w > 0 && <p className="text-sm text-slate-500 absolute inset-0 grid place-items-center">Nada com {medida === "valor" ? "valor" : "saldo"} neste filtro.</p>}
    </div>
  );
}

function Barra({ f, maior, medida, marcados, alternar, nome }: { f: Fatia; maior: number; medida: Medida; marcados: string[]; alternar: (c: string) => void; nome: string }) {
  const marcado = marcados.includes(f.chave);
  return (
    <button
      type="button"
      onClick={() => alternar(f.chave)}
      aria-pressed={marcado}
      title={`${f.chave}\n${reais(f.valor)} · ${plural(f.materiais)}\n${composicao(f, medida)}`}
      className={`w-full text-left px-2 py-1.5 rounded-md transition-all hover:bg-slate-50 ${marcado ? "bg-slate-100 ring-1 ring-slate-400" : marcados.length ? "opacity-40" : ""}`}
    >
      <span className="flex justify-between gap-3 text-xs">
        <span className="truncate text-slate-700">{nome}</span>
        <span className="tabular-nums font-semibold text-slate-900 whitespace-nowrap">{comMedida(f.total, medida)}</span>
      </span>
      <span className="block h-2 mt-1 rounded-sm bg-slate-100">
        <span className="block h-2 rounded-sm transition-[width] duration-300" style={{ width: `${maior ? Math.max(f.total ? 0.8 : 0, (f.total / maior) * 100) : 0}%`, background: fundo(f) }} />
      </span>
    </button>
  );
}

type Ordem = "valor" | "saldo" | "custo" | "dias" | "desc";

const COR_CURVA = { A: "bg-slate-800 text-white", B: "bg-slate-300 text-slate-900", C: "bg-slate-100 text-slate-600" };

function Coluna({ c, ordem, desce, ordenar, children, className = "" }: { c: Ordem; ordem: Ordem; desce: boolean; ordenar: (c: Ordem) => void; children: ReactNode; className?: string }) {
  return (
    <th className={`px-3 py-2 ${className}`} aria-sort={ordem === c ? (desce ? "descending" : "ascending") : "none"}>
      <button type="button" className="font-semibold hover:text-slate-900" onClick={() => ordenar(c)}>
        {children} {ordem === c ? (desce ? "↓" : "↑") : ""}
      </button>
    </th>
  );
}

function Tabela({ lista, total }: { lista: Material[]; total: number }) {
  const [ordem, setOrdem] = useState<Ordem>("valor");
  const [desce, setDesce] = useState(true);
  const [mostrar, setMostrar] = useState(40);
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const ordenada = useMemo(() => {
    const s = desce ? -1 : 1;
    return [...lista].sort((a, b) => (ordem === "desc" ? s * a.desc.localeCompare(b.desc) : s * ((a[ordem] ?? -1) - (b[ordem] ?? -1))));
  }, [lista, ordem, desce]);
  const ordenar = (c: Ordem) => {
    setDesce(ordem === c ? !desce : c !== "desc");
    setOrdem(c);
  };
  const coluna = { ordem, desce, ordenar };
  const alternar = (cod: string) =>
    setAbertos((a) => {
      const n = new Set(a);
      if (!n.delete(cod)) n.add(cod);
      return n;
    });
  if (!lista.length) return <p className="text-sm text-slate-500 py-6 text-center">Nenhum material neste filtro.</p>;
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-slate-600 border-b border-slate-200">
            <tr>
              <Coluna {...coluna} c="desc" className="text-left">Material</Coluna>
              <th className="px-3 py-2 text-left font-semibold hidden md:table-cell">Onde está</th>
              <Coluna {...coluna} c="saldo" className="text-right">Quantidade</Coluna>
              <Coluna {...coluna} c="custo" className="text-right hidden md:table-cell">Custo médio</Coluna>
              <Coluna {...coluna} c="valor" className="text-right">Valor</Coluna>
              <Coluna {...coluna} c="dias" className="text-right hidden md:table-cell">Sem giro</Coluna>
            </tr>
          </thead>
          <tbody>
            {ordenada.slice(0, mostrar).map((m) => {
              const aberto = abertos.has(m.cod);
              const s = m.locais[0];
              const grupos = GRUPOS.filter((g) => m.locais.some((l) => l.grupo === g));
              return (
                <Fragment key={m.cod}>
                  <tr className="border-b border-slate-100 hover:bg-slate-50 cursor-pointer" onClick={() => alternar(m.cod)}>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        aria-expanded={aberto}
                        className="flex items-start gap-1.5 text-left"
                        onClick={(e) => {
                          e.stopPropagation();
                          alternar(m.cod);
                        }}
                      >
                        {aberto ? <ChevronDown size={14} className="mt-1 shrink-0" aria-hidden="true" /> : <ChevronRight size={14} className="mt-1 shrink-0" aria-hidden="true" />}
                        <span>
                          <span className="text-slate-800">{m.desc}</span>
                          <span className="block text-xs text-slate-500">
                            <span className={`inline-block w-4 text-center rounded font-bold mr-1.5 ${COR_CURVA[m.curva]}`} title={`Curva ${m.curva}: acumulado de ${numero(m.acumulado, 1)}% do valor filtrado`}>
                              {m.curva}
                            </span>
                            {m.cod}
                          </span>
                        </span>
                      </button>
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-600 hidden md:table-cell">
                      {grupos.map((g) => (
                        <span key={g} className="inline-flex items-center gap-1 mr-2 whitespace-nowrap">
                          <span className="w-2 h-2 rounded-full" style={{ background: INFO_GRUPO[g].cor }} />
                          {INFO_GRUPO[g].nome}
                        </span>
                      ))}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                      {numero(m.saldo, 2)} <span className="text-xs text-slate-500">{m.un}</span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap hidden md:table-cell">
                      {s.semCusto ? (
                        <span className="text-amber-800 text-xs font-semibold">sem custo</span>
                      ) : (
                        <>
                          {s.custoEstranho && (
                            <span title={`Última compra: ${m.compra.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}`}>
                              <AlertTriangle size={13} className="inline mr-1 -mt-0.5 text-amber-700" aria-label="Custo médio muito diferente da última compra" />
                            </span>
                          )}
                          {numero(m.custo, 2)}
                        </>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap font-semibold text-slate-900">
                      {reais(m.valor)}
                      <span className="block text-xs font-normal text-slate-500">{total ? `${numero((m.valor / total) * 100, 1)}%` : ""}</span>
                    </td>
                    <td className={`px-3 py-2 text-right tabular-nums whitespace-nowrap hidden md:table-cell ${m.dias !== null && m.dias > 365 ? "text-amber-800 font-semibold" : "text-slate-600"}`}>
                      {m.dias === null ? "—" : `${numero(m.dias)} dias`}
                    </td>
                  </tr>
                  {aberto && (
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <td colSpan={6} className="px-3 py-2">
                        <ul className="text-xs text-slate-700 space-y-1 sm:ml-5">
                          {m.locais.map((l) => (
                            <li key={l.id} className="flex items-center gap-2">
                              <span className="w-2 h-2 rounded-full shrink-0" style={{ background: INFO_GRUPO[l.grupo].cor }} />
                              <span className="flex-1 truncate">{l.local}</span>
                              <span className="tabular-nums w-28 text-right">{numero(l.saldo, 2)} {l.un}</span>
                              <span className="tabular-nums w-24 text-right font-semibold">{reais(l.valor)}</span>
                            </li>
                          ))}
                        </ul>
                        <p className="text-xs text-slate-500 mt-2 sm:ml-5">
                          {m.tipo} · última compra ou produção {dataCurta(s.entrada)} · última requisição ou faturamento {dataCurta(s.saida)} · preço da última compra{" "}
                          {m.compra ? m.compra.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—"}
                        </p>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {ordenada.length > mostrar && (
        <button type="button" onClick={() => setMostrar(mostrar + 100)} className="w-full mt-2 py-2 text-sm font-semibold text-slate-700 rounded-lg hover:bg-slate-50">
          Mostrar mais ({numero(ordenada.length - mostrar)} restantes)
        </button>
      )}
    </>
  );
}

const DIMENSOES: [Dimensao, string][] = [["tipo", "Tipo"], ["local", "Local"], ["classe", "Classe"]];
const ROTULO_ALERTA: Record<Alerta, string> = { parado: "Sem giro há mais de 1 ano", semCusto: "Sem custo médio", custoEstranho: "Custo médio a conferir" };

export default function PainelEstoque({ dados }: { dados: DadosEstoque }) {
  const saldos = useMemo(() => preparar(dados), [dados]);
  const [filtro, setFiltro] = useState<Filtro>(FILTRO_VAZIO);
  const [medida, setMedida] = useState<Medida>("valor");
  const [mapaPor, setMapaPor] = useState<Dimensao>("tipo");
  const [todosLocais, setTodosLocais] = useState(false);
  const f = useDeferredValue(filtro);

  const alternar = (d: Dimensao) => (chave: string) =>
    setFiltro((a) => ({ ...a, sel: { ...a.sel, [d]: a.sel[d].includes(chave) ? a.sel[d].filter((x) => x !== chave) : [...a.sel[d], chave] } }));
  const alternarAlerta = (al: Alerta) => setFiltro((a) => ({ ...a, alerta: a.alerta === al ? null : al }));

  const visao = useMemo(() => {
    const lista = filtrar(saldos, f);
    const semGrupo = filtrar(saldos, f, "grupo");
    const semAlerta = filtrar(saldos, f, "alerta");
    return {
      lista, valor: somar(lista), qtdMateriais: contarMateriais(lista), mats: materiais(lista), unidades: porUnidade(lista),
      grupos: GRUPOS.map((g) => {
        const l = semGrupo.filter((s) => s.grupo === g);
        return { grupo: g, valor: somar(l), materiais: contarMateriais(l), total: medir(l, medida) };
      }),
      locais: agrupar(filtrar(saldos, f, "local"), "local", medida),
      faixas: new Map(agrupar(filtrar(saldos, f, "faixa"), "faixa", medida).map((x) => [x.chave, x])),
      alertas: (["parado", "custoEstranho", "semCusto"] as Alerta[]).map((a) => {
        const l = filtrar(semAlerta, { ...FILTRO_VAZIO, alerta: a });
        return { a, valor: somar(l), n: contarMateriais(l) };
      }),
    };
  }, [saldos, f, medida]);
  const mapa = useMemo(() => agrupar(filtrar(saldos, f, mapaPor), mapaPor, medida), [saldos, f, mapaPor, medida]);

  const totalGrupos = visao.grupos.reduce((a, g) => a + g.total, 0);
  const marcados = (Object.keys(filtro.sel) as Dimensao[]).flatMap((d) => filtro.sel[d].map((chave) => ({ d, chave })));
  const temFiltro = marcados.length > 0 || !!filtro.alerta || !!filtro.busca || filtro.soMateriais;
  // a comparação com a posição anterior só vale para o estoque inteiro (o histórico guarda totais por grupo)
  const soGrupo = !filtro.alerta && !filtro.busca && !filtro.soMateriais && marcados.every((m) => m.d === "grupo");
  const anterior = soGrupo ? referencia(dados) : undefined;
  const diaAnterior = anterior?.data.split("-").reverse().slice(0, 2).join("/");
  const maiorLocal = visao.locais[0]?.total ?? 0;
  const maiorFaixa = Math.max(0, ...[...visao.faixas.values()].map((x) => x.total));

  const exportar = () =>
    exportarCsv(
      "estoque",
      ["Código", "Descrição", "Unidade", "Grupo", "Local", "Classe", "Tipo", "Quantidade", "Custo médio", "Valor", "Preço última compra", "Última entrada", "Última saída", "Dias sem giro"],
      [...visao.lista].sort((a, b) => b.valor - a.valor).map((s: Saldo) => [
        s.cod, s.desc, s.un, INFO_GRUPO[s.grupo].nome, s.local, s.classe, s.tipo, String(s.saldo).replace(".", ","), s.custo.toFixed(4).replace(".", ","),
        s.valor.toFixed(2).replace(".", ","), s.compra.toFixed(4).replace(".", ","), dataCurta(s.entrada), dataCurta(s.saida), s.dias ?? "",
      ]),
    );

  return (
    <div className="space-y-4 text-slate-800">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-[220px]">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
          <input
            type="search"
            value={filtro.busca}
            onChange={(e) => setFiltro((a) => ({ ...a, busca: e.target.value }))}
            placeholder="Buscar material, código, obra ou local"
            aria-label="Buscar no estoque"
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
          />
        </label>
        <Opcoes rotulo="Medida dos gráficos" valor={medida} mudar={setMedida} opcoes={[["valor", "Valor"], ["materiais", "Nº de materiais"]]} />
        <Opcoes
          rotulo="Classes incluídas"
          valor={filtro.soMateriais ? "sim" : "nao"}
          mudar={(v) => setFiltro((a) => ({ ...a, soMateriais: v === "sim" }))}
          opcoes={[["nao", "Tudo"], ["sim", "Sem ativo e consumo"]]}
        />
        <button type="button" onClick={exportar} disabled={!visao.lista.length} className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-50">
          <Download size={14} aria-hidden="true" /> Exportar
        </button>
      </div>

      {temFiltro && (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Filtros ativos">
          {marcados.map(({ d, chave }) => (
            <button key={d + chave} type="button" onClick={() => alternar(d)(chave)} className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full bg-slate-800 text-white text-xs">
              {d === "grupo" ? INFO_GRUPO[chave as Grupo].nome : chave} <X size={12} aria-label="Remover filtro" />
            </button>
          ))}
          {filtro.alerta && (
            <button type="button" onClick={() => alternarAlerta(filtro.alerta!)} className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full bg-slate-800 text-white text-xs">
              {ROTULO_ALERTA[filtro.alerta]} <X size={12} aria-label="Remover filtro" />
            </button>
          )}
          <button type="button" onClick={() => setFiltro(FILTRO_VAZIO)} className="px-2 py-1 text-xs font-semibold text-slate-700 underline">
            Limpar tudo
          </button>
        </div>
      )}

      <section className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
          <div>
            <p className="text-sm text-slate-600">{temFiltro ? "Valor no filtro" : "Valor total em estoque"}</p>
            <p className="text-3xl sm:text-4xl font-bold tabular-nums text-slate-900" data-teste="total">
              <Deslizante valor={visao.valor} formato={reais} />
            </p>
          </div>
          <p className="text-sm text-slate-600">
            <b className="text-slate-900 tabular-nums">{plural(visao.qtdMateriais)}</b> em {numero(new Set(visao.lista.map((s) => s.local)).size)} locais
          </p>
        </div>
        <div className="flex h-5 mt-3 gap-0.5 rounded-md overflow-hidden bg-slate-100" aria-hidden="true">
          {visao.grupos.map((g) => (
            <div
              key={g.grupo}
              onClick={() => alternar("grupo")(g.grupo)}
              title={`${INFO_GRUPO[g.grupo].nome}: ${comMedida(g.total, medida)}`}
              className={`cursor-pointer transition-all duration-300 hover:brightness-110 ${filtro.sel.grupo.length && !filtro.sel.grupo.includes(g.grupo) ? "opacity-30" : ""}`}
              style={{ width: `${totalGrupos ? (g.total / totalGrupos) * 100 : 0}%`, background: INFO_GRUPO[g.grupo].cor }}
            />
          ))}
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 mt-3">
          {visao.grupos.map((g) => {
            const info = INFO_GRUPO[g.grupo];
            const marcado = filtro.sel.grupo.includes(g.grupo);
            const dif = anterior ? g.valor - anterior.grupos[g.grupo][0] : 0;
            return (
              <button
                key={g.grupo}
                type="button"
                data-teste={`grupo-${g.grupo}`}
                aria-pressed={marcado}
                onClick={() => alternar("grupo")(g.grupo)}
                className={`text-left rounded-lg border p-3 transition-all hover:shadow-md ${marcado ? "border-slate-800 ring-1 ring-slate-800" : "border-slate-200"} ${filtro.sel.grupo.length && !marcado ? "opacity-50" : ""}`}
                style={{ borderLeft: `5px solid ${info.cor}` }}
              >
                <span className="flex justify-between gap-2 text-sm font-semibold text-slate-700">
                  {info.nome}
                  <span className="tabular-nums text-slate-500">{pct(totalGrupos ? (g.total / totalGrupos) * 100 : 0)}</span>
                </span>
                <span className="block text-lg sm:text-2xl font-bold tabular-nums text-slate-900 whitespace-nowrap">
                  <Deslizante valor={g.valor} formato={curto} />
                </span>
                <span className="block text-xs text-slate-600">{plural(g.materiais)}</span>
                <span className="block text-xs text-slate-500">{info.dica}</span>
                {anterior && (
                  <span className="block text-xs text-slate-600 mt-1 tabular-nums">
                    {Math.abs(dif) < 500 ? "Igual a" : `${dif > 0 ? "▲ +" : "▼ −"}${curto(Math.abs(dif))} desde`} {diaAnterior}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid lg:grid-cols-3 gap-4">
        <Bloco titulo="No que está o estoque" className="lg:col-span-2" extra={<Opcoes rotulo="Dividir o mapa por" valor={mapaPor} mudar={setMapaPor} opcoes={DIMENSOES} />}>
          <Mapa fatias={mapa} medida={medida} marcados={filtro.sel[mapaPor]} alternar={alternar(mapaPor)} />
        </Bloco>
        <Bloco
          titulo="Onde está"
          extra={
            visao.locais.length > 8 && (
              <button type="button" onClick={() => setTodosLocais(!todosLocais)} className="text-xs font-semibold text-slate-600 underline">
                {todosLocais ? "Ver menos" : `Ver os ${visao.locais.length}`}
              </button>
            )
          }
        >
          <div className="max-h-[340px] overflow-y-auto pr-1">
            {visao.locais.slice(0, todosLocais ? undefined : 8).map((x) => (
              <Barra key={x.chave} f={x} maior={maiorLocal} medida={medida} marcados={filtro.sel.local} alternar={alternar("local")} nome={x.chave} />
            ))}
          </div>
        </Bloco>
      </div>

      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
        <Bloco titulo="Tempo sem compra nem consumo">
          {FAIXAS.map((x) => (
            <Barra
              key={x}
              f={visao.faixas.get(x) ?? { chave: x, total: 0, valor: 0, materiais: 0, grupos: [] }}
              maior={maiorFaixa}
              medida={medida}
              marcados={filtro.sel.faixa}
              alternar={alternar("faixa")}
              nome={x}
            />
          ))}
        </Bloco>
        <Bloco titulo="Pontos de atenção">
          <div className="space-y-2">
            {visao.alertas.map(({ a, valor, n }) => {
              const Icone = a === "parado" ? Clock : a === "semCusto" ? HelpCircle : AlertTriangle;
              return (
                <button
                  key={a}
                  type="button"
                  aria-pressed={filtro.alerta === a}
                  onClick={() => alternarAlerta(a)}
                  className={`w-full flex items-center gap-3 rounded-lg border p-2.5 text-left hover:bg-slate-50 ${filtro.alerta === a ? "border-slate-800 ring-1 ring-slate-800" : "border-slate-200"}`}
                >
                  <Icone size={18} className="text-amber-700 shrink-0" aria-hidden="true" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-semibold">{ROTULO_ALERTA[a]}</span>
                    <span className="block text-xs text-slate-600">
                      {a === "custoEstranho" ? "3 vezes maior ou menor que a última compra" : a === "semCusto" ? "Têm saldo, mas entram no total com valor zero" : "Nenhuma compra, produção, requisição ou faturamento"}
                    </span>
                  </span>
                  <span className="text-right whitespace-nowrap">
                    <span className="block text-sm font-bold tabular-nums">{a === "semCusto" ? numero(n) : curto(valor)}</span>
                    <span className="block text-xs text-slate-600">{a === "semCusto" ? (n === 1 ? "material" : "materiais") : plural(n)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </Bloco>
        <Bloco titulo="Quantidades por unidade" className="md:col-span-2 lg:col-span-1">
          <div className="grid grid-cols-2 gap-x-6 text-sm">
            {visao.unidades.slice(0, 10).map((u) => (
              <div key={u.un} className="flex justify-between items-baseline gap-2 py-1.5 border-b border-slate-100" title={plural(u.materiais)}>
                <span className="text-slate-600">{u.un}</span>
                <span className="font-semibold tabular-nums">{numero(u.qtd, 1)}</span>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500 mt-2">Cada unidade é somada separada: metro não se mistura com peça.</p>
        </Bloco>
      </div>

      <Bloco titulo={`Materiais (${numero(visao.mats.length)})`} extra={<span className="text-xs text-slate-500">Clique na linha para ver os locais</span>}>
        <Tabela lista={visao.mats} total={visao.valor} />
      </Bloco>

      <p className="text-xs text-slate-500">
        Valor = quantidade atual × custo médio mais recente do ERP ({String(dados.mesCusto).slice(4)}/{String(dados.mesCusto).slice(0, 4)}). Curva A = materiais que somam os
        primeiros 80% do valor; B, até 95%; C, o restante.
      </p>
    </div>
  );
}
