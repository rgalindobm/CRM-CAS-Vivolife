-- CRM CAS · 21 · Rutas de atención por loop y envío por lotes a proveedores de voz
--  1. Ruta del loop: solo personas, solo un canal (agente de voz / WhatsApp), o el canal primero y
--     las personas después: lo que el canal califica como exitoso pasa a la bandeja humana, de primero.
--  2. Lotes: un proveedor que trabaja por campañas (sube una audiencia y llama en su horario) pide
--     un lote de casos en vez de uno por uno, y devuelve los resultados con el mismo caso_id.

-- ---------------------------------------------------------------- 1. ruta del loop
alter table public.crm_reglas
  -- Con asignación a un canal: los casos que el canal califica como exitosos pasan a personas.
  add column traspaso_a_humano boolean not null default false,
  -- Qué resultados del canal cuentan como exitosos (categorías de resultado).
  add column traspaso_categorias text[] not null default array['contactado', 'seguimiento', 'compromiso'],
  -- Lo que el canal agota sin lograr contacto: ¿pasa a personas o se queda agotado?
  add column agotados_a_humano boolean not null default false;

alter table public.crm_campana_contactos
  add column calificado_en timestamptz,
  add column calificado_por uuid references public.crm_canales (id) on delete set null,
  add column calificado_resumen text,
  add column enviado_canal_en timestamptz;

-- Un proveedor por campañas puede tener el caso reservado hasta 3 días (antes el máximo eran 4 horas).
alter table public.crm_canales drop constraint crm_canales_minutos_bloqueo_check;
alter table public.crm_canales add constraint crm_canales_minutos_bloqueo_check
  check (minutos_bloqueo between 1 and 4320);

create or replace view public.crm_v_casos with (security_invoker = true) as
select
  cc.id, cc.campana_id, c.nombre as campana, c.tipo as campana_tipo, c.estado as campana_estado, c.max_intentos,
  cc.contacto_id, k.id_suscripcion, k.nombre, k.telefono, k.telefono2, k.correo, k.plan, k.vencimiento,
  k.estado_tarjeta, k.no_contactar, cc.asesor_id,
  crm_privado.nombre_usuario(cc.asesor_id) as asesor,
  cc.estado, cc.intentos, cc.contactado, cc.ultima_gestion_en, cc.ultimo_resultado_id,
  r.nombre as ultimo_resultado, cc.proximo_contacto_en, cc.compromiso_monto, cc.compromiso_fecha,
  cc.monto_pendiente, cc.monto_recuperado, cc.datos_extra, cc.tomado_por, cc.tomado_hasta, cc.creado_en,
  c.producto_id, p.nombre as producto, cc.origen, cc.senal_tipo, cc.segmento, cc.prioridad, cc.ultima_senal_en,
  cc.escalado_en, cc.escalado_motivo, crm_privado.es_canal(cc.asesor_id) as asesor_es_canal, cc.regla_id,
  cc.calificado_en, cc.calificado_resumen,
  (select ca.nombre from public.crm_canales ca where ca.id = cc.calificado_por) as calificado_por
from public.crm_campana_contactos cc
join public.crm_campanas c on c.id = cc.campana_id
join public.crm_productos p on p.id = c.producto_id
join public.crm_contactos k on k.id = cc.contacto_id
left join public.crm_resultados r on r.id = cc.ultimo_resultado_id;

-- Pasa un caso del canal a la bandeja humana de su campaña, de primero (no es un escalamiento:
-- no hubo problema, el canal ya hizo su parte).
create or replace function crm_privado.traspasar_a_humano(p_caso uuid, p_canal uuid, p_resumen text, p_calificado boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_caso public.crm_campana_contactos;
begin
  select * into v_caso from public.crm_campana_contactos where id = p_caso for update;
  if not found or v_caso.estado = 'no_contactar' then return; end if;
  perform set_config('crm.omitir_auditoria', 'on', true);
  perform set_config('crm.interno', 'on', true);
  update public.crm_campana_contactos cc set
    asesor_id = null,
    estado = case when cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso') then cc.estado else 'en_gestion' end,
    intentos = case when p_calificado then cc.intentos else 0 end,
    prioridad = case when p_calificado then 1 else cc.prioridad end,
    proximo_contacto_en = now(), tomado_por = null, tomado_hasta = null, resuelto_en = null,
    calificado_en = case when p_calificado then now() else cc.calificado_en end,
    calificado_por = case when p_calificado then p_canal else cc.calificado_por end,
    calificado_resumen = case when p_calificado then nullif(left(btrim(coalesce(p_resumen, '')), 1000), '') else cc.calificado_resumen end
  where cc.id = p_caso;
  perform set_config('crm.omitir_auditoria', 'off', true);
  perform set_config('crm.interno', 'off', true);
end $$;

-- Después de cada gestión (reemplaza la de crm_18 y agrega el traspaso).
create or replace function crm_privado.gestion_despues() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m public.crm_motivos; v_caso public.crm_campana_contactos; r public.crm_reglas; v_escalado boolean := false;
begin
  if new.canal_id is null then
    update public.crm_escalamientos e set estado = 'atendido', atendido_por = new.asesor_id, atendido_en = now()
    where e.estado = 'pendiente' and (e.caso_id = new.campana_contacto_id or e.caso_destino_id = new.campana_contacto_id);
  end if;
  if new.motivo_id is not null and new.categoria <> 'no_contactar' then
    select * into m from public.crm_motivos where id = new.motivo_id;
    -- A la cola humana solo escala lo que registró un canal; a un destino concreto, cualquiera.
    if m.escala_siempre and (m.escala_destino_id is not null or new.canal_id is not null)
       and not exists (select 1 from public.crm_escalamientos e
                       where e.caso_id = new.campana_contacto_id and e.estado = 'pendiente') then
      perform crm_privado.escalar(new.campana_contacto_id,
        (select d.id from public.crm_destinos d where d.id = m.escala_destino_id and d.activo),
        'Motivo: ' || m.nombre, new.comentario, new.asesor_id, new.canal_id);
      v_escalado := true;
    end if;
  end if;

  -- Ruta «canal primero, personas después».
  if new.canal_id is not null and not v_escalado then
    select * into v_caso from public.crm_campana_contactos where id = new.campana_contacto_id;
    select * into r from public.crm_reglas where id = v_caso.regla_id;
    if r.id is not null and crm_privado.es_canal(v_caso.asesor_id) then
      if r.traspaso_a_humano and v_caso.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
         and (new.categoria = any (r.traspaso_categorias)
              or coalesce((new.detalle ->> 'exitoso')::boolean, false)) then
        perform crm_privado.traspasar_a_humano(v_caso.id, new.canal_id, new.comentario, true);
      elsif r.agotados_a_humano and v_caso.estado = 'agotado' then
        perform crm_privado.traspasar_a_humano(v_caso.id, new.canal_id, null, false);
      end if;
    end if;
  end if;
  return null;
end $$;

create or replace function public.crm_guardar_regla(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_campana uuid := (p ->> 'campana_id')::uuid;
  v_producto uuid;
  v_tipo text := lower(btrim(p ->> 'senal_tipo'));
  v_segmento text := nullif(btrim(coalesce(p ->> 'segmento', '')), '');
  v_accion text := coalesce(nullif(p ->> 'accion', ''), 'abrir');
  v_asignacion text := coalesce(nullif(p ->> 'asignacion', ''), 'cola');
  v_canal uuid := nullif(p ->> 'canal_id', '')::uuid;
  v_descripcion text := nullif(btrim(coalesce(p ->> 'descripcion', '')), '');
  v_traspaso boolean := coalesce((p ->> 'traspaso_a_humano')::boolean, false);
  v_agotados boolean := coalesce((p ->> 'agotados_a_humano')::boolean, false);
  v_cats text[];
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede crear o editar reglas' using errcode = '42501';
  end if;
  select c.producto_id into v_producto from public.crm_campanas c where c.id = v_campana;
  if v_producto is null then raise exception 'Campaña no encontrada'; end if;
  -- Una regla que cierra casos no asigna a nadie.
  if v_accion = 'cerrar' then v_asignacion := 'cola'; end if;
  if v_asignacion <> 'canal' then v_canal := null; v_traspaso := false; v_agotados := false; end if;
  if v_asignacion = 'canal' and v_canal is null then raise exception 'Elija el canal que atenderá los casos'; end if;
  if jsonb_typeof(p -> 'traspaso_categorias') = 'array' then
    select array_agg(x) into v_cats from jsonb_array_elements_text(p -> 'traspaso_categorias') x
    where x in ('contactado', 'seguimiento', 'compromiso', 'sin_contacto');
  end if;
  v_cats := coalesce(v_cats, array['contactado', 'seguimiento', 'compromiso']);

  if v_id is null then
    insert into public.crm_reglas (
      producto_id, nombre, senal_tipo, segmento, campana_id, prioridad, asignacion, dias_reapertura, activa,
      creado_por, accion, canal_id, familia, descripcion, traspaso_a_humano, traspaso_categorias, agotados_a_humano)
    values (
      v_producto, btrim(p ->> 'nombre'), v_tipo, v_segmento, v_campana,
      coalesce(nullif(p ->> 'prioridad', '')::int, 100), v_asignacion,
      nullif(p ->> 'dias_reapertura', '')::int,
      coalesce((p ->> 'activa')::boolean, true), crm_privado.yo(), v_accion, v_canal,
      coalesce(nullif(p ->> 'familia', ''), 'reactivo'), v_descripcion, v_traspaso, v_cats, v_agotados)
    returning id into v_id;
  else
    update public.crm_reglas set
      producto_id = v_producto, nombre = btrim(p ->> 'nombre'), senal_tipo = v_tipo, segmento = v_segmento,
      campana_id = v_campana,
      prioridad = coalesce(nullif(p ->> 'prioridad', '')::int, 100),
      asignacion = v_asignacion, canal_id = v_canal, accion = v_accion,
      dias_reapertura = nullif(p ->> 'dias_reapertura', '')::int,
      activa = coalesce((p ->> 'activa')::boolean, activa),
      familia = coalesce(nullif(p ->> 'familia', ''), familia),
      descripcion = case when p ? 'descripcion' then v_descripcion else descripcion end,
      traspaso_a_humano = case when p ? 'traspaso_a_humano' or v_asignacion <> 'canal' then v_traspaso else traspaso_a_humano end,
      agotados_a_humano = case when p ? 'agotados_a_humano' or v_asignacion <> 'canal' then v_agotados else agotados_a_humano end,
      traspaso_categorias = case when p ? 'traspaso_categorias' then v_cats else traspaso_categorias end
    where id = v_id;
    if not found then raise exception 'Regla no encontrada'; end if;
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------- 2. lotes para proveedores por campañas
-- Entrega hasta p_max casos del canal (opcionalmente de una campaña o de un loop) y los reserva.
-- El proveedor los carga como audiencia y devuelve cada resultado con «resultado» y el mismo caso_id.
create or replace function public.crm_agente_lote(
  p_llave text, p_campana uuid default null, p_regla uuid default null, p_max int default 200
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.crm_canales := crm_privado.canal_de_llave(p_llave);
  v_ids uuid[];
  v_r jsonb;
begin
  perform set_config('crm.omitir_auditoria', 'on', true);
  update public.crm_canales set ultimo_uso_en = now() where id = c.id;
  perform set_config('crm.omitir_auditoria', 'off', true);

  select array_agg(t.id) into v_ids from (
    select cc.id
    from public.crm_campana_contactos cc
    join public.crm_campanas ca on ca.id = cc.campana_id and ca.estado = 'activa' and not ca.archivada
    join public.crm_contactos k on k.id = cc.contacto_id and not k.no_contactar and k.telefono is not null
    where cc.asesor_id = c.usuario_id
      and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
      and (cc.proximo_contacto_en is null or cc.proximo_contacto_en <= now())
      and (cc.tomado_por is null or cc.tomado_hasta < now())
      and (p_campana is null or cc.campana_id = p_campana)
      and (p_regla is null or cc.regla_id = p_regla)
    order by cc.prioridad, cc.proximo_contacto_en nulls first, cc.creado_en, cc.id
    limit least(greatest(coalesce(p_max, 200), 1), 1000)
    for update of cc skip locked) t;
  if v_ids is null then return jsonb_build_object('casos', '[]'::jsonb, 'reservado_hasta', null); end if;

  update public.crm_campana_contactos
  set tomado_por = c.usuario_id, tomado_hasta = now() + make_interval(mins => c.minutos_bloqueo), enviado_canal_en = now()
  where id = any (v_ids);

  select jsonb_agg(jsonb_build_object(
      'caso_id', cc.id, 'nombre', k.nombre, 'telefono', k.telefono, 'telefono2', k.telefono2,
      'producto', p.nombre, 'campana', ca.nombre, 'loop', g.nombre, 'familia', g.familia,
      'senal', cc.senal_tipo, 'segmento', cc.segmento, 'monto_mensual', cc.monto_pendiente,
      'intentos', cc.intentos, 'max_intentos', ca.max_intentos, 'datos', cc.datos_extra)
    order by cc.prioridad, cc.creado_en)
  into v_r
  from public.crm_campana_contactos cc
  join public.crm_campanas ca on ca.id = cc.campana_id
  join public.crm_productos p on p.id = ca.producto_id
  join public.crm_contactos k on k.id = cc.contacto_id
  left join public.crm_reglas g on g.id = cc.regla_id
  where cc.id = any (v_ids);

  return jsonb_build_object('casos', v_r,
    'reservado_hasta', now() + make_interval(mins => c.minutos_bloqueo),
    'horario', jsonb_build_object('desde', c.hora_inicio, 'hasta', c.hora_fin, 'domingos', c.domingos,
                                  'zona', 'America/Guatemala'));
end $$;

-- ---------------------------------------------------------------- tablero: qué tiene el canal y qué calificó
drop function public.crm_tablero_loops();
create function public.crm_tablero_loops()
returns table (
  regla_id uuid, nombre text, familia text, descripcion text, senal_tipo text, segmento text, activa boolean,
  producto_id uuid, producto text, campana_id uuid, campana text, canal text,
  personas bigint, valor_mensual numeric, sin_gestionar bigint, gestionados bigint, contactados bigint,
  en_seguimiento bigint, denegados bigint, recuperados bigint, agotados bigint, escalados bigint,
  monto_recuperado numeric, ultima_senal timestamptz,
  prioridad int, asignacion text, traspaso_a_humano boolean, con_canal bigint, calificados bigint)
language sql stable security definer set search_path = '' as $$
  select g.id, g.nombre, g.familia, g.descripcion, g.senal_tipo, g.segmento, g.activa,
    g.producto_id, p.nombre, g.campana_id, c.nombre, ca.nombre,
    count(cc.id),
    coalesce(sum(cc.monto_pendiente), 0),
    count(cc.id) filter (where cc.intentos = 0 and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')),
    count(cc.id) filter (where cc.intentos > 0),
    count(cc.id) filter (where cc.contactado),
    count(cc.id) filter (where cc.estado in ('seguimiento', 'compromiso')),
    count(cc.id) filter (where cc.estado in ('no_interesado', 'cancelado', 'no_contactar')),
    count(cc.id) filter (where cc.estado in ('recuperado', 'metodo_actualizado')),
    count(cc.id) filter (where cc.estado = 'agotado'),
    count(cc.id) filter (where cc.escalado_en is not null),
    coalesce(sum(cc.monto_recuperado), 0),
    max(cc.ultima_senal_en),
    g.prioridad, g.asignacion, g.traspaso_a_humano,
    count(cc.id) filter (where crm_privado.es_canal(cc.asesor_id)
                         and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')),
    count(cc.id) filter (where cc.calificado_en is not null)
  from public.crm_reglas g
  join public.crm_productos p on p.id = g.producto_id
  join public.crm_campanas c on c.id = g.campana_id
  left join public.crm_canales ca on ca.id = g.canal_id
  left join public.crm_campana_contactos cc on cc.regla_id = g.id
  where g.accion = 'abrir'
    and crm_privado.puede_gestionar(g.campana_id)
    and crm_privado.en_producto_actual(g.producto_id)
    and (not c.archivada or crm_privado.ver_archivados())
  group by g.id, p.nombre, c.nombre, ca.nombre
  order by p.nombre, g.prioridad, g.familia, g.nombre
$$;

-- ---------------------------------------------------------------- quién puede ejecutar qué
revoke all on function public.crm_agente_lote(text, uuid, uuid, int) from public, anon, authenticated;
grant execute on function public.crm_agente_lote(text, uuid, uuid, int) to service_role;
revoke all on function public.crm_tablero_loops() from public, anon;
grant execute on function public.crm_tablero_loops() to authenticated, service_role;
revoke all on function crm_privado.traspasar_a_humano(uuid, uuid, text, boolean) from public, anon, authenticated;
