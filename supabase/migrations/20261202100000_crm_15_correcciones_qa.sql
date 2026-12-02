-- CRM CAS · 15 · Correcciones de la prueba de QA end to end (diciembre 2026).
-- Cada bloque indica el hallazgo que corrige (A = asesor, S = supervisor, D = administrador).
-- Algunas funciones largas se corrigen con un "parche" sobre su definición actual
-- (crm_privado.tmp_parchear), que falla si el texto esperado no está: así la
-- migración nunca deja una función a medio cambiar.

create or replace function crm_privado.tmp_parchear(p_fn regprocedure, p_viejo text, p_nuevo text)
returns void language plpgsql set search_path = '' as $$
declare v_def text := pg_get_functiondef(p_fn);
begin
  if position(p_viejo in v_def) = 0 then
    raise exception 'Parche no aplicable en %: %', p_fn, left(p_viejo, 80);
  end if;
  execute replace(v_def, p_viejo, p_nuevo);
end $$;

-- ───────────────────────────────────────────────────────────────────────────
-- A-06 / D-35 · Cerrar sesión o archivar corta el acceso de inmediato.
-- Si la sesión del token ya no existe en Auth (se cerró o se revocó), el
-- usuario deja de ser "yo" y RLS no devuelve nada, aunque el token no venza.
create or replace function crm_privado.yo() returns uuid
language sql stable security definer set search_path = '' as $$
  select u.id from public.crm_usuarios u
  where u.auth_user_id = (select auth.uid()) and u.activo
    and (
      (select auth.jwt() ->> 'session_id') is null
      or exists (select 1 from auth.sessions s
                 where s.id = ((select auth.jwt() ->> 'session_id'))::uuid))
$$;

-- ───────────────────────────────────────────────────────────────────────────
-- S-20 · El supervisor solo ve a las personas de sus campañas.
create or replace function crm_privado.usuario_visible(p_usuario uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select crm_privado.es_admin()
      or p_usuario = crm_privado.yo()
      or (crm_privado.mi_rol() = 'supervisor' and (
            exists (select 1 from public.crm_campana_equipo e
                    where e.usuario_id = p_usuario and crm_privado.puede_gestionar(e.campana_id))
            or exists (select 1 from public.crm_campana_contactos cc
                       where cc.asesor_id = p_usuario and crm_privado.puede_gestionar(cc.campana_id))))
$$;

-- ───────────────────────────────────────────────────────────────────────────
-- D-02 · Nadie se cambia su propio rol, ni se desactiva o archiva a sí mismo.
create or replace function crm_privado.proteger_cambios_propios() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.id = crm_privado.yo() and (
       new.rol is distinct from old.rol
       or new.activo is distinct from old.activo
       or new.archivado is distinct from old.archivado) then
    raise exception 'No puede cambiar su propio rol ni quitarse el acceso. Pídalo a otro administrador.'
      using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists crm_proteger_cambios_propios on public.crm_usuarios;
create trigger crm_proteger_cambios_propios
  before update on public.crm_usuarios
  for each row execute function crm_privado.proteger_cambios_propios();

-- ───────────────────────────────────────────────────────────────────────────
-- S-04 · Un supervisor solo asigna a personas que ya están en el equipo de la
-- campaña. Agregar gente al equipo es tarea del administrador.
select crm_privado.tmp_parchear('public.crm_asignar(uuid[], uuid)'::regprocedure,
  $v$    raise exception 'Asesor no válido';
  end if;$v$,
  $v$    raise exception 'Asesor no válido';
  end if;
  if p_asesor is not null and not crm_privado.es_admin() and exists (
    select 1 from public.crm_campana_contactos cc
    where cc.id = any (p_casos) and not exists (
      select 1 from public.crm_campana_equipo e
      where e.campana_id = cc.campana_id and e.usuario_id = p_asesor)) then
    raise exception 'Esa persona no está en el equipo de la campaña. Pida a un administrador que la agregue.';
  end if;$v$);

select crm_privado.tmp_parchear('public.crm_repartir(uuid, uuid[], boolean)'::regprocedure,
  $v$    raise exception 'Hay asesores no válidos';
  end if;$v$,
  $v$    raise exception 'Hay asesores no válidos';
  end if;
  if not crm_privado.es_admin() and exists (
    select 1 from unnest(p_asesores) a
    where not exists (select 1 from public.crm_campana_equipo e
                      where e.campana_id = p_campana and e.usuario_id = a)) then
    raise exception 'Solo puede repartir entre personas del equipo de la campaña. Pida a un administrador que agregue a las demás.';
  end if;$v$);

select crm_privado.tmp_parchear('public.crm_reasignar_asesor(uuid, uuid, uuid[], boolean)'::regprocedure,
  $v$    raise exception 'Todos los destinos deben ser usuarios activos';
  end if;$v$,
  $v$    raise exception 'Todos los destinos deben ser usuarios activos';
  end if;
  if not crm_privado.es_admin() and exists (
    select 1 from unnest(p_destinos) d
    where not exists (select 1 from public.crm_campana_equipo e
                      where e.campana_id = p_campana and e.usuario_id = d)) then
    raise exception 'Solo puede reasignar a personas del equipo de la campaña. Pida a un administrador que agregue a las demás.';
  end if;$v$);

-- ───────────────────────────────────────────────────────────────────────────
-- A-01 · El cupón se asigna solo cuando el caso quedó en "Pagó / renovó" y
-- nadie más lo tiene abierto.
select crm_privado.tmp_parchear('public.crm_asignar_cupon(uuid)'::regprocedure,
  $v$  select * into v_cupon from public.crm_cupones
  where campana_id = v_caso.campana_id and estado = 'disponible'$v$,
  $v$  if v_caso.estado <> 'recuperado' then
    raise exception 'Registre primero la gestión «Pagó o renovó». El cupón se asigna cuando el cliente paga o renueva.';
  end if;
  if v_caso.tomado_por is not null and v_caso.tomado_por <> v_yo and v_caso.tomado_hasta > now() then
    raise exception 'Otra persona tiene abierto este contacto. Intente en unos minutos.';
  end if;

  select * into v_cupon from public.crm_cupones
  where campana_id = v_caso.campana_id and estado = 'disponible'$v$);

-- ───────────────────────────────────────────────────────────────────────────
-- A-02 · "Compromiso" exige monto. A-12 · El próximo contacto automático cae
-- en horario de llamadas (08:00–18:00 de Guatemala; si no, al día hábil
-- siguiente a las 9:00).
select crm_privado.tmp_parchear('crm_privado.gestion_antes()'::regprocedure,
  $v$  v_intentos int;
begin$v$,
  $v$  v_intentos int;
  v_local timestamp;
begin$v$);
select crm_privado.tmp_parchear('crm_privado.gestion_antes()'::regprocedure,
  $v$    raise exception 'Indique la fecha del compromiso';
  end if;$v$,
  $v$    raise exception 'Indique la fecha del compromiso';
  end if;
  if v_res.categoria = 'compromiso' and coalesce(new.compromiso_monto, 0) <= 0 then
    raise exception 'Indique el monto del compromiso';
  end if;$v$);
select crm_privado.tmp_parchear('crm_privado.gestion_antes()'::regprocedure,
  $v$    v_proximo := now() + make_interval(days => v_camp.dias_entre_intentos);$v$,
  $v$    v_local := (now() at time zone 'America/Guatemala') + make_interval(days => v_camp.dias_entre_intentos);
    if v_local::time < time '08:00' then
      v_local := v_local::date + time '09:00';
    elsif v_local::time >= time '18:00' then
      v_local := (v_local::date + 1) + time '09:00';
    end if;
    if extract(isodow from v_local) = 7 then
      v_local := (v_local::date + 1) + time '09:00';
    end if;
    v_proximo := v_local at time zone 'America/Guatemala';$v$);

-- ───────────────────────────────────────────────────────────────────────────
-- A-05 / S-01 · El bloqueo dura 5 minutos (la ficha lo renueva mientras está
-- abierta); si alguien cierra la pestaña, el contacto se libera pronto.
select crm_privado.tmp_parchear('public.crm_tomar_contacto(uuid)'::regprocedure,
  $v$interval '15 minutes'$v$, $v$interval '5 minutes'$v$);

-- A-15 · "Tomar siguiente" sigue un orden con sentido: lo que vence antes y,
-- a igualdad, el orden del ID de suscripción.
select crm_privado.tmp_parchear('public.crm_tomar_siguiente(uuid)'::regprocedure,
  $v$  order by cc.proximo_contacto_en nulls first, cc.creado_en, cc.id$v$,
  $v$  order by cc.proximo_contacto_en nulls first, k.vencimiento nulls last, k.id_suscripcion nulls last, cc.id$v$);
select crm_privado.tmp_parchear('public.crm_tomar_siguiente(uuid)'::regprocedure,
  $v$interval '15 minutes'$v$, $v$interval '5 minutes'$v$);

-- ───────────────────────────────────────────────────────────────────────────
-- A-07 / S-05 · La búsqueda ignora tildes ("maria" encuentra "María").
create extension if not exists unaccent with schema extensions;

create or replace function public.crm_buscar_casos(
  p_campana uuid default null, p_estado text default null, p_asesor uuid default null,
  p_sin_asignar boolean default false, p_texto text default null, p_pendientes boolean default false,
  p_pagina integer default 1, p_por_pagina integer default 50
) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_txt text := nullif(btrim(coalesce(p_texto, '')), '');
  v_patron text;
  v_dig text := regexp_replace(coalesce(p_texto, ''), '\D', '', 'g');
  v_total bigint; v_filas jsonb;
  v_lim int := least(greatest(p_por_pagina, 1), 200);
  v_off int := (greatest(p_pagina, 1) - 1) * least(greatest(p_por_pagina, 1), 200);
begin
  if v_txt is not null then
    v_patron := '%' || extensions.unaccent(
      replace(replace(replace(v_txt, '\', '\\'), '%', '\%'), '_', '\_')) || '%';
  end if;
  with base as (
    select * from public.crm_v_casos v
    where (p_campana is null or v.campana_id = p_campana)
      and (p_estado is null or v.estado = p_estado)
      and (not p_pendientes or v.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso'))
      and (p_asesor is null or v.asesor_id = p_asesor)
      and (not p_sin_asignar or v.asesor_id is null)
      and (v_patron is null
           or extensions.unaccent(v.nombre) ilike v_patron
           or v.id_suscripcion ilike v_patron
           or (length(v_dig) >= 4 and (v.telefono like '%' || v_dig || '%' or v.telefono2 like '%' || v_dig || '%')))
  )
  select (select count(*) from base),
         (select coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb) from (select * from base order by nombre, id limit v_lim offset v_off) p)
  into v_total, v_filas;
  return jsonb_build_object('total', v_total, 'filas', v_filas);
end $$;

-- ───────────────────────────────────────────────────────────────────────────
-- A-03 / S-02 · Las métricas de casos cuentan casos distintos, no gestiones.
-- D-09 · "Sin asignar" cuenta solo casos activos.
select crm_privado.tmp_parchear('public.crm_dashboard(uuid, uuid, date, date)'::regprocedure,
  $v$'sin_asignar', count(*) filter (where cc.asesor_id is null)$v$,
  $v$'sin_asignar', count(*) filter (where cc.asesor_id is null
      and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso'))$v$);
select crm_privado.tmp_parchear('public.crm_dashboard(uuid, uuid, date, date)'::regprocedure,
  $v$'compromisos_generados', count(*) filter (where g.categoria = 'compromiso'),$v$,
  $v$'compromisos_generados', count(distinct g.campana_contacto_id) filter (where g.categoria = 'compromiso'),
    'gestiones_compromiso', count(*) filter (where g.categoria = 'compromiso'),$v$);
select crm_privado.tmp_parchear('public.crm_dashboard(uuid, uuid, date, date)'::regprocedure,
  $v$'recuperaciones', count(*) filter (where g.categoria = 'exito'),$v$,
  $v$'recuperaciones', count(distinct g.campana_contacto_id) filter (where g.categoria = 'exito'),
    'gestiones_exito', count(*) filter (where g.categoria = 'exito'),$v$);
select crm_privado.tmp_parchear('public.crm_dashboard(uuid, uuid, date, date)'::regprocedure,
  $v$count(*) filter (where g.categoria = 'compromiso') as compromisos,$v$,
  $v$count(distinct g.campana_contacto_id) filter (where g.categoria = 'compromiso') as compromisos,$v$);
select crm_privado.tmp_parchear('public.crm_dashboard(uuid, uuid, date, date)'::regprocedure,
  $v$count(*) filter (where g.categoria in ('exito', 'actualizo_pago')) as recuperados,$v$,
  $v$count(distinct g.campana_contacto_id) filter (where g.categoria in ('exito', 'actualizo_pago')) as recuperados,$v$);
select crm_privado.tmp_parchear('public.crm_dashboard(uuid, uuid, date, date)'::regprocedure,
  $v$'monto_comprometido', coalesce(sum(g.compromiso_monto) filter (where g.categoria = 'compromiso'), 0),$v$,
  $v$'monto_comprometido', coalesce((
      select sum(u.compromiso_monto) from (
        select distinct on (g2.campana_contacto_id) g2.compromiso_monto
        from public.crm_gestiones g2
        where g2.campana_id = p_campana and g2.categoria = 'compromiso'
          and g2.fecha_hora >= v_ini and g2.fecha_hora < v_fin
          and (v_asesor is null or g2.asesor_id = v_asesor)
        order by g2.campana_contacto_id, g2.fecha_hora desc) u), 0),$v$);

-- ───────────────────────────────────────────────────────────────────────────
-- D-01 / S-03 · La carga guarda lo que el navegador descartó (duplicadas y con
-- error) y separa los contactos que pertenecen a una campaña que quien carga no
-- administra ("bloqueados"), con su ID para poder avisar.
alter table public.crm_cargas add column if not exists bloqueados int not null default 0;

drop function if exists public.crm_carga_iniciar(uuid, text, boolean);
create function public.crm_carga_iniciar(
  p_campana uuid, p_archivo text, p_base_completa boolean default false,
  p_invalidos_previos int default 0, p_duplicados_previos int default 0
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
  v_inv int := least(greatest(coalesce(p_invalidos_previos, 0), 0), 1000000);
  v_dup int := least(greatest(coalesce(p_duplicados_previos, 0), 0), 1000000);
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if not crm_privado.puede_gestionar(p_campana) then raise exception 'No tiene acceso a esta campaña' using errcode = '42501'; end if;
  if not exists (select 1 from public.crm_campanas c where c.id = p_campana) then
    raise exception 'Campaña no encontrada';
  end if;
  if exists (select 1 from public.crm_campanas c where c.id = p_campana and c.archivada) then
    raise exception 'La campaña está archivada. Restáurela antes de cargar una base.';
  end if;
  insert into public.crm_cargas (campana_id, archivo, usuario_id, base_completa, total_filas, invalidos, duplicados)
  values (p_campana, left(p_archivo, 200), crm_privado.yo(), coalesce(p_base_completa, false),
          v_inv + v_dup, v_inv, v_dup)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.crm_carga_iniciar(uuid, text, boolean, int, int) from public, anon;
grant execute on function public.crm_carga_iniciar(uuid, text, boolean, int, int) to authenticated;

select crm_privado.tmp_parchear('public.crm_carga_lote(uuid, jsonb)'::regprocedure,
  $v$  v_nuevos int := 0; v_act int := 0; v_react int := 0;$v$,
  $v$  v_nuevos int := 0; v_act int := 0; v_react int := 0;
  v_bloq int := 0; v_bloq_ids jsonb := '[]'::jsonb;$v$);
select crm_privado.tmp_parchear('public.crm_carga_lote(uuid, jsonb)'::regprocedure,
  $v$  delete from pg_temp.crm_lote l
  where l.contacto_id is not null and exists (
    select 1 from public.crm_campana_contactos x
    where x.contacto_id = l.contacto_id and not crm_privado.puede_gestionar(x.campana_id));
  get diagnostics v_dup2 = row_count;
  v_inval := v_inval + v_dup2;$v$,
  $v$  with d as (
    delete from pg_temp.crm_lote l
    where l.contacto_id is not null and exists (
      select 1 from public.crm_campana_contactos x
      where x.contacto_id = l.contacto_id and not crm_privado.puede_gestionar(x.campana_id))
    returning coalesce(l.id_suscripcion, l.telefono) as clave
  )
  select count(*), coalesce((select jsonb_agg(c.clave) from (select clave from d limit 200) c), '[]'::jsonb)
  into v_bloq, v_bloq_ids from d;$v$);
select crm_privado.tmp_parchear('public.crm_carga_lote(uuid, jsonb)'::regprocedure,
  $v$    invalidos = invalidos + v_inval
  where id = p_carga;$v$,
  $v$    invalidos = invalidos + v_inval,
    bloqueados = bloqueados + v_bloq
  where id = p_carga;$v$);
select crm_privado.tmp_parchear('public.crm_carga_lote(uuid, jsonb)'::regprocedure,
  $v$'reactivados', v_react, 'duplicados', v_dup, 'invalidos', v_inval);$v$,
  $v$'reactivados', v_react, 'duplicados', v_dup, 'invalidos', v_inval,
    'bloqueados', v_bloq, 'bloqueados_ids', v_bloq_ids);$v$);

select crm_privado.tmp_parchear('public.crm_carga_finalizar(uuid)'::regprocedure,
  $v$'invalidos', v_carga.invalidos, 'resueltos', v_res, 'base_completa', v_carga.base_completa));$v$,
  $v$'invalidos', v_carga.invalidos, 'bloqueados', v_carga.bloqueados, 'resueltos', v_res,
      'base_completa', v_carga.base_completa));$v$);
select crm_privado.tmp_parchear('public.crm_carga_finalizar(uuid)'::regprocedure,
  $v$'duplicados', v_carga.duplicados, 'invalidos', v_carga.invalidos, 'resueltos', v_res);$v$,
  $v$'duplicados', v_carga.duplicados, 'invalidos', v_carga.invalidos,
    'bloqueados', v_carga.bloqueados, 'resueltos', v_res);$v$);

-- D-08 · Antes de una "base completa", cuántos casos pendientes se resolverían.
-- p_claves: arreglo de {id_suscripcion, telefono} de las filas válidas del archivo.
create or replace function public.crm_carga_previa(p_campana uuid, p_claves jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_pend int; v_res int;
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if not crm_privado.puede_gestionar(p_campana) then raise exception 'No tiene acceso a esta campaña' using errcode = '42501'; end if;
  if jsonb_typeof(p_claves) <> 'array' then raise exception 'Formato no válido'; end if;

  with f as (
    select nullif(btrim(coalesce(x ->> 'id_suscripcion', '')), '') as id_suscripcion,
           crm_privado.normalizar_telefono(x ->> 'telefono') as telefono
    from jsonb_array_elements(p_claves) x
  ), pend as (
    select k.id_suscripcion, k.telefono
    from public.crm_campana_contactos cc
    join public.crm_contactos k on k.id = cc.contacto_id
    where cc.campana_id = p_campana
      and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso', 'agotado')
  )
  select count(*),
         count(*) filter (where not exists (
           select 1 from f
           where (f.id_suscripcion is not null and f.id_suscripcion = pend.id_suscripcion)
              or (f.telefono is not null and f.telefono = pend.telefono)))
  into v_pend, v_res
  from pend;
  return jsonb_build_object('pendientes', v_pend, 'se_resolverian', v_res);
end $$;
revoke all on function public.crm_carga_previa(uuid, jsonb) from public, anon;
grant execute on function public.crm_carga_previa(uuid, jsonb) to authenticated;

-- ───────────────────────────────────────────────────────────────────────────
-- S-17 · Importar canjes: devuelve los códigos como venían en el archivo y
-- cuenta los cupones canjeados que nunca se asignaron a un contacto.
create or replace function public.crm_importar_canjes(p_filas jsonb, p_campana uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_act int := 0; v_ya int := 0; v_sin int := 0; v_no jsonb; v_sin_asignar jsonb;
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if p_campana is null and not crm_privado.es_admin() then raise exception 'Elija la campaña de los cupones'; end if;
  if p_campana is not null and not crm_privado.puede_gestionar(p_campana) then raise exception 'No tiene acceso a esta campaña' using errcode = '42501'; end if;
  perform set_config('crm.omitir_auditoria', 'on', true);

  with f as (
    select distinct on (lower(btrim(x ->> 'codigo')))
      lower(btrim(x ->> 'codigo')) as codigo,
      btrim(x ->> 'codigo') as original,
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
      and (p_campana is null or c.campana_id = p_campana)
    returning c.id, c.codigo, c.contacto_id
  )
  select
    (select count(*) from upd),
    (select count(*) from canj join public.crm_cupones c on lower(c.codigo) = canj.codigo and c.estado = 'canjeado'
       and (p_campana is null or c.campana_id = p_campana)),
    (select count(*) from f where f.codigo not in (select codigo from canj)),
    (select coalesce(jsonb_agg(f.original), '[]'::jsonb) from f
       where not exists (select 1 from public.crm_cupones c where lower(c.codigo) = f.codigo
         and (p_campana is null or c.campana_id = p_campana))),
    (select coalesce(jsonb_agg(upd.codigo), '[]'::jsonb) from upd where upd.contacto_id is null)
  into v_act, v_ya, v_sin, v_no, v_sin_asignar;

  perform set_config('crm.omitir_auditoria', 'off', true);
  perform crm_privado.registrar_auditoria('importar_canjes', 'crm_cupones', p_campana::text,
    jsonb_build_object('canjeados', v_act, 'ya_canjeados', v_ya, 'sin_canjear', v_sin,
      'no_encontrados', jsonb_array_length(v_no), 'canjeados_sin_asignar', jsonb_array_length(v_sin_asignar)));
  return jsonb_build_object('canjeados', v_act, 'ya_canjeados', v_ya, 'sin_canjear', v_sin,
    'no_encontrados', v_no, 'canjeados_sin_asignar', v_sin_asignar);
end $$;

-- S-18 · Importar refuerzos: dice qué filas no coincidieron.
create or replace function public.crm_importar_refuerzos(p_campana uuid, p_filas jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ins int := 0; v_total int := 0; v_sin int := 0; v_sin_ids jsonb; v_yo uuid := crm_privado.yo();
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if not crm_privado.puede_gestionar(p_campana) then raise exception 'No tiene acceso a esta campaña' using errcode = '42501'; end if;
  perform set_config('crm.omitir_auditoria', 'on', true);

  with f as (
    select
      nullif(btrim(coalesce(x ->> 'id_suscripcion', '')), '') as id_suscripcion,
      crm_privado.normalizar_telefono(x ->> 'telefono') as telefono,
      coalesce(nullif(btrim(coalesce(x ->> 'id_suscripcion', '')), ''),
               nullif(btrim(coalesce(x ->> 'telefono', '')), ''), '(fila sin ID ni teléfono)') as clave,
      case when (x ->> 'fecha') ~ '^\d{4}-\d{2}-\d{2}' then left(x ->> 'fecha', 10)::date
        else (now() at time zone 'America/Guatemala')::date end as fecha
    from jsonb_array_elements(p_filas) x
  ), m as (
    select f.fecha, f.clave, (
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
  select (select count(*) from ins), (select count(*) from m), (select count(*) from m where contacto_id is null),
         (select coalesce(jsonb_agg(s.clave), '[]'::jsonb) from (select clave from m where contacto_id is null limit 200) s)
  into v_ins, v_total, v_sin, v_sin_ids;

  perform set_config('crm.omitir_auditoria', 'off', true);
  perform crm_privado.registrar_auditoria('importar_refuerzos', 'crm_campanas', p_campana::text,
    jsonb_build_object('filas', v_total, 'registrados', v_ins, 'sin_coincidencia', v_sin));
  return jsonb_build_object('filas', v_total, 'registrados', v_ins, 'sin_coincidencia', v_sin,
    'sin_coincidencia_ids', v_sin_ids);
end $$;

-- ───────────────────────────────────────────────────────────────────────────
-- D-10 / S-19 · Nombres legibles para el Historial: personas (también las
-- archivadas, solo para el administrador) y contactos como "Nombre (ID)".
create or replace function public.crm_nombres(p_usuarios uuid[] default '{}', p_contactos uuid[] default '{}')
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_u jsonb; v_c jsonb;
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  select coalesce(jsonb_object_agg(u.id, u.nombre || ' (' || u.email || ')'), '{}'::jsonb) into v_u
  from public.crm_usuarios u
  where u.id = any (coalesce(p_usuarios, '{}')) and crm_privado.usuario_visible(u.id);

  select coalesce(jsonb_object_agg(k.id, k.nombre || coalesce(' (' || k.id_suscripcion || ')', '')), '{}'::jsonb) into v_c
  from public.crm_contactos k
  where k.id = any (coalesce(p_contactos, '{}')) and crm_privado.contacto_visible(k.id);

  -- También se aceptan IDs de caso (campaña-contacto).
  select v_c || coalesce(jsonb_object_agg(cc.id, k.nombre || coalesce(' (' || k.id_suscripcion || ')', '')), '{}'::jsonb)
  into v_c
  from public.crm_campana_contactos cc join public.crm_contactos k on k.id = cc.contacto_id
  where cc.id = any (coalesce(p_contactos, '{}')) and crm_privado.puede_gestionar(cc.campana_id);

  return jsonb_build_object('usuarios', v_u, 'contactos', v_c);
end $$;
revoke all on function public.crm_nombres(uuid[], uuid[]) from public, anon;
grant execute on function public.crm_nombres(uuid[], uuid[]) to authenticated;

-- ───────────────────────────────────────────────────────────────────────────
-- D-23 · No se repiten resultados ni motivos que solo cambian mayúsculas o espacios.
create unique index if not exists crm_resultados_nombre_unico
  on public.crm_resultados (lower(btrim(nombre)));
create unique index if not exists crm_motivos_nombre_unico
  on public.crm_motivos (lower(btrim(nombre)));

drop function crm_privado.tmp_parchear(regprocedure, text, text);
