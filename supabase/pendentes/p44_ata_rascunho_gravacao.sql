-- p44 - ATA A PARTIR DA GRAVAÇÃO (07/12/2026): a tarefa local da reunião de segunda (Whisper + resumo por obra)
-- grava um RASCUNHO da ata na sessão do dia. O Carlos revisa no app e gera a ata como hoje.
-- Decisões do Carlos (07/12): transcrição com Whisper na máquina dele; nas obras que ele já digitou o robô
-- compara e deixa as sugestões dele também; aviso de rascunho pronto por e-mail e no sino.
--
-- Regras:
-- * O robô nunca apaga nem altera o que foi digitado. Obra nova na sessão = reunião com rascunho_gravacao = true
--   e só o resumo preenchido. Ocorrências e tarefas ficam em sugestao_gravacao (ocorrência gravada avisa a equipe
--   da obra e tarefa gravada manda e-mail ao responsável: isso só acontece quando o Carlos salva).
-- * Obra já digitada: só ganha sugestao_gravacao (o que a gravação tem e a ata não tem; quem compara é a tarefa).
-- * Salvar a obra pelo app (salvar_ata) tira o rascunho e apaga as sugestões: o Carlos já revisou.
-- * Uma vez por sessão (reunioes_sessoes.ata_gravacao_em). Sessão fechada fica de fora.
-- * A função do robô não é chamável pelo app (revoke de public, anon, authenticated).
-- * E-mail atrás da chave ata_gravacao_email_ligado(). Exemplo (reunião de 07/12) aprovado pelo Carlos em 07/12/2026:
--   aplicado já ligado.

alter table public.reunioes add column if not exists rascunho_gravacao boolean not null default false;
alter table public.reunioes add column if not exists sugestao_gravacao jsonb;
alter table public.reunioes add column if not exists sugestao_gravacao_em timestamptz;
alter table public.reunioes_sessoes add column if not exists ata_gravacao_em timestamptz;

create or replace function public.ata_gravacao_email_ligado() returns boolean language sql immutable as $$ select true $$;

-- versão da ata: sugestão nova do robô enquanto a obra está aberta na tela conta como alteração
-- (senão o salvar apagaria a sugestão sem o Carlos ver)
create or replace function public.versao_ata(p_id_reuniao uuid)
 returns text
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select md5(
    coalesce(r.resumo_geral, '') || '|' || coalesce(extract(epoch from r.data_reuniao)::text, '') || '|'
    || coalesce(r.id_obra::text, '') || '|'
    || coalesce((select string_agg(o.id::text || ':' || o.tipo::text || ':' || o.descricao, '|' order by o.id)
                   from public.ocorrencias o where o.id_reuniao = r.id), '') || '|'
    || coalesce((select string_agg(t.id::text, ',' order by t.id)
                   from public.tarefas t where t.id_reuniao_origem = r.id), '')
    || coalesce('|sug:' || extract(epoch from r.sugestao_gravacao_em)::text, ''))
  from public.reunioes r
  where r.id = p_id_reuniao;
$function$;

create or replace function public.ata_json(p_id_reuniao uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select jsonb_build_object(
    'id_reuniao', r.id,
    'id_obra', r.id_obra,
    'id_sessao', r.id_sessao,
    -- o formulario usa AAAA-MM-DD (o app grava a data como meia-noite UTC)
    'data_reuniao', to_char(r.data_reuniao at time zone 'UTC', 'YYYY-MM-DD'),
    'resumo_geral', coalesce(r.resumo_geral, ''),
    'ocorrencias', coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'tipo', o.tipo, 'descricao', o.descricao)
                       order by o.created_at, o.id)
        from public.ocorrencias o where o.id_reuniao = r.id), '[]'::jsonb),
    'tarefas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'titulo', t.titulo, 'descricao', t.descricao, 'data_vencimento', t.data_vencimento,
               'id_responsavel', t.id_responsavel, 'prioridade', t.prioridade,
               'nome_responsavel', coalesce(u.nome, 'Geral'))
             order by t.created_at, t.id)
        from public.tarefas t left join public.usuarios u on u.id = t.id_responsavel
       where t.id_reuniao_origem = r.id), '[]'::jsonb),
    'rascunho_gravacao', r.rascunho_gravacao,
    'sugestao_gravacao', r.sugestao_gravacao,
    'versao', public.versao_ata(r.id))
  from public.reunioes r
  where r.id = p_id_reuniao;
$function$;

-- salvar_ata: igual à anterior; no fim, a obra salva deixa de ser rascunho e perde as sugestões
create or replace function public.salvar_ata(p_ata jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_id uuid := nullif(p_ata->>'id_reuniao', '')::uuid;
  v_obra uuid := nullif(p_ata->>'id_obra', '')::uuid;
  v_sessao uuid := nullif(p_ata->>'id_sessao', '')::uuid;
  v_data timestamptz := nullif(p_ata->>'data_reuniao', '')::timestamptz;
  v_resumo text := p_ata->>'resumo_geral';
  v_ocorrencias jsonb := coalesce(p_ata->'ocorrencias', '[]'::jsonb);
  v_tarefas jsonb := coalesce(p_ata->'tarefas', '[]'::jsonb);
  v_usuario uuid := public.usuario_atual_id();
  v_obra_gravada uuid;
  v_ids_oc uuid[];
  v_ids_tar uuid[];
  v_novas uuid[];
  v_nao_religadas int;
begin
  if v_usuario is null then
    raise exception 'Sem permissão para gravar a ata.' using errcode = '42501';
  end if;
  if v_obra is null then
    raise exception 'Selecione uma obra.' using errcode = '22023';
  end if;
  if not coalesce(public.pode_gerenciar_obra(v_obra), false) then
    raise exception 'Sem permissão para gravar a ata desta obra.' using errcode = '42501';
  end if;
  if jsonb_typeof(v_ocorrencias) <> 'array' or jsonb_typeof(v_tarefas) <> 'array' then
    raise exception 'Dados da ata inválidos.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_ocorrencias) e
              where coalesce(btrim(e->>'descricao'), '') = '') then
    raise exception 'Há uma ocorrência sem descrição.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_tarefas) e
              where nullif(e->>'id', '') is null
                and (coalesce(btrim(e->>'titulo'), '') = '' or nullif(e->>'id_responsavel', '') is null)) then
    raise exception 'Há uma tarefa sem título ou sem responsável.' using errcode = '22023';
  end if;

  if v_id is null then
    -- obra nova na ata
    if v_sessao is null then
      insert into public.reunioes_sessoes (data_reuniao, id_criador)
      values (coalesce(v_data::date, current_date), v_usuario)
      returning id into v_sessao;
    else
      -- trava a sessao: duas gravacoes da mesma obra ao mesmo tempo nao viram duas reunioes
      perform 1 from public.reunioes_sessoes s where s.id = v_sessao for update;
      if not found then
        raise exception 'A reunião em andamento não existe mais. Atualize a página.' using errcode = 'P0002';
      end if;
      if exists (select 1 from public.reunioes r where r.id_sessao = v_sessao and r.id_obra = v_obra) then
        raise exception 'Esta obra já foi registrada nesta ata. Para alterar, reabra a obra pela etiqueta dela.'
          using errcode = '23505';
      end if;
    end if;
    insert into public.reunioes (id_obra, id_sessao, data_reuniao, resumo_geral, id_criador)
    values (v_obra, v_sessao, coalesce(v_data, now()), v_resumo, v_usuario)
    returning id into v_id;
  else
    -- edicao de ata ja gravada: trava a reuniao (quem chegar depois espera e cai na conferencia da versao)
    select r.id_obra, r.id_sessao into v_obra_gravada, v_sessao
      from public.reunioes r where r.id = v_id for update;
    if not found then
      raise exception 'Esta obra não está mais na ata (pode ter sido reaberta em outra tela). O que você digitou continua na tela.'
        using errcode = 'P0002';
    end if;
    if not coalesce(public.pode_gerenciar_obra(v_obra_gravada), false) then
      raise exception 'Sem permissão para gravar a ata desta obra.' using errcode = '42501';
    end if;
    if v_obra_gravada is distinct from v_obra then
      raise exception 'Não é possível trocar a obra de uma ata já gravada.' using errcode = '22023';
    end if;
    if (p_ata->>'versao') is distinct from public.versao_ata(v_id) then
      raise exception 'Outra pessoa alterou esta obra na ata depois que você a abriu. Reabra a obra para ver a versão atual (o que você digitou continua na tela).'
        using errcode = '40001';
    end if;
    update public.reunioes r
       set resumo_geral = v_resumo, data_reuniao = coalesce(v_data, r.data_reuniao)
     where r.id = v_id
       and (r.resumo_geral is distinct from v_resumo or r.data_reuniao is distinct from coalesce(v_data, r.data_reuniao));
  end if;

  -- ocorrencias: as que continuam ficam (com status e resolucao), as tiradas saem, as novas entram
  v_ids_oc := array(select (e->>'id')::uuid from jsonb_array_elements(v_ocorrencias) e
                     where nullif(e->>'id', '') is not null);
  delete from public.ocorrencias o where o.id_reuniao = v_id and not (o.id = any(v_ids_oc));
  update public.ocorrencias o
     set tipo = (e->>'tipo')::public.tipo_ocorrencia, descricao = e->>'descricao'
    from jsonb_array_elements(v_ocorrencias) e
   where nullif(e->>'id', '') is not null and o.id = (e->>'id')::uuid and o.id_reuniao = v_id
     and (o.tipo::text is distinct from e->>'tipo' or o.descricao is distinct from e->>'descricao');
  -- created_at pelo relogio (e nao o horario da transacao): guarda a ordem em que foram digitadas
  insert into public.ocorrencias (id_reuniao, id_obra, tipo, descricao, created_at)
  select v_id, v_obra, (x.e->>'tipo')::public.tipo_ocorrencia, x.e->>'descricao', clock_timestamp()
    from jsonb_array_elements(v_ocorrencias) with ordinality as x(e, n)
   where nullif(x.e->>'id', '') is null
      or not exists (select 1 from public.ocorrencias o where o.id = (x.e->>'id')::uuid and o.id_reuniao = v_id)
   order by x.n;

  -- tarefas: nunca sao excluidas aqui (decisao 06/11). Tirada da ata = continua ativa, so desligada
  -- (origem guardada em id_reuniao_reaberta); as que voltam sao religadas; as novas sao criadas.
  v_ids_tar := array(select (e->>'id')::uuid from jsonb_array_elements(v_tarefas) e
                      where nullif(e->>'id', '') is not null);
  update public.tarefas t
     set id_reuniao_origem = null, id_reuniao_reaberta = v_id
   where t.id_reuniao_origem = v_id and not (t.id = any(v_ids_tar));
  -- desligadas antes (ata reaberta pelo app antigo, ou tirada e recolocada): voltam para esta reuniao
  update public.tarefas t
     set id_reuniao_origem = v_id, id_reuniao_reaberta = null
   where t.id = any(v_ids_tar) and t.id_obra = v_obra
     and t.id_reuniao_origem is null and t.id_reuniao_reaberta is not null;
  select count(*) into v_nao_religadas
    from unnest(v_ids_tar) i
   where not exists (select 1 from public.tarefas t where t.id = i and t.id_reuniao_origem = v_id);

  with novas as (
    insert into public.tarefas (id_obra, id_reuniao_origem, titulo, descricao, data_vencimento, id_responsavel,
                                prioridade, origem, status, created_at)
    select v_obra, v_id, x.e->>'titulo', nullif(x.e->>'descricao', ''),
           nullif(x.e->>'data_vencimento', '')::timestamptz, (x.e->>'id_responsavel')::uuid,
           coalesce(nullif(x.e->>'prioridade', ''), 'normal'), 'reuniao', 'pendente', clock_timestamp()
      from jsonb_array_elements(v_tarefas) with ordinality as x(e, n)
     where nullif(x.e->>'id', '') is null
     order by x.n
    returning id
  )
  select coalesce(array_agg(id), '{}'::uuid[]) into v_novas from novas;

  -- p44: obra salva = revisada
  update public.reunioes r
     set rascunho_gravacao = false, sugestao_gravacao = null, sugestao_gravacao_em = null
   where r.id = v_id and (r.rascunho_gravacao or r.sugestao_gravacao is not null);

  return public.ata_json(v_id)
    || jsonb_build_object('tarefas_novas', to_jsonb(v_novas), 'tarefas_nao_religadas', v_nao_religadas);
end;
$function$;

-- Sugestão normalizada: tipos e prioridades fora da lista viram 'outros' / 'normal'; responsável que não é
-- usuário ativo vira null (o Carlos escolhe); prazo inválido vira null. Itens sem texto saem.
create or replace function public.ata_gravacao_normalizar(p jsonb)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select jsonb_build_object(
    'resumo', nullif(btrim(coalesce(p->>'resumo', '')), ''),
    'ocorrencias', coalesce((
      select jsonb_agg(jsonb_build_object(
               'tipo', case when e->>'tipo' in ('avanco','atraso','financeiro','fornecedor','acidente','outros')
                            then e->>'tipo' else 'outros' end,
               'descricao', btrim(e->>'descricao')) order by n)
        from jsonb_array_elements(case when jsonb_typeof(p->'ocorrencias') = 'array' then p->'ocorrencias' else '[]' end)
             with ordinality x(e, n)
       where coalesce(btrim(e->>'descricao'), '') <> ''), '[]'::jsonb),
    'tarefas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'titulo', btrim(e->>'titulo'),
               'descricao', nullif(btrim(coalesce(e->>'descricao', '')), ''),
               'id_responsavel', (select u.id from public.usuarios u
                                   where u.ativo and u.id::text = nullif(e->>'id_responsavel', '')),
               'data_vencimento', case when coalesce(e->>'data_vencimento', '') ~ '^\d{4}-\d{2}-\d{2}$'
                                       then e->>'data_vencimento' end,
               'prioridade', case when e->>'prioridade' in ('baixa','normal','alta','critica')
                                  then e->>'prioridade' else 'normal' end) order by n)
        from jsonb_array_elements(case when jsonb_typeof(p->'tarefas') = 'array' then p->'tarefas' else '[]' end)
             with ordinality x(e, n)
       where coalesce(btrim(e->>'titulo'), '') <> ''), '[]'::jsonb));
$function$;

-- Chamada pela tarefa local (robô) com a chave de serviço.
-- p_obras: [{ "codigo": "1497", "resumo": "...", "ocorrencias": [{tipo, descricao}],
--             "tarefas": [{titulo, descricao, id_responsavel, data_vencimento 'AAAA-MM-DD', prioridade}] }]
-- Para obra já digitada, mande só o que falta na ata (o resumo vira complemento sugerido).
-- p_destino: quem revisa (Carlos): vira criador da sessão/reuniões e recebe o sino e o e-mail.
create or replace function public.gravar_rascunho_ata_gravacao(p_data date, p_obras jsonb, p_destino uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_sessao public.reunioes_sessoes;
  v_item jsonb;
  v_sug jsonb;
  v_obra public.obras;
  v_reuniao public.reunioes;
  v_criadas text[] := '{}';
  v_sugeridas text[] := '{}';
  v_ignoradas jsonb := '[]'::jsonb;
  v_email text;
  v_data_br text := to_char(p_data, 'DD/MM/YYYY');
  v_url text := 'https://gestaoobraskalter.vercel.app/reunioes/nova';
  v_titulo text;
  v_detalhe text;
  v_html text;
  v_lista text := '';
  v_cod text;
begin
  if p_data is null or p_destino is null or jsonb_typeof(p_obras) is distinct from 'array' then
    raise exception 'Parâmetros inválidos.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.usuarios u where u.id = p_destino and u.ativo) then
    raise exception 'Destinatário inválido.' using errcode = '22023';
  end if;

  -- sessão do dia: a mais recente; se não houver, cria em andamento
  select * into v_sessao from public.reunioes_sessoes s
   where s.data_reuniao = p_data order by s.created_at desc limit 1 for update;
  if v_sessao.id is null then
    insert into public.reunioes_sessoes (data_reuniao, id_criador) values (p_data, p_destino)
    returning * into v_sessao;
  elsif v_sessao.status <> 'em_andamento' then
    return jsonb_build_object('ok', false, 'motivo', 'sessao_fechada', 'id_sessao', v_sessao.id);
  elsif v_sessao.ata_gravacao_em is not null then
    return jsonb_build_object('ok', false, 'motivo', 'ja_processada', 'id_sessao', v_sessao.id);
  end if;

  for v_item in select e from jsonb_array_elements(p_obras) e loop
    v_cod := btrim(coalesce(v_item->>'codigo', ''));
    select * into v_obra from public.obras o where o.codigo_externo = v_cod;
    if v_obra.id is null then
      v_ignoradas := v_ignoradas || jsonb_build_object('codigo', v_cod, 'motivo', 'obra não encontrada');
      continue;
    end if;
    v_sug := public.ata_gravacao_normalizar(v_item);
    if v_sug->>'resumo' is null and v_sug->'ocorrencias' = '[]' and v_sug->'tarefas' = '[]' then
      v_ignoradas := v_ignoradas || jsonb_build_object('codigo', v_cod, 'motivo', 'sem conteúdo');
      continue;
    end if;

    select * into v_reuniao from public.reunioes r
     where r.id_sessao = v_sessao.id and r.id_obra = v_obra.id for update;
    if v_reuniao.id is null then
      insert into public.reunioes (id_obra, id_sessao, data_reuniao, resumo_geral, id_criador,
                                   rascunho_gravacao, sugestao_gravacao, sugestao_gravacao_em)
      values (v_obra.id, v_sessao.id, (p_data::timestamp at time zone 'UTC'), v_sug->>'resumo', p_destino,
              true, (v_sug - 'resumo'), clock_timestamp());
      v_criadas := v_criadas || v_cod;
    elsif v_reuniao.sugestao_gravacao is null then
      update public.reunioes set sugestao_gravacao = v_sug, sugestao_gravacao_em = clock_timestamp()
       where id = v_reuniao.id;
      v_sugeridas := v_sugeridas || v_cod;
    else
      v_ignoradas := v_ignoradas || jsonb_build_object('codigo', v_cod, 'motivo', 'já tinha sugestão');
      continue;
    end if;
    v_lista := v_lista || '<li style="margin:0 0 4px 0;">' || html_esc(v_obra.codigo_externo || ' - ' || v_obra.nome)
      || case when v_reuniao.id is null then ' <span style="color:#64748b;">(rascunho novo)</span>'
              else ' <span style="color:#64748b;">(sugestões na obra que você digitou)</span>' end || '</li>';
  end loop;

  if cardinality(v_criadas) + cardinality(v_sugeridas) = 0 then
    return jsonb_build_object('ok', false, 'motivo', 'nada_gravado', 'id_sessao', v_sessao.id, 'ignoradas', v_ignoradas);
  end if;

  update public.reunioes_sessoes set ata_gravacao_em = now() where id = v_sessao.id;

  v_titulo := 'Rascunho da ata de ' || v_data_br || ' pronto';
  v_detalhe := cardinality(v_criadas) || ' obra(s) em rascunho'
    || case when cardinality(v_sugeridas) > 0 then ', sugestões em ' || cardinality(v_sugeridas) || ' obra(s) já digitada(s)' else '' end
    || '. Revise e gere a ata.';
  perform public.notificar_usuario(p_destino, 'ata_rascunho', v_titulo, v_detalhe, null, null, false,
                                   'ata_rasc:' || v_sessao.id);

  if public.ata_gravacao_email_ligado() then
    select u.email into v_email from public.usuarios u where u.id = p_destino;
    v_html := '<p style="margin:0 0 4px 0; font-size:20px; font-weight:bold; color:#2A6377;">Rascunho da ata pronto</p>'
      || '<p style="margin:0 0 18px 0;"><span style="display:inline-block; padding:4px 10px; border-radius:999px; font-size:12px; font-weight:bold; color:#92400e; background:#fef3c7;">REUNIÃO DE '
      || v_data_br || '</span></p>'
      || '<p style="margin:0 0 14px 0; font-size:15px; color:#1e293b;">A gravação da reunião foi transcrita e o rascunho da ata está no app, '
      || 'na sessão em andamento. Nada foi enviado a ninguém: as ocorrências e as tarefas sugeridas só passam a valer '
      || 'quando você salva cada obra.</p>'
      || '<ul style="margin:0 0 14px 18px; padding:0; font-size:14px; color:#1e293b;">' || v_lista || '</ul>'
      || '<p style="margin:0 0 4px 0; font-size:14px; color:#475569;">Revise obra por obra e depois gere a ata, como de costume.</p>'
      || '<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0 4px 0;"><tr><td style="border-radius:8px; background:#2A6377;">'
      || '<a href="' || v_url || '" target="_blank" style="display:inline-block; padding:12px 22px; font-family:''Segoe UI'',Arial,sans-serif; font-size:14px; font-weight:bold; color:#ffffff; text-decoration:none; border-radius:8px;">Revisar a ata</a>'
      || '</td></tr></table>';
    if v_email is not null then
      insert into public.fila_email (para, assunto, html, origem)
      values (array[v_email], 'Rascunho da ata de ' || v_data_br || ' para revisar', v_html, 'ata_rascunho');
    end if;
  end if;

  return jsonb_build_object('ok', true, 'id_sessao', v_sessao.id, 'criadas', to_jsonb(v_criadas),
                            'sugeridas', to_jsonb(v_sugeridas), 'ignoradas', v_ignoradas);
end;
$function$;

revoke all on function public.gravar_rascunho_ata_gravacao(date, jsonb, uuid) from public, anon, authenticated;
revoke all on function public.ata_gravacao_normalizar(jsonb) from public, anon, authenticated;

-- link do push: abre a ata em andamento
create or replace function public.url_da_notificacao(n public.notificacoes)
 returns text
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select case
    when n.tipo = 'faturamento' and n.chave ~ '^fat:[0-9a-f-]{36}'
      then '/faturamento/' || substring(n.chave from 5 for 36)
    when n.tipo = 'nf_terceiros' and n.chave ~ '^nft:[0-9a-f-]{36}'
      then '/nfs-terceiros/' || substring(n.chave from 5 for 36)
    when n.tipo = 'frete' and n.chave ~ '^frete:[0-9a-f-]{36}'
      then '/fretes/' || substring(n.chave from 7 for 36)
    when n.tipo = 'previsao_aprovacao' and n.chave ~ '^(prev|desf):[0-9a-f-]{36}'
      then '/previsoes/' || substring(n.chave from 6 for 36)
    when n.tipo = 'ata_rascunho'
      then '/reunioes/nova'
    when o.codigo_externo is not null and n.tipo in ('previsao_resultado', 'familia_alerta')
      then '/obras/' || o.codigo_externo || '/previsoes'
    when o.codigo_externo is not null and n.tipo = 'nf_nova'
      then '/obras/' || o.codigo_externo || '/faturamento'
    when o.codigo_externo is not null and n.tipo = 'recebimento_novo'
      then '/obras/' || o.codigo_externo || '/financeiro'
    when n.tipo in ('tarefa_atribuida', 'tarefa_comentario')
      then '/tarefas' || coalesce('?tarefa=' || n.id_tarefa::text, '')
    when o.codigo_externo is not null
      then '/obras/' || o.codigo_externo
    else '/?abrir=notificacoes'
  end
  from (select 1) x left join public.obras o on o.id = n.id_obra;
$function$;
