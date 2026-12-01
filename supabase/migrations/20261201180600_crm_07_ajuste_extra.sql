-- CRM CAS · 07 · El filtro de campos extra era demasiado amplio:
-- descartaba columnas como "compañía" o "estado_tarjeta" por contener "pan" o "tarjeta".
-- Ahora solo descarta nombres que son claramente datos de tarjeta.
create or replace function crm_privado.limpiar_extra(p jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  from jsonb_each(coalesce(p, '{}'::jsonb)) e
  where jsonb_typeof(e.value) in ('string', 'number', 'boolean')
    and not crm_privado.parece_tarjeta(e.value #>> '{}')
    and e.key !~* '^(numero_?(de_?)?(la_?)?tarjeta|no_?tarjeta|tarjeta_?numero|card_?number|pan|cvv|cvc|codigo_?de_?seguridad)$'
$$;

-- La importación de canjes ahora se limita a los cupones de la campaña indicada.
drop function if exists public.crm_importar_canjes(jsonb);

create function public.crm_importar_canjes(p_filas jsonb, p_campana uuid default null) returns jsonb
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
      and (p_campana is null or c.campana_id = p_campana)
    returning c.id
  )
  select
    (select count(*) from upd),
    (select count(*) from canj join public.crm_cupones c on lower(c.codigo) = canj.codigo and c.estado = 'canjeado'
       and (p_campana is null or c.campana_id = p_campana)),
    (select count(*) from f where f.codigo not in (select codigo from canj)),
    (select coalesce(jsonb_agg(f.codigo), '[]'::jsonb) from f
       where not exists (select 1 from public.crm_cupones c where lower(c.codigo) = f.codigo
         and (p_campana is null or c.campana_id = p_campana)))
  into v_act, v_ya, v_sin, v_no;

  perform set_config('crm.omitir_auditoria', 'off', true);
  perform crm_privado.registrar_auditoria('importar_canjes', 'crm_cupones', p_campana::text,
    jsonb_build_object('canjeados', v_act, 'ya_canjeados', v_ya, 'sin_canjear', v_sin,
      'no_encontrados', jsonb_array_length(v_no)));
  return jsonb_build_object('canjeados', v_act, 'ya_canjeados', v_ya, 'sin_canjear', v_sin,
    'no_encontrados', v_no);
end $$;

revoke all on function public.crm_importar_canjes(jsonb, uuid) from public, anon;
grant execute on function public.crm_importar_canjes(jsonb, uuid) to authenticated, service_role;
