-- CRM CAS · 04 · Funciones que usa la app (RPC)

-- ---------------------------------------------------------------- vista de casos (respeta RLS)
create or replace view public.crm_v_casos with (security_invoker = true) as
select
  cc.id,
  cc.campana_id,
  c.nombre as campana,
  c.tipo as campana_tipo,
  c.estado as campana_estado,
  c.max_intentos,
  cc.contacto_id,
  k.id_suscripcion,
  k.nombre,
  k.telefono,
  k.telefono2,
  k.correo,
  k.plan,
  k.vencimiento,
  k.estado_tarjeta,
  k.no_contactar,
  cc.asesor_id,
  u.nombre as asesor,
  cc.estado,
  cc.intentos,
  cc.contactado,
  cc.ultima_gestion_en,
  cc.ultimo_resultado_id,
  r.nombre as ultimo_resultado,
  cc.proximo_contacto_en,
  cc.compromiso_monto,
  cc.compromiso_fecha,
  cc.monto_pendiente,
  cc.monto_recuperado,
  cc.datos_extra,
  cc.tomado_por,
  cc.tomado_hasta,
  cc.creado_en
from public.crm_campana_contactos cc
join public.crm_campanas c on c.id = cc.campana_id
join public.crm_contactos k on k.id = cc.contacto_id
left join public.crm_usuarios u on u.id = cc.asesor_id
left join public.crm_resultados r on r.id = cc.ultimo_resultado_id;

revoke all on public.crm_v_casos from anon, public;
grant select on public.crm_v_casos to authenticated;

-- ---------------------------------------------------------------- perfil
create or replace function public.crm_mi_perfil() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_email text; v public.crm_usuarios;
begin
  if v_uid is null then return null; end if;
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

-- ---------------------------------------------------------------- campañas (solo admin)
create or replace function public.crm_guardar_campana(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_yo uuid := crm_privado.yo();
  v_extra jsonb := coalesce(p -> 'campos_extra', '[]'::jsonb);
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede crear o editar campañas' using errcode = '42501';
  end if;
  if jsonb_typeof(v_extra) <> 'array' then v_extra := '[]'::jsonb; end if;

  if v_id is null then
    insert into public.crm_campanas (
      nombre, tipo, descripcion, fecha_inicio, fecha_fin, meta_diaria, meta_total, max_intentos,
      dias_entre_intentos, guion, estado, comparte_base, campos_extra, usa_cupones,
      usa_refuerzo_whatsapp, creado_por)
    values (
      btrim(p ->> 'nombre'), p ->> 'tipo', nullif(btrim(coalesce(p ->> 'descripcion', '')), ''),
      nullif(p ->> 'fecha_inicio', '')::date, nullif(p ->> 'fecha_fin', '')::date,
      nullif(p ->> 'meta_diaria', '')::int, nullif(p ->> 'meta_total', '')::int,
      coalesce(nullif(p ->> 'max_intentos', '')::int, 5),
      coalesce(nullif(p ->> 'dias_entre_intentos', '')::int, 1),
      nullif(p ->> 'guion', ''), coalesce(nullif(p ->> 'estado', ''), 'borrador'),
      nullif(btrim(coalesce(p ->> 'comparte_base', '')), ''), v_extra,
      coalesce((p ->> 'usa_cupones')::boolean, false),
      coalesce((p ->> 'usa_refuerzo_whatsapp')::boolean, false), v_yo)
    returning id into v_id;
  else
    update public.crm_campanas set
      nombre = btrim(p ->> 'nombre'),
      tipo = p ->> 'tipo',
      descripcion = nullif(btrim(coalesce(p ->> 'descripcion', '')), ''),
      fecha_inicio = nullif(p ->> 'fecha_inicio', '')::date,
      fecha_fin = nullif(p ->> 'fecha_fin', '')::date,
      meta_diaria = nullif(p ->> 'meta_diaria', '')::int,
      meta_total = nullif(p ->> 'meta_total', '')::int,
      max_intentos = coalesce(nullif(p ->> 'max_intentos', '')::int, 5),
      dias_entre_intentos = coalesce(nullif(p ->> 'dias_entre_intentos', '')::int, 1),
      guion = nullif(p ->> 'guion', ''),
      estado = coalesce(nullif(p ->> 'estado', ''), estado),
      comparte_base = nullif(btrim(coalesce(p ->> 'comparte_base', '')), ''),
      campos_extra = v_extra,
      usa_cupones = coalesce((p ->> 'usa_cupones')::boolean, false),
      usa_refuerzo_whatsapp = coalesce((p ->> 'usa_refuerzo_whatsapp')::boolean, false)
    where id = v_id;
    if not found then raise exception 'Campaña no encontrada'; end if;
  end if;

  if p ? 'equipo' then
    delete from public.crm_campana_equipo e
    where e.campana_id = v_id
      and e.usuario_id not in (select (x #>> '{}')::uuid from jsonb_array_elements(p -> 'equipo') x);
    insert into public.crm_campana_equipo (campana_id, usuario_id)
    select v_id, (x #>> '{}')::uuid from jsonb_array_elements(p -> 'equipo') x
    on conflict do nothing;
  end if;

  if p ? 'resultados' then
    delete from public.crm_campana_resultados cr
    where cr.campana_id = v_id
      and cr.resultado_id not in (select (x #>> '{}')::uuid from jsonb_array_elements(p -> 'resultados') x);
    insert into public.crm_campana_resultados (campana_id, resultado_id)
    select v_id, (x #>> '{}')::uuid from jsonb_array_elements(p -> 'resultados') x
    on conflict do nothing;
  elsif not exists (select 1 from public.crm_campana_resultados cr where cr.campana_id = v_id) then
    insert into public.crm_campana_resultados (campana_id, resultado_id)
    select v_id, r.id from public.crm_resultados r where r.activo;
  end if;

  perform crm_privado.registrar_auditoria('guardar_campana', 'crm_campanas', v_id::text,
    jsonb_build_object(
      'equipo', coalesce(p -> 'equipo', 'null'::jsonb),
      'resultados', coalesce(p -> 'resultados', 'null'::jsonb)));
  return v_id;
end $$;

-- ---------------------------------------------------------------- bloqueo y cola
create or replace function public.crm_tomar_contacto(p_caso uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_yo uuid := crm_privado.yo();
  v_gestor boolean := crm_privado.es_gestor();
  v_id uuid; v_nombre text; v_hasta timestamptz;
begin
  if v_yo is null then raise exception 'Sin acceso al CRM' using errcode = '42501'; end if;

  update public.crm_campana_contactos cc
  set tomado_por = v_yo, tomado_hasta = now() + interval '15 minutes'
  where cc.id = p_caso
    and (v_gestor or cc.asesor_id = v_yo)
    and (cc.tomado_por is null or cc.tomado_por = v_yo or cc.tomado_hasta < now())
  returning cc.id into v_id;

  if v_id is not null then
    return jsonb_build_object('ok', true, 'hasta', now() + interval '15 minutes');
  end if;

  select u.nombre, cc.tomado_hasta into v_nombre, v_hasta
  from public.crm_campana_contactos cc
  left join public.crm_usuarios u on u.id = cc.tomado_por
  where cc.id = p_caso and (v_gestor or cc.asesor_id = v_yo);
  if not found then
    raise exception 'Contacto no encontrado o no asignado a usted' using errcode = '42501';
  end if;
  return jsonb_build_object('ok', false, 'tomado_por', v_nombre, 'hasta', v_hasta);
end $$;

create or replace function public.crm_soltar_contacto(p_caso uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.crm_campana_contactos cc
  set tomado_por = null, tomado_hasta = null
  where cc.id = p_caso and cc.tomado_por = crm_privado.yo();
end $$;

-- Toma el siguiente contacto sin asignar de mis campañas. Nunca entrega el mismo a dos asesores.
create or replace function public.crm_tomar_siguiente(p_campana uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_yo uuid := crm_privado.yo(); v_id uuid;
begin
  if v_yo is null then raise exception 'Sin acceso al CRM' using errcode = '42501'; end if;

  select cc.id into v_id
  from public.crm_campana_contactos cc
  join public.crm_campanas c on c.id = cc.campana_id and c.estado = 'activa'
  join public.crm_contactos k on k.id = cc.contacto_id and not k.no_contactar
  where cc.asesor_id is null
    and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
    and (cc.proximo_contacto_en is null or cc.proximo_contacto_en <= now())
    and (cc.tomado_por is null or cc.tomado_hasta < now())
    and (p_campana is null or cc.campana_id = p_campana)
    and exists (
      select 1 from public.crm_campana_equipo e
      where e.campana_id = cc.campana_id and e.usuario_id = v_yo)
  order by cc.proximo_contacto_en nulls first, cc.creado_en, cc.id
  limit 1
  for update of cc skip locked;

  if v_id is null then return null; end if;

  update public.crm_campana_contactos
  set asesor_id = v_yo, tomado_por = v_yo, tomado_hasta = now() + interval '15 minutes'
  where id = v_id;
  return v_id;
end $$;

create or replace function public.crm_cola_disponibles()
returns table (campana_id uuid, campana text, disponibles bigint)
language sql stable security definer set search_path = '' as $$
  select c.id, c.nombre, count(cc.id)
  from public.crm_campanas c
  join public.crm_campana_equipo e on e.campana_id = c.id and e.usuario_id = crm_privado.yo()
  left join public.crm_campana_contactos cc
    on cc.campana_id = c.id
   and cc.asesor_id is null
   and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
   and (cc.proximo_contacto_en is null or cc.proximo_contacto_en <= now())
  where c.estado = 'activa'
  group by c.id, c.nombre
  order by c.nombre
$$;

-- ---------------------------------------------------------------- asignación (supervisor/admin)
create or replace function public.crm_asignar(p_casos uuid[], p_asesor uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if p_asesor is not null and not exists (
    select 1 from public.crm_usuarios u where u.id = p_asesor and u.activo) then
    raise exception 'Asesor no válido';
  end if;

  update public.crm_campana_contactos cc
  set asesor_id = p_asesor, tomado_por = null, tomado_hasta = null
  where cc.id = any (p_casos);
  get diagnostics v_n = row_count;

  if p_asesor is not null then
    insert into public.crm_campana_equipo (campana_id, usuario_id)
    select distinct cc.campana_id, p_asesor
    from public.crm_campana_contactos cc where cc.id = any (p_casos)
    on conflict do nothing;
  end if;

  perform crm_privado.registrar_auditoria('asignar', 'crm_campana_contactos', null,
    jsonb_build_object('asesor_id', p_asesor, 'casos', v_n));
  return v_n;
end $$;

-- Reparte parejo los casos pendientes de una campaña entre varios asesores.
create or replace function public.crm_repartir(
  p_campana uuid, p_asesores uuid[], p_solo_sin_asignar boolean default true
) returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int; v_total int := coalesce(array_length(p_asesores, 1), 0);
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if v_total = 0 then raise exception 'Seleccione al menos un asesor'; end if;
  if exists (
    select 1 from unnest(p_asesores) a
    where not exists (select 1 from public.crm_usuarios u where u.id = a and u.activo)) then
    raise exception 'Hay asesores no válidos';
  end if;

  with pend as (
    select cc.id, row_number() over (order by cc.creado_en, cc.id) as rn
    from public.crm_campana_contactos cc
    where cc.campana_id = p_campana
      and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
      and (not p_solo_sin_asignar or cc.asesor_id is null)
  ), ases as (
    select t.a, (t.ord - 1)::int as idx from unnest(p_asesores) with ordinality as t (a, ord)
  )
  update public.crm_campana_contactos cc
  set asesor_id = ases.a, tomado_por = null, tomado_hasta = null
  from pend join ases on ((pend.rn - 1) % v_total) = ases.idx
  where cc.id = pend.id;
  get diagnostics v_n = row_count;

  insert into public.crm_campana_equipo (campana_id, usuario_id)
  select p_campana, a from unnest(p_asesores) a
  on conflict do nothing;

  perform crm_privado.registrar_auditoria('repartir', 'crm_campanas', p_campana::text,
    jsonb_build_object('asesores', to_jsonb(p_asesores), 'casos', v_n,
      'solo_sin_asignar', p_solo_sin_asignar));
  return v_n;
end $$;

create or replace function public.crm_reabrir_caso(p_caso uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.crm_campana_contactos;
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  select * into v from public.crm_campana_contactos where id = p_caso for update;
  if not found then raise exception 'Caso no encontrado'; end if;
  if exists (select 1 from public.crm_contactos k where k.id = v.contacto_id and k.no_contactar) then
    raise exception 'El contacto está marcado como "No contactar"';
  end if;
  update public.crm_campana_contactos set
    estado = case when intentos > 0 then 'en_gestion' else 'nuevo' end,
    proximo_contacto_en = now(), resuelto_en = null
  where id = p_caso;
  perform crm_privado.registrar_auditoria('reabrir_caso', 'crm_campana_contactos', p_caso::text,
    jsonb_build_object('estado_anterior', v.estado));
end $$;

create or replace function public.crm_quitar_no_contactar(p_contacto uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not crm_privado.es_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  perform set_config('crm.interno', 'on', true);
  update public.crm_contactos set no_contactar = false, no_contactar_en = null, no_contactar_por = null
  where id = p_contacto;
  update public.crm_campana_contactos set
    estado = case when intentos > 0 then 'en_gestion' else 'nuevo' end, proximo_contacto_en = now()
  where contacto_id = p_contacto and estado = 'no_contactar';
  perform set_config('crm.interno', 'off', true);
end $$;

-- ---------------------------------------------------------------- cupones
create or replace function public.crm_asignar_cupon(p_caso uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_yo uuid := crm_privado.yo();
  v_caso public.crm_campana_contactos;
  v_cupon public.crm_cupones;
begin
  if v_yo is null then raise exception 'Sin acceso al CRM' using errcode = '42501'; end if;
  select * into v_caso from public.crm_campana_contactos where id = p_caso for update;
  if not found then raise exception 'Caso no encontrado'; end if;
  if not crm_privado.es_gestor() and v_caso.asesor_id is distinct from v_yo then
    raise exception 'Este contacto no está asignado a usted' using errcode = '42501';
  end if;
  if not exists (select 1 from public.crm_campanas c where c.id = v_caso.campana_id and c.usa_cupones) then
    raise exception 'Esta campaña no usa cupones';
  end if;

  select * into v_cupon from public.crm_cupones where campana_contacto_id = p_caso;
  if found then
    return jsonb_build_object('codigo', v_cupon.codigo, 'estado', v_cupon.estado, 'nuevo', false);
  end if;

  select * into v_cupon from public.crm_cupones
  where campana_id = v_caso.campana_id and estado = 'disponible'
  order by numero, codigo
  limit 1
  for update skip locked;
  if not found then raise exception 'No quedan cupones disponibles'; end if;

  update public.crm_cupones set
    estado = 'asignado', contacto_id = v_caso.contacto_id, campana_contacto_id = p_caso,
    asignado_por = v_yo, asignado_en = now()
  where id = v_cupon.id;
  return jsonb_build_object('codigo', v_cupon.codigo, 'estado', 'asignado', 'nuevo', true);
end $$;

create or replace function public.crm_liberar_cupon(p_cupon uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  update public.crm_cupones set
    estado = 'disponible', contacto_id = null, campana_contacto_id = null,
    asignado_por = null, asignado_en = null, canjeado_en = null, canje_sede = null, canje_referencia = null
  where id = p_cupon and estado = 'asignado';
  if not found then raise exception 'Solo se pueden liberar cupones asignados y no canjeados'; end if;
end $$;

create or replace function public.crm_marcar_canje(
  p_cupon uuid, p_canjeado boolean default true, p_fecha timestamptz default null
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if p_canjeado then
    update public.crm_cupones set estado = 'canjeado', canjeado_en = coalesce(p_fecha, now())
    where id = p_cupon and estado in ('asignado', 'disponible');
  else
    update public.crm_cupones set
      estado = case when contacto_id is null then 'disponible' else 'asignado' end,
      canjeado_en = null, canje_sede = null, canje_referencia = null
    where id = p_cupon and estado = 'canjeado';
  end if;
  if not found then raise exception 'El cupón no está en un estado que permita ese cambio'; end if;
end $$;

-- Importa canjes desde el Excel de Vivolife: [{codigo, estado, fecha, sede, referencia}]
create or replace function public.crm_importar_canjes(p_filas jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_act int := 0; v_ya int := 0; v_sin int := 0; v_no jsonb;
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  perform set_config('crm.omitir_auditoria', 'on', true);

  with f as (
    select distinct on (lower(btrim(x ->> 'codigo')))
      lower(btrim(x ->> 'codigo')) as codigo,
      lower(btrim(coalesce(x ->> 'estado', 'canjeado'))) as estado,
      case when (x ->> 'fecha') ~ '^\d{4}-\d{2}-\d{2}'
        then (left(replace(x ->> 'fecha', 'T', ' '), 19)::timestamp at time zone 'America/Guatemala') end as fecha,
      nullif(btrim(coalesce(x ->> 'sede', '')), '') as sede,
      nullif(btrim(coalesce(x ->> 'referencia', '')), '') as referencia
    from jsonb_array_elements(p_filas) x
    where nullif(btrim(coalesce(x ->> 'codigo', '')), '') is not null
  ), canj as (
    select * from f where f.estado like 'canjead%' or f.estado in ('usado', 'redimido', 'si', 'sí', '1')
  ), upd as (
    update public.crm_cupones c set
      estado = 'canjeado', canjeado_en = coalesce(canj.fecha, now()),
      canje_sede = canj.sede, canje_referencia = canj.referencia
    from canj
    where lower(c.codigo) = canj.codigo and c.estado <> 'canjeado'
    returning c.id
  )
  select
    (select count(*) from upd),
    (select count(*) from canj join public.crm_cupones c on lower(c.codigo) = canj.codigo and c.estado = 'canjeado'),
    (select count(*) from f where f.codigo not in (select codigo from canj)),
    (select coalesce(jsonb_agg(f.codigo), '[]'::jsonb) from f
       where not exists (select 1 from public.crm_cupones c where lower(c.codigo) = f.codigo))
  into v_act, v_ya, v_sin, v_no;

  perform set_config('crm.omitir_auditoria', 'off', true);
  perform crm_privado.registrar_auditoria('importar_canjes', 'crm_cupones', null,
    jsonb_build_object('canjeados', v_act, 'ya_canjeados', v_ya, 'sin_canjear', v_sin,
      'no_encontrados', jsonb_array_length(v_no)));
  return jsonb_build_object('canjeados', v_act, 'ya_canjeados', v_ya, 'sin_canjear', v_sin,
    'no_encontrados', v_no);
end $$;

create or replace function public.crm_crear_cupones(
  p_campana uuid, p_prefijo text, p_desde int, p_hasta int
) returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if not crm_privado.es_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if p_desde < 1 or p_hasta < p_desde or p_hasta - p_desde > 5000 then
    raise exception 'Rango de cupones no válido';
  end if;
  insert into public.crm_cupones (campana_id, codigo, numero)
  select p_campana, btrim(p_prefijo) || n, n from generate_series(p_desde, p_hasta) n
  on conflict do nothing;
  get diagnostics v_n = row_count;
  perform crm_privado.registrar_auditoria('crear_cupones', 'crm_cupones', p_campana::text,
    jsonb_build_object('prefijo', p_prefijo, 'desde', p_desde, 'hasta', p_hasta, 'creados', v_n));
  return v_n;
end $$;

-- ---------------------------------------------------------------- refuerzos de WhatsApp por Excel
-- p_filas: [{id_suscripcion, telefono, fecha}]
create or replace function public.crm_importar_refuerzos(p_campana uuid, p_filas jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ins int := 0; v_total int := 0; v_sin int := 0; v_yo uuid := crm_privado.yo();
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  perform set_config('crm.omitir_auditoria', 'on', true);

  with f as (
    select
      nullif(btrim(coalesce(x ->> 'id_suscripcion', '')), '') as id_suscripcion,
      crm_privado.normalizar_telefono(x ->> 'telefono') as telefono,
      case when (x ->> 'fecha') ~ '^\d{4}-\d{2}-\d{2}' then left(x ->> 'fecha', 10)::date
        else (now() at time zone 'America/Guatemala')::date end as fecha
    from jsonb_array_elements(p_filas) x
  ), m as (
    select f.fecha, (
      select k.id from public.crm_contactos k
      join public.crm_campana_contactos cc on cc.contacto_id = k.id and cc.campana_id = p_campana
      where (f.id_suscripcion is not null and k.id_suscripcion = f.id_suscripcion)
         or (f.id_suscripcion is null and f.telefono is not null and k.telefono = f.telefono)
      limit 1) as contacto_id
    from f
  ), ins as (
    insert into public.crm_refuerzos_whatsapp (campana_id, contacto_id, fecha_envio, origen, creado_por)
    select distinct p_campana, m.contacto_id, m.fecha, 'excel', v_yo from m where m.contacto_id is not null
    on conflict do nothing
    returning 1
  )
  select (select count(*) from ins), (select count(*) from m), (select count(*) from m where contacto_id is null)
  into v_ins, v_total, v_sin;

  perform set_config('crm.omitir_auditoria', 'off', true);
  perform crm_privado.registrar_auditoria('importar_refuerzos', 'crm_campanas', p_campana::text,
    jsonb_build_object('filas', v_total, 'registrados', v_ins, 'sin_coincidencia', v_sin));
  return jsonb_build_object('filas', v_total, 'registrados', v_ins, 'sin_coincidencia', v_sin);
end $$;

-- ---------------------------------------------------------------- carga de bases
create or replace function public.crm_carga_iniciar(
  p_campana uuid, p_archivo text, p_base_completa boolean default false
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if not exists (select 1 from public.crm_campanas c where c.id = p_campana) then
    raise exception 'Campaña no encontrada';
  end if;
  insert into public.crm_cargas (campana_id, archivo, usuario_id, base_completa)
  values (p_campana, left(p_archivo, 200), crm_privado.yo(), coalesce(p_base_completa, false))
  returning id into v_id;
  return v_id;
end $$;

-- p_filas: [{id_suscripcion, nombre, telefono, telefono2, correo, plan, vencimiento (AAAA-MM-DD),
--            estado_tarjeta, monto_pendiente, asesor_email, extra:{...}}]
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

create or replace function public.crm_carga_finalizar(p_carga uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_carga public.crm_cargas; v_res int := 0;
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  select * into v_carga from public.crm_cargas where id = p_carga and estado = 'en_proceso' for update;
  if not found then raise exception 'Carga no encontrada o ya finalizada'; end if;

  -- Base completa: lo que ya no viene pendiente queda resuelto (sin borrar nada).
  if v_carga.base_completa and (v_carga.nuevos + v_carga.actualizados) > 0 then
    update public.crm_campana_contactos cc set
      estado = 'resuelto',
      resuelto_en = now(),
      proximo_contacto_en = null,
      tomado_por = null, tomado_hasta = null,
      compromiso_cumplido = cc.compromiso_cumplido or cc.compromiso_en is not null,
      monto_recuperado = case
        when cc.contactado and cc.monto_recuperado = 0 then coalesce(cc.monto_pendiente, 0)
        else cc.monto_recuperado end
    where cc.campana_id = v_carga.campana_id
      and cc.ultima_carga_id is distinct from p_carga
      and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso', 'agotado');
    get diagnostics v_res = row_count;
  end if;

  update public.crm_cargas set estado = 'completada', resueltos = v_res, finalizado_en = now()
  where id = p_carga
  returning * into v_carga;

  perform crm_privado.registrar_auditoria('cargar_base', 'crm_campanas', v_carga.campana_id::text,
    jsonb_build_object('carga_id', p_carga, 'archivo', v_carga.archivo, 'filas', v_carga.total_filas,
      'nuevos', v_carga.nuevos, 'actualizados', v_carga.actualizados,
      'reactivados', v_carga.reactivados, 'duplicados', v_carga.duplicados,
      'invalidos', v_carga.invalidos, 'resueltos', v_res, 'base_completa', v_carga.base_completa));

  return jsonb_build_object('filas', v_carga.total_filas, 'nuevos', v_carga.nuevos,
    'actualizados', v_carga.actualizados, 'reactivados', v_carga.reactivados,
    'duplicados', v_carga.duplicados, 'invalidos', v_carga.invalidos, 'resueltos', v_res);
end $$;

-- ---------------------------------------------------------------- permisos de las funciones
revoke all on function
  public.crm_mi_perfil(), public.crm_guardar_campana(jsonb), public.crm_tomar_contacto(uuid),
  public.crm_soltar_contacto(uuid), public.crm_tomar_siguiente(uuid), public.crm_cola_disponibles(),
  public.crm_asignar(uuid[], uuid), public.crm_repartir(uuid, uuid[], boolean),
  public.crm_reabrir_caso(uuid), public.crm_quitar_no_contactar(uuid), public.crm_asignar_cupon(uuid),
  public.crm_liberar_cupon(uuid), public.crm_marcar_canje(uuid, boolean, timestamptz),
  public.crm_importar_canjes(jsonb), public.crm_crear_cupones(uuid, text, int, int),
  public.crm_importar_refuerzos(uuid, jsonb), public.crm_carga_iniciar(uuid, text, boolean),
  public.crm_carga_lote(uuid, jsonb), public.crm_carga_finalizar(uuid)
from public, anon;

grant execute on function
  public.crm_mi_perfil(), public.crm_guardar_campana(jsonb), public.crm_tomar_contacto(uuid),
  public.crm_soltar_contacto(uuid), public.crm_tomar_siguiente(uuid), public.crm_cola_disponibles(),
  public.crm_asignar(uuid[], uuid), public.crm_repartir(uuid, uuid[], boolean),
  public.crm_reabrir_caso(uuid), public.crm_quitar_no_contactar(uuid), public.crm_asignar_cupon(uuid),
  public.crm_liberar_cupon(uuid), public.crm_marcar_canje(uuid, boolean, timestamptz),
  public.crm_importar_canjes(jsonb), public.crm_crear_cupones(uuid, text, int, int),
  public.crm_importar_refuerzos(uuid, jsonb), public.crm_carga_iniciar(uuid, text, boolean),
  public.crm_carga_lote(uuid, jsonb), public.crm_carga_finalizar(uuid)
to authenticated, service_role;
