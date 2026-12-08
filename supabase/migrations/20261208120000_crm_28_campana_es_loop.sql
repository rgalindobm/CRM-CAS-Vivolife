-- crm_28 · La campaña es el loop.
-- Para quien usa el CRM hay una sola unidad de trabajo, el loop: tiene equipo, guion, tope de intentos, su propia
-- base cargada, una nota de prioridad y un color. Es la tabla crm_campanas de siempre. Los loops por filtro
-- (crm_reglas sobre la base del producto) siguen en la base de datos, pero salen del menú.
--
-- Aquí: prioridad y color en la campaña; los casos toman la prioridad de su campaña y se ordenan por monto;
-- la bandeja y la lista de prioridad se agrupan por campaña.

alter table public.crm_campanas
  add column if not exists prioridad int not null default 100 constraint crm_campanas_prioridad check (prioridad between 1 and 999),
  add column if not exists color text constraint crm_campanas_color check (color in ('azul', 'celeste', 'verde', 'ambar', 'violeta', 'gris'));

-- ---------------------------------------------------------------- el caso sigue a su loop
-- Un caso que no viene de un loop por filtro toma la prioridad de su campaña y se ordena de mayor a menor monto.
create or replace function crm_privado.caso_orden_campana() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_prioridad int;
begin
  if new.regla_id is null then
    -- Solo al nacer el caso, y sin bajar una prioridad más alta que ya traiga (un caso escalado entra con 1).
    if tg_op = 'INSERT' then
      select c.prioridad into v_prioridad from public.crm_campanas c where c.id = new.campana_id;
      new.prioridad := least(new.prioridad, coalesce(v_prioridad, new.prioridad));
    end if;
    new.orden_loop := -new.monto_pendiente;
  end if;
  return new;
end $$;
drop trigger if exists crm_cc_orden_campana on public.crm_campana_contactos;
create trigger crm_cc_orden_campana before insert or update of monto_pendiente, campana_id, regla_id on public.crm_campana_contactos
  for each row execute function crm_privado.caso_orden_campana();

-- Al cambiar la prioridad de un loop, sus casos abiertos se reordenan en el acto.
create or replace function crm_privado.campana_prioridad_cambio() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('crm.omitir_auditoria', 'on', true);
  perform set_config('crm.interno', 'on', true);
  update public.crm_campana_contactos cc set prioridad = new.prioridad
  where cc.campana_id = new.id and cc.regla_id is null and cc.prioridad = old.prioridad  -- no toca los escalados
    and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso');
  perform set_config('crm.omitir_auditoria', 'off', true);
  perform set_config('crm.interno', 'off', true);
  return null;
end $$;
drop trigger if exists crm_campanas_prioridad on public.crm_campanas;
create trigger crm_campanas_prioridad after update of prioridad on public.crm_campanas
  for each row when (old.prioridad is distinct from new.prioridad) execute function crm_privado.campana_prioridad_cambio();

-- Los casos que ya existen: orden por monto (la prioridad ya coincide con la de su campaña, 100).
do $$
begin
  perform set_config('crm.omitir_auditoria', 'on', true);
  perform set_config('crm.interno', 'on', true);
  update public.crm_campana_contactos cc set orden_loop = -cc.monto_pendiente
  where cc.regla_id is null and cc.monto_pendiente is not null and cc.orden_loop is distinct from -cc.monto_pendiente;
  perform set_config('crm.omitir_auditoria', 'off', true);
  perform set_config('crm.interno', 'off', true);
end $$;

-- ---------------------------------------------------------------- loops de un caso: el suyo y los demás de la persona
create or replace function crm_privado.loops_de_caso(p_caso uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with este as (
    select cc.id, cc.contacto_id, cc.campana_id, cc.prioridad, c.producto_id, c.nombre, c.color
    from public.crm_campana_contactos cc join public.crm_campanas c on c.id = cc.campana_id where cc.id = p_caso),
  filtro as (  -- loops por filtro vigentes (modelo anterior)
    select g.id, g.nombre, g.color, g.prioridad, g.familia, 0 as grupo, g.creado_en
    from public.crm_caso_loops l join public.crm_reglas g on g.id = l.regla_id
    where l.caso_id = p_caso and l.vigente),
  propio as (
    select e.campana_id as id, e.nombre, e.color, e.prioridad, null::text as familia, 0 as grupo, now() as creado_en
    from este e where not exists (select 1 from filtro)),
  otros as (  -- la misma persona, abierta en otros loops del producto
    select c.id, c.nombre, c.color, x.prioridad, null::text as familia, 1 as grupo, c.creado_en
    from este e
    join public.crm_campana_contactos x on x.contacto_id = e.contacto_id and x.id <> e.id
      and x.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
    join public.crm_campanas c on c.id = x.campana_id and c.producto_id = e.producto_id
      and c.estado = 'activa' and not c.archivada and c.id <> e.campana_id
    where not exists (select 1 from filtro))
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'nombre', t.nombre, 'color', t.color, 'prioridad', t.prioridad,
           'familia', t.familia) order by t.grupo, t.prioridad, t.creado_en, t.id), '[]'::jsonb)
  from (select * from filtro union all select * from propio union all select * from otros) t
$$;

-- ---------------------------------------------------------------- mi bandeja, por loop (campaña)
drop function if exists public.crm_mi_bandeja_loops();
create function public.crm_mi_bandeja_loops()
returns table (campana_id uuid, nombre text, color text, prioridad int, descripcion text,
               mios bigint, disponibles bigint, valor numeric)
language sql stable security definer set search_path = '' as $$
  select c.id, c.nombre, c.color, min(cc.prioridad), c.descripcion,
    count(*) filter (where cc.asesor_id = crm_privado.yo()),
    count(*) filter (where cc.asesor_id is null),
    coalesce(sum(cc.monto_pendiente), 0)
  from public.crm_campana_contactos cc
  join public.crm_campanas c on c.id = cc.campana_id and c.estado = 'activa' and not c.archivada
  join public.crm_contactos k on k.id = cc.contacto_id and not k.no_contactar
  where cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
    and crm_privado.yo() is not null
    and crm_privado.rol_en_producto(c.producto_id) is not null
    and crm_privado.en_producto_actual(c.producto_id)
    and (cc.asesor_id = crm_privado.yo()
      or (cc.asesor_id is null and (cc.proximo_contacto_en is null or cc.proximo_contacto_en <= now())
          and exists (select 1 from public.crm_campana_equipo e where e.campana_id = cc.campana_id and e.usuario_id = crm_privado.yo())))
  group by c.id
  order by 4, 2
$$;

-- ---------------------------------------------------------------- lista de prioridad y reordenar (por campaña)
drop function if exists public.crm_loops_prioridad();
create function public.crm_loops_prioridad()
returns table (campana_id uuid, producto_id uuid, producto text, nombre text, color text, prioridad int, activa boolean,
               personas bigint, valor numeric)
language sql stable security definer set search_path = '' as $$
  select c.id, c.producto_id, p.nombre, c.nombre, c.color, c.prioridad, c.estado = 'activa',
    count(cc.id), coalesce(sum(cc.monto_pendiente), 0)
  from public.crm_campanas c
  join public.crm_productos p on p.id = c.producto_id
  left join public.crm_campana_contactos cc on cc.campana_id = c.id
    and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
  where not c.archivada and c.estado in ('activa', 'pausada', 'borrador')
    and crm_privado.puede_gestionar(c.id)
    and crm_privado.en_producto_actual(c.producto_id)
  group by c.id, p.nombre
  order by p.nombre, c.prioridad, c.nombre
$$;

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
  if (select count(*) from public.crm_campanas c where c.id = any (p_reglas)) <> array_length(p_reglas, 1)
     or (select count(distinct c.producto_id) from public.crm_campanas c where c.id = any (p_reglas)) <> 1 then
    raise exception 'La lista debe tener loops de un solo producto';
  end if;
  update public.crm_campanas c set prioridad = o.lugar
  from unnest(p_reglas) with ordinality as o(id, lugar)
  where c.id = o.id and c.prioridad is distinct from o.lugar;
  -- Los loops por filtro que cuelgan de la campaña (modelo anterior) siguen la misma nota.
  update public.crm_reglas g set prioridad = c.prioridad
  from public.crm_campanas c where c.id = g.campana_id and c.id = any (p_reglas) and g.prioridad is distinct from c.prioridad;
  perform crm_privado.registrar_auditoria('prioridad_loops', 'crm_campanas', p_reglas[1]::text, jsonb_build_object('orden', p_reglas));
end $$;

-- Prioridad y color de un loop, desde su formulario.
create or replace function public.crm_guardar_prioridad_loop(p_campana uuid, p_prioridad int, p_color text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede cambiar la prioridad de un loop' using errcode = '42501';
  end if;
  if p_prioridad is null or p_prioridad < 1 or p_prioridad > 999 then raise exception 'La prioridad va de 1 a 999'; end if;
  update public.crm_campanas set prioridad = p_prioridad, color = nullif(btrim(coalesce(p_color, '')), '') where id = p_campana;
  if not found then raise exception 'Loop no encontrado'; end if;
end $$;

revoke all on function public.crm_mi_bandeja_loops(), public.crm_loops_prioridad(), public.crm_ordenar_loops(uuid[]),
  public.crm_guardar_prioridad_loop(uuid, int, text) from public, anon;
grant execute on function public.crm_mi_bandeja_loops(), public.crm_loops_prioridad(), public.crm_ordenar_loops(uuid[]),
  public.crm_guardar_prioridad_loop(uuid, int, text) to authenticated, service_role;
revoke all on function crm_privado.caso_orden_campana(), crm_privado.campana_prioridad_cambio() from public, anon, authenticated;
revoke all on function crm_privado.loops_de_caso(uuid) from public, anon;
grant execute on function crm_privado.loops_de_caso(uuid) to authenticated, service_role;
