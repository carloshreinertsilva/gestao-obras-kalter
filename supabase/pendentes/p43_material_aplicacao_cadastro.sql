-- p43 - aprovacao do cadastro de materiais tambem altera a Aplicacao (04/12/2026).
-- Parametro novo com default: a tela antiga continua funcionando. Aplicar ANTES de publicar o app.
drop function if exists public.mat_aprovar_cadastro(uuid, text, integer, text, text, text);

CREATE OR REPLACE FUNCTION public.mat_aprovar_cadastro(p_id uuid, p_descricao text, p_classe_tipo integer, p_unidade text, p_obs text DEFAULT NULL::text, p_origem text DEFAULT NULL::text, p_aplicacao text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_s public.solicitacoes_material; v_desc text := upper(regexp_replace(trim(coalesce(p_descricao, '')), '\s+', ' ', 'g'));
  v_aplic text;
begin
  if not public.mat_eh_cadastro() then raise exception 'Só o responsável pelo cadastro aprova esta etapa.'; end if;
  perform public.mat_validar_basico(v_desc, p_classe_tipo, p_unidade);
  select * into v_s from public.solicitacoes_material where id = p_id for update;
  if v_s.id is null then raise exception 'Solicitação não encontrada.'; end if;
  if v_s.status <> 'cadastro' then raise exception 'A solicitação não está com o cadastro.'; end if;
  if coalesce(p_origem, v_s.origem) is null or coalesce(p_origem, v_s.origem) not in ('comprado', 'produzido', 'servico') then
    raise exception 'Marque se o item é comprado, produzido ou serviço.';
  end if;
  if exists (select 1 from public.materiais_erp where ativo and busca = public.mat_normalizar(v_desc)) then
    raise exception 'Já existe no ERP um item ativo com essa mesma descrição. Use Recusar e aponte o código existente.';
  end if;
  -- nulo = nao mexe (tela antiga); vazio = apaga
  v_aplic := case when p_aplicacao is null then v_s.aplicacao else nullif(trim(p_aplicacao), '') end;
  update public.solicitacoes_material set status = 'fiscal', descricao = v_desc, classe_tipo = p_classe_tipo, unidade = upper(trim(p_unidade)),
         origem = coalesce(p_origem, v_s.origem), aplicacao = v_aplic, obs_cadastro = nullif(trim(coalesce(p_obs, '')), ''), nome_cadastro = public.mat_nome_atual(),
         cadastro_em = now(), motivo = null, nome_motivo = null, updated_at = now()
   where id = p_id;
  perform public.mat_evento(p_id, 'aprovada_cadastro',
    nullif(concat_ws(' · ',
      case when v_desc <> v_s.descricao then 'Descrição: ' || v_s.descricao || ' → ' || v_desc end,
      case when p_origem is distinct from v_s.origem and p_origem is not null then 'Origem: ' || coalesce(v_s.origem, '-') || ' → ' || p_origem end,
      case when v_aplic is distinct from v_s.aplicacao then 'Aplicação: ' || coalesce(v_s.aplicacao, '-') || ' → ' || coalesce(v_aplic, '-') end), ''));
end $function$;

revoke all on function public.mat_aprovar_cadastro(uuid, text, integer, text, text, text, text) from public, anon;
grant execute on function public.mat_aprovar_cadastro(uuid, text, integer, text, text, text, text) to authenticated, service_role;
