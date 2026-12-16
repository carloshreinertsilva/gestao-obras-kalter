-- p48 (16/12/2026): SF de produto sem verba de frete fica PENDENTE (status 'aguardando_previsao') e sai da fila da logistica.
-- Antes a SF continuava 'aguardando_logistica' e a logistica tinha de aprovar de novo quando a verba entrasse; nao dava para
-- saber se o gestor tinha sido avisado nem se a parte da logistica tinha acabado (pedido do Carlos).
--   sem verba  -> grava a conferencia inteira, status 'aguardando_previsao' e pendencia_previsao (quem foi avisado e quando);
--   verba entra-> o frete ja vira 'liberado' sozinho (trg_frete_verba_mudou); na leitura de estoque seguinte do robo (~5 min)
--                 sf_concluir_pendentes confere o estoque e manda a SF ao fiscal, com o romaneio no usuario de quem conferiu;
--   se faltar estoque, o frete for cancelado ou quem conferiu perder o usuario do ERP -> volta para a logistica com o motivo.
-- O aviso (sino e e-mail) ao gestor e aos assistentes e o que ja existia (frete_avaliar); nenhum e-mail novo.
-- faturamento_logistica_aprovar continua devolvendo 'frete_bloqueado' (o app antigo segue funcionando). Aplicar ANTES do app novo.

alter table public.solicitacoes_faturamento add column if not exists pendencia_previsao jsonb;
alter table public.solicitacoes_faturamento drop constraint if exists solicitacoes_faturamento_status_check;
alter table public.solicitacoes_faturamento add constraint solicitacoes_faturamento_status_check
  check (status = any (array['rascunho', 'aguardando_logistica', 'aguardando_previsao', 'devolvida', 'aguardando_fiscal',
                             'faturada_parcial', 'faturada', 'cancelada']));

-- Troca trechos de uma funcao de producao; cada trecho tem de aparecer exatamente 1 vez, senao para com erro.
create or replace function pg_temp.p48_trocar(p_funcao regprocedure, p_trocas text[])
returns void language plpgsql as $$
declare v_def text := pg_get_functiondef(p_funcao); i int;
begin
  if position('aguardando_previsao' in v_def) > 0 then return; end if; -- ja aplicado
  for i in 1 .. array_length(p_trocas, 1) loop
    if (length(v_def) - length(replace(v_def, p_trocas[i][1], ''))) / length(p_trocas[i][1]) <> 1 then
      raise exception 'p48: trecho % não encontrado (ou repetido) em %.', i, p_funcao;
    end if;
    v_def := replace(v_def, p_trocas[i][1], p_trocas[i][2]);
  end loop;
  execute v_def;
end $$;

-- ---------------------------------------------------------------- conferencia da logistica
select pg_temp.p48_trocar('public.faturamento_logistica_aprovar(uuid, jsonb, numeric, numeric, integer, text, integer, text, text, jsonb)'::regprocedure, array[
  -- a pendente pode ser conferida de novo (corrigir valor do frete, veiculo ou quantidade)
  array[$a$if v_sol.status <> 'aguardando_logistica' then$a$, $b$if v_sol.status not in ('aguardando_logistica', 'aguardando_previsao') then$b$],
  -- valor novo em frete ja bloqueado: passa por 'aguardando_cotacao' para o frete_avaliar avisar o gestor do valor certo
  array[$a$           set tipo_veiculo = v_veiculo, valor_cotado = v_valor,$a$,
        $b$           set status = case when status = 'bloqueado' and v_valor is distinct from v_f.valor_cotado then 'aguardando_cotacao' else status end,
               tipo_veiculo = v_veiculo, valor_cotado = v_valor,$b$],
  array[$a$    if v_status <> 'liberado' then
$a$, $b$    if v_status <> 'liberado' then
      select * into v_f from public.fretes where id = v_f.id;
      update public.solicitacoes_faturamento
         set status = 'aguardando_previsao', valor_aprovado = v_total, id_aprovador = v_usuario.id, nome_aprovador = v_usuario.nome,
             peso_bruto = p_peso_bruto, peso_liquido = p_peso_liquido, volumes = v_volumes,
             especie_volumes = nullif(trim(coalesce(p_especie, '')), ''), codigo_transportadora = p_codigo_transportadora,
             transportadora = nullif(trim(coalesce(p_transportadora, '')), ''),
             observacao_logistica = nullif(trim(coalesce(p_observacao, '')), ''), motivo_devolucao = null, updated_at = now(),
             pendencia_previsao = jsonb_build_object(
               'desde', coalesce(case when v_sol.status = 'aguardando_previsao' then v_sol.pendencia_previsao ->> 'desde' end, now()::text),
               'avisado_em', v_f.bloqueado_em,
               'avisados', (select coalesce(jsonb_agg(u.nome order by u.nome), '[]'::jsonb) from public.usuarios u
                             where u.id = any(public.frete_gestores(v_sol.id_obra))),
               'frete', v_f.numero, 'familia', v_f.familia, 'valor', v_f.valor_cotado,
               'disponivel', greatest(coalesce(public.frete_saldo_interno(v_sol.id_obra, v_f.id), 0), 0))
       where id = p_id;
$b$],
  array[$a$Gestor e assistentes avisados; a SF continua com a logística.$a$,
        $b$Gestor e assistentes avisados; conferência da logística concluída, a SF segue sozinha para o fiscal quando a previsão entrar.$b$],
  array[$a$     set status = 'aguardando_fiscal', valor_aprovado = v_total,$a$, $b$     set status = 'aguardando_fiscal', pendencia_previsao = null, valor_aprovado = v_total,$b$]
]);

-- ---------------------------------------------------------------- conclusao automatica quando a verba entra
create or replace function public.sf_concluir_pendentes()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare s record; v_f record; v_login text; v_motivo text; n integer := 0;
begin
  for s in select * from public.solicitacoes_faturamento where status = 'aguardando_previsao' order by numero for update skip locked loop
    begin
      v_motivo := null;
      select * into v_f from public.fretes where id = s.id_frete;
      if v_f.id is null or v_f.status = 'cancelado' then
        v_motivo := 'O frete desta SF foi cancelado. Confira de novo e informe o frete.';
      elsif v_f.status not in ('liberado', 'realizado') then
        continue; -- ainda sem verba
      else
        select login_erp into v_login from public.usuarios where id = s.id_aprovador and ativo;
        if coalesce(v_login, '') = '' then
          v_motivo := 'A previsão do frete entrou, mas quem conferiu não tem mais usuário do ERP para gerar o romaneio. Confira de novo.';
        else
          begin
            perform public.sf_conferir_estoque(s.id);
          exception when raise_exception then
            v_motivo := 'A previsão do frete entrou, mas o estoque mudou: ' || sqlerrm;
          end;
        end if;
      end if;

      if v_motivo is not null then
        update public.solicitacoes_faturamento set status = 'aguardando_logistica', pendencia_previsao = null, motivo_devolucao = v_motivo,
               devolvido_em = now(), nome_devolveu = 'Sistema', valor_aprovado = null, updated_at = now() where id = s.id;
        update public.solicitacoes_faturamento_itens set quantidade_aprovada = null, valor_aprovado = null, volumes = null where id_solicitacao = s.id;
        perform public.sf_evento(s.id, 'devolvida_logistica', v_motivo);
      else
        update public.solicitacoes_faturamento set status = 'aguardando_fiscal', pendencia_previsao = null, aprovado_em = now(), updated_at = now()
         where id = s.id;
        perform public.sf_descartar_romaneios(s.id);
        insert into public.solicitacoes_faturamento_romaneios (id_solicitacao, login_erp) values (s.id, v_login);
        perform public.sf_evento(s.id, 'previsao_liberada', 'Previsão do frete ' || v_f.numero || ' liberada (' || formatar_brl(v_f.valor_cotado)
          || '); enviada ao fiscal com a conferência de ' || coalesce(s.nome_aprovador, 'logística'));
        n := n + 1;
      end if;
    exception when others then -- uma SF com problema nao para as outras nem o robo
      raise warning 'sf_concluir_pendentes SF %: %', s.numero, sqlerrm;
    end;
  end loop;
  return n;
end $function$;
revoke all on function public.sf_concluir_pendentes() from public, anon, authenticated;

-- gatilho: logo depois de cada leitura boa do estoque (saldo fresco, a conferencia de estoque nao recusa por leitura velha)
create or replace function public.trg_sf_concluir_pendentes()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  perform public.sf_concluir_pendentes();
  return null;
exception when others then
  raise warning 'trg_sf_concluir_pendentes: %', sqlerrm;
  return null;
end $function$;
revoke all on function public.trg_sf_concluir_pendentes() from public, anon, authenticated;
drop trigger if exists sf_concluir_pendentes on public.sync_status;
create trigger sf_concluir_pendentes after insert or update on public.sync_status
  for each row when (new.id = 'estoque_obras' and new.ok) execute function public.trg_sf_concluir_pendentes();

-- ---------------------------------------------------------------- demais funcoes que olham o status
select pg_temp.p48_trocar('public.sf_saldo_item(uuid, integer, uuid)'::regprocedure, array[
  array[$a$('aguardando_logistica', 'aguardando_fiscal',$a$, $b$('aguardando_logistica', 'aguardando_previsao', 'aguardando_fiscal',$b$]]);
select pg_temp.p48_trocar('public.sf_saldo_valor_item(uuid, integer, uuid)'::regprocedure, array[
  array[$a$('aguardando_logistica', 'aguardando_fiscal',$a$, $b$('aguardando_logistica', 'aguardando_previsao', 'aguardando_fiscal',$b$]]);
select pg_temp.p48_trocar('public.sf_liberar_frete(uuid, text)'::regprocedure, array[
  array[$a$('aguardando_logistica', 'aguardando_fiscal',$a$, $b$('aguardando_logistica', 'aguardando_previsao', 'aguardando_fiscal',$b$]]);
select pg_temp.p48_trocar('public.faturamento_cancelar(uuid, text)'::regprocedure, array[
  array[$a$'aguardando_logistica', 'aguardando_fiscal') then$a$, $b$'aguardando_logistica', 'aguardando_previsao', 'aguardando_fiscal') then$b$]]);
select pg_temp.p48_trocar('public.faturamento_devolver(uuid, text)'::regprocedure, array[
  array[$a$  if v_sol.status = 'aguardando_logistica' and public.eh_aprovador_faturamento() then
$a$, $b$  if v_sol.status in ('aguardando_logistica', 'aguardando_previsao') and public.eh_aprovador_faturamento() then
    if v_sol.status = 'aguardando_previsao' then
      update public.solicitacoes_faturamento set pendencia_previsao = null, valor_aprovado = null where id = p_id;
      update public.solicitacoes_faturamento_itens set quantidade_aprovada = null, valor_aprovado = null, volumes = null where id_solicitacao = p_id;
    end if;
$b$]]);

-- avisos: pendente = so o sino do solicitante (o gestor ja recebe o aviso do frete); cancelar pendente avisa como antes
select pg_temp.p48_trocar('public.trg_solicitacao_faturamento_avisos()'::regprocedure, array[
  array[$a$  elsif new.status = 'aguardando_fiscal' and new.tipo = 'produto' then
$a$, $b$  elsif new.status = 'aguardando_previsao' then
    if new.id_solicitante is not null and not (new.id_solicitante = any(public.frete_gestores(new.id_obra))) then
      perform public.notificar_usuario(new.id_solicitante, 'faturamento', 'Faturamento pendente: aguardando previsão de frete',
        v_ref || '. O gestor da obra foi avisado.', new.id_obra, null, false,
        'fat:' || new.id || ':aguardando_previsao:' || extract(epoch from now())::bigint);
    end if;
  elsif new.status = 'aguardando_fiscal' and new.tipo = 'produto' then
$b$],
  array[$a$old.status in ('aguardando_logistica', 'aguardando_fiscal') then$a$,
        $b$old.status in ('aguardando_logistica', 'aguardando_previsao', 'aguardando_fiscal') then$b$]]);

-- lembrete de prazo: pendente lembra o gestor e os assistentes pelo sino (sem e-mail novo)
select pg_temp.p48_trocar('public.sf_lembretes()'::regprocedure, array[
  array[$a$     where status in ('aguardando_logistica', 'aguardando_fiscal')$a$,
        $b$     where status in ('aguardando_logistica', 'aguardando_previsao', 'aguardando_fiscal')$b$],
  array[$a$    if s.status = 'aguardando_logistica' then
$a$, $b$    if s.status = 'aguardando_previsao' then
      perform public.notificar_usuario(g, 'faturamento', 'Lembrete: faturamento parado por falta de previsão (' || v_quando || ')',
                'SF ' || s.numero || ' · obra ' || s.codigo_obra || ' · peça a previsão da ' || s.codigo_obra || '.510', s.id_obra, null, false,
                'fat:' || s.id || ':lembrete_previsao:' || v_hoje)
         from unnest(public.frete_gestores(s.id_obra)) g;
    elsif s.status = 'aguardando_logistica' then
$b$]]);

-- contador do menu: a pendente sai da logistica e passa a contar para o gestor e os assistentes da obra
select pg_temp.p48_trocar('public.minhas_pendencias()'::regprocedure, array[
  array[$a$                     (s.status = 'aguardando_logistica' and u.aprova_faturamento)
$a$, $b$                     (s.status = 'aguardando_logistica' and u.aprova_faturamento)
                  or (s.status = 'aguardando_previsao' and u.id = any(public.frete_gestores(s.id_obra)))
$b$]]);

select pg_temp.p48_trocar('public.meus_pedidos_andamento()'::regprocedure, array[
  array[$a$case s.status when 'aguardando_logistica' then 'Aguardando logística'$a$,
        $b$case s.status when 'aguardando_logistica' then 'Aguardando logística' when 'aguardando_previsao' then 'Pendente: aguardando previsão'$b$],
  array[$a$case s.status when 'aguardando_logistica' then 'Logística'$a$,
        $b$case s.status when 'aguardando_logistica' then 'Logística' when 'aguardando_previsao' then 'Gestor da obra (previsão de frete)'$b$],
  array[$a$                         when 'aguardando_fiscal' then coalesce(s.aprovado_em, s.enviado_em, s.created_at)
$a$, $b$                         when 'aguardando_previsao' then coalesce((s.pendencia_previsao ->> 'desde')::timestamptz, s.updated_at)
                         when 'aguardando_fiscal' then coalesce(s.aprovado_em, s.enviado_em, s.created_at)
$b$],
  array[$a$s.status in ('aguardando_logistica', 'devolvida', 'aguardando_fiscal', 'faturada_parcial')$a$,
        $b$s.status in ('aguardando_logistica', 'aguardando_previsao', 'devolvida', 'aguardando_fiscal', 'faturada_parcial')$b$]]);
