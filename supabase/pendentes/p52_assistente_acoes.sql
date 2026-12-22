-- p52 - Assistente do ERP: solicitações pelo chat, com botão Confirmar. Pedido do Carlos em 22/12/2026.
-- O agente (servidor 192.168.1.252) só PROPÕE: grava uma linha em assistente_acoes com o que será feito. O balão
-- mostra o cartão e nada acontece até o próprio usuário clicar em Confirmar, que chama assistente_confirmar_acao
-- com o login dele. A gravação passa pelas mesmas tabelas, gatilhos e permissões das telas do app.
-- Tipos desta etapa: tarefa, diario, pedido_compra (o arquivo da cotação entra em pc_importar, como na tela de importação, e
-- o robô gera o pedido) e previsao (a previsão entra como "simulando" e segue para o robô e para a
-- aprovação, igual à tela; o chat não aprova nada).
-- APLICADA no Supabase em 22/12/2026 (OK do Carlos), depois do ensaio com desfazer. Aditivo: o app e o robô atuais não usam.
-- Ordem para publicar: 1) este SQL  2) app  3) agente no servidor (sem a tabela, o agente não oferece solicitações).
-- Desfazer: drop function public.assistente_confirmar_acao(uuid), public.assistente_cancelar_acao(uuid);
--           drop table public.assistente_acoes;

create table if not exists public.assistente_acoes (
    id              uuid primary key default gen_random_uuid(),
    conversa_id     uuid not null references public.assistente_conversas (id) on delete cascade,
    mensagem_id     bigint not null references public.assistente_mensagens (id) on delete cascade, -- resposta que propôs
    usuario_id      uuid not null references public.usuarios (id) on delete cascade,  -- quem pediu e quem confirma
    tipo            text not null check (tipo in ('tarefa', 'diario', 'previsao', 'pedido_compra')),
    titulo          text not null,                 -- título do cartão
    resumo          jsonb not null,                -- [{"rotulo": ..., "valor": ...}]: o que o usuário confere
    dados           jsonb not null,                -- o que será gravado
    status          text not null default 'aguardando'
                    check (status in ('aguardando', 'confirmada', 'cancelada', 'substituida', 'erro')),
    erro            text,
    registro_id     text,                          -- id criado na tabela de destino (auditoria)
    criada_em       timestamp with time zone not null default now(),
    expira_em       timestamp with time zone not null default now() + interval '1 hour',
    decidida_em     timestamp with time zone
);
create index if not exists assistente_acoes_conversa_idx on public.assistente_acoes (conversa_id, criada_em);
create index if not exists assistente_acoes_mensagem_idx on public.assistente_acoes (mensagem_id);
create index if not exists assistente_acoes_usuario_idx on public.assistente_acoes (usuario_id);
comment on table public.assistente_acoes is 'Assistente do ERP: o que foi proposto no chat e a decisão do usuário (quem pediu, quando confirmou, o que gravou).';

-- O usuário só lê as próprias; proposta: só o agente (conexão direta); decisão: só pelas funções abaixo.
alter table public.assistente_acoes enable row level security;
drop policy if exists assistente_acoes_select on public.assistente_acoes;
create policy assistente_acoes_select on public.assistente_acoes for select to authenticated
  using (usuario_id = (select public.usuario_atual_id()));
revoke all on public.assistente_acoes from anon, authenticated;
grant select on public.assistente_acoes to authenticated;

-- Confirma e grava. Security definer (para marcar a decisão), por isso repete aqui a permissão das políticas de
-- insert de tarefas, diario_obra e solicitacoes_previsao. Se elas mudarem, mudar aqui também
-- (robo-sync-erp/tests/test_assistente_acoes_banco.py confere).
create or replace function public.assistente_confirmar_acao(p_id uuid)
returns public.assistente_acoes
language plpgsql security definer set search_path to 'public'
as $$
declare
  a public.assistente_acoes;
  v_usuario uuid := public.usuario_atual_id();
  v_obra uuid;
  v_novo text;
begin
  if v_usuario is null or not coalesce(public.assistente_liberado(), false) then
    raise exception 'Seu usuário não está liberado para usar o assistente.';
  end if;
  -- trava a linha: dois cliques não gravam duas vezes
  select * into a from public.assistente_acoes where id = p_id and usuario_id = v_usuario for update;
  if not found then raise exception 'Solicitação não encontrada.'; end if;
  if a.status <> 'aguardando' then return a; end if;
  if a.expira_em < now() then
    raise exception 'Esta solicitação venceu (vale por 1 hora). Peça de novo ao assistente.';
  end if;

  v_obra := (a.dados->>'id_obra')::uuid;
  begin
    -- pedido de compra não tem uma obra só; a permissão é a de pc_importar (logística, coordenação e administração)
    if a.tipo <> 'pedido_compra' and not (coalesce(public.pode_gerenciar_obra(v_obra), false)
            or (a.tipo = 'previsao' and coalesce(public.eh_logistica(), false))) then
      raise exception 'Você não tem permissão para gravar nesta obra.';
    end if;

    if a.tipo = 'tarefa' then
      insert into public.tarefas (id_obra, titulo, descricao, id_responsavel, data_vencimento, prioridade, origem, status)
      values (v_obra, a.dados->>'titulo', a.dados->>'descricao', (a.dados->>'id_responsavel')::uuid,
              (a.dados->>'data_vencimento')::timestamptz, coalesce(a.dados->>'prioridade', 'normal'), 'avulsa', 'pendente')
      returning id::text into v_novo;
    elsif a.tipo = 'diario' then
      insert into public.diario_obra (id_obra, id_usuario, texto, data_registro)
      values (v_obra, v_usuario, a.dados->>'texto', (a.dados->>'data_registro')::date)
      returning id::text into v_novo;
    elsif a.tipo = 'previsao' then
      insert into public.solicitacoes_previsao (id_obra, tipo, familia_destino, valor, origens, justificativa)
      values (v_obra, a.dados->>'tipo', a.dados->>'familia_destino', (a.dados->>'valor')::numeric,
              coalesce(a.dados->'origens', '[]'::jsonb), a.dados->>'justificativa')
      returning id::text into v_novo;
    elsif a.tipo = 'pedido_compra' then
      v_novo := public.pc_importar(a.dados->>'nome_arquivo', a.dados->>'conteudo')::text;
    end if;
    update public.assistente_acoes set status = 'confirmada', registro_id = v_novo, decidida_em = now()
     where id = p_id returning * into a;
  exception when others then
    -- nada foi gravado no destino (o bloco inteiro é desfeito); o motivo fica no cartão e no registro
    update public.assistente_acoes set status = 'erro', erro = left(sqlerrm, 500), decidida_em = now()
     where id = p_id returning * into a;
  end;
  return a;
end;
$$;
revoke all on function public.assistente_confirmar_acao(uuid) from public, anon;
grant execute on function public.assistente_confirmar_acao(uuid) to authenticated;

create or replace function public.assistente_cancelar_acao(p_id uuid)
returns public.assistente_acoes
language plpgsql security definer set search_path to 'public'
as $$
declare a public.assistente_acoes;
begin
  update public.assistente_acoes set status = 'cancelada', decidida_em = now()
   where id = p_id and usuario_id = public.usuario_atual_id() and status = 'aguardando';
  select * into a from public.assistente_acoes where id = p_id and usuario_id = public.usuario_atual_id();
  if not found then raise exception 'Solicitação não encontrada.'; end if;
  return a;
end;
$$;
revoke all on function public.assistente_cancelar_acao(uuid) from public, anon;
grant execute on function public.assistente_cancelar_acao(uuid) to authenticated;
