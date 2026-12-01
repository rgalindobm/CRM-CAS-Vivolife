-- CRM CAS · 02 · Funciones auxiliares, dominio de correo y RLS

-- ---------------------------------------------------------------- quién soy
create or replace function crm_privado.yo() returns uuid
language sql stable security definer set search_path = '' as $$
  select u.id from public.crm_usuarios u
  where u.auth_user_id = (select auth.uid()) and u.activo
$$;

create or replace function crm_privado.mi_rol() returns text
language sql stable security definer set search_path = '' as $$
  select u.rol from public.crm_usuarios u
  where u.auth_user_id = (select auth.uid()) and u.activo
$$;

create or replace function crm_privado.es_gestor() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(crm_privado.mi_rol() in ('supervisor', 'admin'), false)
$$;

create or replace function crm_privado.es_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(crm_privado.mi_rol() = 'admin', false)
$$;

create or replace function crm_privado.contacto_es_mio(p_contacto uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.crm_campana_contactos cc
    where cc.contacto_id = p_contacto and cc.asesor_id = crm_privado.yo()
  )
$$;

-- ---------------------------------------------------------------- utilidades
create or replace function crm_privado.normalizar_telefono(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if length(d) = 11 and left(d, 3) = '502' then d := right(d, 8); end if;
  if length(d) < 7 or length(d) > 15 then return null; end if;
  return d;
end $$;

-- Detecta secuencias de 13 a 19 dígitos que pasan Luhn (posible número de tarjeta).
create or replace function crm_privado.parece_tarjeta(p text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  m text[]; d text; i int; n int; suma int; doble boolean;
begin
  if p is null then return false; end if;
  for m in select regexp_matches(p, '(?:\d[ -]?){13,19}', 'g') loop
    d := regexp_replace(m[1], '\D', '', 'g');
    if length(d) between 13 and 19 then
      suma := 0; doble := false;
      for i in reverse length(d)..1 loop
        n := substr(d, i, 1)::int;
        if doble then n := n * 2; if n > 9 then n := n - 9; end if; end if;
        suma := suma + n; doble := not doble;
      end loop;
      if suma % 10 = 0 then return true; end if;
    end if;
  end loop;
  return false;
end $$;

create or replace function crm_privado.limpiar_extra(p jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  from jsonb_each(coalesce(p, '{}'::jsonb)) e
  where jsonb_typeof(e.value) in ('string', 'number', 'boolean')
    and not crm_privado.parece_tarjeta(e.value #>> '{}')
    and e.key !~* '(tarjeta|card|pan|cvv|cvc)'
$$;

create or replace function crm_privado.registrar_auditoria(
  p_accion text, p_entidad text, p_entidad_id text, p_detalle jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := crm_privado.yo(); v_email text;
begin
  select u.email into v_email from public.crm_usuarios u where u.id = v_id;
  if v_email is null then
    v_email := coalesce(
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email',
      'sistema');
  end if;
  insert into public.crm_auditoria (usuario_id, usuario_email, accion, entidad, entidad_id, detalle)
  values (v_id, v_email, p_accion, p_entidad, p_entidad_id, p_detalle);
end $$;

-- ---------------------------------------------------------------- dominio de correo (todo el proyecto)
create or replace function crm_privado.validar_dominio_correo() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email is null or lower(new.email) !~ '^[^@[:space:]]+@mibluemedical\.com$' then
    raise exception 'Solo se permiten correos @mibluemedical.com' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists crm_validar_dominio on auth.users;
create trigger crm_validar_dominio
  before insert or update of email on auth.users
  for each row execute function crm_privado.validar_dominio_correo();

-- Enlaza la cuenta de acceso con el usuario del CRM (por correo).
create or replace function crm_privado.enlazar_usuario_auth() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('crm.omitir_auditoria', 'on', true);
  update public.crm_usuarios u set auth_user_id = new.id
  where u.email = lower(new.email) and u.auth_user_id is null;
  perform set_config('crm.omitir_auditoria', 'off', true);
  return new;
end $$;

drop trigger if exists crm_enlazar_usuario on auth.users;
create trigger crm_enlazar_usuario
  after insert or update of email on auth.users
  for each row execute function crm_privado.enlazar_usuario_auth();

create or replace function crm_privado.usuario_antes() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.email := lower(btrim(new.email));
  new.nombre := btrim(new.nombre);
  if new.auth_user_id is null then
    select a.id into new.auth_user_id from auth.users a where lower(a.email) = new.email limit 1;
  end if;
  return new;
end $$;

create trigger crm_usuario_antes
  before insert or update of email on public.crm_usuarios
  for each row execute function crm_privado.usuario_antes();

-- Siempre debe quedar al menos un administrador activo.
create or replace function crm_privado.proteger_ultimo_admin() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.rol = 'admin' and old.activo
     and (tg_op = 'DELETE' or new.rol <> 'admin' or not new.activo)
     and not exists (
       select 1 from public.crm_usuarios u
       where u.rol = 'admin' and u.activo and u.id <> old.id) then
    raise exception 'Debe quedar al menos un administrador activo';
  end if;
  return coalesce(new, old);
end $$;

create trigger crm_proteger_ultimo_admin
  before update or delete on public.crm_usuarios
  for each row execute function crm_privado.proteger_ultimo_admin();

-- ---------------------------------------------------------------- actualizado_en
create or replace function crm_privado.tocar_actualizado() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.actualizado_en := now();
  return new;
end $$;

create trigger crm_tocar before update on public.crm_usuarios
  for each row execute function crm_privado.tocar_actualizado();
create trigger crm_tocar before update on public.crm_resultados
  for each row execute function crm_privado.tocar_actualizado();
create trigger crm_tocar before update on public.crm_motivos
  for each row execute function crm_privado.tocar_actualizado();
create trigger crm_tocar before update on public.crm_campanas
  for each row execute function crm_privado.tocar_actualizado();
create trigger crm_tocar before update on public.crm_contactos
  for each row execute function crm_privado.tocar_actualizado();
create trigger crm_tocar before update on public.crm_campana_contactos
  for each row execute function crm_privado.tocar_actualizado();

-- ---------------------------------------------------------------- RLS
-- usuarios: cualquier miembro del CRM ve la lista; solo el admin la cambia.
create policy crm_usuarios_ver on public.crm_usuarios for select to authenticated
  using ((select crm_privado.yo()) is not null);
create policy crm_usuarios_crear on public.crm_usuarios for insert to authenticated
  with check ((select crm_privado.es_admin()));
create policy crm_usuarios_editar on public.crm_usuarios for update to authenticated
  using ((select crm_privado.es_admin())) with check ((select crm_privado.es_admin()));
create policy crm_usuarios_borrar on public.crm_usuarios for delete to authenticated
  using ((select crm_privado.es_admin()));

-- catálogos: todos leen, solo admin escribe.
create policy crm_resultados_ver on public.crm_resultados for select to authenticated
  using ((select crm_privado.yo()) is not null);
create policy crm_resultados_crear on public.crm_resultados for insert to authenticated
  with check ((select crm_privado.es_admin()));
create policy crm_resultados_editar on public.crm_resultados for update to authenticated
  using ((select crm_privado.es_admin())) with check ((select crm_privado.es_admin()));
create policy crm_resultados_borrar on public.crm_resultados for delete to authenticated
  using ((select crm_privado.es_admin()));

create policy crm_motivos_ver on public.crm_motivos for select to authenticated
  using ((select crm_privado.yo()) is not null);
create policy crm_motivos_crear on public.crm_motivos for insert to authenticated
  with check ((select crm_privado.es_admin()));
create policy crm_motivos_editar on public.crm_motivos for update to authenticated
  using ((select crm_privado.es_admin())) with check ((select crm_privado.es_admin()));
create policy crm_motivos_borrar on public.crm_motivos for delete to authenticated
  using ((select crm_privado.es_admin()));

-- campañas: todos leen; se escriben solo con crm_guardar_campana (admin).
create policy crm_campanas_ver on public.crm_campanas for select to authenticated
  using ((select crm_privado.yo()) is not null);
create policy crm_campana_equipo_ver on public.crm_campana_equipo for select to authenticated
  using ((select crm_privado.yo()) is not null);
create policy crm_campana_resultados_ver on public.crm_campana_resultados for select to authenticated
  using ((select crm_privado.yo()) is not null);

-- contactos: el asesor solo ve los que tiene asignados.
create policy crm_contactos_ver on public.crm_contactos for select to authenticated
  using ((select crm_privado.es_gestor()) or crm_privado.contacto_es_mio(id));
create policy crm_contactos_editar on public.crm_contactos for update to authenticated
  using ((select crm_privado.es_gestor()) or crm_privado.contacto_es_mio(id))
  with check ((select crm_privado.es_gestor()) or crm_privado.contacto_es_mio(id));

-- casos: el asesor solo ve los suyos; solo supervisor/admin los edita directamente.
create policy crm_casos_ver on public.crm_campana_contactos for select to authenticated
  using ((select crm_privado.es_gestor()) or asesor_id = (select crm_privado.yo()));
create policy crm_casos_editar on public.crm_campana_contactos for update to authenticated
  using ((select crm_privado.es_gestor())) with check ((select crm_privado.es_gestor()));

-- gestiones: se ven las de los contactos propios; se insertan (el trigger valida); nunca se editan.
create policy crm_gestiones_ver on public.crm_gestiones for select to authenticated
  using ((select crm_privado.es_gestor()) or crm_privado.contacto_es_mio(contacto_id));
create policy crm_gestiones_crear on public.crm_gestiones for insert to authenticated
  with check ((select crm_privado.yo()) is not null);

-- cupones: supervisor/admin ven todos; el asesor, los de sus contactos. Escritura solo por funciones.
create policy crm_cupones_ver on public.crm_cupones for select to authenticated
  using ((select crm_privado.es_gestor())
         or (contacto_id is not null and crm_privado.contacto_es_mio(contacto_id)));

-- refuerzos de WhatsApp
create policy crm_refuerzos_ver on public.crm_refuerzos_whatsapp for select to authenticated
  using ((select crm_privado.es_gestor()) or crm_privado.contacto_es_mio(contacto_id));
create policy crm_refuerzos_crear on public.crm_refuerzos_whatsapp for insert to authenticated
  with check ((select crm_privado.es_gestor()));
create policy crm_refuerzos_borrar on public.crm_refuerzos_whatsapp for delete to authenticated
  using ((select crm_privado.es_gestor()));

-- cargas e historial: solo supervisor/admin.
create policy crm_cargas_ver on public.crm_cargas for select to authenticated
  using ((select crm_privado.es_gestor()));
create policy crm_auditoria_ver on public.crm_auditoria for select to authenticated
  using ((select crm_privado.es_gestor()));

-- Las funciones privadas solo las usa el rol autenticado (vía RLS y funciones).
revoke all on all functions in schema crm_privado from public, anon;
grant execute on all functions in schema crm_privado to authenticated, service_role;
