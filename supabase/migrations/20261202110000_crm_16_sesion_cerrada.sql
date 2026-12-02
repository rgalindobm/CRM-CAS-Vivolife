-- CRM CAS · 16 · Una sesión cerrada o revocada pierde también los permisos de rol (D-35)
-- y el perfil lo avisa para que la app vuelva al inicio de sesión (A-N3).

create or replace function crm_privado.sesion_viva() returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.jwt() ->> 'session_id') is null
      or exists (select 1 from auth.sessions s
                 where s.id = ((select auth.jwt() ->> 'session_id'))::uuid)
$$;

-- El rol sale del mismo usuario que yo(): si la sesión ya no existe, no hay rol.
create or replace function crm_privado.mi_rol() returns text
language sql stable security definer set search_path = '' as $$
  select u.rol from public.crm_usuarios u
  where u.auth_user_id = (select auth.uid()) and u.activo and crm_privado.sesion_viva()
$$;

create or replace function crm_privado.yo() returns uuid
language sql stable security definer set search_path = '' as $$
  select u.id from public.crm_usuarios u
  where u.auth_user_id = (select auth.uid()) and u.activo and crm_privado.sesion_viva()
$$;

create or replace function public.crm_mi_perfil() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_email text; v public.crm_usuarios;
begin
  if v_uid is null then return null; end if;
  if not crm_privado.sesion_viva() then
    raise exception 'Sesión cerrada. Vuelva a entrar' using errcode = '28000';
  end if;
  select * into v from public.crm_usuarios where auth_user_id = v_uid;
  if not found then
    select lower(a.email) into v_email from auth.users a where a.id = v_uid;
    perform set_config('crm.omitir_auditoria', 'on', true);
    update public.crm_usuarios set auth_user_id = v_uid
    where email = v_email and auth_user_id is null
    returning * into v;
    perform set_config('crm.omitir_auditoria', 'off', true);
  end if;
  if v.id is null or not v.activo then return null; end if;
  return jsonb_build_object('id', v.id, 'email', v.email, 'nombre', v.nombre, 'rol', v.rol);
end $$;

revoke all on function crm_privado.sesion_viva() from public, anon;
grant execute on function crm_privado.sesion_viva() to authenticated;
