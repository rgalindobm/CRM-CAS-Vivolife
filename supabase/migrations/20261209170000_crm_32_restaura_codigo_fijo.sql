-- CRM CAS · 32 · Restaura la regla de crm_29: cualquier usuario activo del CRM (que no sea un canal) puede
-- tener código fijo. crm_31 la había reemplazado por error. crm_29 ya cubre las cuentas de capacitación.
create or replace function crm_privado.validar_codigo_fijo() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_ok boolean;
begin
  if new.encrypted_password is not distinct from old.encrypted_password then
    return new;
  end if;
  -- Quitar el código siempre se permite.
  if coalesce(new.encrypted_password, '') = '' then
    return new;
  end if;
  select true into v_ok from public.crm_usuarios u
  where u.auth_user_id = new.id and u.activo and not u.archivado and not u.es_sistema;
  if v_ok is not true then
    raise exception 'Solo un usuario activo del CRM puede tener código fijo' using errcode = '42501';
  end if;
  insert into public.crm_auditoria (usuario_id, usuario_email, accion, entidad, entidad_id, detalle)
  select u.id, u.email, 'codigo_fijo', 'crm_usuarios', u.id::text, jsonb_build_object('para', u.email, 'rol', u.rol)
  from public.crm_usuarios u where u.auth_user_id = new.id;
  return new;
end $$;
