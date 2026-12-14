-- CRM CAS · 31 · (Reemplazada por crm_32.) Permitía código fijo solo a administradores y a las cuentas
-- capacitacion.*. Pisó por error la regla de crm_29 (cualquier usuario activo); crm_32 la restaura.
create or replace function crm_privado.validar_codigo_fijo() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_rol text; v_email text;
begin
  if new.encrypted_password is not distinct from old.encrypted_password then
    return new;
  end if;
  -- Quitar el código siempre se permite.
  if coalesce(new.encrypted_password, '') = '' then
    return new;
  end if;
  select u.rol, u.email into v_rol, v_email from public.crm_usuarios u where u.auth_user_id = new.id and u.activo;
  if v_rol is distinct from 'admin' and coalesce(v_email, '') not like 'capacitacion.%@mibluemedical.com' then
    raise exception 'Solo los administradores pueden tener código fijo' using errcode = '42501';
  end if;
  insert into public.crm_auditoria (usuario_id, usuario_email, accion, entidad, entidad_id, detalle)
  select u.id, u.email, 'codigo_fijo', 'crm_usuarios', u.id::text, jsonb_build_object('para', u.email)
  from public.crm_usuarios u where u.auth_user_id = new.id;
  return new;
end $$;
