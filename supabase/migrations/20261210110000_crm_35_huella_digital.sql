-- CRM CAS · 35 · Huella digital del historial.
-- 1. Cada registro guarda desde dónde se hizo: IP, dispositivo (navegador) y sesión.
-- 2. Cada registro lleva un sello (SHA-256) encadenado con el anterior: si alguien cambia o borra un registro
--    directamente en la base, la cadena se rompe y «Verificar integridad» lo detecta.
-- 3. El historial no se puede modificar ni borrar (ni siquiera desde la base, salvo desactivando el bloqueo).
-- 4. Se registran también los inicios de sesión y la atención de escalamientos.

alter table public.crm_auditoria
  add column if not exists ip text,
  add column if not exists dispositivo text,
  add column if not exists sesion_id uuid,
  add column if not exists orden bigint,
  add column if not exists hash_anterior text,
  add column if not exists hash text;

create index if not exists crm_auditoria_sesion_idx on public.crm_auditoria (sesion_id) where accion = 'inicio_sesion';
create unique index if not exists crm_auditoria_orden_idx on public.crm_auditoria (orden);

-- Texto que se sella: todos los datos del registro más el sello anterior.
create or replace function crm_privado.auditoria_texto(a public.crm_auditoria) returns text
language sql immutable set search_path = '' as $$
  select concat_ws('|', coalesce(a.hash_anterior, ''), a.orden::text, a.id::text,
    to_char(a.fecha at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
    coalesce(a.usuario_id::text, ''), coalesce(a.usuario_email, ''), a.accion, coalesce(a.entidad, ''),
    coalesce(a.entidad_id, ''), coalesce(a.detalle::text, ''), coalesce(a.ip, ''), coalesce(a.dispositivo, ''),
    coalesce(a.sesion_id::text, ''))
$$;

create or replace function crm_privado.auditoria_sello(a public.crm_auditoria) returns text
language sql immutable set search_path = '' as $$
  select encode(extensions.digest(crm_privado.auditoria_texto(a), 'sha256'), 'hex')
$$;

-- Sellos de los registros que ya existían (en orden de creación).
do $$
declare r public.crm_auditoria; v_ant text := ''; v_n bigint := 0;
begin
  for r in select * from public.crm_auditoria order by id loop
    v_n := v_n + 1;
    r.orden := v_n;
    r.hash_anterior := v_ant;
    r.hash := crm_privado.auditoria_sello(r);
    update public.crm_auditoria set orden = r.orden, hash_anterior = r.hash_anterior, hash = r.hash where id = r.id;
    v_ant := r.hash;
  end loop;
end $$;

-- Al insertar: datos de origen y sello encadenado. Un candado serializa la cadena.
create or replace function crm_privado.auditoria_sellar() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_h jsonb; v_ult public.crm_auditoria;
begin
  begin
    v_h := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then v_h := null;
  end;
  if v_h is not null then
    new.ip := left(nullif(btrim(split_part(coalesce(v_h ->> 'cf-connecting-ip', v_h ->> 'x-forwarded-for', v_h ->> 'x-real-ip', ''), ',', 1)), ''), 64);
    new.dispositivo := left(nullif(btrim(coalesce(v_h ->> 'user-agent', '')), ''), 300);
  end if;
  begin
    new.sesion_id := nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id', '')::uuid;
  exception when others then new.sesion_id := null;
  end;
  perform pg_advisory_xact_lock(hashtext('crm_auditoria_cadena'));
  select * into v_ult from public.crm_auditoria order by orden desc nulls last limit 1;
  new.orden := coalesce(v_ult.orden, 0) + 1;
  new.hash_anterior := coalesce(v_ult.hash, '');
  new.hash := crm_privado.auditoria_sello(new);
  return new;
end $$;

drop trigger if exists crm_auditoria_sellar on public.crm_auditoria;
create trigger crm_auditoria_sellar before insert on public.crm_auditoria
  for each row execute function crm_privado.auditoria_sellar();

-- El historial no se modifica ni se borra.
create or replace function crm_privado.auditoria_inmutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'El historial no se puede modificar ni borrar';
end $$;

drop trigger if exists crm_auditoria_inmutable on public.crm_auditoria;
create trigger crm_auditoria_inmutable before update or delete on public.crm_auditoria
  for each row execute function crm_privado.auditoria_inmutable();
drop trigger if exists crm_auditoria_sin_truncate on public.crm_auditoria;
create trigger crm_auditoria_sin_truncate before truncate on public.crm_auditoria
  for each statement execute function crm_privado.auditoria_inmutable();

-- Verificar integridad (solo administrador): recalcula toda la cadena.
create or replace function public.crm_verificar_historial() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r public.crm_auditoria; v_ant text := ''; v_n bigint := 0; v_esperado bigint := 0;
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede verificar el historial' using errcode = '42501';
  end if;
  for r in select * from public.crm_auditoria order by orden loop
    v_n := v_n + 1;
    v_esperado := v_esperado + 1;
    if r.orden is distinct from v_esperado then
      return jsonb_build_object('ok', false, 'registros', v_n - 1, 'problema', 'falta un registro', 'orden', v_esperado,
        'fecha', r.fecha);
    end if;
    if r.hash_anterior is distinct from v_ant or r.hash is distinct from crm_privado.auditoria_sello(r) then
      return jsonb_build_object('ok', false, 'registros', v_n - 1, 'problema', 'registro alterado', 'orden', r.orden,
        'fecha', r.fecha);
    end if;
    v_ant := r.hash;
  end loop;
  return jsonb_build_object('ok', true, 'registros', v_n, 'ultimo_sello', v_ant);
end $$;
revoke all on function public.crm_verificar_historial() from public, anon;
grant execute on function public.crm_verificar_historial() to authenticated;

-- Inicio de sesión: un registro por sesión, la primera vez que la persona abre el CRM.
create or replace function crm_privado.registrar_inicio_sesion() returns void
language plpgsql security definer set search_path = '' as $$
declare v_sesion uuid; v_yo uuid := crm_privado.yo();
begin
  if v_yo is null then return; end if;
  begin
    v_sesion := nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id', '')::uuid;
  exception when others then return;
  end;
  if v_sesion is null then return; end if;
  if exists (select 1 from public.crm_auditoria a where a.accion = 'inicio_sesion' and a.sesion_id = v_sesion) then return; end if;
  perform crm_privado.registrar_auditoria('inicio_sesion', 'crm_usuarios', v_yo::text, '{}'::jsonb);
end $$;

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
  perform crm_privado.registrar_inicio_sesion();
  return jsonb_build_object('id', v.id, 'email', v.email, 'nombre', v.nombre, 'rol', v.rol);
end $$;

-- Atender un escalamiento queda en el historial.
create or replace function public.crm_atender_escalamiento(p_id uuid, p_nota text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_yo uuid := crm_privado.yo(); e public.crm_escalamientos;
begin
  if v_yo is null then raise exception 'Sin acceso al CRM' using errcode = '42501'; end if;
  select * into e from public.crm_escalamientos where id = p_id for update;
  if not found
     or not (crm_privado.puede_gestionar(e.campana_id)
             or (e.campana_destino_id is not null and crm_privado.puede_gestionar(e.campana_destino_id))
             or crm_privado.caso_es_mio(e.caso_id)
             or (e.caso_destino_id is not null and crm_privado.caso_es_mio(e.caso_destino_id))) then
    raise exception 'Escalamiento no encontrado' using errcode = '42501';
  end if;
  if crm_privado.parece_tarjeta(p_nota) then raise exception 'No escriba números de tarjeta en el CRM'; end if;
  update public.crm_escalamientos set estado = 'atendido', atendido_por = v_yo, atendido_en = now(),
    nota_atencion = nullif(btrim(coalesce(p_nota, '')), '')
  where id = p_id and estado = 'pendiente';
  if found then
    perform crm_privado.registrar_auditoria('atender_escalamiento', 'crm_campanas', e.campana_id::text,
      jsonb_build_object('escalamiento_id', p_id, 'caso_id', e.caso_id, 'contacto_id', e.contacto_id,
        'motivo', e.motivo, 'nota', nullif(btrim(coalesce(p_nota, '')), '')));
  end if;
end $$;
