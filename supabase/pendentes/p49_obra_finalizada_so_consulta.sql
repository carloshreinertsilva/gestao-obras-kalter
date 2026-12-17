-- p49 (17/12/2026): APLICADA em 17/12/2026 (OK do Carlos), depois de ensaiada em transacao desfeita. Obra finalizada = so consulta tambem no banco.
-- Antes a trava existia so na tela (src/obraFinalizada.ts): as politicas e funcoes nao olham o status da obra.
-- Vale so para pedido do app (JWT authenticated), inclusive dentro de funcao security definer. O robo conecta direto,
-- sem JWT, e continua gravando parcelas, faturamento, rentabilidade etc. da obra finalizada.
-- Escrita feita por outro gatilho (pg_trigger_depth > 1) passa: e consequencia de algo ja aceito.
-- Cancelada fica de fora: segue como sempre foi.
-- Fora da trava, de proposito:
--   * filas ja abertas (SF, NF de terceiros, previsao, frete): fiscal, financeiro e logistica concluem o que estava na fila;
--     so entra nada novo nem reenvio de devolvida/rascunho;
--   * tarefas: so nao cria; concluir/cancelar a que ficou aberta continua possivel pela tela Tarefas;
--   * reunioes (ata pode ter varias obras) e a propria tabela obras (cadastro);
--   * arquivos no Storage: a linha do anexo e recusada, o arquivo em si nao.
-- Excecoes decididas pelo Carlos em 17/12/2026 (iguais as da tela): mudar a fase garantia ainda nao concluida e o
-- documento ainda nao concluido, e incluir arquivo de documento (anexar ja conclui o documento, e no envio de varios os
-- seguintes chegam com ele concluido; por isso o arquivo novo passa sempre).
-- Ensaio (17/12/2026): gestor recusado na 2059 e aceito na 2095; garantia, documento pendente e arquivo novo aceitos na
-- 2059; sem JWT (como o robo) aceito; fiscal devolve NF e SF de obra recem-finalizada, gestor cancela a devolvida mas nao
-- reenvia; finalizar_obra_pmis funciona.
-- Nao coberto: reenviar_solicitacao_previsao (simular de novo uma previsao com erro) e update e continua aceito.

create or replace function public.trava_obra_finalizada()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_obras uuid[];
begin
  if auth.role() is distinct from 'authenticated' or pg_trigger_depth() > 1 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  -- filas: no update so recusa o reenvio do que estava devolvido ou em rascunho (cancelar pode)
  if tg_argv[0] = 'fila' and tg_op = 'UPDATE' then
    if not (old.status in ('devolvida', 'rascunho') and new.status not in ('devolvida', 'rascunho', 'cancelada')) then
      return new;
    end if;
  end if;
  -- excecoes: garantia e documentos pendentes (ifs aninhados: old/new so tem os campos da propria tabela)
  if tg_table_name = 'cronograma_obra' and tg_op = 'UPDATE' then
    if old.fase = 'garantia' and new.fase = old.fase and new.id_obra = old.id_obra and old.status <> 'concluido' then return new; end if;
  elsif tg_table_name = 'documentos_projeto' and tg_op = 'UPDATE' then
    if new.id_obra = old.id_obra and old.status <> 'concluido' then return new; end if;
  elsif tg_table_name = 'documentos_projeto_arquivos' and tg_op = 'INSERT' then
    return new;
  end if;
  if tg_op <> 'INSERT' then v_obras := array_append(v_obras, old.id_obra); end if;
  if tg_op <> 'DELETE' then v_obras := array_append(v_obras, new.id_obra); end if;
  if exists (select 1 from public.obras where id = any(v_obras) and status = 'finalizada') then
    raise exception 'Obra finalizada: só consulta.' using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.trava_obra_finalizada() from public, anon, authenticated;

do $$
declare t text;
begin
  -- dados da obra: nada entra, muda ou sai
  foreach t in array array['diario_obra', 'ocorrencias', 'cronograma_obra', 'obra_avancos', 'documentos_projeto',
    'documentos_projeto_arquivos', 'obra_anexos', 'parcelas_cliente', 'faturamentos', 'obra_faturamento_familias',
    'obra_faturamento_grupos', 'obra_faturamento_previsoes', 'obra_faturamento_realizados', 'exportacao_processos']
  loop
    execute format('drop trigger if exists a_trava_obra_finalizada on public.%I', t);
    execute format('create trigger a_trava_obra_finalizada before insert or update or delete on public.%I
      for each row execute function public.trava_obra_finalizada(''dados'')', t);
  end loop;
  -- filas com devolucao: nada novo nem reenvio
  foreach t in array array['nfs_terceiros', 'solicitacoes_faturamento']
  loop
    execute format('drop trigger if exists a_trava_obra_finalizada on public.%I', t);
    execute format('create trigger a_trava_obra_finalizada before insert or update on public.%I
      for each row execute function public.trava_obra_finalizada(''fila'')', t);
  end loop;
  -- so nao entra nada novo
  foreach t in array array['solicitacoes_previsao', 'fretes', 'tarefas']
  loop
    execute format('drop trigger if exists a_trava_obra_finalizada on public.%I', t);
    execute format('create trigger a_trava_obra_finalizada before insert on public.%I
      for each row execute function public.trava_obra_finalizada(''nova'')', t);
  end loop;
end $$;

-- Desfazer: drop function public.trava_obra_finalizada() cascade;
