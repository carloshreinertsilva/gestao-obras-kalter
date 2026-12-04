-- p41 - Botao "Corrigir no ERP" no aviso do robo "NF com cabecalho sem pedido" (04/12/2026).
-- O admin pede; o robo (src/corrigir_nf_sem_pedido.py) confere de novo no ERP e preenche NFMESTR.nfm_nr_pedven.
create table public.nf_pedido_correcoes (
  id uuid primary key default gen_random_uuid(),
  nota integer not null,
  serie text not null,
  pedido integer not null,
  situacao text not null default 'pendente' check (situacao in ('pendente', 'gravado', 'erro')),
  erro text,
  tentativas integer not null default 0,
  id_solicitante uuid references public.usuarios(id),
  nome_solicitante text,
  login_erp text,
  created_at timestamptz not null default now(),
  gravado_em timestamptz
);
create unique index nf_pedido_correcoes_pendente on public.nf_pedido_correcoes (nota, serie) where situacao = 'pendente';

alter table public.nf_pedido_correcoes enable row level security;
revoke all on public.nf_pedido_correcoes from anon, authenticated;
grant select on public.nf_pedido_correcoes to authenticated;
create policy nf_pedido_correcoes_admin_le on public.nf_pedido_correcoes for select to authenticated using (public.eh_admin());
create trigger auditar_nf_pedido_correcoes after insert or update or delete on public.nf_pedido_correcoes
  for each row execute function public.auditar();

create function public.nf_pedido_corrigir_solicitar(p_nota integer, p_serie text, p_pedido integer)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_usuario record;
begin
  if not public.eh_admin() then raise exception 'Só administradores corrigem a NF no ERP.'; end if;
  -- so o que o robo apontou: a acao tem de estar nos avisos da ultima rodada
  if not exists (select 1 from public.sync_status s, jsonb_array_elements(coalesce(s.avisos, '[]'::jsonb)) a
                  where s.id = 'robo'
                    and a->'acao' = jsonb_build_object('tipo', 'nf_pedido', 'nota', p_nota, 'serie', p_serie, 'pedido', p_pedido)) then
    raise exception 'Esta pendência não está mais na lista do robô. Atualize a página.';
  end if;
  select * into v_usuario from public.usuarios where id = public.usuario_atual_id();
  insert into public.nf_pedido_correcoes (nota, serie, pedido, id_solicitante, nome_solicitante, login_erp)
  values (p_nota, p_serie, p_pedido, v_usuario.id, v_usuario.nome, nullif(trim(coalesce(v_usuario.login_erp, '')), ''))
  on conflict (nota, serie) where situacao = 'pendente' do nothing;
end $function$;
revoke all on function public.nf_pedido_corrigir_solicitar(integer, text, integer) from public, anon;
grant execute on function public.nf_pedido_corrigir_solicitar(integer, text, integer) to authenticated;
