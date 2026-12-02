-- CRM CAS · 12 · Correcciones de la prueba de seguridad
-- 1. Un asesor solo ve su propio usuario; un supervisor no ve a los administradores (salvo los de sus equipos).
-- 2. Una carga no puede leer ni pisar contactos de campañas que el usuario no administra.
-- 3. Nadie puede autoregistrarse en el proyecto: solo se aceptan cuentas ya confirmadas (las crea el administrador).
-- 4. La vista de casos queda de solo lectura y rls_auto_enable deja de ser ejecutable por la API.

-- ---------------------------------------------------------------- 1. quién ve a quién
create or replace function crm_privado.usuario_visible(p_usuario uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select crm_privado.es_admin()
      or p_usuario = crm_privado.yo()
      or (crm_privado.mi_rol() = 'supervisor' and (
            exists (select 1 from public.crm_usuarios u where u.id = p_usuario and u.rol <> 'admin')
            or exists (select 1 from public.crm_campana_equipo e
                       where e.usuario_id = p_usuario and crm_privado.puede_gestionar(e.campana_id))
            or exists (select 1 from public.crm_campana_contactos cc
                       where cc.asesor_id = p_usuario and crm_privado.puede_gestionar(cc.campana_id))))
$$;

-- ---------------------------------------------------------------- 2. cargas
create or replace function public.crm_carga_lote(p_carga uuid, p_filas jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_carga public.crm_cargas;
  v_total int := 0; v_inval int := 0; v_dup int := 0; v_dup2 int := 0;
  v_nuevos int := 0; v_act int := 0; v_react int := 0;
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  select * into v_carga from public.crm_cargas where id = p_carga and estado = 'en_proceso' for update;
  if not found then raise exception 'Carga no encontrada o ya finalizada'; end if;
  if not crm_privado.puede_gestionar(v_carga.campana_id) then raise exception 'No tiene acceso a esta campaña' using errcode = '42501'; end if;
  if jsonb_typeof(p_filas) <> 'array' then raise exception 'Formato de filas no válido'; end if;
  if jsonb_array_length(p_filas) > 5000 then raise exception 'Máximo 5000 filas por lote'; end if;

  perform set_config('crm.omitir_auditoria', 'on', true);
  perform set_config('crm.interno', 'on', true);

  drop table if exists pg_temp.crm_lote;
  create temp table crm_lote on commit drop as
  select
    t.ord::int as n,
    nullif(btrim(coalesce(t.f ->> 'id_suscripcion', '')), '') as id_suscripcion,
    nullif(btrim(coalesce(t.f ->> 'nombre', '')), '') as nombre,
    crm_privado.normalizar_telefono(t.f ->> 'telefono') as telefono,
    crm_privado.normalizar_telefono(t.f ->> 'telefono2') as telefono2,
    nullif(lower(btrim(coalesce(t.f ->> 'correo', ''))), '') as correo,
    nullif(btrim(coalesce(t.f ->> 'plan', '')), '') as plan,
    case when (t.f ->> 'vencimiento') ~ '^\d{4}-\d{2}-\d{2}' then left(t.f ->> 'vencimiento', 10)::date end as vencimiento,
    case when (t.f ->> 'estado_tarjeta') in ('con_tarjeta', 'vencida', 'sin_tarjeta')
      then t.f ->> 'estado_tarjeta' end as estado_tarjeta,
    case when (t.f ->> 'monto_pendiente') ~ '^-?\d+(\.\d+)?$'
      then round((t.f ->> 'monto_pendiente')::numeric, 2) end as monto_pendiente,
    nullif(lower(btrim(coalesce(t.f ->> 'asesor_email', ''))), '') as asesor_email,
    crm_privado.limpiar_extra(t.f -> 'extra') as extra,
    null::uuid as contacto_id,
    false as es_nuevo
  from jsonb_array_elements(p_filas) with ordinality as t (f, ord);

  select count(*) into v_total from pg_temp.crm_lote;

  -- 1. Filas sin nombre o sin ID ni teléfono.
  delete from pg_temp.crm_lote l where l.nombre is null or (l.id_suscripcion is null and l.telefono is null);
  get diagnostics v_inval = row_count;

  -- 2. Duplicados dentro del lote (misma suscripción, o mismo teléfono si no hay ID).
  delete from pg_temp.crm_lote a using pg_temp.crm_lote b
  where a.n > b.n
    and coalesce('s:' || a.id_suscripcion, 't:' || a.telefono) = coalesce('s:' || b.id_suscripcion, 't:' || b.telefono);
  get diagnostics v_dup = row_count;

  -- 3. Buscar el contacto existente.
  update pg_temp.crm_lote l set contacto_id = k.id
  from public.crm_contactos k
  where l.id_suscripcion is not null and k.id_suscripcion = l.id_suscripcion;

  update pg_temp.crm_lote l set contacto_id = (
    select k.id from public.crm_contactos k
    where k.telefono = l.telefono
      and (l.id_suscripcion is null or k.id_suscripcion is null)
    order by k.creado_en limit 1)
  where l.contacto_id is null and l.telefono is not null;

  -- Un contacto que ya está en una campaña que el usuario no administra no se puede cargar ni modificar
  -- desde esta carga (si no, un supervisor podría leer o pisar contactos de otras campañas conociendo
  -- su ID o su teléfono). Solo un administrador puede cargarlos. La fila cuenta como inválida.
  delete from pg_temp.crm_lote l
  where l.contacto_id is not null and exists (
    select 1 from public.crm_campana_contactos x
    where x.contacto_id = l.contacto_id and not crm_privado.puede_gestionar(x.campana_id));
  get diagnostics v_dup2 = row_count;
  v_inval := v_inval + v_dup2;

  -- Si dos filas apuntan al mismo contacto, queda la primera.
  delete from pg_temp.crm_lote a using pg_temp.crm_lote b
  where a.n > b.n and a.contacto_id is not null and a.contacto_id = b.contacto_id;
  get diagnostics v_dup2 = row_count;
  v_dup := v_dup + v_dup2;

  -- 4. Contactos nuevos.
  update pg_temp.crm_lote l set contacto_id = gen_random_uuid(), es_nuevo = true where l.contacto_id is null;

  insert into public.crm_contactos (
    id, id_suscripcion, nombre, telefono, telefono2, correo, plan, vencimiento, estado_tarjeta,
    monto_pendiente, fuente)
  select l.contacto_id, l.id_suscripcion, l.nombre, l.telefono, l.telefono2, l.correo, l.plan,
    l.vencimiento, l.estado_tarjeta, l.monto_pendiente, v_carga.archivo
  from pg_temp.crm_lote l where l.es_nuevo;

  -- 5. Contactos existentes: se actualizan sin borrar datos con vacíos.
  update public.crm_contactos k set
    id_suscripcion = coalesce(k.id_suscripcion, l.id_suscripcion),
    nombre = l.nombre,
    telefono = coalesce(l.telefono, k.telefono),
    telefono2 = coalesce(l.telefono2, k.telefono2),
    correo = coalesce(l.correo, k.correo),
    plan = coalesce(l.plan, k.plan),
    vencimiento = coalesce(l.vencimiento, k.vencimiento),
    estado_tarjeta = coalesce(l.estado_tarjeta, k.estado_tarjeta),
    monto_pendiente = coalesce(l.monto_pendiente, k.monto_pendiente),
    fuente = v_carga.archivo
  from pg_temp.crm_lote l
  where k.id = l.contacto_id and not l.es_nuevo;

  -- 6. Casos ya vistos en esta misma carga (duplicado entre lotes).
  delete from pg_temp.crm_lote l using public.crm_campana_contactos cc
  where cc.campana_id = v_carga.campana_id and cc.contacto_id = l.contacto_id
    and cc.ultima_carga_id = p_carga;
  get diagnostics v_dup2 = row_count;
  v_dup := v_dup + v_dup2;

  -- 7. Casos resueltos que vuelven a aparecer como pendientes: se reabren.
  update public.crm_campana_contactos cc set
    estado = case when cc.intentos > 0 then 'en_gestion' else 'nuevo' end,
    resuelto_en = null, proximo_contacto_en = now()
  from pg_temp.crm_lote l
  where cc.campana_id = v_carga.campana_id and cc.contacto_id = l.contacto_id and cc.estado = 'resuelto';
  get diagnostics v_react = row_count;

  -- 8. Casos existentes: se actualizan montos y datos; el historial no se toca.
  update public.crm_campana_contactos cc set
    monto_pendiente = coalesce(l.monto_pendiente, cc.monto_pendiente),
    datos_extra = cc.datos_extra || l.extra,
    ultima_carga_id = p_carga,
    asesor_id = coalesce(cc.asesor_id, (
      select u.id from public.crm_usuarios u where u.email = l.asesor_email and u.activo))
  from pg_temp.crm_lote l
  where cc.campana_id = v_carga.campana_id and cc.contacto_id = l.contacto_id;
  get diagnostics v_act = row_count;

  -- 9. Casos nuevos en la campaña.
  insert into public.crm_campana_contactos (
    campana_id, contacto_id, asesor_id, estado, monto_pendiente, estado_tarjeta_inicial,
    datos_extra, ultima_carga_id)
  select v_carga.campana_id, l.contacto_id,
    (select u.id from public.crm_usuarios u where u.email = l.asesor_email and u.activo),
    case when k.no_contactar then 'no_contactar' else 'nuevo' end,
    l.monto_pendiente, coalesce(l.estado_tarjeta, k.estado_tarjeta), l.extra, p_carga
  from pg_temp.crm_lote l
  join public.crm_contactos k on k.id = l.contacto_id
  where not exists (
    select 1 from public.crm_campana_contactos cc
    where cc.campana_id = v_carga.campana_id and cc.contacto_id = l.contacto_id);
  get diagnostics v_nuevos = row_count;

  insert into public.crm_campana_equipo (campana_id, usuario_id)
  select distinct v_carga.campana_id, u.id
  from pg_temp.crm_lote l join public.crm_usuarios u on u.email = l.asesor_email and u.activo
  on conflict do nothing;

  update public.crm_cargas set
    total_filas = total_filas + v_total,
    nuevos = nuevos + v_nuevos,
    actualizados = actualizados + v_act,
    reactivados = reactivados + v_react,
    duplicados = duplicados + v_dup,
    invalidos = invalidos + v_inval
  where id = p_carga;

  perform set_config('crm.omitir_auditoria', 'off', true);
  perform set_config('crm.interno', 'off', true);

  return jsonb_build_object('filas', v_total, 'nuevos', v_nuevos, 'actualizados', v_act,
    'reactivados', v_react, 'duplicados', v_dup, 'invalidos', v_inval);
end $$;

revoke all on function public.crm_carga_lote(uuid, jsonb) from public, anon;
grant execute on function public.crm_carga_lote(uuid, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------- 3. sin autoregistro
-- La API pública de registro (y el enlace por correo para correos nuevos) crea cuentas SIN confirmar.
-- Las cuentas del CRM las crea la función crm-generar-acceso con el correo ya confirmado.
-- Así nadie puede reservar de antemano el correo de un usuario que todavía no ha ingresado.
create or replace function crm_privado.solo_altas_confirmadas() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email_confirmed_at is null then
    raise exception 'Las cuentas del CRM las crea el administrador' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists crm_solo_altas_confirmadas on auth.users;
create trigger crm_solo_altas_confirmadas
  before insert on auth.users
  for each row execute function crm_privado.solo_altas_confirmadas();
grant execute on function crm_privado.solo_altas_confirmadas() to supabase_auth_admin;

-- ---------------------------------------------------------------- 4. permisos de sobra
revoke all on public.crm_v_casos from authenticated, anon, public;
grant select on public.crm_v_casos to authenticated;

do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke all on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;

revoke all on all functions in schema crm_privado from public, anon;
grant execute on all functions in schema crm_privado to authenticated, service_role;
grant execute on function crm_privado.validar_dominio_correo(), crm_privado.enlazar_usuario_auth(),
  crm_privado.validar_codigo_fijo(), crm_privado.solo_altas_confirmadas() to supabase_auth_admin;
