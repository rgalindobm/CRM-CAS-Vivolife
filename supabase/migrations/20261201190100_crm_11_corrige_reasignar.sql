-- CRM CAS · 11 · Corrige crm_reasignar_asesor: FOR UPDATE no se puede combinar con funciones de ventana.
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

revoke all on function public.crm_reasignar_asesor(uuid, uuid, uuid[], boolean) from public, anon;
grant execute on function public.crm_reasignar_asesor(uuid, uuid, uuid[], boolean) to authenticated, service_role;
