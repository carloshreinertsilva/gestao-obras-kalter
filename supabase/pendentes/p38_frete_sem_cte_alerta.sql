-- p38 - Alerta de frete LIBERADO sem CT-e ha muitos dias (pedido do Carlos em 02/12/2026).
-- Frete liberado reserva verba da .510 ate o CT-e ser lancado no ERP e o robo ligar o CT-e ao frete (frete_registrar_cte:
-- mesma obra + mesma transportadora). Se o CT-e veio de outra transportadora, ou o frete nao aconteceu, a reserva fica presa
-- e a verba aparece menor do que e. Este alerta pega esses casos.
--   Regra: status 'liberado', sem AD (nr_ad nulo), liberado ha mais de 15 dias corridos.
--   Quem recebe (sino/push):
--     - logistica e quem pediu o frete: todo dia util, enquanto continuar assim (conferir o CT-e ou cancelar o frete);
--     - gestor e assistentes da obra: uma vez, quando passa dos 15 dias (a verba deles esta presa).
--   Roda pelo pg_cron as 08:05 (horario de Brasilia) de segunda a sexta.

create or replace function public.frete_lembretes_sem_cte(p_dias int default 15)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare r record; d uuid; n integer := 0; v_hoje text := to_char(now() at time zone 'America/Sao_Paulo', 'YYYYMMDD');
        v_titulo text; v_detalhe text;
begin
  for r in
    select f.*, floor(extract(epoch from now() - coalesce(f.liberado_em, f.created_at)) / 86400)::int as dias
      from public.fretes f
     where f.status = 'liberado' and f.nr_ad is null
       and coalesce(f.liberado_em, f.created_at) < now() - make_interval(days => p_dias)
  loop
    v_titulo := 'Frete liberado sem CT-e há ' || r.dias || ' dias';
    v_detalhe := 'Frete ' || r.numero || ' · obra ' || r.codigo_obra || ' · ' || coalesce(r.transportadora_nome, 'sem transportadora')
      || ' · ' || formatar_brl(r.valor_cotado)
      || case when r.tipo_documento = 'sf' then ' · SF ' || r.numero_documento else '' end
      || ' · verba reservada na ' || r.familia || '. Confira se o CT-e foi lançado (pode ter vindo de outra transportadora) ou cancele o frete.';
    foreach d in array array_remove(public.frete_logistica() || array[r.id_solicitante], null) loop
      perform public.notificar_usuario(d, 'frete', v_titulo, v_detalhe, r.id_obra, null, false, 'frete-sem-cte:' || r.id || ':' || v_hoje);
      n := n + 1;
    end loop;
    foreach d in array public.frete_gestores(r.id_obra) loop
      perform public.notificar_usuario(d, 'frete', 'Verba de frete presa: frete sem CT-e há mais de ' || p_dias || ' dias', v_detalhe,
        r.id_obra, null, false, 'frete-sem-cte:' || r.id || ':gestor');
      n := n + 1;
    end loop;
    if not exists (select 1 from public.fretes_eventos e where e.id_frete = r.id and e.evento = 'sem_cte') then
      perform public.frete_evento(r.id, 'sem_cte', 'Liberado há ' || r.dias || ' dias sem CT-e: logística, solicitante e gestores avisados.');
    end if;
  end loop;
  return n;
end $function$;
revoke all on function public.frete_lembretes_sem_cte(int) from public, anon, authenticated;

select cron.schedule('frete-sem-cte', '5 11 * * 1-5', 'select public.frete_lembretes_sem_cte()');
