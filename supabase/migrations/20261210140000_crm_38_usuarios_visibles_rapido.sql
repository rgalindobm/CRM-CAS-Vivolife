-- CRM CAS · 38 · Lista de usuarios para supervisores: misma regla, sin tiempo de espera.
-- usuario_visible llamaba a puede_gestionar (≈2 ms) una vez por CASO de cada usuario; con miles de casos la consulta de
-- crm_usuarios de un supervisor tardaba más de 7 s y se cancelaba (la pantalla del loop mostraba "statement timeout").
-- Ahora se calculan una sola vez los loops que gestiono y se cruzan con un join. La regla no cambia:
--   puede_gestionar(loop) para quien no es admin = soy 'supervisor' en el producto del loop y estoy en su equipo.

create or replace function crm_privado.usuario_visible(p_usuario uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  with yo as (select crm_privado.yo() as id),
  gestiono as (
    select e.campana_id
    from public.crm_campana_equipo e
    join public.crm_campanas c on c.id = e.campana_id
    join public.crm_producto_usuarios pu on pu.producto_id = c.producto_id and pu.usuario_id = e.usuario_id
    where e.usuario_id = (select id from yo) and pu.rol = 'supervisor'
  )
  select crm_privado.es_admin()
      or p_usuario = (select id from yo)
      or (crm_privado.mi_rol() = 'supervisor' and (
            exists (select 1 from public.crm_campana_equipo e join gestiono g on g.campana_id = e.campana_id
                    where e.usuario_id = p_usuario)
            or exists (select 1 from public.crm_campana_contactos cc join gestiono g on g.campana_id = cc.campana_id
                       where cc.asesor_id = p_usuario)))
$$;
