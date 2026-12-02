-- CRM CAS · 14 · Para la función crm-generar-acceso: ¿hay una cuenta SIN confirmar con ese correo?
-- Solo la puede ejecutar la llave de servicio (la usa la función de Supabase), nadie más.
create or replace function public.crm_cuenta_sin_confirmar(p_email text) returns uuid
language sql stable security definer set search_path = '' as $$
  select u.id from auth.users u where lower(u.email) = lower(p_email) and u.email_confirmed_at is null limit 1
$$;
revoke all on function public.crm_cuenta_sin_confirmar(text) from public, anon, authenticated;
grant execute on function public.crm_cuenta_sin_confirmar(text) to service_role;
