-- crm_30 · Panel de resultados para administradores.
-- Productividad del equipo con las medidas habituales de cobranza y venta telefónica:
--   actividad   llamadas, clientes gestionados, llamadas por día trabajado, intentos por cliente
--   contacto    tasa de contacto efectivo (llamadas con contacto / llamadas) y mejor hora para llamar
--   compromiso  promesas de pago sobre contactos, monto prometido y promesas cumplidas / incumplidas
--   resultado   conversión (recuperados o ventas sobre contactados), monto recuperado, recuperación sobre lo asignado
--   cartera     penetración (clientes gestionados / asignados), sin tocar y su antigüedad, agotados
-- «Periodo» es lo hecho entre las dos fechas; «cartera» es la foto de hoy. Horas y días en hora de Guatemala.
-- No hay duración de llamada: el CRM no la registra.
create or replace function public.crm_panel_resultados(p_desde date default null, p_hasta date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_hoy date := (now() at time zone 'America/Guatemala')::date;
  v_desde timestamptz := (coalesce(p_desde, v_hoy - 29)::timestamp) at time zone 'America/Guatemala';
  v_hasta timestamptz := ((coalesce(p_hasta, v_hoy) + 1)::timestamp) at time zone 'America/Guatemala';
  v jsonb;
begin
  if not crm_privado.es_admin() then
    raise exception 'El panel de resultados es solo para administradores' using errcode = '42501';
  end if;

  with camp as (
    select c.id, c.nombre, c.color, c.prioridad, c.producto_id, p.nombre as producto
    from public.crm_campanas c join public.crm_productos p on p.id = c.producto_id
    where not c.archivada and crm_privado.en_producto_actual(c.producto_id)),
  g as (  -- gestiones del periodo
    select ge.*, (ge.fecha_hora at time zone 'America/Guatemala') as local,
      ge.categoria <> 'sin_contacto' as contacto,
      ge.categoria in ('exito', 'actualizo_pago') as exito,
      crm_privado.es_canal(ge.asesor_id) as es_canal
    from public.crm_gestiones ge join camp on camp.id = ge.campana_id
    where ge.fecha_hora >= v_desde and ge.fecha_hora < v_hasta),
  cc as (  -- cartera de hoy
    select x.*, x.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso') as abierto
    from public.crm_campana_contactos x join camp on camp.id = x.campana_id
    where x.estado <> 'resuelto')
  select jsonb_build_object(
    'desde', (v_desde at time zone 'America/Guatemala')::date,
    'hasta', ((v_hasta at time zone 'America/Guatemala')::date - 1),
    'periodo', (select jsonb_build_object(
        'llamadas', count(*), 'clientes', count(distinct campana_contacto_id),
        'contactos', count(*) filter (where contacto),
        'clientes_contactados', count(distinct campana_contacto_id) filter (where contacto),
        'compromisos', count(*) filter (where categoria = 'compromiso'),
        'monto_comprometido', coalesce(sum(compromiso_monto) filter (where categoria = 'compromiso'), 0),
        'exitos', count(*) filter (where exito),
        'clientes_exito', count(distinct campana_contacto_id) filter (where exito),
        'monto_recuperado', coalesce(sum(monto_recuperado), 0),
        'dias_trabajados', count(distinct local::date),
        'ejecutivos', count(distinct asesor_id) filter (where not es_canal)) from g),
    'cartera', (select jsonb_build_object(
        'asignados', count(*), 'valor', coalesce(sum(monto_pendiente), 0),
        'gestionados', count(*) filter (where intentos > 0),
        'contactados', count(*) filter (where contactado),
        'con_compromiso', count(*) filter (where compromiso_en is not null),
        'recuperados', count(*) filter (where estado in ('recuperado', 'metodo_actualizado')),
        'monto_recuperado', coalesce(sum(monto_recuperado), 0),
        'sin_tocar', count(*) filter (where abierto and intentos = 0),
        'valor_sin_tocar', coalesce(sum(monto_pendiente) filter (where abierto and intentos = 0), 0),
        'agotados', count(*) filter (where estado = 'agotado'),
        'denegados', count(*) filter (where estado in ('no_interesado', 'cancelado', 'no_contactar')),
        'abiertos', count(*) filter (where abierto),
        'vencidos', count(*) filter (where estado in ('en_gestion', 'seguimiento') and (proximo_contacto_en is null or proximo_contacto_en <= now())),
        'promesas_cumplidas', count(*) filter (where compromiso_en is not null and (compromiso_cumplido or estado in ('recuperado', 'metodo_actualizado'))),
        'promesas_vencidas', count(*) filter (where estado = 'compromiso' and compromiso_fecha < v_hoy),
        'promesas_vigentes', count(*) filter (where estado = 'compromiso' and compromiso_fecha >= v_hoy),
        'monto_promesas_vencidas', coalesce(sum(compromiso_monto) filter (where estado = 'compromiso' and compromiso_fecha < v_hoy), 0)) from cc),
    'ejecutivos', (select coalesce(jsonb_agg(to_jsonb(t) order by t.llamadas desc, t.pendientes desc, t.nombre), '[]'::jsonb) from (
        select u.id, u.nombre, crm_privado.es_canal(u.id) as es_canal,
          coalesce(a.llamadas, 0) as llamadas, coalesce(a.dias, 0) as dias, coalesce(a.clientes, 0) as clientes,
          coalesce(a.contactos, 0) as contactos, coalesce(a.clientes_contactados, 0) as clientes_contactados,
          coalesce(a.compromisos, 0) as compromisos, coalesce(a.monto_comprometido, 0) as monto_comprometido,
          coalesce(a.exitos, 0) as exitos, coalesce(a.monto_recuperado, 0) as monto_recuperado,
          coalesce(b.pendientes, 0) as pendientes, coalesce(b.vencidos, 0) as vencidos,
          coalesce(b.promesas_vencidas, 0) as promesas_vencidas, coalesce(b.promesas_cumplidas, 0) as promesas_cumplidas,
          coalesce(b.promesas, 0) as promesas
        from public.crm_usuarios u
        left join (select asesor_id, count(*) as llamadas, count(distinct local::date) as dias, count(distinct campana_contacto_id) as clientes,
            count(*) filter (where contacto) as contactos, count(distinct campana_contacto_id) filter (where contacto) as clientes_contactados,
            count(*) filter (where categoria = 'compromiso') as compromisos,
            coalesce(sum(compromiso_monto) filter (where categoria = 'compromiso'), 0) as monto_comprometido,
            count(*) filter (where exito) as exitos, coalesce(sum(monto_recuperado), 0) as monto_recuperado
          from g group by asesor_id) a on a.asesor_id = u.id
        left join (select asesor_id, count(*) filter (where abierto) as pendientes,
            count(*) filter (where estado in ('en_gestion', 'seguimiento') and (proximo_contacto_en is null or proximo_contacto_en <= now())) as vencidos,
            count(*) filter (where estado = 'compromiso' and compromiso_fecha < v_hoy) as promesas_vencidas,
            count(*) filter (where compromiso_en is not null and (compromiso_cumplido or estado in ('recuperado', 'metodo_actualizado'))) as promesas_cumplidas,
            count(*) filter (where compromiso_en is not null) as promesas
          from cc where asesor_id is not null group by asesor_id) b on b.asesor_id = u.id
        where a.asesor_id is not null or b.asesor_id is not null) t),
    'loops', (select coalesce(jsonb_agg(to_jsonb(t) order by t.prioridad, t.nombre), '[]'::jsonb) from (
        select camp.id, camp.nombre, camp.color, camp.prioridad, camp.producto,
          coalesce(b.asignados, 0) as asignados, coalesce(b.valor, 0) as valor, coalesce(b.gestionados, 0) as gestionados,
          coalesce(b.contactados, 0) as contactados, coalesce(b.recuperados, 0) as recuperados,
          coalesce(b.monto_recuperado, 0) as monto_recuperado, coalesce(b.sin_tocar, 0) as sin_tocar, coalesce(b.agotados, 0) as agotados,
          coalesce(a.llamadas, 0) as llamadas, coalesce(a.contactos, 0) as contactos, coalesce(a.compromisos, 0) as compromisos,
          coalesce(a.exitos, 0) as exitos, coalesce(a.monto_periodo, 0) as monto_periodo
        from camp
        left join (select campana_id, count(*) as asignados, coalesce(sum(monto_pendiente), 0) as valor,
            count(*) filter (where intentos > 0) as gestionados, count(*) filter (where contactado) as contactados,
            count(*) filter (where estado in ('recuperado', 'metodo_actualizado')) as recuperados,
            coalesce(sum(monto_recuperado), 0) as monto_recuperado, count(*) filter (where abierto and intentos = 0) as sin_tocar,
            count(*) filter (where estado = 'agotado') as agotados
          from cc group by campana_id) b on b.campana_id = camp.id
        left join (select campana_id, count(*) as llamadas, count(*) filter (where contacto) as contactos,
            count(*) filter (where categoria = 'compromiso') as compromisos, count(*) filter (where exito) as exitos,
            coalesce(sum(monto_recuperado), 0) as monto_periodo
          from g group by campana_id) a on a.campana_id = camp.id
        where b.campana_id is not null or a.campana_id is not null) t),
    'dias', (select coalesce(jsonb_agg(to_jsonb(t) order by t.dia), '[]'::jsonb) from (
        select local::date as dia, count(*) as llamadas, count(*) filter (where contacto) as contactos,
          count(*) filter (where exito) as exitos, coalesce(sum(monto_recuperado), 0) as monto from g group by 1) t),
    'horas', (select coalesce(jsonb_agg(to_jsonb(t) order by t.hora), '[]'::jsonb) from (
        select extract(hour from local)::int as hora, count(*) as llamadas, count(*) filter (where contacto) as contactos,
          count(*) filter (where exito) as exitos from g group by 1) t),
    'intentos', (select coalesce(jsonb_agg(to_jsonb(t) order by t.intento), '[]'::jsonb) from (
        select least(intento_numero, 6) as intento, count(*) as llamadas, count(*) filter (where contacto) as contactos,
          count(*) filter (where exito) as exitos from g group by 1) t),
    'resultados', (select coalesce(jsonb_agg(to_jsonb(t) order by t.n desc), '[]'::jsonb) from (
        select r.nombre, g.categoria, count(*) as n from g join public.crm_resultados r on r.id = g.resultado_id group by r.nombre, g.categoria) t),
    'motivos', (select coalesce(jsonb_agg(to_jsonb(t) order by t.n desc), '[]'::jsonb) from (
        select m.nombre, count(*) as n from g join public.crm_motivos m on m.id = g.motivo_id group by m.nombre) t),
    'antiguedad', (select coalesce(jsonb_agg(to_jsonb(t) order by t.orden), '[]'::jsonb) from (
        select case when d <= 2 then 1 when d <= 7 then 2 when d <= 14 then 3 else 4 end as orden,
          case when d <= 2 then '0 a 2 días' when d <= 7 then '3 a 7 días' when d <= 14 then '8 a 14 días' else '15 días o más' end as tramo,
          count(*) as casos, coalesce(sum(monto_pendiente), 0) as valor
        from (select monto_pendiente, (v_hoy - (creado_en at time zone 'America/Guatemala')::date) as d from cc where abierto and intentos = 0) s
        group by 1, 2) t)
  ) into v;
  return v;
end $$;

revoke all on function public.crm_panel_resultados(date, date) from public, anon;
grant execute on function public.crm_panel_resultados(date, date) to authenticated, service_role;
