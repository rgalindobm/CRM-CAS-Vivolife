-- crm_13: reemplaza el bloqueo de altas sin confirmar (crm_12) por una limpieza
-- de la clave al confirmar. GoTrue crea al usuario sin confirmar y luego lo
-- confirma, así que bloquear la alta rompía "Generar acceso". En cambio, si
-- alguien se pre-registró con una clave propia, la clave se borra en el momento
-- en que la cuenta se confirma: nadie conserva un acceso que no le dio el CRM.

drop trigger if exists crm_solo_altas_confirmadas on auth.users;
drop function if exists crm_privado.solo_altas_confirmadas();

create or replace function crm_privado.limpiar_clave_al_confirmar()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if old.email_confirmed_at is null and new.email_confirmed_at is not null
     and coalesce(new.encrypted_password, '') <> '' then
    new.encrypted_password := '';
  end if;
  return new;
end $function$;

drop trigger if exists crm_limpiar_clave_al_confirmar on auth.users;
create trigger crm_limpiar_clave_al_confirmar
  before update of email_confirmed_at on auth.users
  for each row execute function crm_privado.limpiar_clave_al_confirmar();
