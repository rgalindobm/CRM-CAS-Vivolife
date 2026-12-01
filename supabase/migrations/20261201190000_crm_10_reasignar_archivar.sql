-- CRM CAS · 10 · Reasignación masiva, archivado de datos de prueba, fecha obligatoria y velocidad
--  1. Reasignar contactos de un asesor a otros, con simulación previa y registro en el historial.
--  2. Archivar campañas y usuarios (sin borrar): no salen en listas, reportes ni filtros hasta "Mostrar archivados".
--  3. Cada resultado puede exigir fecha de próximo contacto (editable en Configuración).
--  4. Índices y funciones de paginación para listas grandes.

-- ---------------------------------------------------------------- columnas nuevas
alter table public.crm_campanas add column if not exists archivada boolean not null default false;
alter table public.crm_campanas add column if not exists archivada_en timestamptz;
alter table public.crm_usuarios add column if not exists archivado boolean not null default false;
alter table public.crm_usuarios add column if not exists archivado_en timestamptz;
alter table public.crm_resultados add column if not exists requiere_fecha boolean not null default false;
alter table public.crm_cupones add column if not exists archivado boolean not null default false;

-- "Seguimiento agendado" y "Contactado" piden fecha de próximo contacto (la categoría seguimiento ya la exigía).
update public.crm_resultados set requiere_fecha = true where nombre in ('Seguimiento agendado', 'Contactado');

-- ---------------------------------------------------------------- ¿ver archivados?
-- El administrador activa "Mostrar archivados" en la app; la app manda la cabecera x-crm-ver-archivados: on
-- en cada petición. Para cualquier otro rol la cabecera no tiene efecto.
create or replace function crm_privado.ver_archivados() returns boolean
language sql stable security definer set search_path = '' as $$
  select crm_privado.es_admin()
     and coalesce(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-crm-ver-archivados', '') = 'on'
$$;

create or replace function crm_privado.campana_archivada(p_campana uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select c.archivada from public.crm_campanas c where c.id = p_campana), false)
$$;

-- Nombre de un usuario aunque esté archivado (para mostrar al asesor de un caso).
create or replace function crm_privado.nombre_usuario(p_usuario uuid) returns text
language sql stable security definer set search_path = '' as $$
  select u.nombre from public.crm_usuarios u where u.id = p_usuario
$$;

-- La vista de casos muestra el nombre del asesor aunque esté archivado.
create or replace view public.crm_v_casos with (security_invoker = true) as
select
  cc.id, cc.campana_id, c.nombre as campana, c.tipo as campana_tipo, c.estado as campana_estado, c.max_intentos,
  cc.contacto_id, k.id_suscripcion, k.nombre, k.telefono, k.telefono2, k.correo, k.plan, k.vencimiento,
  k.estado_tarjeta, k.no_contactar, cc.asesor_id,
  crm_privado.nombre_usuario(cc.asesor_id) as asesor,
  cc.estado, cc.intentos, cc.contactado, cc.ultima_gestion_en, cc.ultimo_resultado_id,
  r.nombre as ultimo_resultado, cc.proximo_contacto_en, cc.compromiso_monto, cc.compromiso_fecha,
  cc.monto_pendiente, cc.monto_recuperado, cc.datos_extra, cc.tomado_por, cc.tomado_hasta, cc.creado_en
from public.crm_campana_contactos cc
join public.crm_campanas c on c.id = cc.campana_id
join public.crm_contactos k on k.id = cc.contacto_id
left join public.crm_resultados r on r.id = cc.ultimo_resultado_id;

-- Asesores (incluso archivados) que tienen casos en una campaña: origen posible de una reasignación.
create or replace function public.crm_asesores_con_casos(p_campana uuid)
returns table (usuario_id uuid, nombre text, email text, rol text, activo boolean, archivado boolean, pendientes bigint, total bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not crm_privado.es_gestor() or not crm_privado.puede_gestionar(p_campana) then
    raise exception 'No tiene acceso a esta campaña' using errcode = '42501';
  end if;
  return query
  select u.id, u.nombre, u.email, u.rol, u.activo, u.archivado,
    count(*) filter (where cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')),
    count(*)
  from public.crm_campana_contactos cc join public.crm_usuarios u on u.id = cc.asesor_id
  where cc.campana_id = p_campana
  group by u.id, u.nombre, u.email, u.rol, u.activo, u.archivado
  order by 7 desc, u.nombre;
end $$;

-- ---------------------------------------------------------------- políticas: lo archivado no se ve
drop policy if exists crm_campanas_ver on public.crm_campanas;
create policy crm_campanas_ver on public.crm_campanas for select to authenticated
  using (crm_privado.campana_visible(id) and (not archivada or crm_privado.ver_archivados()));

drop policy if exists crm_usuarios_ver on public.crm_usuarios;
create policy crm_usuarios_ver on public.crm_usuarios for select to authenticated
  using ((select crm_privado.yo()) is not null and crm_privado.usuario_visible(id)
         and (not archivado or crm_privado.ver_archivados() or id = (select crm_privado.yo())));

drop policy if exists crm_cupones_ver on public.crm_cupones;
create policy crm_cupones_ver on public.crm_cupones for select to authenticated
  using ((not archivado or crm_privado.ver_archivados())
         and (crm_privado.puede_gestionar(campana_id)
              or (campana_contacto_id is not null and crm_privado.caso_es_mio(campana_contacto_id))));

-- Los casos de una campaña archivada tampoco salen en listas, colas ni conteos.
drop policy if exists crm_casos_ver on public.crm_campana_contactos;
create policy crm_casos_ver on public.crm_campana_contactos for select to authenticated
  using ((asesor_id = (select crm_privado.yo()) or crm_privado.puede_gestionar(campana_id))
         and (not crm_privado.campana_archivada(campana_id) or crm_privado.ver_archivados()));

-- ---------------------------------------------------------------- archivar / desarchivar (solo administrador)
create or replace function public.crm_archivar_campana(p_campana uuid, p_archivar boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_nombre text;
begin
  if not crm_privado.es_admin() then raise exception 'Solo el administrador puede archivar' using errcode = '42501'; end if;
  perform set_config('crm.omitir_auditoria', 'on', true);
  update public.crm_campanas set
    archivada = p_archivar,
    archivada_en = case when p_archivar then now() else null end,
    estado = case when p_archivar and estado = 'activa' then 'cerrada' else estado end
  where id = p_campana returning nombre into v_nombre;
  if not found then raise exception 'Campaña no encontrada'; end if;
  -- Cupones de la campaña: se archivan los que nadie ha usado; los asignados o canjeados quedan como están.
  update public.crm_cupones set archivado = p_archivar
  where campana_id = p_campana and (not p_archivar or estado = 'disponible');
  perform set_config('crm.omitir_auditoria', 'off', true);
  perform crm_privado.registrar_auditoria(case when p_archivar then 'archivar_campana' else 'desarchivar_campana' end,
    'crm_campanas', p_campana::text, jsonb_build_object('nombre', v_nombre));
end $$;

create or replace function public.crm_archivar_usuario(p_usuario uuid, p_archivar boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_email text; v_auth uuid;
begin
  if not crm_privado.es_admin() then raise exception 'Solo el administrador puede archivar' using errcode = '42501'; end if;
  if p_usuario = crm_privado.yo() and p_archivar then raise exception 'No puede archivar su propio usuario'; end if;
  perform set_config('crm.omitir_auditoria', 'on', true);
  -- Al archivar queda inactivo (pierde acceso y su código fijo, por el trigger de crm_08).
  update public.crm_usuarios set archivado = p_archivar, archivado_en = case when p_archivar then now() else null end,
    activo = case when p_archivar then false else activo end
  where id = p_usuario returning email, auth_user_id into v_email, v_auth;
  if not found then raise exception 'Usuario no encontrado'; end if;
  if p_archivar then
    -- Fuera de los equipos para que no aparezca al armar campañas (los casos asignados se reasignan aparte).
    delete from public.crm_campana_equipo where usuario_id = p_usuario;
    if v_auth is not null then delete from auth.sessions where user_id = v_auth; end if;
  end if;
  perform set_config('crm.omitir_auditoria', 'off', true);
  perform crm_privado.registrar_auditoria(case when p_archivar then 'archivar_usuario' else 'desarchivar_usuario' end,
    'crm_usuarios', p_usuario::text, jsonb_build_object('para', v_email));
end $$;

-- ---------------------------------------------------------------- reasignación masiva
-- p_simular = true: solo calcula el reparto y no cambia nada.
-- Reparte los casos pendientes del asesor origen en partes iguales entre los destinos (los que sobran, uno más a los primeros).
-- Los casos con historial (intentos > 0) también se mueven: el historial de llamadas no se toca.
create or replace function public.crm_reasignar_asesor(
  p_campana uuid, p_origen uuid, p_destinos uuid[], p_simular boolean default true
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_total int; v_n int := coalesce(array_length(p_destinos, 1), 0);
  v_base int; v_resto int; v_detalle jsonb; v_mov int := 0; v_origen_nombre text;
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if not crm_privado.puede_gestionar(p_campana) then raise exception 'No tiene acceso a esta campaña' using errcode = '42501'; end if;
  if v_n = 0 then raise exception 'Elija al menos un asesor de destino'; end if;
  if p_origen = any (p_destinos) then raise exception 'El asesor de origen no puede ser también destino'; end if;
  if (select count(distinct d) from unnest(p_destinos) d) <> v_n then raise exception 'Hay asesores repetidos en el destino'; end if;
  if exists (select 1 from unnest(p_destinos) d where not exists (
       select 1 from public.crm_usuarios u where u.id = d and u.activo and not u.archivado)) then
    raise exception 'Todos los destinos deben ser usuarios activos';
  end if;
  select nombre into v_origen_nombre from public.crm_usuarios where id = p_origen;

  select count(*) into v_total from public.crm_campana_contactos cc
  where cc.campana_id = p_campana and cc.asesor_id = p_origen
    and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso');
  v_base := v_total / v_n; v_resto := v_total % v_n;

  select jsonb_agg(jsonb_build_object(
      'asesor_id', t.d, 'nombre', u.nombre, 'rol', u.rol,
      'casos', v_base + case when t.ord <= v_resto then 1 else 0 end,
      'ya_tiene', (select count(*) from public.crm_campana_contactos x
                   where x.campana_id = p_campana and x.asesor_id = t.d
                     and x.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso'))) order by t.ord)
  into v_detalle
  from unnest(p_destinos) with ordinality as t (d, ord) join public.crm_usuarios u on u.id = t.d;

  if not p_simular and v_total > 0 then
    with bloqueados as (
      select cc.id, cc.creado_en
      from public.crm_campana_contactos cc
      where cc.campana_id = p_campana and cc.asesor_id = p_origen
        and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
      for update
    ), pend as (
      select b.id, row_number() over (order by b.creado_en, b.id) as rn from bloqueados b
    ), dest as (
      select d, (ord - 1)::int as idx from unnest(p_destinos) with ordinality as t (d, ord)
    )
    update public.crm_campana_contactos cc set asesor_id = dest.d, tomado_por = null, tomado_hasta = null
    from pend join dest on ((pend.rn - 1) % v_n) = dest.idx
    where cc.id = pend.id;
    get diagnostics v_mov = row_count;

    insert into public.crm_campana_equipo (campana_id, usuario_id)
    select p_campana, d from unnest(p_destinos) d on conflict do nothing;

    perform crm_privado.registrar_auditoria('reasignar_asesor', 'crm_campanas', p_campana::text,
      jsonb_build_object('origen', p_origen, 'origen_nombre', v_origen_nombre, 'destinos', to_jsonb(p_destinos),
        'casos', v_mov, 'reparto', v_detalle));
  end if;

  return jsonb_build_object('simulado', p_simular, 'origen_id', p_origen, 'origen_nombre', v_origen_nombre,
    'casos_a_mover', v_total, 'movidos', v_mov, 'reparto', coalesce(v_detalle, '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- listas paginadas (rápidas)
-- Conteo exacto + página, con un solo viaje. Respeta RLS (security invoker).
create or replace function public.crm_buscar_casos(
  p_campana uuid default null, p_estado text default null, p_asesor uuid default null,
  p_sin_asignar boolean default false, p_texto text default null, p_pendientes boolean default false,
  p_pagina int default 1, p_por_pagina int default 50
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  v_txt text := nullif(btrim(coalesce(p_texto, '')), '');
  v_dig text := regexp_replace(coalesce(p_texto, ''), '\D', '', 'g');
  v_total bigint; v_filas jsonb;
  v_lim int := least(greatest(p_por_pagina, 1), 200);
  v_off int := (greatest(p_pagina, 1) - 1) * least(greatest(p_por_pagina, 1), 200);
begin
  with base as (
    select * from public.crm_v_casos v
    where (p_campana is null or v.campana_id = p_campana)
      and (p_estado is null or v.estado = p_estado)
      and (not p_pendientes or v.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso'))
      and (p_asesor is null or v.asesor_id = p_asesor)
      and (not p_sin_asignar or v.asesor_id is null)
      and (v_txt is null
           or v.nombre ilike '%' || replace(replace(replace(v_txt, '\', '\\'), '%', '\%'), '_', '\_') || '%'
           or v.id_suscripcion ilike '%' || replace(replace(replace(v_txt, '\', '\\'), '%', '\%'), '_', '\_') || '%'
           or (length(v_dig) >= 4 and (v.telefono like '%' || v_dig || '%' or v.telefono2 like '%' || v_dig || '%')))
  )
  select (select count(*) from base),
         (select coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb) from (select * from base order by nombre, id limit v_lim offset v_off) p)
  into v_total, v_filas;
  return jsonb_build_object('total', v_total, 'filas', v_filas);
end $$;

create index if not exists crm_campana_contactos_asesor_idx on public.crm_campana_contactos (asesor_id, campana_id);
create index if not exists crm_contactos_nombre_idx on public.crm_contactos (lower(nombre));
create index if not exists crm_campana_contactos_estado_idx on public.crm_campana_contactos (campana_id, estado, asesor_id);

-- ---------------------------------------------------------------- funciones existentes actualizadas
create or replace function crm_privado.gestion_antes() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_yo uuid := crm_privado.yo();
  v_gestor boolean := crm_privado.es_gestor();
  v_caso public.crm_campana_contactos;
  v_camp public.crm_campanas;
  v_res public.crm_resultados;
  v_no_contactar boolean;
  v_estado text;
  v_proximo timestamptz;
  v_final boolean;
  v_intentos int;
begin
  if v_yo is null then
    raise exception 'Sin acceso al CRM' using errcode = '42501';
  end if;

  select * into v_caso from public.crm_campana_contactos
  where id = new.campana_contacto_id for update;
  if not found then raise exception 'Contacto de campaña no encontrado'; end if;

  if not crm_privado.puede_gestionar(v_caso.campana_id) and v_caso.asesor_id is distinct from v_yo then
    raise exception 'Este contacto no está asignado a usted' using errcode = '42501';
  end if;

  if v_caso.tomado_por is not null and v_caso.tomado_por <> v_yo and v_caso.tomado_hasta > now() then
    raise exception 'Otro asesor está gestionando este contacto en este momento';
  end if;

  select k.no_contactar into v_no_contactar from public.crm_contactos k where k.id = v_caso.contacto_id;
  if v_no_contactar or v_caso.estado = 'no_contactar' then
    raise exception 'El contacto está marcado como "No contactar"';
  end if;

  select * into v_camp from public.crm_campanas where id = v_caso.campana_id;
  if v_camp.archivada then raise exception 'La campaña está archivada'; end if;

  select r.* into v_res from public.crm_resultados r
  join public.crm_campana_resultados cr on cr.resultado_id = r.id and cr.campana_id = v_caso.campana_id
  where r.id = new.resultado_id and r.activo;
  if not found then raise exception 'El resultado no está disponible en esta campaña'; end if;

  new.comentario := btrim(coalesce(new.comentario, ''));
  if char_length(new.comentario) < 3 then
    raise exception 'El comentario es obligatorio';
  end if;
  if crm_privado.parece_tarjeta(new.comentario) or crm_privado.parece_tarjeta(new.proxima_accion) then
    raise exception 'No escriba números de tarjeta en el CRM';
  end if;
  if v_res.requiere_motivo and new.motivo_id is null then
    raise exception 'Este resultado requiere un motivo';
  end if;
  if v_res.categoria = 'seguimiento' and new.proxima_fecha is null then
    raise exception 'Indique la fecha del seguimiento';
  end if;
  if v_res.requiere_fecha and new.proxima_fecha is null
     and v_res.categoria not in ('compromiso', 'exito', 'actualizo_pago', 'no_interesado', 'cancelado', 'no_contactar') then
    raise exception 'Indique la fecha y hora del próximo contacto';
  end if;
  if v_res.categoria = 'compromiso' and new.compromiso_fecha is null then
    raise exception 'Indique la fecha del compromiso';
  end if;

  -- Datos que el cliente no decide.
  new.asesor_id := v_yo;
  new.fecha_hora := now();
  new.campana_id := v_caso.campana_id;
  new.contacto_id := v_caso.contacto_id;
  new.categoria := v_res.categoria;
  v_intentos := v_caso.intentos + 1;
  new.intento_numero := v_intentos;
  new.proxima_accion := nullif(btrim(coalesce(new.proxima_accion, '')), '');
  if v_res.categoria <> 'compromiso' then
    new.compromiso_monto := null; new.compromiso_fecha := null;
  end if;
  if v_res.categoria not in ('exito', 'actualizo_pago') then
    new.monto_recuperado := null;
  end if;

  v_final := v_res.categoria in ('exito', 'actualizo_pago', 'no_interesado', 'cancelado', 'no_contactar');
  v_estado := case v_res.categoria
    when 'seguimiento' then 'seguimiento'
    when 'compromiso' then 'compromiso'
    when 'exito' then 'recuperado'
    when 'actualizo_pago' then 'metodo_actualizado'
    when 'no_interesado' then 'no_interesado'
    when 'cancelado' then 'cancelado'
    when 'no_contactar' then 'no_contactar'
    else case when v_caso.estado in ('seguimiento', 'compromiso') then v_caso.estado else 'en_gestion' end
  end;

  if v_final then
    v_proximo := null;
    new.proxima_fecha := null;
  elsif new.proxima_fecha is not null then
    v_proximo := new.proxima_fecha;
  elsif v_res.categoria = 'compromiso' then
    v_proximo := (new.compromiso_fecha::timestamp + time '09:00') at time zone 'America/Guatemala';
  else
    v_proximo := now() + make_interval(days => v_camp.dias_entre_intentos);
  end if;

  -- Tope de intentos: solo agota casos que siguen sin avance.
  if v_estado = 'en_gestion' and v_intentos >= v_camp.max_intentos then
    v_estado := 'agotado';
    v_proximo := null;
  end if;

  perform set_config('crm.interno', 'on', true);

  update public.crm_campana_contactos cc set
    estado = v_estado,
    intentos = v_intentos,
    contactado = cc.contactado or v_res.categoria <> 'sin_contacto',
    primer_contacto_en = case
      when cc.primer_contacto_en is null and v_res.categoria <> 'sin_contacto' then now()
      else cc.primer_contacto_en end,
    ultima_gestion_en = now(),
    ultimo_resultado_id = v_res.id,
    proximo_contacto_en = v_proximo,
    compromiso_monto = case when v_res.categoria = 'compromiso' then new.compromiso_monto else cc.compromiso_monto end,
    compromiso_fecha = case when v_res.categoria = 'compromiso' then new.compromiso_fecha else cc.compromiso_fecha end,
    compromiso_en = case when v_res.categoria = 'compromiso' then now() else cc.compromiso_en end,
    compromiso_cumplido = case
      when v_res.categoria = 'compromiso' then false
      when v_res.categoria in ('exito', 'actualizo_pago') and cc.compromiso_en is not null then true
      else cc.compromiso_cumplido end,
    monto_recuperado = cc.monto_recuperado + coalesce(new.monto_recuperado, 0),
    recuperado_en = case when v_res.categoria in ('exito', 'actualizo_pago') then now() else cc.recuperado_en end,
    tomado_por = null,
    tomado_hasta = null
  where cc.id = v_caso.id;

  -- "No contactar" saca al contacto de todas las colas.
  if v_res.categoria = 'no_contactar' then
    update public.crm_contactos k set
      no_contactar = true, no_contactar_en = now(), no_contactar_por = v_yo
    where k.id = v_caso.contacto_id;

    update public.crm_campana_contactos cc set
      estado = 'no_contactar', proximo_contacto_en = null, tomado_por = null, tomado_hasta = null
    where cc.contacto_id = v_caso.contacto_id
      and cc.id <> v_caso.id
      and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso', 'agotado');

    perform crm_privado.registrar_auditoria('no_contactar', 'crm_contactos', v_caso.contacto_id::text,
      jsonb_build_object('campana_id', v_caso.campana_id));
  end if;

  perform set_config('crm.interno', 'off', true);
  return new;
end $$;

create or replace function public.crm_exportar(
  p_campana uuid,
  p_tipo text,
  p_desde date default null,
  p_hasta date default null,
  p_asesor uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_filas jsonb := '[]'::jsonb;
  v_resumen jsonb;
  v_nombre text;
  v_desde date := p_desde;
  v_hasta date := p_hasta;
  v_ini timestamptz; v_fin timestamptz;
begin
  if not crm_privado.es_gestor() then
    raise exception 'Solo supervisores y administradores pueden exportar' using errcode = '42501';
  end if;
  if p_tipo not in ('gestiones', 'casos', 'cupones', 'reporte_diario') then
    raise exception 'Tipo de exportación no válido';
  end if;
  if p_campana is not null then
    select c.nombre into v_nombre from public.crm_campanas c where c.id = p_campana;
    if not found then raise exception 'Campaña no encontrada'; end if;
    if not crm_privado.puede_gestionar(p_campana) then raise exception 'No tiene acceso a esta campaña' using errcode = '42501'; end if;
  elsif p_tipo = 'reporte_diario' then
    raise exception 'El reporte diario requiere una campaña';
  end if;

  if p_tipo = 'reporte_diario' then
    v_desde := coalesce(p_desde, (now() at time zone 'America/Guatemala')::date);
    v_hasta := coalesce(p_hasta, v_desde);
    v_resumen := public.crm_dashboard(p_campana, p_asesor, v_desde, v_hasta);
  end if;

  v_ini := case when v_desde is null then '-infinity'::timestamptz
                else v_desde::timestamp at time zone 'America/Guatemala' end;
  v_fin := case when v_hasta is null then 'infinity'::timestamptz
                else (v_hasta + 1)::timestamp at time zone 'America/Guatemala' end;

  if p_tipo in ('gestiones', 'reporte_diario') then
    select coalesce(jsonb_agg(to_jsonb(x) - 'orden' order by x.orden), '[]'::jsonb) into v_filas
    from (
      select
        g.fecha_hora as orden,
        to_char(g.fecha_hora at time zone 'America/Guatemala', 'YYYY-MM-DD HH24:MI') as fecha_hora,
        c.nombre as campana,
        k.id_suscripcion, k.nombre as contacto, k.telefono,
        u.nombre as asesor,
        r.nombre as resultado,
        m.nombre as motivo,
        g.comentario,
        g.proxima_accion,
        to_char(g.proxima_fecha at time zone 'America/Guatemala', 'YYYY-MM-DD HH24:MI') as proxima_fecha,
        g.compromiso_monto, g.compromiso_fecha, g.monto_recuperado,
        g.intento_numero as intento
      from public.crm_gestiones g
      join public.crm_campanas c on c.id = g.campana_id
      join public.crm_contactos k on k.id = g.contacto_id
      join public.crm_usuarios u on u.id = g.asesor_id
      join public.crm_resultados r on r.id = g.resultado_id
      left join public.crm_motivos m on m.id = g.motivo_id
      where (case when p_campana is null then (crm_privado.puede_gestionar(g.campana_id) and not crm_privado.campana_archivada(g.campana_id)) else g.campana_id = p_campana end)
        and g.fecha_hora >= v_ini and g.fecha_hora < v_fin
        and (p_asesor is null or g.asesor_id = p_asesor)
    ) x;

  elsif p_tipo = 'casos' then
    select coalesce(jsonb_agg(to_jsonb(x) order by x.contacto), '[]'::jsonb) into v_filas
    from (
      select
        c.nombre as campana,
        k.id_suscripcion, k.nombre as contacto, k.telefono, k.telefono2, k.correo, k.plan,
        k.vencimiento, k.estado_tarjeta,
        u.nombre as asesor,
        cc.estado, cc.intentos,
        to_char(cc.ultima_gestion_en at time zone 'America/Guatemala', 'YYYY-MM-DD HH24:MI') as ultima_gestion,
        r.nombre as ultimo_resultado,
        to_char(cc.proximo_contacto_en at time zone 'America/Guatemala', 'YYYY-MM-DD HH24:MI') as proximo_contacto,
        cc.compromiso_monto, cc.compromiso_fecha, cc.monto_pendiente, cc.monto_recuperado,
        q.codigo as cupon, q.estado as cupon_estado,
        cc.datos_extra
      from public.crm_campana_contactos cc
      join public.crm_campanas c on c.id = cc.campana_id
      join public.crm_contactos k on k.id = cc.contacto_id
      left join public.crm_usuarios u on u.id = cc.asesor_id
      left join public.crm_resultados r on r.id = cc.ultimo_resultado_id
      left join public.crm_cupones q on q.campana_contacto_id = cc.id
      where (case when p_campana is null then (crm_privado.puede_gestionar(cc.campana_id) and not crm_privado.campana_archivada(cc.campana_id)) else cc.campana_id = p_campana end)
        and (p_asesor is null or cc.asesor_id = p_asesor)
        and (v_desde is null or cc.ultima_gestion_en >= v_ini)
        and (v_hasta is null or cc.ultima_gestion_en < v_fin)
    ) x;

  else -- cupones
    select coalesce(jsonb_agg(to_jsonb(x) order by x.numero), '[]'::jsonb) into v_filas
    from (
      select
        q.numero, q.codigo, q.estado,
        c.nombre as campana,
        k.id_suscripcion, k.nombre as contacto, k.telefono,
        u.nombre as asignado_por,
        to_char(q.asignado_en at time zone 'America/Guatemala', 'YYYY-MM-DD HH24:MI') as asignado_en,
        to_char(q.canjeado_en at time zone 'America/Guatemala', 'YYYY-MM-DD HH24:MI') as canjeado_en,
        q.canje_sede as sede, q.canje_referencia as referencia
      from public.crm_cupones q
      join public.crm_campanas c on c.id = q.campana_id
      left join public.crm_contactos k on k.id = q.contacto_id
      left join public.crm_usuarios u on u.id = q.asignado_por
      where (case when p_campana is null then (crm_privado.puede_gestionar(q.campana_id) and not crm_privado.campana_archivada(q.campana_id)) else q.campana_id = p_campana end)
    ) x;
  end if;

  perform crm_privado.registrar_auditoria('exportar', 'crm_campanas', p_campana::text,
    jsonb_build_object('tipo', p_tipo, 'campana', v_nombre, 'desde', v_desde, 'hasta', v_hasta,
      'asesor_id', p_asesor, 'filas', jsonb_array_length(v_filas)));

  return jsonb_build_object('tipo', p_tipo, 'campana', v_nombre, 'desde', v_desde, 'hasta', v_hasta,
    'filas', v_filas, 'resumen', v_resumen);
end $$;

create or replace function public.crm_tomar_siguiente(p_campana uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_yo uuid := crm_privado.yo(); v_id uuid;
begin
  if v_yo is null then raise exception 'Sin acceso al CRM' using errcode = '42501'; end if;

  select cc.id into v_id
  from public.crm_campana_contactos cc
  join public.crm_campanas c on c.id = cc.campana_id and c.estado = 'activa' and not c.archivada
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
  where c.estado = 'activa' and not c.archivada
  group by c.id, c.nombre
  order by c.nombre
$$;

create or replace function public.crm_mis_campanas()
returns table (id uuid, nombre text, tipo text, estado text, en_equipo boolean, asignados bigint, pendientes bigint)
language sql stable security definer set search_path = '' as $$
  select c.id, c.nombre, c.tipo, c.estado,
    exists (select 1 from public.crm_campana_equipo e where e.campana_id = c.id and e.usuario_id = crm_privado.yo()),
    (select count(*) from public.crm_campana_contactos cc where cc.campana_id = c.id and cc.asesor_id = crm_privado.yo()),
    (select count(*) from public.crm_campana_contactos cc where cc.campana_id = c.id and cc.asesor_id = crm_privado.yo()
       and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso'))
  from public.crm_campanas c
  where crm_privado.yo() is not null
    and not c.archivada
    and (exists (select 1 from public.crm_campana_equipo e where e.campana_id = c.id and e.usuario_id = crm_privado.yo())
         or exists (select 1 from public.crm_campana_contactos cc where cc.campana_id = c.id and cc.asesor_id = crm_privado.yo()))
  order by (c.estado = 'activa') desc, c.nombre
$$;

-- ---------------------------------------------------------------- permisos
revoke all on function public.crm_asesores_con_casos(uuid), public.crm_archivar_campana(uuid, boolean),
  public.crm_archivar_usuario(uuid, boolean), public.crm_reasignar_asesor(uuid, uuid, uuid[], boolean),
  public.crm_buscar_casos(uuid, text, uuid, boolean, text, boolean, int, int) from public, anon;
grant execute on function public.crm_asesores_con_casos(uuid), public.crm_archivar_campana(uuid, boolean),
  public.crm_archivar_usuario(uuid, boolean), public.crm_reasignar_asesor(uuid, uuid, uuid[], boolean),
  public.crm_buscar_casos(uuid, text, uuid, boolean, text, boolean, int, int) to authenticated, service_role;
revoke all on all functions in schema crm_privado from public, anon;
grant execute on all functions in schema crm_privado to authenticated, service_role;
grant execute on function crm_privado.validar_dominio_correo(), crm_privado.enlazar_usuario_auth(), crm_privado.validar_codigo_fijo() to supabase_auth_admin;
