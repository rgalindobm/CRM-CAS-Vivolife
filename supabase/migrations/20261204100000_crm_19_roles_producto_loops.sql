-- CRM CAS · 19 · Roles por producto, producto activo y tablero de loops
--  1. Cada persona tiene un rol POR PRODUCTO (asesor o supervisor). El administrador ve todos los productos.
--     Sin rol en un producto no se ve nada de ese producto, aunque esté en el equipo de una campaña.
--  2. Producto activo: la app indica en qué producto está trabajando el usuario (cabecera x-crm-producto)
--     y la base solo muestra campañas, colas, señales y reglas de ese producto.
--  3. Loops: cada regla de señal es un loop con su familia (preventivo, reactivo, segmento). Cada caso
--     recuerda de qué loop salió y cuánto factura la persona al mes, para medir el avance por loop.

-- Parche sobre la definición vigente de una función: falla si el texto esperado no está.
create or replace function crm_privado.tmp_parchear(p_fn regprocedure, p_viejo text, p_nuevo text)
returns void language plpgsql set search_path = '' as $$
declare v_def text := pg_get_functiondef(p_fn);
begin
  if position(p_viejo in v_def) = 0 then
    raise exception 'Parche no aplicable en %: %', p_fn, left(p_viejo, 80);
  end if;
  execute replace(v_def, p_viejo, p_nuevo);
end $$;

-- ---------------------------------------------------------------- 1. roles por producto
create table public.crm_producto_usuarios (
  producto_id uuid not null references public.crm_productos (id) on delete cascade,
  usuario_id uuid not null references public.crm_usuarios (id) on delete cascade,
  rol text not null check (rol in ('asesor', 'supervisor')),
  creado_en timestamptz not null default now(),
  primary key (producto_id, usuario_id)
);
create index crm_producto_usuarios_usuario_idx on public.crm_producto_usuarios (usuario_id);

-- Punto de partida: cada quien conserva lo que ya tenía. Su rol actual pasa a los productos donde
-- trabaja (equipos o contactos asignados); quien no trabaja en ninguno queda en Vivolife.
insert into public.crm_producto_usuarios (producto_id, usuario_id, rol)
select distinct c.producto_id, u.id, u.rol
from public.crm_usuarios u
join (
  select e.usuario_id, e.campana_id from public.crm_campana_equipo e
  union
  select cc.asesor_id, cc.campana_id from public.crm_campana_contactos cc where cc.asesor_id is not null
) t on t.usuario_id = u.id
join public.crm_campanas c on c.id = t.campana_id
where u.rol in ('asesor', 'supervisor') and not u.es_sistema;

insert into public.crm_producto_usuarios (producto_id, usuario_id, rol)
select p.id, u.id, u.rol
from public.crm_usuarios u cross join public.crm_productos p
where p.clave = 'vivolife' and u.rol in ('asesor', 'supervisor') and not u.es_sistema
  and not exists (select 1 from public.crm_producto_usuarios x where x.usuario_id = u.id);

revoke all on public.crm_producto_usuarios from anon, authenticated, public;
grant select on public.crm_producto_usuarios to authenticated;
alter table public.crm_producto_usuarios enable row level security;

create or replace function crm_privado.rol_en_producto(p_producto uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when crm_privado.es_admin() then 'admin'
    else (select pu.rol from public.crm_producto_usuarios pu
          where pu.producto_id = p_producto and pu.usuario_id = crm_privado.yo()) end
$$;

create or replace function crm_privado.producto_de_campana(p_campana uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select c.producto_id from public.crm_campanas c where c.id = p_campana
$$;

-- Producto en el que el usuario está trabajando (lo manda la app). Vacío = todos los que puede ver.
create or replace function crm_privado.producto_actual() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v text := coalesce(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-crm-producto', '');
begin
  if v !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then return null; end if;
  -- Un producto donde el usuario no tiene rol (o que ya no existe) se ignora: no deja la pantalla vacía.
  if crm_privado.rol_en_producto(v::uuid) is null
     or not exists (select 1 from public.crm_productos p where p.id = v::uuid) then
    return null;
  end if;
  return v::uuid;
exception when others then return null;
end $$;

create or replace function crm_privado.en_producto_actual(p_producto uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select crm_privado.producto_actual() is null or p_producto = crm_privado.producto_actual()
$$;

-- El rol que manda es el del producto de la campaña.
create or replace function crm_privado.puede_gestionar(p_campana uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select crm_privado.es_admin()
      or (crm_privado.rol_en_producto(crm_privado.producto_de_campana(p_campana)) = 'supervisor'
          and crm_privado.en_equipo(p_campana))
$$;

create or replace function crm_privado.campana_visible(p_campana uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select crm_privado.es_admin()
      or (crm_privado.rol_en_producto(crm_privado.producto_de_campana(p_campana)) is not null
          and (crm_privado.en_equipo(p_campana)
               or exists (select 1 from public.crm_campana_contactos cc
                          where cc.campana_id = p_campana and cc.asesor_id = crm_privado.yo())))
$$;

-- Quién ve los roles por producto: el administrador, cada quien los suyos y el supervisor los de su producto.
create policy crm_producto_usuarios_ver on public.crm_producto_usuarios for select to authenticated
  using ((select crm_privado.es_admin()) or usuario_id = (select crm_privado.yo())
         or crm_privado.rol_en_producto(producto_id) = 'supervisor');

-- El rol general de la persona resume sus productos: supervisor si lo es en alguno; si no, asesor.
create or replace function crm_privado.resumir_rol(p_usuario uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('crm.sincronizando_rol', 'on', true);
  update public.crm_usuarios u set rol = case when exists (
      select 1 from public.crm_producto_usuarios pu where pu.usuario_id = u.id and pu.rol = 'supervisor')
    then 'supervisor' else 'asesor' end
  where u.id = p_usuario and u.rol <> 'admin' and not u.es_sistema;
  perform set_config('crm.sincronizando_rol', 'off', true);
end $$;

-- Si en la pantalla de usuarios se cambia el rol general, se aplica a todos sus productos.
create or replace function crm_privado.rol_a_productos() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('crm.sincronizando_rol', true), '') = 'on' or new.es_sistema then return new; end if;
  if new.rol in ('asesor', 'supervisor') then
    update public.crm_producto_usuarios set rol = new.rol where usuario_id = new.id and rol <> new.rol;
    -- Alguien que deja de ser administrador y no tenía productos queda en los productos de sus equipos.
    insert into public.crm_producto_usuarios (producto_id, usuario_id, rol)
    select distinct c.producto_id, new.id, new.rol
    from public.crm_campana_equipo e join public.crm_campanas c on c.id = e.campana_id
    where e.usuario_id = new.id
    on conflict do nothing;
  end if;
  return new;
end $$;
create trigger crm_rol_a_productos after update of rol on public.crm_usuarios
  for each row when (old.rol is distinct from new.rol) execute function crm_privado.rol_a_productos();

-- Al agregar a alguien al equipo de una campaña, queda con acceso al producto (con su rol general).
create or replace function crm_privado.equipo_a_producto() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.crm_producto_usuarios (producto_id, usuario_id, rol)
  select c.producto_id, u.id, u.rol
  from public.crm_campanas c, public.crm_usuarios u
  where c.id = new.campana_id and u.id = new.usuario_id and u.rol in ('asesor', 'supervisor') and not u.es_sistema
  on conflict do nothing;
  return new;
end $$;
create trigger crm_equipo_a_producto after insert on public.crm_campana_equipo
  for each row execute function crm_privado.equipo_a_producto();

-- El administrador define el rol de una persona en cada producto.
--   p_roles: { "<producto_id>": "asesor" | "supervisor" | null (sin acceso) }
create or replace function public.crm_guardar_roles_producto(p_usuario uuid, p_roles jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare k text; v text; u public.crm_usuarios;
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede cambiar los roles por producto' using errcode = '42501';
  end if;
  select * into u from public.crm_usuarios where id = p_usuario;
  if not found or u.es_sistema then raise exception 'Usuario no encontrado'; end if;
  if u.rol = 'admin' then raise exception 'Un administrador ya ve todos los productos'; end if;
  if jsonb_typeof(p_roles) <> 'object' then raise exception 'Formato no válido'; end if;

  for k, v in select e.key, e.value #>> '{}' from jsonb_each(p_roles) e loop
    if v in ('asesor', 'supervisor') then
      insert into public.crm_producto_usuarios (producto_id, usuario_id, rol) values (k::uuid, p_usuario, v)
      on conflict (producto_id, usuario_id) do update set rol = excluded.rol;
    else
      -- Sin acceso al producto: sale también de los equipos de sus campañas. Sus contactos asignados
      -- no se tocan; se reasignan desde la campaña.
      delete from public.crm_producto_usuarios where producto_id = k::uuid and usuario_id = p_usuario;
      delete from public.crm_campana_equipo e using public.crm_campanas c
      where c.id = e.campana_id and c.producto_id = k::uuid and e.usuario_id = p_usuario;
    end if;
  end loop;
  perform crm_privado.resumir_rol(p_usuario);
  perform crm_privado.registrar_auditoria('roles_producto', 'crm_usuarios', p_usuario::text,
    jsonb_build_object('para', u.email, 'roles', (
      select coalesce(jsonb_object_agg(p.nombre, pu.rol), '{}'::jsonb)
      from public.crm_producto_usuarios pu join public.crm_productos p on p.id = pu.producto_id
      where pu.usuario_id = p_usuario)));
end $$;

-- (El registro de llamadas ya valida con puede_gestionar, que ahora usa el rol del producto.)

-- ---------------------------------------------------------------- 2. producto activo
drop policy if exists crm_productos_ver on public.crm_productos;
create policy crm_productos_ver on public.crm_productos for select to authenticated
  using (crm_privado.rol_en_producto(id) is not null);

drop policy if exists crm_campanas_ver on public.crm_campanas;
create policy crm_campanas_ver on public.crm_campanas for select to authenticated
  using (crm_privado.campana_visible(id) and (not archivada or crm_privado.ver_archivados())
         and crm_privado.en_producto_actual(producto_id));

drop policy if exists crm_fuentes_ver on public.crm_fuentes;
create policy crm_fuentes_ver on public.crm_fuentes for select to authenticated
  using ((select crm_privado.es_admin()) and crm_privado.en_producto_actual(producto_id));

drop policy if exists crm_reglas_ver on public.crm_reglas;
create policy crm_reglas_ver on public.crm_reglas for select to authenticated
  using (crm_privado.puede_gestionar(campana_id) and crm_privado.en_producto_actual(producto_id));

drop policy if exists crm_senales_ver on public.crm_senales;
create policy crm_senales_ver on public.crm_senales for select to authenticated
  using (((select crm_privado.es_admin()) or (campana_id is not null and crm_privado.puede_gestionar(campana_id)))
         and crm_privado.en_producto_actual(producto_id));

drop policy if exists crm_escalamientos_ver on public.crm_escalamientos;
create policy crm_escalamientos_ver on public.crm_escalamientos for select to authenticated
  using ((crm_privado.puede_gestionar(campana_id)
          or (campana_destino_id is not null and crm_privado.puede_gestionar(campana_destino_id))
          or crm_privado.caso_es_mio(caso_id)
          or (caso_destino_id is not null and crm_privado.caso_es_mio(caso_destino_id)))
         and (crm_privado.en_producto_actual(crm_privado.producto_de_campana(campana_id))
              or (campana_destino_id is not null
                  and crm_privado.en_producto_actual(crm_privado.producto_de_campana(campana_destino_id)))));

-- Las funciones que no pasan por RLS también respetan el producto activo y el acceso al producto.
create or replace function public.crm_mis_campanas()
returns table (id uuid, nombre text, tipo text, estado text, en_equipo boolean, asignados bigint, pendientes bigint)
language sql stable security definer set search_path = '' as $$
  select c.id, c.nombre, c.tipo, c.estado,
    exists (select 1 from public.crm_campana_equipo e where e.campana_id = c.id and e.usuario_id = crm_privado.yo()),
    (select count(*) from public.crm_campana_contactos cc where cc.campana_id = c.id and cc.asesor_id = crm_privado.yo()),
    (select count(*) from public.crm_campana_contactos cc where cc.campana_id = c.id and cc.asesor_id = crm_privado.yo()
       and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso'))
  from public.crm_campanas c
  where crm_privado.yo() is not null
    and not c.archivada
    and crm_privado.rol_en_producto(c.producto_id) is not null
    and crm_privado.en_producto_actual(c.producto_id)
    and (exists (select 1 from public.crm_campana_equipo e where e.campana_id = c.id and e.usuario_id = crm_privado.yo())
         or exists (select 1 from public.crm_campana_contactos cc where cc.campana_id = c.id and cc.asesor_id = crm_privado.yo()))
  order by (c.estado = 'activa') desc, c.nombre
$$;

create or replace function public.crm_cola_disponibles()
returns table (campana_id uuid, campana text, disponibles bigint)
language sql stable security definer set search_path = '' as $$
  select c.id, c.nombre, count(cc.id)
  from public.crm_campanas c
  join public.crm_campana_equipo e on e.campana_id = c.id and e.usuario_id = crm_privado.yo()
  left join public.crm_campana_contactos cc
    on cc.campana_id = c.id
   and cc.asesor_id is null
   and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
   and (cc.proximo_contacto_en is null or cc.proximo_contacto_en <= now())
  where c.estado = 'activa' and not c.archivada
    and crm_privado.rol_en_producto(c.producto_id) is not null
    and crm_privado.en_producto_actual(c.producto_id)
  group by c.id, c.nombre
  order by c.nombre
$$;

select crm_privado.tmp_parchear('public.crm_tomar_siguiente(uuid)'::regprocedure,
  $v$    and (p_campana is null or cc.campana_id = p_campana)$v$,
  $v$    and (p_campana is null or cc.campana_id = p_campana)
    and crm_privado.rol_en_producto(c.producto_id) is not null
    and crm_privado.en_producto_actual(c.producto_id)$v$);

-- ---------------------------------------------------------------- 3. loops
alter table public.crm_reglas
  add column familia text not null default 'reactivo'
    check (familia in ('preventivo', 'reactivo', 'segmento', 'operativo')),
  add column descripcion text;

alter table public.crm_campana_contactos
  add column regla_id uuid references public.crm_reglas (id) on delete set null;
create index crm_casos_regla_idx on public.crm_campana_contactos (regla_id) where regla_id is not null;

-- Cuánto factura la persona al mes (lo manda la fuente). Es el «valor en juego» del loop.
alter table public.crm_senales add column monto numeric(12, 2) check (monto is null or monto >= 0);

create or replace view public.crm_v_casos with (security_invoker = true) as
select
  cc.id, cc.campana_id, c.nombre as campana, c.tipo as campana_tipo, c.estado as campana_estado, c.max_intentos,
  cc.contacto_id, k.id_suscripcion, k.nombre, k.telefono, k.telefono2, k.correo, k.plan, k.vencimiento,
  k.estado_tarjeta, k.no_contactar, cc.asesor_id,
  crm_privado.nombre_usuario(cc.asesor_id) as asesor,
  cc.estado, cc.intentos, cc.contactado, cc.ultima_gestion_en, cc.ultimo_resultado_id,
  r.nombre as ultimo_resultado, cc.proximo_contacto_en, cc.compromiso_monto, cc.compromiso_fecha,
  cc.monto_pendiente, cc.monto_recuperado, cc.datos_extra, cc.tomado_por, cc.tomado_hasta, cc.creado_en,
  c.producto_id, p.nombre as producto, cc.origen, cc.senal_tipo, cc.segmento, cc.prioridad, cc.ultima_senal_en,
  cc.escalado_en, cc.escalado_motivo, crm_privado.es_canal(cc.asesor_id) as asesor_es_canal, cc.regla_id
from public.crm_campana_contactos cc
join public.crm_campanas c on c.id = cc.campana_id
join public.crm_productos p on p.id = c.producto_id
join public.crm_contactos k on k.id = cc.contacto_id
left join public.crm_resultados r on r.id = cc.ultimo_resultado_id;

create or replace function public.crm_guardar_regla(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_campana uuid := (p ->> 'campana_id')::uuid;
  v_producto uuid;
  v_tipo text := lower(btrim(p ->> 'senal_tipo'));
  v_segmento text := nullif(btrim(coalesce(p ->> 'segmento', '')), '');
  v_accion text := coalesce(nullif(p ->> 'accion', ''), 'abrir');
  v_asignacion text := coalesce(nullif(p ->> 'asignacion', ''), 'cola');
  v_canal uuid := nullif(p ->> 'canal_id', '')::uuid;
  v_descripcion text := nullif(btrim(coalesce(p ->> 'descripcion', '')), '');
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede crear o editar reglas' using errcode = '42501';
  end if;
  select c.producto_id into v_producto from public.crm_campanas c where c.id = v_campana;
  if v_producto is null then raise exception 'Campaña no encontrada'; end if;
  -- Una regla que cierra casos no asigna a nadie.
  if v_accion = 'cerrar' then v_asignacion := 'cola'; end if;
  if v_asignacion <> 'canal' then v_canal := null; end if;
  if v_asignacion = 'canal' and v_canal is null then raise exception 'Elija el canal que atenderá los casos'; end if;

  if v_id is null then
    insert into public.crm_reglas (
      producto_id, nombre, senal_tipo, segmento, campana_id, prioridad, asignacion, dias_reapertura, activa,
      creado_por, accion, canal_id, familia, descripcion)
    values (
      v_producto, btrim(p ->> 'nombre'), v_tipo, v_segmento, v_campana,
      coalesce(nullif(p ->> 'prioridad', '')::int, 100), v_asignacion,
      nullif(p ->> 'dias_reapertura', '')::int,
      coalesce((p ->> 'activa')::boolean, true), crm_privado.yo(), v_accion, v_canal,
      coalesce(nullif(p ->> 'familia', ''), 'reactivo'), v_descripcion)
    returning id into v_id;
  else
    update public.crm_reglas set
      producto_id = v_producto, nombre = btrim(p ->> 'nombre'), senal_tipo = v_tipo, segmento = v_segmento,
      campana_id = v_campana,
      prioridad = coalesce(nullif(p ->> 'prioridad', '')::int, 100),
      asignacion = v_asignacion, canal_id = v_canal, accion = v_accion,
      dias_reapertura = nullif(p ->> 'dias_reapertura', '')::int,
      activa = coalesce((p ->> 'activa')::boolean, activa),
      familia = coalesce(nullif(p ->> 'familia', ''), familia),
      descripcion = case when p ? 'descripcion' then v_descripcion else descripcion end
    where id = v_id;
    if not found then raise exception 'Regla no encontrada'; end if;
  end if;
  return v_id;
end $$;

-- La señal trae «monto» (facturación mensual de la persona) y el caso recuerda su loop.
select crm_privado.tmp_parchear('public.crm_recibir_senales(text, jsonb)'::regprocedure,
  $v$        segmento, datos, ocurrida_en)$v$, $v$        segmento, datos, ocurrida_en, monto)$v$);
select crm_privado.tmp_parchear('public.crm_recibir_senales(text, jsonb)'::regprocedure,
  $v$        crm_privado.limpiar_datos_senal(f -> 'datos'), v_ocurrida)$v$,
  $v$        crm_privado.limpiar_datos_senal(f -> 'datos'), v_ocurrida,
        case when (f ->> 'monto') ~ '^\d+(\.\d+)?$' then round((f ->> 'monto')::numeric, 2) end)$v$);

select crm_privado.tmp_parchear('crm_privado.procesar_senal(uuid)'::regprocedure,
  $v$        campana_id, contacto_id, asesor_id, estado, datos_extra, origen, senal_tipo, segmento, prioridad,
        ultima_senal_en)
      values (r.campana_id, v_contacto, v_asesor, 'nuevo', v_extra, 'senal', s.tipo, s.segmento, r.prioridad, now())$v$,
  $v$        campana_id, contacto_id, asesor_id, estado, datos_extra, origen, senal_tipo, segmento, prioridad,
        ultima_senal_en, regla_id, monto_pendiente)
      values (r.campana_id, v_contacto, v_asesor, 'nuevo', v_extra, 'senal', s.tipo, s.segmento, r.prioridad, now(),
              r.id, s.monto)$v$);
select crm_privado.tmp_parchear('crm_privado.procesar_senal(uuid)'::regprocedure,
  $v$        prioridad = least(cc.prioridad, r.prioridad), ultima_senal_en = now()$v$,
  $v$        prioridad = least(cc.prioridad, r.prioridad), ultima_senal_en = now(),
        regla_id = coalesce(cc.regla_id, r.id), monto_pendiente = coalesce(s.monto, cc.monto_pendiente)$v$);
select crm_privado.tmp_parchear('crm_privado.procesar_senal(uuid)'::regprocedure,
  $v$        prioridad = r.prioridad, ultima_senal_en = now(), escalado_en = null, escalado_motivo = null,$v$,
  $v$        prioridad = r.prioridad, ultima_senal_en = now(), escalado_en = null, escalado_motivo = null,
        regla_id = r.id, monto_pendiente = coalesce(s.monto, cc.monto_pendiente),$v$);
select crm_privado.tmp_parchear('crm_privado.procesar_senal(uuid)'::regprocedure,
  $v$        monto_recuperado = cc.monto_recuperado + coalesce(v_monto, 0),$v$,
  $v$        monto_recuperado = cc.monto_recuperado + coalesce(s.monto, v_monto, cc.monto_pendiente, 0),$v$);

-- Tablero: por cada loop, cuántas personas hay, cuánto facturan y en qué va la gestión.
create or replace function public.crm_tablero_loops()
returns table (
  regla_id uuid, nombre text, familia text, descripcion text, senal_tipo text, segmento text, activa boolean,
  producto_id uuid, producto text, campana_id uuid, campana text, canal text,
  personas bigint, valor_mensual numeric, sin_gestionar bigint, gestionados bigint, contactados bigint,
  en_seguimiento bigint, denegados bigint, recuperados bigint, agotados bigint, escalados bigint,
  monto_recuperado numeric, ultima_senal timestamptz)
language sql stable security definer set search_path = '' as $$
  select g.id, g.nombre, g.familia, g.descripcion, g.senal_tipo, g.segmento, g.activa,
    g.producto_id, p.nombre, g.campana_id, c.nombre, ca.nombre,
    count(cc.id),
    coalesce(sum(cc.monto_pendiente), 0),
    count(cc.id) filter (where cc.intentos = 0 and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')),
    count(cc.id) filter (where cc.intentos > 0),
    count(cc.id) filter (where cc.contactado),
    count(cc.id) filter (where cc.estado in ('seguimiento', 'compromiso')),
    count(cc.id) filter (where cc.estado in ('no_interesado', 'cancelado', 'no_contactar')),
    count(cc.id) filter (where cc.estado in ('recuperado', 'metodo_actualizado')),
    count(cc.id) filter (where cc.estado = 'agotado'),
    count(cc.id) filter (where cc.escalado_en is not null),
    coalesce(sum(cc.monto_recuperado), 0),
    max(cc.ultima_senal_en)
  from public.crm_reglas g
  join public.crm_productos p on p.id = g.producto_id
  join public.crm_campanas c on c.id = g.campana_id
  left join public.crm_canales ca on ca.id = g.canal_id
  left join public.crm_campana_contactos cc on cc.regla_id = g.id
  where g.accion = 'abrir'
    and crm_privado.puede_gestionar(g.campana_id)
    and crm_privado.en_producto_actual(g.producto_id)
    and (not c.archivada or crm_privado.ver_archivados())
  group by g.id, p.nombre, c.nombre, ca.nombre
  order by p.nombre, g.familia, g.prioridad, g.nombre
$$;

-- ---------------------------------------------------------------- quién puede ejecutar qué
drop function crm_privado.tmp_parchear(regprocedure, text, text);

revoke all on function public.crm_guardar_roles_producto(uuid, jsonb), public.crm_tablero_loops() from public, anon;
grant execute on function public.crm_guardar_roles_producto(uuid, jsonb), public.crm_tablero_loops()
to authenticated, service_role;

revoke all on function
  crm_privado.rol_en_producto(uuid), crm_privado.producto_de_campana(uuid), crm_privado.producto_actual(),
  crm_privado.en_producto_actual(uuid), crm_privado.resumir_rol(uuid), crm_privado.rol_a_productos(),
  crm_privado.equipo_a_producto()
from public, anon;
grant execute on function
  crm_privado.rol_en_producto(uuid), crm_privado.producto_de_campana(uuid), crm_privado.producto_actual(),
  crm_privado.en_producto_actual(uuid)
to authenticated, service_role;
