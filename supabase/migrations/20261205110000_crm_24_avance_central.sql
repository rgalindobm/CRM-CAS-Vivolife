-- CRM CAS · 24 · Tablero central de avances
-- Una sola consulta para ver el avance por producto, campaña, loop y ejecutivo:
--   cartera   = foto de hoy: cuántas personas hay y en qué va cada una.
--   actividad = lo hecho en el periodo: llamadas, contactos efectivos, recuperados y monto.
-- Respeta lo que cada quien puede ver: el administrador todo, el supervisor sus campañas.
create or replace function public.crm_avance(p_desde date default null, p_hasta date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_desde timestamptz := (coalesce(p_desde, (now() at time zone 'America/Guatemala')::date - 29)::timestamp) at time zone 'America/Guatemala';
  v_hasta timestamptz := ((coalesce(p_hasta, (now() at time zone 'America/Guatemala')::date) + 1)::timestamp) at time zone 'America/Guatemala';
  v_cartera jsonb; v_actividad jsonb;
begin
  if not crm_privado.es_gestor() then
    raise exception 'Solo supervisores y administradores ven los avances' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) into v_cartera from (
    select c.producto_id, p.nombre as producto, c.id as campana_id, c.nombre as campana,
      cc.regla_id, g.nombre as loop, g.familia,
      cc.asesor_id, crm_privado.nombre_usuario(cc.asesor_id) as ejecutivo, crm_privado.es_canal(cc.asesor_id) as es_canal,
      count(*) as personas,
      coalesce(sum(cc.monto_pendiente), 0) as valor,
      count(*) filter (where cc.intentos = 0 and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')) as sin_gestionar,
      count(*) filter (where cc.intentos > 0) as gestionados,
      count(*) filter (where cc.contactado) as contactados,
      count(*) filter (where cc.estado in ('seguimiento', 'compromiso')) as en_seguimiento,
      count(*) filter (where cc.estado in ('no_interesado', 'cancelado', 'no_contactar')) as denegados,
      count(*) filter (where cc.estado in ('recuperado', 'metodo_actualizado')) as recuperados,
      count(*) filter (where cc.estado = 'agotado') as agotados,
      coalesce(sum(cc.monto_recuperado), 0) as monto_recuperado
    from public.crm_campana_contactos cc
    join public.crm_campanas c on c.id = cc.campana_id and not c.archivada
    join public.crm_productos p on p.id = c.producto_id
    left join public.crm_reglas g on g.id = cc.regla_id
    where cc.estado <> 'resuelto'
      and crm_privado.puede_gestionar(c.id) and crm_privado.en_producto_actual(c.producto_id)
    group by c.producto_id, p.nombre, c.id, c.nombre, cc.regla_id, g.nombre, g.familia, cc.asesor_id) t;

  select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) into v_actividad from (
    select c.producto_id, p.nombre as producto, c.id as campana_id, c.nombre as campana,
      cc.regla_id, g.nombre as loop, g.familia,
      ge.asesor_id, crm_privado.nombre_usuario(ge.asesor_id) as ejecutivo, crm_privado.es_canal(ge.asesor_id) as es_canal,
      count(*) as llamadas,
      count(distinct ge.campana_contacto_id) as personas_llamadas,
      count(*) filter (where ge.categoria <> 'sin_contacto') as contactos,
      count(*) filter (where ge.categoria in ('seguimiento', 'compromiso')) as seguimientos,
      count(*) filter (where ge.categoria in ('no_interesado', 'cancelado', 'no_contactar')) as denegados,
      count(*) filter (where ge.categoria in ('exito', 'actualizo_pago')) as exitos,
      coalesce(sum(ge.monto_recuperado), 0) as monto_recuperado
    from public.crm_gestiones ge
    join public.crm_campana_contactos cc on cc.id = ge.campana_contacto_id
    join public.crm_campanas c on c.id = ge.campana_id and not c.archivada
    join public.crm_productos p on p.id = c.producto_id
    left join public.crm_reglas g on g.id = cc.regla_id
    where ge.fecha_hora >= v_desde and ge.fecha_hora < v_hasta
      and crm_privado.puede_gestionar(c.id) and crm_privado.en_producto_actual(c.producto_id)
    group by c.producto_id, p.nombre, c.id, c.nombre, cc.regla_id, g.nombre, g.familia, ge.asesor_id) t;

  return jsonb_build_object('desde', (v_desde at time zone 'America/Guatemala')::date,
    'hasta', ((v_hasta at time zone 'America/Guatemala')::date - 1), 'cartera', v_cartera, 'actividad', v_actividad);
end $$;

revoke all on function public.crm_avance(date, date) from public, anon;
grant execute on function public.crm_avance(date, date) to authenticated, service_role;
