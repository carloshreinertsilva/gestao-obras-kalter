import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Loader2, Plus, Search, Trash2, X } from "lucide-react";
import { supabase } from "../supabase";
import { formatarMoeda } from "../utils";
import {
  ROTULO_SITUACAO,
  ehInvalido,
  entradaDoItem,
  fraseResultado,
  porFamilia,
  type Conferencia,
  type ItemConferido,
} from "./conferencia";

// SMA incluída pelo Gestão de Obras (p58). A trava de verba por família é do banco (sma_conferir / sma_incluir):
// família cujo pedido passa da verba livre fica pendente (todos os itens dela) e as outras seguem para o ERP.
// cast: tabelas e funções da p58 estão fora do database.types.ts
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb = supabase as any;

interface ObraSma {
  id: string;
  codigo_externo?: string | null;
  nome?: string | null;
}

interface Familia {
  codigo_projeto: string;
  descricao: string | null;
  previsoes_em_aberto: number | null;
  eh_obra: boolean;
}

interface Material {
  codigo: number;
  codigo_edit: string;
  descricao: string;
  unidade: string | null;
}

interface Linha {
  chave: number;
  familia: string;
  material: Material | null;
  quantidade: string;
}

interface ItemApp {
  id: string;
  id_pedido: string;
  familia: string;
  codigo_material: string | null;
  descricao_material: string | null;
  unidade: string | null;
  quantidade: number;
  valor: number;
  preco_unitario: number | null;
  status: "liberado" | "pendente_verba" | "gravado" | "cancelado" | "erro";
  pendencia: { falta?: number; livre?: number; necessario?: number } | null;
  nr_sma: number | null;
  erp_erro: string | null;
  created_at: string;
  sma_pedidos: { numero: number; nome_solicitante: string; origem: string } | null;
}

const STATUS_APP: Record<ItemApp["status"], { rotulo: string; classe: string }> = {
  liberado: { rotulo: "Aguardando o ERP", classe: "bg-sky-50 text-sky-700 border-sky-200" },
  pendente_verba: { rotulo: "Pendente: sem verba", classe: "bg-red-50 text-red-700 border-red-200" },
  gravado: { rotulo: "Gravado no ERP", classe: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  cancelado: { rotulo: "Cancelado", classe: "bg-slate-100 text-slate-500 border-slate-200" },
  erro: { rotulo: "Erro no ERP", classe: "bg-orange-50 text-orange-700 border-orange-200" },
};

const qtd = (v: unknown) => Number(v || 0).toLocaleString("pt-BR", { maximumFractionDigits: 4 });
const mensagem = (e: unknown) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e));

// ---------------------------------------------------------------- busca de material

function BuscaMaterial({ valor, onEscolher }: { valor: Material | null; onEscolher: (m: Material | null) => void }) {
  const [texto, setTexto] = useState("");
  const [lista, setLista] = useState<Material[]>([]);
  const [buscando, setBuscando] = useState(false);
  const pedido = useRef(0);

  useEffect(() => {
    const t = texto.trim();
    if (t.length < 3) return;
    const meu = ++pedido.current;
    const espera = setTimeout(async () => {
      setBuscando(true);
      // código exato primeiro (ex.: 10.310.1945); senão, parecidos pela descrição
      const exato = await sb.from("materiais_erp").select("codigo, codigo_edit, descricao, unidade").eq("codigo_edit", t).eq("ativo", true).limit(1);
      let achados: Material[] = exato.data || [];
      if (!achados.length) {
        const { data } = await supabase.rpc("mat_similares", { p_texto: t, p_limite: 8 });
        achados = ((data as { origem: string; codigo: number; codigo_edit: string; descricao: string; unidade: string | null }[] | null) || [])
          .filter((m) => m.origem === "erp" && m.codigo)
          .map((m) => ({ codigo: m.codigo, codigo_edit: m.codigo_edit, descricao: m.descricao, unidade: m.unidade }));
      }
      if (meu === pedido.current) {
        setLista(achados);
        setBuscando(false);
      }
    }, 300);
    return () => clearTimeout(espera);
  }, [texto]);

  if (valor) {
    return (
      <div className="flex items-center gap-2 text-sm">
        <span className="min-w-0 truncate">
          <span className="text-slate-400 text-xs">{valor.codigo_edit}</span> {valor.descricao}
          {valor.unidade ? <span className="text-slate-400"> · {valor.unidade}</span> : null}
        </span>
        <button type="button" onClick={() => onEscolher(null)} className="text-slate-400 hover:text-slate-700 shrink-0" title="Trocar o material">
          <X size={14} />
        </button>
      </div>
    );
  }
  return (
    <div className="relative">
      <Search size={14} className="absolute left-2 top-2.5 text-slate-400" />
      <input
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        placeholder="Código ou descrição do material"
        className="w-full pl-7 pr-2 py-1.5 border rounded-lg text-sm"
      />
      {texto.trim().length >= 3 && (buscando || lista.length > 0) && (
        <div className="absolute z-10 mt-1 w-full bg-white border rounded-lg shadow-lg max-h-56 overflow-auto">
          {buscando && <p className="px-3 py-2 text-xs text-slate-500">Procurando…</p>}
          {lista.map((m) => (
            <button
              type="button"
              key={m.codigo}
              onClick={() => {
                onEscolher(m);
                setTexto("");
                setLista([]);
              }}
              className="block w-full text-left px-3 py-1.5 text-sm hover:bg-slate-50"
            >
              <span className="text-slate-400 text-xs">{m.codigo_edit}</span> {m.descricao}
              {m.unidade ? <span className="text-slate-400"> · {m.unidade}</span> : null}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- modal Nova SMA

function ModalNovaSma({
  obra,
  onFechar,
  onGravada,
  onSolicitarPrevisao,
}: {
  obra: ObraSma;
  onFechar: () => void;
  onGravada: () => void;
  onSolicitarPrevisao?: () => void;
}) {
  const [familias, setFamilias] = useState<Familia[]>([]);
  const proxima = useRef(1);
  const [linhas, setLinhas] = useState<Linha[]>([{ chave: 0, familia: "", material: null, quantidade: "" }]);
  const [dataNecessidade, setDataNecessidade] = useState("");
  const [urgente, setUrgente] = useState(false);
  const [observacao, setObservacao] = useState("");
  const [conferencia, setConferencia] = useState<Conferencia | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [gravada, setGravada] = useState<{ numero: number; liberados: number; pendentes: number; aviso_sem_preco: string | null } | null>(null);

  useEffect(() => {
    sb.rpc("previsoes_familias_obra", { p_id_obra: obra.id }).then(({ data, error }: { data: Familia[] | null; error: unknown }) => {
      if (error) setErro(mensagem(error));
      else setFamilias((data || []).filter((f) => !f.eh_obra).sort((a, b) => a.codigo_projeto.localeCompare(b.codigo_projeto, "pt-BR", { numeric: true })));
    });
  }, [obra.id]);

  const mudar = (chave: number, p: Partial<Linha>) => {
    setLinhas((ls) => ls.map((l) => (l.chave === chave ? { ...l, ...p } : l)));
    setConferencia(null); // mudou o pedido: a conferência anterior não vale mais
  };
  const entrada = useMemo(
    () => linhas.map((l) => entradaDoItem({ familia: l.familia, cod_mater: l.material?.codigo ?? null, quantidade: l.quantidade })),
    [linhas],
  );
  const completo = entrada.length > 0 && entrada.every(Boolean);
  const conferidoPorSeq = useMemo(() => new Map<number, ItemConferido>((conferencia?.itens || []).map((i) => [i.sequencia, i])), [conferencia]);
  const familiasConferidas = useMemo(() => porFamilia(conferencia?.itens || []), [conferencia]);

  const conferir = async () => {
    setOcupado(true);
    setErro(null);
    const { data, error } = await sb.rpc("sma_conferir", { p_id_obra: obra.id, p_itens: entrada });
    setOcupado(false);
    if (error) setErro(mensagem(error));
    else setConferencia(data as Conferencia);
  };

  const gravar = async () => {
    setOcupado(true);
    setErro(null);
    const { data, error } = await sb.rpc("sma_incluir", {
      p_id_obra: obra.id,
      p_itens: entrada,
      p_data_necessidade: dataNecessidade || null,
      p_urgente: urgente,
      p_observacao: observacao.trim() || null,
    });
    setOcupado(false);
    if (error) {
      setErro(mensagem(error));
      return;
    }
    setGravada(data);
    onGravada();
  };

  return (
    <div className="fixed inset-0 z-[80] bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col">
        <div className="p-5 border-b flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">Nova SMA · {obra.codigo_externo} {obra.nome ? `- ${obra.nome}` : ""}</h2>
            <p className="text-xs text-slate-500 mt-1">
              A verba de cada família é conferida antes de gravar. Família cujo pedido passa da verba disponível fica pendente; as
              outras seguem para o ERP.
            </p>
          </div>
          <button onClick={onFechar} className="text-slate-400 hover:text-slate-700">
            <X size={22} />
          </button>
        </div>

        {gravada ? (
          <div className="p-6 space-y-3 text-sm">
            <p className="flex items-start gap-2 text-emerald-700 font-semibold">
              <Check size={18} className="mt-0.5 shrink-0" /> SMA {gravada.numero} do app gravada. {fraseResultado(gravada.liberados, gravada.pendentes)}
            </p>
            {gravada.pendentes > 0 && (
              <div className="rounded-lg border border-red-200 bg-red-50 text-red-800 p-3 space-y-2">
                <p>
                  Os itens pendentes seguem sozinhos quando a família tiver verba. Peça uma transferência de outra família ou um
                  aumento de previsão; o gestor da obra já foi avisado.
                </p>
                {onSolicitarPrevisao && (
                  <button onClick={onSolicitarPrevisao} className="px-3 py-1.5 rounded-lg bg-red-700 text-white text-xs font-semibold hover:bg-red-800">
                    Solicitar transferência ou aumento de previsão
                  </button>
                )}
              </div>
            )}
            {gravada.aviso_sem_preco && <p className="rounded-lg border border-amber-200 bg-amber-50 text-amber-800 p-3">{gravada.aviso_sem_preco}</p>}
            <div className="flex justify-end">
              <button onClick={onFechar} className="px-4 py-2 rounded-lg bg-slate-800 text-white text-sm font-semibold">Fechar</button>
            </div>
          </div>
        ) : (
          <>
            <div className="overflow-auto p-5 space-y-4">
              <table className="w-full text-sm">
                <thead className="text-slate-600 text-left">
                  <tr>
                    <th className="py-1 pr-2 w-56">Família</th>
                    <th className="py-1 pr-2">Material</th>
                    <th className="py-1 pr-2 w-28">Quantidade</th>
                    <th className="py-1 pr-2 w-28 text-right">Valor</th>
                    <th className="py-1 pr-2 w-52">Conferência</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody>
                  {linhas.map((l, idx) => {
                    const c = conferidoPorSeq.get(idx + 1);
                    return (
                      <tr key={l.chave} className="border-t align-top">
                        <td className="py-2 pr-2">
                          <select value={l.familia} onChange={(e) => mudar(l.chave, { familia: e.target.value })} className="w-full border rounded-lg px-2 py-1.5 text-sm">
                            <option value="">Escolha…</option>
                            {familias.map((f) => (
                              <option key={f.codigo_projeto} value={f.codigo_projeto}>
                                {f.codigo_projeto} {f.descricao ? `- ${f.descricao}` : ""}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 pr-2">
                          <BuscaMaterial valor={l.material} onEscolher={(m) => mudar(l.chave, { material: m })} />
                        </td>
                        <td className="py-2 pr-2">
                          <input
                            value={l.quantidade}
                            onChange={(e) => mudar(l.chave, { quantidade: e.target.value })}
                            inputMode="decimal"
                            placeholder="0"
                            className="w-full border rounded-lg px-2 py-1.5 text-sm text-right"
                          />
                        </td>
                        <td className="py-2 pr-2 text-right whitespace-nowrap">
                          {c ? (c.preco_unitario == null ? <span className="text-amber-700">sem preço</span> : formatarMoeda(c.valor)) : "-"}
                        </td>
                        <td className="py-2 pr-2">
                          {c && (
                            <span
                              className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold ${
                                c.situacao === "liberado"
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                  : c.situacao === "sem_preco"
                                    ? "bg-amber-50 text-amber-700 border-amber-200"
                                    : "bg-red-50 text-red-700 border-red-200"
                              }`}
                            >
                              {ROTULO_SITUACAO[c.situacao]}
                            </span>
                          )}
                        </td>
                        <td className="py-2">
                          {linhas.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                setLinhas((ls) => ls.filter((x) => x.chave !== l.chave));
                                setConferencia(null);
                              }}
                              className="text-slate-400 hover:text-red-600"
                              title="Tirar o item"
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <button
                type="button"
                onClick={() => {
                  const ultima = linhas[linhas.length - 1];
                  setLinhas((ls) => [...ls, { chave: proxima.current++, familia: ultima?.familia || "", material: null, quantidade: "" }]);
                  setConferencia(null);
                }}
                className="inline-flex items-center gap-1 text-sm text-sky-700 font-semibold hover:underline"
              >
                <Plus size={15} /> Adicionar item
              </button>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
                <label className="block">
                  <span className="text-slate-600 text-xs">Data de necessidade</span>
                  <input type="date" value={dataNecessidade} onChange={(e) => setDataNecessidade(e.target.value)} className="w-full border rounded-lg px-2 py-1.5" />
                </label>
                <label className="flex items-center gap-2 mt-5">
                  <input type="checkbox" checked={urgente} onChange={(e) => setUrgente(e.target.checked)} /> Urgente
                </label>
                <label className="block md:col-span-3">
                  <span className="text-slate-600 text-xs">Observação</span>
                  <textarea value={observacao} onChange={(e) => setObservacao(e.target.value)} rows={2} maxLength={1000} className="w-full border rounded-lg px-2 py-1.5" />
                </label>
              </div>

              {conferencia && familiasConferidas.length > 0 && (
                <div className="rounded-lg border overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2 text-left">Família</th>
                        <th className="px-3 py-2 text-right">Verba disponível</th>
                        <th className="px-3 py-2 text-right">Já solicitado</th>
                        <th className="px-3 py-2 text-right">Livre</th>
                        <th className="px-3 py-2 text-right">Este pedido</th>
                        <th className="px-3 py-2 text-left">Resultado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {familiasConferidas.map((f) => (
                        <tr key={f.familia} className={`border-t ${f.pendente ? "bg-red-50/60" : ""}`}>
                          <td className="px-3 py-2 font-semibold">{f.familia}</td>
                          <td className="px-3 py-2 text-right">{formatarMoeda(f.disponivel)}</td>
                          <td className="px-3 py-2 text-right" title="Material de SMA ainda não comprado, mais o que já foi incluído pelo app">
                            {formatarMoeda(f.a_caminho + f.reservado)}
                          </td>
                          <td className="px-3 py-2 text-right">{formatarMoeda(f.livre)}</td>
                          <td className="px-3 py-2 text-right">{formatarMoeda(f.necessario)}</td>
                          <td className="px-3 py-2">
                            {f.pendente ? (
                              <span className="text-red-700 font-semibold">Faltam {formatarMoeda(f.falta)}: itens ficam pendentes</span>
                            ) : (
                              <span className="text-emerald-700">Segue para o ERP</span>
                            )}
                            {f.sem_preco > 0 && <span className="text-amber-700"> · {f.sem_preco} sem preço</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {conferencia && conferencia.pendentes > 0 && (
                <p className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 text-red-800 p-3 text-sm">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                  <span>
                    {fraseResultado(conferencia.liberados, conferencia.pendentes)} Para liberar os pendentes, peça uma transferência de
                    outra família ou um aumento de previsão; quando a verba entrar, eles seguem sozinhos para o ERP.
                  </span>
                </p>
              )}
              {conferencia?.aviso_sem_preco && (
                <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 p-3 text-sm">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {conferencia.aviso_sem_preco}
                </p>
              )}
              {erro && <p className="rounded-lg border border-red-200 bg-red-50 text-red-700 p-3 text-sm">{erro}</p>}
            </div>

            <div className="p-4 border-t flex items-center justify-between gap-3">
              <p className="text-xs text-slate-500">
                {conferencia && conferencia.invalidos === 0 ? fraseResultado(conferencia.liberados, conferencia.pendentes) : "Confira a verba antes de gravar."}
              </p>
              <div className="flex gap-2">
                <button onClick={onFechar} className="px-4 py-2 rounded-lg border text-sm">Cancelar</button>
                {conferencia && conferencia.invalidos === 0 && !conferencia.itens.some((i) => ehInvalido(i.situacao)) ? (
                  <button onClick={gravar} disabled={ocupado} className="px-4 py-2 rounded-lg bg-emerald-700 text-white text-sm font-semibold disabled:opacity-50 inline-flex items-center gap-2">
                    {ocupado && <Loader2 size={15} className="animate-spin" />} Incluir SMA
                  </button>
                ) : (
                  <button onClick={conferir} disabled={!completo || ocupado} className="px-4 py-2 rounded-lg bg-sky-700 text-white text-sm font-semibold disabled:opacity-50 inline-flex items-center gap-2">
                    {ocupado && <Loader2 size={15} className="animate-spin" />} Conferir verba
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- bloco na aba Lista de Materiais

export default function SmaPeloApp({
  obra,
  podeIncluir,
  onSolicitarPrevisao,
}: {
  obra: ObraSma;
  podeIncluir: boolean;
  onSolicitarPrevisao?: () => void;
}) {
  // null = ainda não sei; false = a p58 não está aplicada (o bloco some)
  const [disponivel, setDisponivel] = useState<boolean | null>(null);
  const [itens, setItens] = useState<ItemApp[]>([]);
  const [novo, setNovo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const buscar = useCallback(async (): Promise<ItemApp[] | null> => {
    const { data, error } = await sb
      .from("sma_pedido_itens")
      .select("id, id_pedido, familia, codigo_material, descricao_material, unidade, quantidade, valor, preco_unitario, status, pendencia, nr_sma, erp_erro, created_at, sma_pedidos(numero, nome_solicitante, origem)")
      .eq("id_obra", obra.id)
      .in("status", ["liberado", "pendente_verba", "erro"])
      .order("created_at", { ascending: false })
      .limit(200);
    return error ? null : (data as ItemApp[]) || [];
  }, [obra.id]);
  const aplicar = (r: ItemApp[] | null) => {
    setDisponivel(r !== null);
    setItens(r || []);
  };
  const carregar = async () => aplicar(await buscar());

  // troca de obra: o App monta outro componente (key = id da obra), então basta carregar uma vez
  useEffect(() => {
    let vivo = true;
    void buscar().then((r) => {
      if (vivo) aplicar(r);
    });
    return () => {
      vivo = false;
    };
  }, [buscar]);

  const cancelar = async (i: ItemApp) => {
    if (!window.confirm(`Cancelar o item ${i.codigo_material || ""} ${i.descricao_material || ""} da SMA ${i.sma_pedidos?.numero ?? ""} do app?`)) return;
    setErro(null);
    const { error } = await sb.rpc("sma_cancelar_item", { p_id: i.id });
    if (error) setErro(mensagem(error));
    void carregar();
  };

  if (!disponivel) return null;
  if (!podeIncluir && itens.length === 0) return null;
  const pendentes = itens.filter((i) => i.status === "pendente_verba");

  return (
    <div className="bg-white border rounded-xl p-4 mb-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-800">SMA pelo Gestão de Obras</h3>
          <p className="text-xs text-slate-500">
            {itens.length === 0
              ? "Nenhum item aguardando."
              : `${itens.length} ${itens.length === 1 ? "item aguardando" : "itens aguardando"}${pendentes.length ? `, ${pendentes.length} sem verba na família` : ""}.`}
          </p>
        </div>
        {podeIncluir && (
          <button onClick={() => setNovo(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-700 text-white text-sm font-semibold hover:bg-sky-800">
            <Plus size={16} /> Nova SMA
          </button>
        )}
      </div>
      {pendentes.length > 0 && (
        <p className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 text-red-800 p-3 text-sm">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>
            Há itens pendentes por falta de verba na família. Eles seguem sozinhos para o ERP quando a verba entrar.{" "}
            {onSolicitarPrevisao && (
              <button onClick={onSolicitarPrevisao} className="underline font-semibold">Solicitar transferência ou aumento de previsão</button>
            )}
          </span>
        </p>
      )}
      {erro && <p className="mt-3 rounded-lg border border-red-200 bg-red-50 text-red-700 p-3 text-sm">{erro}</p>}
      {itens.length > 0 && (
        <div className="mt-3 overflow-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left">SMA do app</th>
                <th className="px-3 py-2 text-left">Família</th>
                <th className="px-3 py-2 text-left">Material</th>
                <th className="px-3 py-2 text-right">Qtd.</th>
                <th className="px-3 py-2 text-right">Valor</th>
                <th className="px-3 py-2 text-left">Situação</th>
                <th className="px-3 py-2 text-left">Quem pediu</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {itens.map((i) => (
                <tr key={i.id} className="border-t">
                  <td className="px-3 py-2">{i.sma_pedidos?.numero}{i.sma_pedidos?.origem === "kaltinho" ? <span className="text-slate-400 text-xs"> · Kaltinho</span> : null}</td>
                  <td className="px-3 py-2">{i.familia}</td>
                  <td className="px-3 py-2"><span className="text-slate-400 text-xs">{i.codigo_material}</span> {i.descricao_material}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{qtd(i.quantidade)} {i.unidade}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{i.preco_unitario == null ? <span className="text-amber-700">sem preço</span> : formatarMoeda(i.valor)}</td>
                  <td className="px-3 py-2">
                    <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold whitespace-nowrap ${STATUS_APP[i.status].classe}`}>
                      {STATUS_APP[i.status].rotulo}
                    </span>
                    {i.status === "pendente_verba" && i.pendencia?.falta != null && (
                      <span className="text-xs text-red-700"> faltavam {formatarMoeda(Number(i.pendencia.falta))}</span>
                    )}
                    {i.status === "erro" && i.erp_erro && <span className="text-xs text-orange-700"> {i.erp_erro}</span>}
                  </td>
                  <td className="px-3 py-2">{i.sma_pedidos?.nome_solicitante}</td>
                  <td className="px-3 py-2">
                    {podeIncluir && (
                      <button onClick={() => cancelar(i)} className="text-slate-400 hover:text-red-600" title="Cancelar o item">
                        <Trash2 size={15} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {novo && (
        <ModalNovaSma
          obra={obra}
          onFechar={() => setNovo(false)}
          onGravada={() => void carregar()}
          onSolicitarPrevisao={onSolicitarPrevisao ? () => { setNovo(false); onSolicitarPrevisao(); } : undefined}
        />
      )}
    </div>
  );
}
