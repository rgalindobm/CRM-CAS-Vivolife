-- crm_29 · Código fijo también para ejecutivos y supervisores.
-- Hasta ahora solo un administrador podía tener código fijo (crm_08); los demás entraban con un código de un solo
-- uso que vence en una hora. Por decisión de la dirección, cualquier usuario ACTIVO del CRM (que no sea un canal)
-- puede tener código fijo. Se sigue borrando al desactivar al usuario, y cada cambio queda en el historial.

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

-- Al desactivar a alguien, su código fijo deja de servir. Cambiar de rol ya no lo borra.
create or replace function crm_privado.quitar_codigo_fijo() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.auth_user_id is not null and not new.activo then
    update auth.users set encrypted_password = '' where id = new.auth_user_id and coalesce(encrypted_password, '') <> '';
  end if;
  return new;
end $$;
