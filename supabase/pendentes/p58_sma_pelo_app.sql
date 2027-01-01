-- p58 (01/01/2027): inclusão de SMA pelo Gestão de Obras, com TRAVA de verba por família. APLICADA no Supabase em 01/01/2027.
-- Pedido do Carlos em 01/01/2027: hoje a SMA nasce no ERP e o app só alerta (obra_familia_alerta); incluindo pelo app,
-- a família sem verba é barrada.
--   conta (a mesma do alerta, sync_projecao_sma.py):
--     verba disponível = previsões em aberto da família (obra_rentabilidade_familias)
--     a caminho        = material de SMA ainda não comprado (obra_sma_projecao)
--     reservado        = itens incluídos pelo app e ainda não gravados no ERP (status 'liberado')
--     livre            = disponível - a caminho - reservado
--   regra: barra só quando o total dos itens novos da família PASSA do livre (igual ao livre, passa).
--   família barrada: TODOS os itens dela nesse pedido ficam 'pendente_verba'; os das outras famílias seguem ('liberado').
--   item sem preço conhecido não entra na conta (igual ao alerta de hoje) e vai marcado 'sem_preco', com o aviso de que,
--   quando tiver preço, pode faltar verba e será preciso pedir aumento ou transferência (decisão do Carlos, 01/01/2027).
--   quando a verba entra (transferência ou aumento de previsão), sma_liberar_pendentes() libera sozinho, por ordem de
--   chegada, e avisa quem pediu. O robô chama essa função depois da Rentabilidade.
-- Gravação no ERP: o robô pega os itens 'liberado' e cria a SMA (rotina AINDA NÃO EXISTE; falta mapear no ERP).
-- Preço: materiais_erp_precos, preenchida pelo robô (custo médio, senão última compra). Sem linha = item sem preço.
-- Quem inclui: admin e coordenador em qualquer obra; engenheiro e assistente nas obras que gerenciam.
-- Desfazer: drop function public.sma_conferir(uuid, jsonb), public.sma_incluir(uuid, jsonb, date, boolean, text),
--             public.sma_cancelar_item(uuid), public.sma_liberar_pendentes(), public.sma__avaliar(uuid, jsonb),
--             public.sma__pode_incluir(uuid);
--           drop table public.sma_pedido_itens, public.sma_pedidos, public.materiais_erp_precos;

create table if not exists public.materiais_erp_precos (
  codigo        integer primary key,
  preco         numeric not null check (preco > 0),
  origem        text not null check (origem in ('custo_medio', 'ultima_compra')),
  atualizado_em timestamptz not null default now()
);

create table if not exists public.sma_pedidos (
  id               uuid primary key default gen_random_uuid(),
  numero           integer generated always as identity,
  id_obra          uuid not null references public.obras(id),
  codigo_obra      text not null,
  id_solicitante   uuid not null references public.usuarios(id),
  nome_solicitante text not null,
  data_necessidade date,
  urgente          boolean not null default false,
  observacao       text,
  origem           text not null default 'app' check (origem in ('app', 'kaltinho')),
  created_at       timestamptz not null default now()
);
create index if not exists sma_pedidos_obra_idx on public.sma_pedidos (id_obra, created_at desc);

create table if not exists public.sma_pedido_itens (
  id             uuid primary key default gen_random_uuid(),
  id_pedido      uuid not null references public.sma_pedidos(id) on delete cascade,
  id_obra        uuid not null references public.obras(id),
  sequencia      integer not null,
  familia        text not null,
  cod_mater      integer not null,
  codigo_material text,
  descricao_material text,
  unidade        text,
  quantidade     numeric not null check (quantidade > 0),
  preco_unitario numeric,
  origem_preco   text,
  valor          numeric not null default 0,
  status         text not null check (status in ('liberado', 'pendente_verba', 'gravado', 'cancelado', 'erro')),
  pendencia      jsonb,          -- {desde, disponivel, a_caminho, reservado, livre, necessario, falta}
  liberado_em    timestamptz,
  nr_sma         bigint,         -- preenchidos pelo robô ao gravar no ERP
  gravado_em     timestamptz,
  erp_erro       text,
  erp_tentativas integer not null default 0,
  cancelado_em   timestamptz,
  nome_cancelou  text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (id_pedido, sequencia)
);
create index if not exists sma_pedido_itens_fila_idx on public.sma_pedido_itens (id_obra, familia, status);

alter table public.materiais_erp_precos enable row level security;
alter table public.sma_pedidos enable row level security;
alter table public.sma_pedido_itens enable row level security;
revoke all on public.materiais_erp_precos, public.sma_pedidos, public.sma_pedido_itens from anon, authenticated;
grant select on public.sma_pedidos, public.sma_pedido_itens to authenticated;  -- gravação só pelas funções abaixo

drop policy if exists sma_pedidos_select on public.sma_pedidos;
create policy sma_pedidos_select on public.sma_pedidos for select to authenticated
  using ((select public.eh_admin_ou_coordenador()) or (select public.eh_logistica())
         or id_solicitante = (select public.usuario_atual_id()) or public.pode_gerenciar_obra(id_obra));
drop policy if exists sma_pedido_itens_select on public.sma_pedido_itens;
create policy sma_pedido_itens_select on public.sma_pedido_itens for select to authenticated
  using (exists (select 1 from public.sma_pedidos p where p.id = id_pedido));  -- vale a regra do pedido

-- ---------------------------------------------------------------- quem pode incluir SMA na obra
create or replace function public.sma__pode_incluir(p_id_obra uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.perfil_atual() in ('admin', 'coordenador')
      or (public.perfil_atual() in ('engenheiro', 'assistente') and coalesce(public.pode_gerenciar_obra(p_id_obra), false));
$$;

-- ---------------------------------------------------------------- a conta (sem gravar nada)
-- p_itens: [{"familia": "2115.230", "cod_mater": 123, "quantidade": 4}, ...]
create or replace function public.sma__avaliar(p_id_obra uuid, p_itens jsonb)
returns table (sequencia integer, familia text, cod_mater integer, codigo_material text, descricao_material text,
               unidade text, quantidade numeric, preco_unitario numeric, origem_preco text, valor numeric,
               situacao text, disponivel numeric, a_caminho numeric, reservado numeric, livre numeric,
               necessario numeric, falta numeric)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_codigo text;
begin
  select o.codigo_externo into v_codigo from public.obras o where o.id = p_id_obra and o.status = 'em_andamento';
  if v_codigo is null then raise exception 'Obra não encontrada ou não está em andamento.'; end if;
  if jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) = 0 then
    raise exception 'Informe pelo menos um item.';
  end if;
  if jsonb_array_length(p_itens) > 200 then raise exception 'No máximo 200 itens por SMA.'; end if;

  return query
  with ent as (
    select i.ord::integer as seq, trim(i.it ->> 'familia') as fam,
           (i.it ->> 'cod_mater')::integer as cod, (i.it ->> 'quantidade')::numeric as qtd
      from jsonb_array_elements(p_itens) with ordinality as i(it, ord)
  ), it as (
    select e.seq, e.fam, e.cod, e.qtd, m.codigo_edit, m.descricao, m.unidade as un, m.ativo, p.preco, p.origem,
           round(e.qtd * coalesce(p.preco, 0), 2) as vlr
      from ent e
      left join public.materiais_erp m on m.codigo = e.cod
      left join public.materiais_erp_precos p on p.codigo = e.cod
  ), fam as (
    select f.fam,
           greatest(coalesce((select r.previsoes_em_aberto from public.obra_rentabilidade_familias r
                               where r.id_obra = p_id_obra and r.codigo_projeto = f.fam and not r.eh_obra), 0), 0) as disp,
           coalesce((select sum(s.valor) from public.obra_sma_projecao s
                      where s.id_obra = p_id_obra and s.codigo_projeto = f.fam), 0) as caminho,
           coalesce((select sum(x.valor) from public.sma_pedido_itens x
                      where x.id_obra = p_id_obra and x.familia = f.fam and x.status = 'liberado'), 0) as reserv,
           f.nec
      from (select i.fam, sum(i.vlr) as nec from it i group by i.fam) f
  )
  select i.seq, i.fam, i.cod, i.codigo_edit::text, i.descricao::text, i.un::text, i.qtd, i.preco, i.origem::text, i.vlr,
         case when i.fam is null or i.fam !~ ('^' || v_codigo || '\.[0-9]+$') then 'familia_invalida'
              when i.codigo_edit is null or not coalesce(i.ativo, false) then 'material_invalido'
              when i.qtd is null or i.qtd <= 0 then 'quantidade_invalida'
              when f.nec > f.disp - f.caminho - f.reserv then 'pendente_verba'
              when i.preco is null then 'sem_preco'
              else 'liberado' end,
         f.disp, f.caminho, f.reserv, f.disp - f.caminho - f.reserv, f.nec,
         greatest(f.nec - (f.disp - f.caminho - f.reserv), 0)
    from it i join fam f on f.fam is not distinct from i.fam
   order by i.seq;
end $$;
revoke all on function public.sma__avaliar(uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------- prévia para a tela e para o Kaltinho
create or replace function public.sma_conferir(p_id_obra uuid, p_itens jsonb)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not coalesce(public.sma__pode_incluir(p_id_obra), false) then
    raise exception 'Você não pode incluir SMA nesta obra.' using errcode = '42501';
  end if;
  return (select jsonb_build_object(
            'itens', coalesce(jsonb_agg(to_jsonb(a) order by a.sequencia), '[]'::jsonb),
            'liberados', count(*) filter (where a.situacao in ('liberado', 'sem_preco')),
            'pendentes', count(*) filter (where a.situacao = 'pendente_verba'),
            'invalidos', count(*) filter (where a.situacao like '%invalid%'),
            'sem_preco', count(*) filter (where a.preco_unitario is null and a.situacao not like '%invalid%'),
            'aviso_sem_preco', case when count(*) filter (where a.preco_unitario is null and a.situacao not like '%invalid%') > 0
                                    then 'Item sem preço conhecido passa fora da conta. Quando tiver preço, se a verba da família não for suficiente, será preciso solicitar aumento ou transferência de previsão.' end)
            from public.sma__avaliar(p_id_obra, p_itens) a);
end $$;
revoke all on function public.sma_conferir(uuid, jsonb) from public, anon;
grant execute on function public.sma_conferir(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------- inclusão
create or replace function public.sma_incluir(p_id_obra uuid, p_itens jsonb, p_data_necessidade date default null,
                                              p_urgente boolean default false, p_observacao text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_u record; v_codigo text; v_id uuid; v_numero integer; v_invalidos integer; f record; g uuid;
begin
  select u.id, u.nome into v_u from public.usuarios u where u.id = public.usuario_atual_id();
  if v_u.id is null or not coalesce(public.sma__pode_incluir(p_id_obra), false) then
    raise exception 'Você não pode incluir SMA nesta obra.' using errcode = '42501';
  end if;
  -- uma inclusão por vez na obra: duas ao mesmo tempo não usam a mesma verba
  perform pg_advisory_xact_lock(hashtextextended('sma:' || p_id_obra::text, 0));

  create temp table if not exists _sma_av on commit drop as select * from public.sma__avaliar(p_id_obra, p_itens) with no data;
  truncate _sma_av;
  insert into _sma_av select * from public.sma__avaliar(p_id_obra, p_itens);
  select count(*) into v_invalidos from _sma_av where situacao like '%invalid%';
  if v_invalidos > 0 then
    raise exception 'Há % item(ns) com família, material ou quantidade inválidos. Nada foi gravado.', v_invalidos;
  end if;

  select o.codigo_externo into v_codigo from public.obras o where o.id = p_id_obra;
  insert into public.sma_pedidos (id_obra, codigo_obra, id_solicitante, nome_solicitante, data_necessidade, urgente, observacao,
                                  origem)
  values (p_id_obra, v_codigo, v_u.id, v_u.nome, p_data_necessidade, coalesce(p_urgente, false),
          nullif(trim(coalesce(p_observacao, '')), ''),
          case when current_setting('kalter.origem_sma', true) = 'kaltinho' then 'kaltinho' else 'app' end)
  returning id, numero into v_id, v_numero;

  insert into public.sma_pedido_itens (id_pedido, id_obra, sequencia, familia, cod_mater, codigo_material, descricao_material,
                                       unidade, quantidade, preco_unitario, origem_preco, valor, status, pendencia, liberado_em)
  select v_id, p_id_obra, a.sequencia, a.familia, a.cod_mater, a.codigo_material, a.descricao_material, a.unidade, a.quantidade,
         a.preco_unitario, a.origem_preco, a.valor,
         case when a.situacao = 'pendente_verba' then 'pendente_verba' else 'liberado' end,
         case when a.situacao = 'pendente_verba' then jsonb_build_object(
                'desde', now(), 'disponivel', a.disponivel, 'a_caminho', a.a_caminho, 'reservado', a.reservado,
                'livre', a.livre, 'necessario', a.necessario, 'falta', a.falta) end,
         case when a.situacao <> 'pendente_verba' then now() end
    from _sma_av a;

  -- família barrada: avisa o gestor da obra e os assistentes dele (mesmos do alerta de verba), além de quem pediu
  for f in select a.familia, max(a.falta) as falta, max(a.necessario) as necessario, max(a.livre) as livre
             from _sma_av a where a.situacao = 'pendente_verba' group by a.familia loop
    for g in select u.id from public.usuarios u, public.obras o
              where o.id = p_id_obra and u.ativo
                and (u.id = v_u.id or u.id = o.id_responsavel
                     or (u.perfil = 'assistente' and u.id_engenheiro_vinculado = o.id_responsavel)) loop
      perform public.notificar_usuario(g, 'familia_alerta', 'SMA pendente: família ' || f.familia || ' sem verba',
        v_codigo || ' · SMA ' || v_numero || ' do app: faltam R$ ' || to_char(f.falta, 'FM999G999G990D00')
          || '. Peça transferência ou aumento de previsão; os itens seguem sozinhos quando a verba entrar.',
        p_id_obra, null, false, 'sma:' || v_id::text || ':' || f.familia);
    end loop;
  end loop;

  return (select jsonb_build_object(
            'id', v_id, 'numero', v_numero,
            'liberados', count(*) filter (where a.situacao <> 'pendente_verba'),
            'pendentes', count(*) filter (where a.situacao = 'pendente_verba'),
            'sem_preco', count(*) filter (where a.preco_unitario is null),
            'aviso_sem_preco', case when count(*) filter (where a.preco_unitario is null) > 0 then 'Item sem preço conhecido passa fora da conta. Quando tiver preço, se a verba da família não for suficiente, será preciso solicitar aumento ou transferência de previsão.' end,
            'familias_pendentes', coalesce((select jsonb_agg(jsonb_build_object('familia', x.familia, 'necessario', x.necessario,
                                                    'livre', x.livre, 'falta', x.falta) order by x.familia)
                                              from (select distinct b.familia, b.necessario, b.livre, b.falta from _sma_av b
                                                     where b.situacao = 'pendente_verba') x), '[]'::jsonb))
            from _sma_av a);
end $$;
revoke all on function public.sma_incluir(uuid, jsonb, date, boolean, text) from public, anon;
grant execute on function public.sma_incluir(uuid, jsonb, date, boolean, text) to authenticated;

-- ---------------------------------------------------------------- cancelar item que ainda não foi ao ERP
create or replace function public.sma_cancelar_item(p_id uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_i record; v_u record;
begin
  select u.id, u.nome into v_u from public.usuarios u where u.id = public.usuario_atual_id();
  select i.*, p.id_solicitante into v_i from public.sma_pedido_itens i join public.sma_pedidos p on p.id = i.id_pedido
   where i.id = p_id for update of i;
  if v_i.id is null or v_u.id is null
     or not (v_i.id_solicitante = v_u.id or coalesce(public.sma__pode_incluir(v_i.id_obra), false)) then
    raise exception 'Item não encontrado ou sem permissão.' using errcode = '42501';
  end if;
  if v_i.status not in ('liberado', 'pendente_verba', 'erro') then
    raise exception 'Este item já foi gravado no ERP ou cancelado.';
  end if;
  update public.sma_pedido_itens set status = 'cancelado', cancelado_em = now(), nome_cancelou = v_u.nome, updated_at = now()
   where id = p_id;
end $$;
revoke all on function public.sma_cancelar_item(uuid) from public, anon;
grant execute on function public.sma_cancelar_item(uuid) to authenticated;

-- ---------------------------------------------------------------- libera os pendentes quando a verba entra (robô)
-- Por família, em ordem de chegada do pedido: libera o grupo inteiro (itens da família naquele pedido) se couber no livre;
-- o primeiro que não cabe segura os seguintes da mesma família (quem pediu antes passa antes).
create or replace function public.sma_liberar_pendentes()
returns integer language plpgsql security definer set search_path to 'public' as $$
declare g record; v_livre numeric; v_travada text[] := '{}'; n integer := 0;
begin
  for g in select i.id_pedido, i.id_obra, i.familia, sum(i.valor) as necessario, p.numero, p.codigo_obra, p.id_solicitante
             from public.sma_pedido_itens i
             join public.sma_pedidos p on p.id = i.id_pedido
             join public.obras o on o.id = i.id_obra and o.status = 'em_andamento'
            where i.status = 'pendente_verba'
            group by i.id_pedido, i.id_obra, i.familia, p.numero, p.codigo_obra, p.id_solicitante, p.created_at
            order by p.created_at, p.numero loop
    if (g.id_obra::text || g.familia) = any (v_travada) then continue; end if;
    perform pg_advisory_xact_lock(hashtextextended('sma:' || g.id_obra::text, 0));
    select greatest(coalesce((select r.previsoes_em_aberto from public.obra_rentabilidade_familias r
                               where r.id_obra = g.id_obra and r.codigo_projeto = g.familia and not r.eh_obra), 0), 0)
           - coalesce((select sum(s.valor) from public.obra_sma_projecao s
                        where s.id_obra = g.id_obra and s.codigo_projeto = g.familia), 0)
           - coalesce((select sum(x.valor) from public.sma_pedido_itens x
                        where x.id_obra = g.id_obra and x.familia = g.familia and x.status = 'liberado'), 0)
      into v_livre;
    if g.necessario > v_livre then
      v_travada := v_travada || (g.id_obra::text || g.familia);
      continue;
    end if;
    update public.sma_pedido_itens set status = 'liberado', liberado_em = now(), updated_at = now(),
           pendencia = pendencia || jsonb_build_object('liberado_em', now())
     where id_pedido = g.id_pedido and familia = g.familia and status = 'pendente_verba';
    perform public.notificar_usuario(g.id_solicitante, 'familia_alerta', 'SMA liberada: família ' || g.familia,
      g.codigo_obra || ' · SMA ' || g.numero || ' do app: a verba entrou e os itens seguiram para o ERP.',
      g.id_obra, null, false, 'sma-ok:' || g.id_pedido::text || ':' || g.familia);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.sma_liberar_pendentes() from public, anon, authenticated;

-- ---------------------------------------------------------------- Kaltinho: cartão Confirmar do tipo 'sma'
-- dados da ação: {id_obra, itens: [{familia, cod_mater, quantidade}], data_necessidade, urgente, observacao}
alter table public.assistente_acoes drop constraint if exists assistente_acoes_tipo_check;
alter table public.assistente_acoes add constraint assistente_acoes_tipo_check
  check (tipo = any (array['tarefa', 'diario', 'previsao', 'pedido_compra', 'sma']));

-- Acrescenta o tipo na função de produção; cada trecho tem de aparecer exatamente 1 vez, senão para com erro.
do $p58$
declare v_def text := pg_get_functiondef('public.assistente_confirmar_acao(uuid)'::regprocedure);
        v_a text; v_b text; i int;
        v_trocas text[] := array[
          -- a permissão da SMA é a da própria sma_incluir (admin, coordenador, engenheiro e assistente da obra)
          array[$a$if a.tipo <> 'pedido_compra' and not ($a$, $b$if a.tipo not in ('pedido_compra', 'sma') and not ($b$],
          array[$a$v_novo := public.pc_importar(a.dados->>'nome_arquivo', a.dados->>'conteudo')::text;$a$,
                $b$v_novo := public.pc_importar(a.dados->>'nome_arquivo', a.dados->>'conteudo')::text;
    elsif a.tipo = 'sma' then
      perform set_config('kalter.origem_sma', 'kaltinho', true);
      v_novo := public.sma_incluir(v_obra, a.dados->'itens', (a.dados->>'data_necessidade')::date,
                                   coalesce((a.dados->>'urgente')::boolean, false), a.dados->>'observacao') ->> 'id';$b$]];
begin
  if position($a$a.tipo = 'sma'$a$ in v_def) > 0 then return; end if; -- já aplicado
  for i in 1 .. array_length(v_trocas, 1) loop
    v_a := v_trocas[i][1]; v_b := v_trocas[i][2];
    if (length(v_def) - length(replace(v_def, v_a, ''))) / length(v_a) <> 1 then
      raise exception 'p58: trecho % não encontrado (ou repetido) em assistente_confirmar_acao.', i;
    end if;
    v_def := replace(v_def, v_a, v_b);
  end loop;
  execute v_def;
end $p58$;
