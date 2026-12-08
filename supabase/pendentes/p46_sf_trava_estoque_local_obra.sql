-- p46 (08/12/2026): trava de estoque na conferencia da logistica (solicitacao de faturamento de produto).
-- A logistica so aprova se o local de estoque PROPRIO da obra no ERP tem saldo de cada material aprovado.
-- Decisoes do Carlos em 08/12/2026: so o local da obra (o local 1 nao conta); obra sem local proprio = barrada;
-- saldo do ERP puro (sem descontar SFs aprovadas e ainda sem NF).
-- Saldo espelhado pelo robo (src/sync_estoque_obras.py, a cada rodada); sync_status 'estoque_obras' = hora da
-- leitura do ERP. Leitura com mais de 30 min = recusa (robo parado nao libera aprovacao com saldo velho).
-- Publicar em 3 passos: (1) tabelas + sf_conferir_estoque (sem efeito sozinhas); (2) robo novo no servidor e conferir
-- sync_status 'estoque_obras' e obra_estoque preenchidos; (3) o bloco final (liga a trava na faturamento_logistica_aprovar)
-- e o app. Ligar a trava antes do robo barraria toda aprovacao ("saldo desatualizado").

create table if not exists public.obra_local_estoque (
  id_obra uuid primary key references public.obras(id) on delete cascade,
  cod_local integer not null,
  nome text,
  updated_at timestamptz not null default now()
);
create table if not exists public.obra_estoque (
  id_obra uuid not null references public.obras(id) on delete cascade,
  codigo_material text not null,
  saldo numeric not null,
  updated_at timestamptz not null default now(),
  primary key (id_obra, codigo_material)
);
alter table public.obra_local_estoque enable row level security;
alter table public.obra_estoque enable row level security;
revoke all on public.obra_local_estoque, public.obra_estoque from anon, authenticated;
grant select on public.obra_local_estoque, public.obra_estoque to authenticated;
drop policy if exists obra_local_estoque_select on public.obra_local_estoque;
create policy obra_local_estoque_select on public.obra_local_estoque for select to authenticated using ((select public.eh_usuario_ativo()));
drop policy if exists obra_estoque_select on public.obra_estoque;
create policy obra_estoque_select on public.obra_estoque for select to authenticated using ((select public.eh_usuario_ativo()));

-- Itens aprovados (quantidade_aprovada > 0) somados por material x saldo do local da obra. Levanta excecao com a
-- lista do que falta. Chamada pela faturamento_logistica_aprovar depois de gravar as quantidades aprovadas.
create or replace function public.sf_conferir_estoque(p_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_sol record; v_local record; v_leitura timestamptz; v_faltas text;
begin
  select s.*, o.codigo_externo into v_sol
    from public.solicitacoes_faturamento s join public.obras o on o.id = s.id_obra where s.id = p_id;
  if v_sol.id is null or v_sol.tipo <> 'produto' then return; end if;
  select * into v_local from public.obra_local_estoque where id_obra = v_sol.id_obra;
  if v_local.id_obra is null then
    raise exception 'A obra % não tem local de estoque próprio no ERP: o faturamento só sai do local da obra. Peça para criar o local no ERP (descrição começando por "% - ") e aguarde alguns minutos para o app ler o saldo.',
      v_sol.codigo_externo, v_sol.codigo_externo;
  end if;
  select terminou_em into v_leitura from public.sync_status where id = 'estoque_obras' and ok;
  if v_leitura is null or v_leitura < now() - interval '30 minutes' then
    raise exception 'O saldo de estoque do ERP está desatualizado (última leitura: %). Tente de novo em alguns minutos; se continuar, avise o administrador (robô parado).',
      coalesce(to_char(v_leitura at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI'), 'nunca');
  end if;
  select string_agg(format('%s: aprovado %s, saldo %s', a.codigo_material,
           replace(rtrim(to_char(a.qtd, 'FM999999990.9999'), '.'), '.', ','),
           replace(rtrim(to_char(coalesce(e.saldo, 0), 'FM999999990.9999'), '.'), '.', ',')),
         '; ' order by a.codigo_material)
    into v_faltas
    from (select codigo_material, sum(quantidade_aprovada) as qtd
            from public.solicitacoes_faturamento_itens
           where id_solicitacao = p_id and quantidade_aprovada > 0
           group by codigo_material) a
    left join public.obra_estoque e on e.id_obra = v_sol.id_obra and e.codigo_material = a.codigo_material
   where a.qtd > coalesce(e.saldo, 0) + 0.00005;
  if v_faltas is not null then
    raise exception 'Sem estoque no local % (%) para aprovar: %. Transfira o material para o local da obra no ERP ou reduza a quantidade aprovada.',
      v_local.cod_local, v_local.nome, v_faltas;
  end if;
end $$;
revoke all on function public.sf_conferir_estoque(uuid) from public, anon, authenticated;

-- faturamento_logistica_aprovar: confere o estoque logo depois de gravar as quantidades aprovadas (antes do frete).
-- A funcao inteira continua a de producao (p37 e seguintes); so entra a chamada abaixo. Troca de texto com conferencia:
-- se o trecho de referencia nao estiver exatamente 1 vez, nada muda e o SQL para com erro.
do $$
declare v_def text; v_ancora text := E'  v_total := public.sf_gravar_itens(p_id, v_sol.id_obra, v_sol.tipo, p_itens, true);\n';
begin
  v_def := pg_get_functiondef('public.faturamento_logistica_aprovar(uuid, jsonb, numeric, numeric, integer, text, integer, text, text, jsonb)'::regprocedure);
  if position('sf_conferir_estoque' in v_def) > 0 then return; end if; -- ja aplicado
  if (length(v_def) - length(replace(v_def, v_ancora, ''))) / length(v_ancora) <> 1 then
    raise exception 'p46: trecho de referência não encontrado (ou repetido) em faturamento_logistica_aprovar.';
  end if;
  execute replace(v_def, v_ancora, v_ancora || E'  if v_sol.tipo = ''produto'' then perform public.sf_conferir_estoque(p_id); end if;\n');
end $$;
