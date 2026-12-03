-- p37 - Frete na aprovacao do faturamento de PRODUTO pela logistica (pedido do Joao/Carlos em 02/12/2026).
-- Controle da verba de fretes (familia <obra>.510): na conferencia, a logistica informa o frete daquela entrega
-- (transportadora, volumes, peso, tipo de veiculo e valor). O valor e comparado com a verba disponivel da obra
-- (frete_saldo_interno: previsoes em aberto da .510 no ERP - fretes liberados ainda sem CT-e).
--   com verba -> frete 'liberado' (verba reservada) e a SF segue para o fiscal (como antes).
--   sem verba -> frete 'bloqueado', a SF NAO e liberada (continua aguardando a logistica) e o frete_avaliar avisa na hora
--                o gestor e os assistentes da obra (sino/push; e-mail quando frete_email_ligado()).
--                Quando a verba entra no ERP, trg_frete_verba_mudou reavalia e o frete vira 'liberado'; a logistica aprova de novo.
-- Decisoes do Carlos (02/12/2026): sem opcao "cliente retira" (o faturamento e sempre envio a obra); pode usar um frete
-- ja liberado da mesma obra (varias SFs no mesmo caminhao, raro); a tela mostra a sugestao da tabela de fretes, mas o
-- valor e o que a logistica informar.
-- Frete criado pela SF: tipo_documento 'sf', numero_documento = numero da SF. Devolucao ao solicitante e cancelamento
-- da SF cancelam o frete criado por ela (se nenhuma outra SF aberta usa); devolucao do fiscal a logistica mantem o frete.
-- faturamento_logistica_aprovar ganha p_frete e passa a devolver 'aprovada' ou 'frete_bloqueado'.

alter table public.solicitacoes_faturamento add column if not exists id_frete uuid references public.fretes(id);
create index if not exists solicitacoes_faturamento_id_frete_idx on public.solicitacoes_faturamento (id_frete);

alter table public.fretes drop constraint if exists fretes_tipo_documento_check;
alter table public.fretes add constraint fretes_tipo_documento_check
  check (tipo_documento = any (array['op', 'sma', 'pedido_compra', 'pedido_venda', 'sf', 'outro']));

-- tira o frete da SF; cancela o frete se foi criado por esta SF e nenhuma outra SF aberta o usa
create or replace function public.sf_liberar_frete(p_id uuid, p_motivo text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_sol record; v_f record;
begin
  select * into v_sol from public.solicitacoes_faturamento where id = p_id;
  if v_sol.id_frete is null then return; end if;
  update public.solicitacoes_faturamento set id_frete = null where id = p_id;
  select * into v_f from public.fretes where id = v_sol.id_frete for update;
  if v_f.id is null or v_f.status in ('realizado', 'cancelado') then return; end if;
  if v_f.tipo_documento is distinct from 'sf' or v_f.numero_documento is distinct from v_sol.numero::text then return; end if;
  if exists (select 1 from public.solicitacoes_faturamento s where s.id_frete = v_f.id and s.id <> p_id
               and s.status in ('aguardando_logistica', 'aguardando_fiscal', 'faturada_parcial', 'faturada')) then
    return;
  end if;
  update public.fretes set status = 'cancelado', cancelado_em = now(), motivo_cancelamento = p_motivo, updated_at = now() where id = v_f.id;
  perform public.frete_evento(v_f.id, 'cancelado', p_motivo);
  perform public.frete_reavaliar_obra(v_f.id_obra);
end $function$;
revoke all on function public.sf_liberar_frete(uuid, text) from public, anon, authenticated;

drop function if exists public.faturamento_logistica_aprovar(uuid, jsonb, numeric, numeric, integer, text, integer, text, text);

create or replace function public.faturamento_logistica_aprovar(p_id uuid, p_itens jsonb, p_peso_bruto numeric, p_peso_liquido numeric,
  p_volumes integer, p_especie text, p_codigo_transportadora integer, p_transportadora text, p_observacao text, p_frete jsonb default null)
 returns text
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_sol record; v_usuario record; v_total numeric; v_volumes int := p_volumes; v_obra record; v_f record; v_status text;
        v_valor numeric; v_veiculo text; v_km numeric; v_id_frete uuid; v_txt_frete text := '';
begin
  if not public.eh_aprovador_faturamento() then raise exception 'Você não tem permissão para aprovar faturamento.'; end if;
  select * into v_usuario from public.usuarios where id = public.usuario_atual_id();
  select * into v_sol from public.solicitacoes_faturamento where id = p_id for update;
  if v_sol.id is null then raise exception 'Solicitação não encontrada.'; end if;
  if v_sol.status <> 'aguardando_logistica' then raise exception 'A solicitação não está aguardando a logística.'; end if;
  if v_sol.tipo = 'produto' then
    if coalesce(v_usuario.login_erp, '') = '' then
      raise exception 'Seu usuário não está vinculado a um usuário do ERP (necessário para gerar o romaneio). Peça ao administrador para vincular na tela Equipe.';
    end if;
    if coalesce(p_peso_bruto, 0) <= 0 or coalesce(p_peso_liquido, 0) <= 0 then raise exception 'Informe o peso bruto e o peso líquido.'; end if;
    if p_peso_liquido > p_peso_bruto then raise exception 'O peso líquido não pode ser maior que o bruto.'; end if;
    if coalesce(p_codigo_transportadora, 0) <= 0 then raise exception 'Escolha a transportadora da lista.'; end if;
    if p_frete is null or jsonb_typeof(p_frete) <> 'object' then raise exception 'Informe o frete (tipo de veículo e valor).'; end if;
  end if;
  v_total := public.sf_gravar_itens(p_id, v_sol.id_obra, v_sol.tipo, p_itens, true);
  if v_sol.tipo = 'produto' then
    select coalesce(sum(volumes), 0) into v_volumes from public.solicitacoes_faturamento_itens
     where id_solicitacao = p_id and quantidade_aprovada > 0;
    if exists (select 1 from public.solicitacoes_faturamento_itens where id_solicitacao = p_id and quantidade_aprovada > 0 and volumes is null) then
      raise exception 'Informe os volumes de cada item (0 se for junto com outro item).';
    end if;
    if v_volumes <= 0 then raise exception 'Informe a quantidade de volumes.'; end if;

    -- ---------------- frete e verba (.510) ----------------
    v_id_frete := nullif(p_frete ->> 'id_frete', '')::uuid;
    if v_id_frete is not null then
      -- frete ja liberado da mesma obra (mesmo caminhao de outra SF)
      select * into v_f from public.fretes where id = v_id_frete for update;
      if v_f.id is null or v_f.id_obra <> v_sol.id_obra then raise exception 'Frete não encontrado nesta obra.'; end if;
      if v_f.status <> 'liberado' then raise exception 'Só dá para usar um frete liberado (com verba reservada). O frete % está %.', v_f.numero, v_f.status; end if;
      if v_id_frete is distinct from v_sol.id_frete then
        perform public.sf_liberar_frete(p_id, 'SF ' || v_sol.numero || ' passou a usar o frete ' || v_f.numero);
      end if;
      v_status := 'liberado';
    else
      v_veiculo := nullif(trim(coalesce(p_frete ->> 'tipo_veiculo', '')), '');
      v_valor := round(nullif(p_frete ->> 'valor', '')::numeric, 2);
      if v_veiculo is null then raise exception 'Informe o tipo de veículo do frete.'; end if;
      if coalesce(v_valor, 0) <= 0 then raise exception 'Informe o valor do frete.'; end if;
      select * into v_obra from public.obras where id = v_sol.id_obra;
      v_km := case when v_obra.cidade_ibge is not null then public.frete_distancia(4209102, v_obra.cidade_ibge) end;
      -- reaproveita o frete desta SF (tentativa anterior sem verba ou devolucao do fiscal a logistica)
      select * into v_f from public.fretes
       where id = v_sol.id_frete and tipo_documento = 'sf' and numero_documento = v_sol.numero::text
         and status not in ('realizado', 'cancelado') for update;
      if v_f.id is null then
        insert into public.fretes (id_obra, codigo_obra, familia, data_frete, operacao, tipo_documento, numero_documento,
          origem_tipo, origem_ibge, origem_nome, destino_tipo, destino_ibge, destino_nome, tipo_veiculo, km, km_estimado,
          valor_km, valor_cotado, transportadora_codigo, transportadora_nome, observacao, id_solicitante, nome_solicitante,
          cotado_por, cotado_em, peso_kg, volumes)
        values (v_sol.id_obra, v_sol.codigo_obra, v_sol.codigo_obra || '.510', current_date, 'venda', 'sf', v_sol.numero::text,
          'kalter', 4209102, 'Kalter - Joinville/SC', 'obra', v_obra.cidade_ibge, 'Obra ' || v_obra.codigo_externo || coalesce(' - ' || v_obra.nome, ''),
          v_veiculo, v_km, v_km, case when v_km > 0 then round(v_valor / v_km, 4) end, v_valor, p_codigo_transportadora,
          coalesce((select nome from public.fornecedores_erp where codigo = p_codigo_transportadora), nullif(trim(coalesce(p_transportadora, '')), '')),
          'Faturamento SF ' || v_sol.numero, v_usuario.id, v_usuario.nome, v_usuario.nome, now(), p_peso_bruto, v_volumes)
        returning * into v_f;
        perform public.frete_evento(v_f.id, 'criado', 'Conferência da SF ' || v_sol.numero || ' · cotado ' || formatar_brl(v_valor));
      else
        update public.fretes
           set tipo_veiculo = v_veiculo, valor_cotado = v_valor, km = coalesce(km, v_km),
               valor_km = case when coalesce(km, v_km) > 0 then round(v_valor / coalesce(km, v_km), 4) end,
               transportadora_codigo = p_codigo_transportadora,
               transportadora_nome = coalesce((select nome from public.fornecedores_erp where codigo = p_codigo_transportadora), nullif(trim(coalesce(p_transportadora, '')), '')),
               peso_kg = p_peso_bruto, volumes = v_volumes, data_frete = current_date,
               cotado_por = case when v_valor is distinct from v_f.valor_cotado then v_usuario.nome else cotado_por end,
               cotado_em = case when v_valor is distinct from v_f.valor_cotado then now() else cotado_em end
         where id = v_f.id;
        if v_valor is distinct from v_f.valor_cotado then
          perform public.frete_evento(v_f.id, 'cotado', formatar_brl(v_valor) || coalesce(' (antes ' || formatar_brl(v_f.valor_cotado) || ')', ''));
        end if;
      end if;
      -- liberado / bloqueado; no bloqueio, o aviso ao gestor e aos assistentes sai aqui
      v_status := public.frete_avaliar(v_f.id);
    end if;
    update public.solicitacoes_faturamento set id_frete = v_f.id, updated_at = now() where id = p_id;
    v_txt_frete := ' · frete ' || v_f.numero || ' ' || formatar_brl(coalesce(v_valor, v_f.valor_cotado));

    if v_status <> 'liberado' then
      perform public.sf_evento(p_id, 'frete_bloqueado', 'Frete ' || v_f.numero || ' de ' || formatar_brl(coalesce(v_valor, v_f.valor_cotado))
        || ' sem verba na ' || v_f.familia || ' (disponível ' || formatar_brl(greatest(coalesce(public.frete_saldo_interno(v_sol.id_obra, v_f.id), 0), 0))
        || '). Gestor e assistentes avisados; a SF continua com a logística.');
      return 'frete_bloqueado';
    end if;
  end if;
  update public.solicitacoes_faturamento
     set status = 'aguardando_fiscal', valor_aprovado = v_total, id_aprovador = v_usuario.id, nome_aprovador = v_usuario.nome,
         aprovado_em = now(), peso_bruto = p_peso_bruto, peso_liquido = p_peso_liquido, volumes = v_volumes,
         especie_volumes = nullif(trim(coalesce(p_especie, '')), ''), codigo_transportadora = p_codigo_transportadora,
         transportadora = nullif(trim(coalesce(p_transportadora, '')), ''),
         observacao_logistica = nullif(trim(coalesce(p_observacao, '')), ''), updated_at = now()
   where id = p_id;
  if v_sol.tipo = 'produto' then
    perform public.sf_descartar_romaneios(p_id);
    insert into public.solicitacoes_faturamento_romaneios (id_solicitacao, login_erp) values (p_id, v_usuario.login_erp);
  end if;
  perform public.sf_evento(p_id, 'aprovada', 'Aprovada pela logística: ' || formatar_brl(v_total)
    || case when v_total <> v_sol.valor_solicitado then ' (solicitado ' || formatar_brl(v_sol.valor_solicitado) || ')' else '' end
    || v_txt_frete);
  return 'aprovada';
end $function$;
revoke all on function public.faturamento_logistica_aprovar(uuid, jsonb, numeric, numeric, integer, text, integer, text, text, jsonb) from public, anon;
grant execute on function public.faturamento_logistica_aprovar(uuid, jsonb, numeric, numeric, integer, text, integer, text, text, jsonb) to authenticated, service_role;

-- devolucao ao solicitante (pela logistica) cancela o frete criado pela SF; do fiscal a logistica, mantem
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
    perform public.sf_liberar_frete(p_id, 'SF ' || v_sol.numero || ' devolvida ao solicitante: ' || trim(p_motivo));
    perform public.sf_evento(p_id, 'devolvida', 'Devolvida ao solicitante: ' || trim(p_motivo));
  elsif v_sol.status = 'aguardando_fiscal' and v_sol.tipo = 'servico' and (public.eh_fiscal() or public.eh_aprovador_faturamento()) then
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

-- cancelamento da SF cancela o frete criado por ela
create or replace function public.faturamento_cancelar(p_id uuid, p_motivo text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_sol record;
begin
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Informe o motivo do cancelamento.'; end if;
  select * into v_sol from public.solicitacoes_faturamento where id = p_id for update;
  if v_sol.id is null then raise exception 'Solicitação não encontrada.'; end if;
  if v_sol.status not in ('rascunho', 'devolvida', 'aguardando_logistica', 'aguardando_fiscal') then
    raise exception 'Esta solicitação não pode mais ser cancelada.';
  end if;
  if not (v_sol.id_solicitante = public.usuario_atual_id() or coalesce(public.pode_gerenciar_obra(v_sol.id_obra), false)
          or public.eh_admin_ou_coordenador()) then
    raise exception 'Você não pode cancelar esta solicitação.';
  end if;
  update public.solicitacoes_faturamento set status = 'cancelada', motivo_cancelamento = trim(p_motivo), cancelado_em = now(),
    updated_at = now() where id = p_id;
  perform public.sf_descartar_romaneios(p_id);
  perform public.sf_liberar_frete(p_id, 'SF ' || v_sol.numero || ' cancelada: ' || trim(p_motivo));
  perform public.sf_evento(p_id, 'cancelada', trim(p_motivo));
end $function$;
