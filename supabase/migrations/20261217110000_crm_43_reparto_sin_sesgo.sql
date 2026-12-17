-- crm_43: el reparto automático usa divisores de Sainte-Laguë ((activos + 0.5) / cuota) en lugar de D'Hondt
-- ((activos + 1) / cuota). D'Hondt favorece a quien tiene más cuota en cada empate y, día tras día, se aleja
-- de la proporción (p. ej. 14:6 con cuotas 2:1); Sainte-Laguë no tiene ese sesgo (13:7).
create or replace function crm_privado.asesor_para_reparto(p_campana uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare v uuid;
begin
  -- Dos envíos simultáneos al mismo loop no deben ver los mismos conteos.
  perform pg_advisory_xact_lock(hashtextextended('crm_reparto:' || p_campana::text, 0));
  select m.usuario_id into v
  from (
    select e.usuario_id, e.cuota,
      (select count(*) from public.crm_campana_contactos x
       where x.campana_id = p_campana and x.asesor_id = e.usuario_id
         and x.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')) as activos
    from public.crm_campana_equipo e
    join public.crm_campanas c on c.id = e.campana_id
    join public.crm_usuarios u on u.id = e.usuario_id
    left join public.crm_producto_usuarios pu on pu.producto_id = c.producto_id and pu.usuario_id = u.id
    where e.campana_id = p_campana and e.cuota > 0
      and u.activo and not u.archivado and not u.es_sistema
      and coalesce(pu.rol, u.rol) = 'asesor'
  ) m
  order by (m.activos + 0.5) / m.cuota, m.cuota desc, m.activos, m.usuario_id
  limit 1;
  return v;
end $$;

revoke all on function crm_privado.asesor_para_reparto(uuid) from public;
