-- p40 - Faturamento de SERVICO pelo valor exato (03/12/2026, obra 2098: R$ 363.000,00 virava R$ 363.022,00).
-- O app convertia o valor em quantidade com 4 casas (padrao do ERP) e recalculava o total. No servico o fiscal fatura numa
-- sequencia nova do pedido, quantidade 1 e o valor exato, e abate o valor da sequencia original: o valor e que manda.
--   sf_gravar_itens: item de servico com "valor" grava esse valor; a quantidade (4 casas) fica so como referencia.
--   saldo do servico em R$ = valor em aberto do item - valor das outras solicitacoes em aberto (nao passa do pedido).
-- Produto nao muda. Sem "valor" no item (app aberto com a versao antiga), vale a conta antiga.

create or replace function public.sf_saldo_valor_item(p_id_obra uuid, p_sequencia integer, p_ignorar uuid default null)
 returns numeric
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select greatest(
    (select round((p.quantidade_pedida - p.quantidade_entregue - p.quantidade_cancelada) * p.valor_unitario * (1 + p.pct_ipi / 100), 2)
       from public.obra_pedido_itens p where p.id_obra = p_id_obra and p.sequencia = p_sequencia)
    - coalesce((select sum(coalesce(i.valor_aprovado, i.valor_solicitado))
                  from public.solicitacoes_faturamento_itens i
                  join public.solicitacoes_faturamento s on s.id = i.id_solicitacao
                 where s.id_obra = p_id_obra and i.sequencia = p_sequencia and i.numero_nf is null
                   and s.status in ('aguardando_logistica', 'aguardando_fiscal', 'faturada_parcial')
                   and s.id is distinct from p_ignorar), 0),
    0);
$function$;
revoke all on function public.sf_saldo_valor_item(uuid, integer, uuid) from public, anon, authenticated;

create or replace function public.sf_itens_disponiveis(p_id_obra uuid, p_tipo text, p_ignorar uuid default null::uuid)
 returns table(sequencia integer, codigo_material text, descricao text, codigo_familia text, descricao_familia text, unidade text, quantidade_pedido numeric, quantidade_faturada numeric, saldo numeric, valor_unitario_ipi numeric, valor_pedido numeric, valor_saldo numeric)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select p.sequencia, p.codigo_material, p.descricao, p.codigo_familia,
         (select f.descricao_familia from public.obra_faturamento_familias f
           where f.id_obra = p.id_obra and f.codigo_familia = p.codigo_familia limit 1),
         p.unidade,
         p.quantidade_pedida - p.quantidade_cancelada,
         p.quantidade_entregue,
         s.saldo,
         round(p.valor_unitario * (1 + p.pct_ipi / 100), 6),
         round((p.quantidade_pedida - p.quantidade_cancelada) * p.valor_unitario * (1 + p.pct_ipi / 100), 2),
         case when p.tipo = 'servico' then public.sf_saldo_valor_item(p.id_obra, p.sequencia, p_ignorar)
              else round(s.saldo * p.valor_unitario * (1 + p.pct_ipi / 100), 2) end
    from public.obra_pedido_itens p
    cross join lateral (select public.sf_saldo_item(p.id_obra, p.sequencia, p_ignorar) as saldo) s
   where p.id_obra = p_id_obra and p.tipo = p_tipo
     and public.pode_ver_solicitacao_faturamento(p_id_obra, null)
     and s.saldo > 0.00005
   order by p.codigo_familia, p.sequencia;
$function$;

create or replace function public.sf_gravar_itens(p_id uuid, p_id_obra uuid, p_tipo text, p_itens jsonb, p_logistica boolean)
 returns numeric
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  it jsonb; p record; v_qtd numeric; v_saldo numeric; v_total numeric := 0; v_valor numeric; v_unit numeric; v_n int := 0;
  v_vol int; v_exato numeric; v_saldo_valor numeric;
begin
  if jsonb_typeof(p_itens) <> 'array' then raise exception 'Itens inválidos.'; end if;
  if not p_logistica then
    delete from public.solicitacoes_faturamento_itens where id_solicitacao = p_id;
  else
    update public.solicitacoes_faturamento_itens set quantidade_aprovada = 0, valor_aprovado = 0, volumes = null where id_solicitacao = p_id;
  end if;
  for it in select * from jsonb_array_elements(p_itens) loop
    v_qtd := round((it->>'quantidade')::numeric, 4);
    if v_qtd is null or v_qtd < 0 then raise exception 'Quantidade inválida.'; end if;
    if v_qtd = 0 then continue; end if;
    select * into p from public.obra_pedido_itens where id_obra = p_id_obra and sequencia = (it->>'sequencia')::int;
    if p.sequencia is null then raise exception 'Item % não existe no pedido da obra.', it->>'sequencia'; end if;
    if p.tipo <> p_tipo then raise exception 'Item % não é de %.', p.sequencia, p_tipo; end if;
    v_saldo := public.sf_saldo_item(p_id_obra, p.sequencia, p_id);
    v_unit := round(p.valor_unitario * (1 + p.pct_ipi / 100), 6);
    -- servico: o valor digitado e o que vale; a quantidade sai dele (referencia, 4 casas, dentro do saldo)
    v_exato := case when p_tipo = 'servico' and not p_logistica then round(nullif(it->>'valor', '')::numeric, 2) end;
    if v_exato is not null then
      if v_exato <= 0 or coalesce(v_unit, 0) <= 0 then raise exception 'Item %: valor inválido.', p.sequencia; end if;
      v_saldo_valor := public.sf_saldo_valor_item(p_id_obra, p.sequencia, p_id);
      if v_exato > v_saldo_valor then
        raise exception 'Item % (%): valor % acima do saldo a faturar (%).', p.sequencia, p.codigo_material,
          formatar_brl(v_exato), formatar_brl(v_saldo_valor);
      end if;
      v_qtd := least(greatest(round(v_exato / v_unit, 4), 0.0001), round(v_saldo, 4));
      if v_qtd <= 0 then raise exception 'Item % (%): sem saldo a faturar.', p.sequencia, p.codigo_material; end if;
    end if;
    if v_qtd > v_saldo + 0.00005 then
      raise exception 'Item % (%): quantidade % acima do saldo a faturar (%).', p.sequencia, p.codigo_material, v_qtd, round(v_saldo, 4);
    end if;
    v_vol := nullif(it->>'volumes', '')::int;
    if v_vol is not null and v_vol < 0 then raise exception 'Item %: volumes inválidos.', p.sequencia; end if;
    v_valor := coalesce(v_exato, round(v_qtd * p.valor_unitario * (1 + p.pct_ipi / 100), 2));
    if not p_logistica then
      insert into public.solicitacoes_faturamento_itens (id_solicitacao, sequencia, codigo_material, descricao, codigo_familia,
        unidade, valor_unitario_ipi, quantidade_pedido, quantidade_solicitada, valor_solicitado)
      values (p_id, p.sequencia, p.codigo_material, p.descricao, p.codigo_familia, p.unidade, v_unit,
        p.quantidade_pedida - p.quantidade_cancelada, v_qtd, v_valor);
    else
      insert into public.solicitacoes_faturamento_itens (id_solicitacao, sequencia, codigo_material, descricao, codigo_familia,
        unidade, valor_unitario_ipi, quantidade_pedido, quantidade_solicitada, valor_solicitado, quantidade_aprovada, valor_aprovado, volumes)
      values (p_id, p.sequencia, p.codigo_material, p.descricao, p.codigo_familia, p.unidade, v_unit,
        p.quantidade_pedida - p.quantidade_cancelada, 0, 0, v_qtd, v_valor, v_vol)
      on conflict (id_solicitacao, sequencia) do update set quantidade_aprovada = excluded.quantidade_aprovada,
        valor_aprovado = excluded.valor_aprovado, volumes = excluded.volumes;
    end if;
    v_total := v_total + v_valor; v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'Informe ao menos um item com quantidade.'; end if;
  return v_total;
end $function$;
