-- crm_26 · Reordenar la prioridad de los loops desde una sola lista, con una sugerencia por facturación.

-- Loops que abren casos, con las personas que hoy los cumplen y cuánto facturan (cuente o no como su loop principal).
create or replace function public.crm_loops_prioridad()
returns table (regla_id uuid, producto_id uuid, producto text, nombre text, color text, prioridad int, activa boolean,
               personas bigint, valor numeric)
language sql stable security definer set search_path = '' as $$
  select g.id, g.producto_id, p.nombre, g.nombre, g.color, g.prioridad, g.activa,
    count(cc.id), coalesce(sum(coalesce(l.monto, cc.monto_pendiente)), 0)
  from public.crm_reglas g
  join public.crm_productos p on p.id = g.producto_id
  join public.crm_campanas c on c.id = g.campana_id
  left join public.crm_caso_loops l on l.regla_id = g.id and l.vigente
  left join public.crm_campana_contactos cc on cc.id = l.caso_id
    and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
  where g.accion = 'abrir'
    and crm_privado.puede_gestionar(g.campana_id)
    and crm_privado.en_producto_actual(g.producto_id)
    and not c.archivada
  group by g.id, p.nombre
  order by p.nombre, g.prioridad, g.nombre
$$;

-- Fija la prioridad 1, 2, 3… en el orden recibido. Los casos abiertos se reordenan en el acto (disparador de crm_25).
create or replace function public.crm_ordenar_loops(p_reglas uuid[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede cambiar la prioridad de los loops' using errcode = '42501';
  end if;
  if coalesce(array_length(p_reglas, 1), 0) = 0 then raise exception 'No hay loops que ordenar'; end if;
  if (select count(distinct x) from unnest(p_reglas) x) <> array_length(p_reglas, 1) then
    raise exception 'Hay un loop repetido en la lista';
  end if;
  if (select count(distinct g.producto_id) from public.crm_reglas g where g.id = any (p_reglas)) <> 1
     or (select count(*) from public.crm_reglas g where g.id = any (p_reglas) and g.accion = 'abrir') <> array_length(p_reglas, 1) then
    raise exception 'La lista debe tener loops de un solo producto';
  end if;
  update public.crm_reglas g set prioridad = o.lugar
  from unnest(p_reglas) with ordinality as o(id, lugar)
  where g.id = o.id and g.prioridad is distinct from o.lugar;
  perform crm_privado.registrar_auditoria('prioridad_loops', 'crm_reglas', p_reglas[1]::text, jsonb_build_object('orden', p_reglas));
end $$;

revoke all on function public.crm_loops_prioridad(), public.crm_ordenar_loops(uuid[]) from public, anon;
grant execute on function public.crm_loops_prioridad(), public.crm_ordenar_loops(uuid[]) to authenticated, service_role;
