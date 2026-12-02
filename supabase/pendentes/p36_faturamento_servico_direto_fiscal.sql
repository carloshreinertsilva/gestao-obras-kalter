-- p36 - Solicitacao de faturamento de SERVICO vai direto para o fiscal (pedido do Carlos em 02/12/2026).
-- Servico nao envolve logistica (sem romaneio, peso, volumes ou transportadora). Ao enviar:
--   servico -> 'aguardando_fiscal', com as quantidades/valores solicitados ja como aprovados nos itens;
--             aprovado_em/id_aprovador ficam nulos (ninguem da logistica aprovou; o e-mail nao mostra a linha "Logistica").
--   produto -> continua 'aguardando_logistica' (sem mudanca).
-- Devolucao pelo fiscal: servico volta para o solicitante ('devolvida'); produto continua voltando para a logistica.
-- O aviso ao fiscal (sino + e-mail "Faturamento liberado para emitir NF") ja sai pelo trg_solicitacao_faturamento_avisos.
-- Substitui public.faturamento_salvar e public.faturamento_devolver.

create or replace function public.faturamento_salvar(p_id uuid, p_id_obra uuid, p_tipo text, p_data_desejada date, p_observacao text,
                                                     p_itens jsonb, p_enviar boolean, p_anexos jsonb default '[]'::jsonb)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_usuario record; v_obra record; v_sol record; v_id uuid := p_id; v_total numeric;
  v_destino text := case when p_tipo = 'servico' then 'aguardando_fiscal' else 'aguardando_logistica' end;
begin
  select * into v_usuario from public.usuarios where id = public.usuario_atual_id();
  if v_usuario.id is null then raise exception 'Usuário não identificado.'; end if;
  select * into v_obra from public.obras where id = p_id_obra;
  if v_obra.id is null then raise exception 'Obra não encontrada.'; end if;
  if not coalesce(public.pode_gerenciar_obra(p_id_obra), false) then
    raise exception 'Você não pode solicitar faturamento desta obra.';
  end if;
  if p_tipo not in ('produto', 'servico') then raise exception 'Tipo inválido.'; end if;

  if v_id is null then
    insert into public.solicitacoes_faturamento (id_obra, codigo_obra, tipo, id_solicitante, nome_solicitante)
    values (p_id_obra, v_obra.codigo_externo, p_tipo, v_usuario.id, v_usuario.nome)
    returning id into v_id;
    perform public.sf_evento(v_id, 'criada');
  else
    select * into v_sol from public.solicitacoes_faturamento where id = v_id for update;
    if v_sol.id is null or v_sol.id_obra <> p_id_obra then raise exception 'Solicitação não encontrada.'; end if;
    if v_sol.status not in ('rascunho', 'devolvida') then raise exception 'Esta solicitação não pode mais ser alterada.'; end if;
    if v_sol.tipo <> p_tipo then raise exception 'O tipo da solicitação não pode ser trocado.'; end if;
  end if;

  v_total := public.sf_gravar_itens(v_id, p_id_obra, p_tipo, p_itens, false);
  if p_enviar and p_data_desejada is null then raise exception 'Informe a data desejada de faturamento.'; end if;
  if p_enviar and p_tipo = 'servico' then
    -- sem conferencia da logistica: o que foi solicitado e o que o fiscal fatura
    update public.solicitacoes_faturamento_itens
       set quantidade_aprovada = quantidade_solicitada, valor_aprovado = valor_solicitado
     where id_solicitacao = v_id;
  end if;
  update public.solicitacoes_faturamento
     set data_desejada = p_data_desejada, observacao = nullif(trim(coalesce(p_observacao, '')), ''),
         anexos = coalesce(p_anexos, '[]'), valor_solicitado = v_total, updated_at = now(),
         valor_aprovado = case when p_enviar and p_tipo = 'servico' then v_total else valor_aprovado end,
         status = case when p_enviar then v_destino else status end,
         enviado_em = case when p_enviar then now() else enviado_em end,
         motivo_devolucao = case when p_enviar then null else motivo_devolucao end
   where id = v_id;
  if p_enviar then
    perform public.sf_evento(v_id, 'enviada',
      case when p_tipo = 'servico' then 'Enviada para o fiscal: ' else 'Enviada para a logística: ' end || formatar_brl(v_total));
  end if;
  return v_id;
end $function$;

create or replace function public.faturamento_devolver(p_id uuid, p_motivo text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_sol record; v_nome text;
begin
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Informe o motivo da devolução.'; end if;
  select nome into v_nome from public.usuarios where id = public.usuario_atual_id();
  select * into v_sol from public.solicitacoes_faturamento where id = p_id for update;
  if v_sol.id is null then raise exception 'Solicitação não encontrada.'; end if;
  if v_sol.status = 'aguardando_logistica' and public.eh_aprovador_faturamento() then
    update public.solicitacoes_faturamento set status = 'devolvida', motivo_devolucao = trim(p_motivo), devolvido_em = now(),
      nome_devolveu = v_nome, updated_at = now() where id = p_id;
    perform public.sf_evento(p_id, 'devolvida', 'Devolvida ao solicitante: ' || trim(p_motivo));
  elsif v_sol.status = 'aguardando_fiscal' and v_sol.tipo = 'servico' and (public.eh_fiscal() or public.eh_aprovador_faturamento()) then
    -- servico nao passa pela logistica: o fiscal devolve direto ao solicitante
    update public.solicitacoes_faturamento set status = 'devolvida', motivo_devolucao = trim(p_motivo), devolvido_em = now(),
      nome_devolveu = v_nome, aprovado_em = null, valor_aprovado = null, updated_at = now() where id = p_id;
    update public.solicitacoes_faturamento_itens set quantidade_aprovada = null, valor_aprovado = null, volumes = null where id_solicitacao = p_id;
    perform public.sf_evento(p_id, 'devolvida', 'Devolvida ao solicitante pelo fiscal: ' || trim(p_motivo));
  elsif v_sol.status = 'aguardando_fiscal' and (public.eh_fiscal() or public.eh_aprovador_faturamento()) then
    update public.solicitacoes_faturamento set status = 'aguardando_logistica', motivo_devolucao = trim(p_motivo),
      devolvido_em = now(), nome_devolveu = v_nome, aprovado_em = null, valor_aprovado = null, updated_at = now() where id = p_id;
    update public.solicitacoes_faturamento_itens set quantidade_aprovada = null, valor_aprovado = null, volumes = null where id_solicitacao = p_id;
    perform public.sf_descartar_romaneios(p_id);
    perform public.sf_evento(p_id, 'devolvida_logistica', 'Devolvida à logística: ' || trim(p_motivo));
  else
    raise exception 'Você não pode devolver esta solicitação agora.';
  end if;
end $function$;
