-- crm_44: la base para Markelo toma el ID de suscripción de la cuenta del producto cuando el contacto no lo
-- tiene en crm_contactos (pasa cuando la señal trae un ID que ya usa una persona de otro producto).
create or replace function public.crm_exportar_markelo(
  p_campana uuid, p_estado text default null, p_asesor uuid default null, p_sin_asignar boolean default false,
  p_texto text default null, p_desde date default null, p_hasta date default null, p_codigo text default null,
  p_sin_gestionar boolean default false, p_incluir_cerrados boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nombre text;
  v_filas jsonb;
  v_txt text := nullif(btrim(coalesce(p_texto, '')), '');
  v_patron text;
  v_dig text := regexp_replace(coalesce(p_texto, ''), '\D', '', 'g');
  v_codigo text := nullif(btrim(coalesce(p_codigo, '')), '');
  v_ini timestamptz := case when p_desde is null then null else p_desde::timestamp at time zone 'America/Guatemala' end;
  v_fin timestamptz := case when p_hasta is null then null else (p_hasta + 1)::timestamp at time zone 'America/Guatemala' end;
begin
  if not crm_privado.es_gestor() then
    raise exception 'Solo supervisores y administradores pueden exportar' using errcode = '42501';
  end if;
  select c.nombre into v_nombre from public.crm_campanas c where c.id = p_campana;
  if not found then raise exception 'Loop no encontrado'; end if;
  if not crm_privado.puede_gestionar(p_campana) then
    raise exception 'No tiene acceso a este loop' using errcode = '42501';
  end if;
  if v_txt is not null then
    v_patron := '%' || extensions.unaccent(
      replace(replace(replace(v_txt, '\', '\\'), '%', '\%'), '_', '\_')) || '%';
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) - 'orden' order by x.orden, x.id_suscripcion), '[]'::jsonb) into v_filas
  from (
    select
      k.nombre as orden,
      k.nombre,
      case when length(k.telefono) = 8 then '502' || k.telefono else k.telefono end as telefono,
      case when length(k.telefono2) = 8 then '502' || k.telefono2 else k.telefono2 end as telefono2,
      k.correo,
      coalesce(k.id_suscripcion, a.id_externo) as id_suscripcion,
      coalesce(cc.datos_extra ->> 'vivoid', cc.datos_extra ->> 'vivo_id', cc.datos_extra ->> 'VivoID') as vivo_id,
      crm_privado.codigo_rechazo(cc.datos_extra) as codigo_rechazo,
      coalesce(cc.datos_extra ->> 'detalle_rechazo', cc.datos_extra ->> 'motivo_rechazo') as detalle_rechazo,
      cc.datos_extra ->> 'procesador' as procesador,
      cc.datos_extra ->> 'banco_emisor' as banco_emisor,
      cc.datos_extra ->> 'tipo_tarjeta' as tipo_tarjeta,
      cc.datos_extra ->> 'ultimos_4' as ultimos_4,
      cc.monto_pendiente,
      cc.datos_extra ->> 'fecha_intento' as fecha_intento,
      u.nombre as asesor_asignado,
      cc.estado,
      to_char(cc.creado_en at time zone 'America/Guatemala', 'YYYY-MM-DD') as fecha_ingreso
    from public.crm_campana_contactos cc
    join public.crm_contactos k on k.id = cc.contacto_id
    join public.crm_campanas c on c.id = cc.campana_id
    left join public.crm_cuentas a on a.contacto_id = k.id and a.producto_id = c.producto_id
    left join public.crm_usuarios u on u.id = cc.asesor_id
    where cc.campana_id = p_campana
      and not k.no_contactar and cc.estado <> 'no_contactar'
      and (p_estado is null or cc.estado = p_estado)
      and (p_estado is not null or p_incluir_cerrados or cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso'))
      and (p_asesor is null or cc.asesor_id = p_asesor)
      and (not p_sin_asignar or cc.asesor_id is null)
      and (v_ini is null or cc.creado_en >= v_ini)
      and (v_fin is null or cc.creado_en < v_fin)
      and (v_codigo is null or crm_privado.codigo_rechazo(cc.datos_extra) = v_codigo or cc.segmento = v_codigo)
      and (not p_sin_gestionar or (cc.intentos = 0 and cc.ultima_gestion_en is null))
      and (v_patron is null
           or extensions.unaccent(k.nombre) ilike v_patron
           or coalesce(k.id_suscripcion, a.id_externo) ilike v_patron
           or (length(v_dig) >= 4 and (k.telefono like '%' || v_dig || '%' or k.telefono2 like '%' || v_dig || '%')))
  ) x;

  perform crm_privado.registrar_auditoria('exportar', 'crm_campanas', p_campana::text,
    jsonb_build_object('tipo', 'markelo', 'campana', v_nombre, 'filas', jsonb_array_length(v_filas),
      'filtros', jsonb_strip_nulls(jsonb_build_object(
        'estado', p_estado, 'asesor_id', p_asesor, 'sin_asignar', nullif(p_sin_asignar, false), 'texto', v_txt,
        'desde', p_desde, 'hasta', p_hasta, 'codigo', v_codigo, 'sin_gestionar', nullif(p_sin_gestionar, false),
        'incluir_cerrados', nullif(p_incluir_cerrados, false)))));

  return jsonb_build_object('campana', v_nombre, 'filas', v_filas);
end $$;

revoke all on function public.crm_exportar_markelo(uuid, text, uuid, boolean, text, date, date, text, boolean, boolean) from public, anon;
grant execute on function public.crm_exportar_markelo(uuid, text, uuid, boolean, text, date, date, text, boolean, boolean) to authenticated;
