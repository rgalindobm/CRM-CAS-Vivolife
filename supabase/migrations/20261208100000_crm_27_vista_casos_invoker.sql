-- CRM CAS · 27 · crm_25 recreó la vista crm_v_casos sin `security_invoker`: la vista corría con los
-- permisos de su dueño y cualquier sesión iniciada (aunque no fuera usuario del CRM) leía todos los
-- casos sin pasar por RLS. Se restaura. Si una migración vuelve a crear la vista, debe llevar
-- `with (security_invoker = true)` (scripts/prueba-vistas.sql lo comprueba).
alter view public.crm_v_casos set (security_invoker = true);
revoke all on public.crm_v_casos from anon, public;
grant select on public.crm_v_casos to authenticated;
