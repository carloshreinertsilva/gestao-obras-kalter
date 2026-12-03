-- p39 - Liga o e-mail dos avisos de frete (Carlos validou o e-mail de exemplo em 03/12/2026).
create or replace function public.frete_email_ligado()
 returns boolean
 language sql
 immutable
 set search_path to 'public'
as $function$ select true $function$;
