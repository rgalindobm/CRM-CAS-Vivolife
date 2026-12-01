-- CRM CAS · 05 · Dashboard por campaña y exportaciones (con registro)

create or replace function public.crm_dashboard(
  p_campana uuid,
  p_asesor uuid default null,
  p_desde date default null,
  p_hasta date default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_yo uuid := crm_privado.yo();
  v_asesor uuid := p_asesor;
  v_c public.crm_campanas;
  v_hoy date := (now() at time zone 'America/Guatemala')::date;
  v_ini timestamptz;
  v_fin timestamptz;
  v_foto jsonb; v_periodo jsonb; v_cumplidos int; v_resueltos jsonb;
  v_por_dia jsonb; v_por_asesor jsonb; v_por_resultado jsonb; v_por_motivo jsonb;
  v_cupones jsonb; v_mora jsonb; v_tarjetas jsonb; v_meta jsonb; v_embudo jsonb;
  v_gest_hoy int; v_recuperados int; v_dias_trans int; v_dias_tot int; v_proy numeric;
begin
  if v_yo is null then raise exception 'Sin acceso al CRM' using errcode = '42501'; end if;
  if not crm_privado.es_gestor() then v_asesor := v_yo; end if;

  select * into v_c from public.crm_campanas where id = p_campana;
  if not found then raise exception 'Campaña no encontrada'; end if;

  v_ini := case when p_desde is null then '-infinity'::timestamptz
                else p_desde::timestamp at time zone 'America/Guatemala' end;
  v_fin := case when p_hasta is null then 'infinity'::timestamptz
                else (p_hasta + 1)::timestamp at time zone 'America/Guatemala' end;

  -- Foto actual de la base.
  select jsonb_build_object(
    'base', count(*),
    'sin_asignar', count(*) filter (where cc.asesor_id is null),
    'gestionados', count(*) filter (where cc.intentos > 0),
    'contactados', count(*) filter (where cc.contactado),
    'sin_contacto', count(*) filter (where cc.intentos > 0 and not cc.contactado),
    'intentos_promedio', coalesce(round(avg(cc.intentos) filter (where cc.intentos > 0), 2), 0),
    'nuevos', count(*) filter (where cc.estado = 'nuevo'),
    'en_gestion', count(*) filter (where cc.estado = 'en_gestion'),
    'seguimiento', count(*) filter (where cc.estado = 'seguimiento'),
    'compromiso', count(*) filter (where cc.estado = 'compromiso'),
    'compromisos_vencidos', count(*) filter (where cc.estado = 'compromiso' and cc.compromiso_fecha < v_hoy),
    'pendientes', count(*) filter (where cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')),
    'agotados', count(*) filter (where cc.estado = 'agotado'),
    'recuperados', count(*) filter (where cc.estado = 'recuperado'),
    'metodo_actualizado', count(*) filter (where cc.estado = 'metodo_actualizado'),
    'resueltos', count(*) filter (where cc.estado = 'resuelto'),
    'resueltos_con_gestion', count(*) filter (where cc.estado = 'resuelto' and cc.contactado),
    'no_interesados', count(*) filter (where cc.estado = 'no_interesado'),
    'cancelados', count(*) filter (where cc.estado = 'cancelado'),
    'no_contactar', count(*) filter (where cc.estado = 'no_contactar'),
    'con_compromiso', count(*) filter (where cc.compromiso_en is not null),
    'compromisos_cumplidos', count(*) filter (where cc.compromiso_en is not null and cc.compromiso_cumplido),
    'monto_base', coalesce(sum(cc.monto_pendiente), 0),
    'monto_pendiente', coalesce(sum(cc.monto_pendiente) filter (
      where cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso', 'agotado')), 0),
    'monto_comprometido', coalesce(sum(cc.compromiso_monto) filter (where cc.estado = 'compromiso'), 0),
    'monto_recuperado', coalesce(sum(cc.monto_recuperado), 0)
  ) into v_foto
  from public.crm_campana_contactos cc
  where cc.campana_id = p_campana and (v_asesor is null or cc.asesor_id = v_asesor);

  -- Actividad del periodo (por gestiones).
  select jsonb_build_object(
    'gestiones', count(*),
    'casos_gestionados', count(distinct g.campana_contacto_id),
    'casos_contactados', count(distinct g.campana_contacto_id) filter (where g.categoria <> 'sin_contacto'),
    'gestiones_sin_contacto', count(*) filter (where g.categoria = 'sin_contacto'),
    'compromisos_generados', count(*) filter (where g.categoria = 'compromiso'),
    'monto_comprometido', coalesce(sum(g.compromiso_monto) filter (where g.categoria = 'compromiso'), 0),
    'recuperaciones', count(*) filter (where g.categoria = 'exito'),
    'metodos_actualizados', count(*) filter (where g.categoria = 'actualizo_pago'),
    'monto_recuperado', coalesce(sum(g.monto_recuperado), 0),
    'no_interesados', count(*) filter (where g.categoria = 'no_interesado'),
    'cancelados', count(*) filter (where g.categoria = 'cancelado'),
    'no_contactar', count(*) filter (where g.categoria = 'no_contactar')
  ) into v_periodo
  from public.crm_gestiones g
  where g.campana_id = p_campana and g.fecha_hora >= v_ini and g.fecha_hora < v_fin
    and (v_asesor is null or g.asesor_id = v_asesor);

  -- Compromisos del periodo que luego se cumplieron.
  select count(*) into v_cumplidos
  from public.crm_campana_contactos cc
  where cc.campana_id = p_campana and cc.compromiso_cumplido
    and (v_asesor is null or cc.asesor_id = v_asesor)
    and exists (
      select 1 from public.crm_gestiones g
      where g.campana_contacto_id = cc.id and g.categoria = 'compromiso'
        and g.fecha_hora >= v_ini and g.fecha_hora < v_fin);

  -- Casos resueltos por la base en el periodo.
  select jsonb_build_object(
    'total', count(*),
    'con_gestion', count(*) filter (where cc.contactado),
    'monto_con_gestion', coalesce(sum(cc.monto_recuperado) filter (where cc.contactado), 0)
  ) into v_resueltos
  from public.crm_campana_contactos cc
  where cc.campana_id = p_campana and cc.estado = 'resuelto'
    and cc.resuelto_en >= v_ini and cc.resuelto_en < v_fin
    and (v_asesor is null or cc.asesor_id = v_asesor);

  v_periodo := v_periodo || jsonb_build_object(
    'compromisos_cumplidos', v_cumplidos,
    'resueltos_base', v_resueltos);

  -- Por día (hora de Guatemala).
  select coalesce(jsonb_agg(to_jsonb(d) order by d.fecha), '[]'::jsonb) into v_por_dia
  from (
    select (g.fecha_hora at time zone 'America/Guatemala')::date as fecha,
      count(*) as gestiones,
      count(distinct g.campana_contacto_id) filter (where g.categoria <> 'sin_contacto') as contactados,
      count(*) filter (where g.categoria = 'compromiso') as compromisos,
      count(*) filter (where g.categoria in ('exito', 'actualizo_pago')) as recuperados,
      coalesce(sum(g.monto_recuperado), 0) as monto_recuperado
    from public.crm_gestiones g
    where g.campana_id = p_campana and g.fecha_hora >= v_ini and g.fecha_hora < v_fin
      and (v_asesor is null or g.asesor_id = v_asesor)
    group by 1
  ) d;

  -- Por asesor.
  select coalesce(jsonb_agg(to_jsonb(a) order by a.gestiones desc, a.asesor), '[]'::jsonb) into v_por_asesor
  from (
    select u.id as asesor_id, u.nombre as asesor,
      count(*) as gestiones,
      count(distinct g.campana_contacto_id) as casos,
      count(distinct g.campana_contacto_id) filter (where g.categoria <> 'sin_contacto') as contactados,
      count(*) filter (where g.categoria = 'compromiso') as compromisos,
      count(*) filter (where g.categoria in ('exito', 'actualizo_pago')) as recuperados,
      coalesce(sum(g.monto_recuperado), 0) as monto_recuperado
    from public.crm_gestiones g
    join public.crm_usuarios u on u.id = g.asesor_id
    where g.campana_id = p_campana and g.fecha_hora >= v_ini and g.fecha_hora < v_fin
      and (v_asesor is null or g.asesor_id = v_asesor)
    group by u.id, u.nombre
  ) a;

  -- Por resultado y por motivo.
  select coalesce(jsonb_agg(to_jsonb(r) order by r.cantidad desc, r.resultado), '[]'::jsonb) into v_por_resultado
  from (
    select r.nombre as resultado, g.categoria, count(*) as cantidad
    from public.crm_gestiones g
    join public.crm_resultados r on r.id = g.resultado_id
    where g.campana_id = p_campana and g.fecha_hora >= v_ini and g.fecha_hora < v_fin
      and (v_asesor is null or g.asesor_id = v_asesor)
    group by r.nombre, g.categoria
  ) r;

  select coalesce(jsonb_agg(to_jsonb(m) order by m.cantidad desc, m.motivo), '[]'::jsonb) into v_por_motivo
  from (
    select m.nombre as motivo, count(*) as cantidad
    from public.crm_gestiones g
    join public.crm_motivos m on m.id = g.motivo_id
    where g.campana_id = p_campana and g.fecha_hora >= v_ini and g.fecha_hora < v_fin
      and (v_asesor is null or g.asesor_id = v_asesor)
    group by m.nombre
  ) m;

  -- Embudo (foto actual).
  v_recuperados := (v_foto ->> 'recuperados')::int + (v_foto ->> 'resueltos_con_gestion')::int
    + case when v_c.tipo = 'metodo_pago' then (v_foto ->> 'metodo_actualizado')::int else 0 end;
  v_embudo := jsonb_build_array(
    jsonb_build_object('etapa', 'Base', 'cantidad', (v_foto ->> 'base')::int),
    jsonb_build_object('etapa', 'Gestionados', 'cantidad', (v_foto ->> 'gestionados')::int),
    jsonb_build_object('etapa', 'Contactados', 'cantidad', (v_foto ->> 'contactados')::int),
    jsonb_build_object('etapa', 'Con compromiso', 'cantidad', (v_foto ->> 'con_compromiso')::int),
    jsonb_build_object('etapa', 'Recuperados', 'cantidad', v_recuperados));

  -- Avance contra meta. La proyección es una estimación lineal.
  select count(*) into v_gest_hoy
  from public.crm_gestiones g
  where g.campana_id = p_campana
    and g.fecha_hora >= (v_hoy::timestamp at time zone 'America/Guatemala')
    and (v_asesor is null or g.asesor_id = v_asesor);

  if v_c.fecha_inicio is not null and v_c.fecha_fin is not null and v_hoy >= v_c.fecha_inicio then
    v_dias_tot := (v_c.fecha_fin - v_c.fecha_inicio) + 1;
    v_dias_trans := least((v_hoy - v_c.fecha_inicio) + 1, v_dias_tot);
    v_proy := round(v_recuperados::numeric / greatest(v_dias_trans, 1) * v_dias_tot);
  end if;

  v_meta := jsonb_build_object(
    'meta_diaria', v_c.meta_diaria,
    'gestiones_hoy', v_gest_hoy,
    'meta_total', v_c.meta_total,
    'recuperados', v_recuperados,
    'dias_transcurridos', v_dias_trans,
    'dias_totales', v_dias_tot,
    'proyeccion_estimada', v_proy);

  -- Cupones.
  if v_c.usa_cupones then
    select jsonb_build_object(
      'total', count(*),
      'disponibles', count(*) filter (where q.estado = 'disponible'),
      'asignados', count(*) filter (where q.estado = 'asignado'),
      'canjeados', count(*) filter (where q.estado = 'canjeado'),
      'usados', count(*) filter (where q.estado <> 'disponible')
    ) into v_cupones
    from public.crm_cupones q
    where q.campana_id = p_campana
      and (v_asesor is null or q.estado = 'disponible' or q.asignado_por = v_asesor);
  end if;

  -- Mora: monto en mora contra recuperado y efecto del refuerzo de WhatsApp.
  if v_c.tipo = 'mora' or v_c.usa_refuerzo_whatsapp then
    select jsonb_build_object(
      'monto_en_mora', coalesce(sum(s.monto_pendiente), 0),
      'monto_recuperado', coalesce(sum(s.monto_recuperado), 0),
      'con_refuerzo', jsonb_build_object(
        'casos', count(*) filter (where s.refuerzo),
        'contactados', count(*) filter (where s.refuerzo and s.contactado),
        'recuperados', count(*) filter (where s.refuerzo and s.estado in ('recuperado', 'resuelto')),
        'monto_recuperado', coalesce(sum(s.monto_recuperado) filter (where s.refuerzo), 0)),
      'sin_refuerzo', jsonb_build_object(
        'casos', count(*) filter (where not s.refuerzo),
        'contactados', count(*) filter (where not s.refuerzo and s.contactado),
        'recuperados', count(*) filter (where not s.refuerzo and s.estado in ('recuperado', 'resuelto')),
        'monto_recuperado', coalesce(sum(s.monto_recuperado) filter (where not s.refuerzo), 0))
    ) into v_mora
    from (
      select cc.monto_pendiente, cc.monto_recuperado, cc.contactado, cc.estado,
        exists (
          select 1 from public.crm_refuerzos_whatsapp w
          where w.campana_id = cc.campana_id and w.contacto_id = cc.contacto_id) as refuerzo
      from public.crm_campana_contactos cc
      where cc.campana_id = p_campana and (v_asesor is null or cc.asesor_id = v_asesor)
    ) s;
  end if;

  -- Método de pago: tarjetas actualizadas y cobros recuperados.
  if v_c.tipo = 'metodo_pago' then
    select jsonb_build_object(
      'vencida', jsonb_build_object(
        'base', count(*) filter (where cc.estado_tarjeta_inicial = 'vencida'),
        'actualizadas', count(*) filter (where cc.estado_tarjeta_inicial = 'vencida'
          and cc.estado in ('metodo_actualizado', 'recuperado', 'resuelto'))),
      'sin_tarjeta', jsonb_build_object(
        'base', count(*) filter (where cc.estado_tarjeta_inicial = 'sin_tarjeta'),
        'registraron', count(*) filter (where cc.estado_tarjeta_inicial = 'sin_tarjeta'
          and cc.estado in ('metodo_actualizado', 'recuperado', 'resuelto'))),
      'otros', jsonb_build_object(
        'base', count(*) filter (where cc.estado_tarjeta_inicial is null
          or cc.estado_tarjeta_inicial not in ('vencida', 'sin_tarjeta')),
        'actualizadas', count(*) filter (where (cc.estado_tarjeta_inicial is null
          or cc.estado_tarjeta_inicial not in ('vencida', 'sin_tarjeta'))
          and cc.estado in ('metodo_actualizado', 'recuperado', 'resuelto'))),
      'tarjetas_actualizadas', count(*) filter (where cc.estado in ('metodo_actualizado', 'recuperado', 'resuelto')),
      'cobros_recuperados', coalesce(sum(cc.monto_recuperado), 0)
    ) into v_tarjetas
    from public.crm_campana_contactos cc
    where cc.campana_id = p_campana and (v_asesor is null or cc.asesor_id = v_asesor);
  end if;

  return jsonb_build_object(
    'campana', jsonb_build_object(
      'id', v_c.id, 'nombre', v_c.nombre, 'tipo', v_c.tipo, 'estado', v_c.estado,
      'fecha_inicio', v_c.fecha_inicio, 'fecha_fin', v_c.fecha_fin,
      'usa_cupones', v_c.usa_cupones, 'usa_refuerzo_whatsapp', v_c.usa_refuerzo_whatsapp),
    'filtros', jsonb_build_object('asesor_id', v_asesor, 'desde', p_desde, 'hasta', p_hasta),
    'foto', v_foto,
    'periodo', v_periodo,
    'embudo', v_embudo,
    'meta', v_meta,
    'por_dia', v_por_dia,
    'por_asesor', v_por_asesor,
    'por_resultado', v_por_resultado,
    'por_motivo', v_por_motivo,
    'cupones', v_cupones,
    'mora', v_mora,
    'tarjetas', v_tarjetas,
    'generado_en', now());
end $$;

-- ---------------------------------------------------------------- exportar (queda registrado)
-- p_tipo: 'gestiones' | 'casos' | 'cupones' | 'reporte_diario'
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
      where (p_campana is null or g.campana_id = p_campana)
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
      where (p_campana is null or cc.campana_id = p_campana)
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
      where (p_campana is null or q.campana_id = p_campana)
    ) x;
  end if;

  perform crm_privado.registrar_auditoria('exportar', 'crm_campanas', p_campana::text,
    jsonb_build_object('tipo', p_tipo, 'campana', v_nombre, 'desde', v_desde, 'hasta', v_hasta,
      'asesor_id', p_asesor, 'filas', jsonb_array_length(v_filas)));

  return jsonb_build_object('tipo', p_tipo, 'campana', v_nombre, 'desde', v_desde, 'hasta', v_hasta,
    'filas', v_filas, 'resumen', v_resumen);
end $$;

revoke all on function
  public.crm_dashboard(uuid, uuid, date, date),
  public.crm_exportar(uuid, text, date, date, uuid)
from public, anon;
grant execute on function
  public.crm_dashboard(uuid, uuid, date, date),
  public.crm_exportar(uuid, text, date, date, uuid)
to authenticated, service_role;
