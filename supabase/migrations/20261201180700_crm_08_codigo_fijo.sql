-- CRM CAS · 08 · Código fijo solo para administradores
-- Un administrador puede definir su propio código fijo (es la contraseña de Supabase Auth).
-- Cualquier otro usuario sigue entrando solo con accesos de un solo uso.
-- El servidor lo hace cumplir aquí: aunque alguien llame la API directamente, no podrá ponerse un código.

create or replace function crm_privado.validar_codigo_fijo() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_rol text;
begin
  if new.encrypted_password is not distinct from old.encrypted_password then
    return new;
  end if;
  -- Quitar el código siempre se permite.
  if coalesce(new.encrypted_password, '') = '' then
    return new;
  end if;
  select u.rol into v_rol from public.crm_usuarios u where u.auth_user_id = new.id and u.activo;
  if v_rol is distinct from 'admin' then
    raise exception 'Solo los administradores pueden tener código fijo' using errcode = '42501';
  end if;
  insert into public.crm_auditoria (usuario_id, usuario_email, accion, entidad, entidad_id, detalle)
  select u.id, u.email, 'codigo_fijo', 'crm_usuarios', u.id::text, jsonb_build_object('para', u.email)
  from public.crm_usuarios u where u.auth_user_id = new.id;
  return new;
end $$;

drop trigger if exists crm_validar_codigo_fijo on auth.users;
create trigger crm_validar_codigo_fijo
  before update of encrypted_password on auth.users
  for each row execute function crm_privado.validar_codigo_fijo();

-- Si un administrador deja de serlo o se desactiva, pierde su código fijo.
create or replace function crm_privado.quitar_codigo_fijo() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.auth_user_id is not null and (new.rol <> 'admin' or not new.activo) then
    update auth.users set encrypted_password = '' where id = new.auth_user_id and coalesce(encrypted_password, '') <> '';
  end if;
  return new;
end $$;

drop trigger if exists crm_quitar_codigo_fijo on public.crm_usuarios;
create trigger crm_quitar_codigo_fijo
  after update of rol, activo on public.crm_usuarios
  for each row execute function crm_privado.quitar_codigo_fijo();

revoke all on function crm_privado.validar_codigo_fijo(), crm_privado.quitar_codigo_fijo() from public, anon;
grant execute on function crm_privado.validar_codigo_fijo() to supabase_auth_admin, authenticated, service_role;
grant execute on function crm_privado.quitar_codigo_fijo() to authenticated, service_role;
