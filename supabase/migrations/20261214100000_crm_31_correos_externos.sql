-- crm_31 · El CRM admite correos de cualquier dominio, siempre que un administrador los registre.
-- Hasta ahora solo entraban correos @mibluemedical.com. Por decisión de la dirección se permite cualquier correo,
-- con una condición que mantiene fuera a los desconocidos: un correo que NO es @mibluemedical.com solo puede tener
-- cuenta de acceso si ya está registrado como usuario del CRM (lo agregó un administrador en Usuarios).
-- El registro por cuenta propia con un correo externo sigue rechazado.

alter table public.crm_usuarios drop constraint crm_usuarios_email_check;
alter table public.crm_usuarios add constraint crm_usuarios_email_check check (
  email = lower(email) and (
    (not es_sistema and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' and email !~ '@canal\.crm$')
    -- Un canal usa un correo que Auth nunca acepta: no puede iniciar sesión.
    or (es_sistema and rol = 'asesor' and email ~ '^canal-[a-z0-9]+@canal\.crm$')));

create or replace function crm_privado.validar_dominio_correo() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email is null then
    raise exception 'Falta el correo' using errcode = '42501';
  end if;
  if lower(new.email) ~ '^[^@[:space:]]+@mibluemedical\.com$' then
    return new;
  end if;
  -- Correo externo: solo si un administrador ya lo registró en el CRM.
  if exists (select 1 from public.crm_usuarios u
             where u.email = lower(new.email) and u.activo and not u.archivado and not u.es_sistema) then
    return new;
  end if;
  raise exception 'Este correo no está registrado en el CRM. Pida a un administrador que lo agregue.' using errcode = '42501';
end $$;
