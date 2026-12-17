// Obra finalizada: so consulta (17/12/2026, pedido do Carlos). Regra unica, usada pelo painel da obra e por Minhas Obras.
// Quem gerencia a obra continua LENDO tudo depois da finalizacao; o que acaba sao as acoes.
// Cancelada fica de fora de proposito: segue como sempre foi.
export type SituacaoMinhasObras = "em_andamento" | "finalizada";

type ObraComStatus = { status?: string | null } | null | undefined;

export const obraSomenteConsulta = (obra: ObraComStatus) => obra?.status === "finalizada";

/** gerencia = a pessoa responde pela obra (admin, coordenador, gestor dela ou o assistente dele). */
export const podeAgirNaObra = (gerencia: boolean, obra: ObraComStatus) => Boolean(gerencia && obra && !obraSomenteConsulta(obra));

// Excecoes decididas pelo Carlos em 17/12/2026: na finalizada ainda da para encerrar a garantia e os documentos pendentes.
export const podeEncerrarPendencias = (gerencia: boolean, obra: ObraComStatus) => gerencia && obraSomenteConsulta(obra);
export const faseEncerravelNaFinalizada = (fase: { fase?: string | null; status?: string | null }) =>
  fase.fase === "garantia" && fase.status !== "concluido";
export const documentoPendente = (doc: { status?: string | null }) => doc.status !== "concluido";

// A mesma tarefa aberta pela tela Tarefas ou por um link continua editavel: so o painel da obra finalizada trava.
export const tarefaSomenteConsulta = (
  telaAtiva: string,
  obra: { id?: string; status?: string | null } | null | undefined,
  tarefa: { id_obra?: string | null } | null | undefined,
) => telaAtiva === "painel_obra" && obraSomenteConsulta(obra) && Boolean(tarefa?.id_obra) && tarefa?.id_obra === obra?.id;
