-- CRM CAS · 17 · Multiproducto, señales y reglas
--  1. Productos (Vivolife, Bluemeds, …). Cada campaña pertenece a un producto.
--  2. La persona se reconoce entre productos por un HASH del DPI (el DPI nunca entra al CRM).
--  3. Fuentes: sistemas que envían señales (por ejemplo un notebook de Fabric). Cada una con su llave.
--  4. Reglas: «señal X del producto Y → caso en la campaña Z». La campaña es la cola del equipo.
--  5. Señales: bitácora de todo lo recibido y qué pasó con cada una. Nunca se procesa dos veces la misma.
-- Todo es aditivo: las campañas, cargas y casos actuales siguen funcionando igual (quedan en Vivolife).

-- ---------------------------------------------------------------- 1. productos
create table public.crm_productos (
  id uuid primary key default gen_random_uuid(),
  clave text not null unique check (clave ~ '^[a-z][a-z0-9_]{1,39}$'),
  nombre text not null unique check (char_length(btrim(nombre)) > 0),
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

insert into public.crm_productos (clave, nombre) values
  ('vivolife', 'Vivolife'),
  ('bluemeds', 'Bluemeds'),
  ('servicios_clinicos', 'Servicios clínicos');

alter table public.crm_campanas add column producto_id uuid references public.crm_productos (id);
select set_config('crm.omitir_auditoria', 'on', true);
update public.crm_campanas set producto_id = (select id from public.crm_productos where clave = 'vivolife');
select set_config('crm.omitir_auditoria', 'off', true);
alter table public.crm_campanas alter column producto_id set not null;
create index crm_campanas_producto_idx on public.crm_campanas (producto_id);

alter table public.crm_campanas drop constraint crm_campanas_tipo_check;
alter table public.crm_campanas add constraint crm_campanas_tipo_check
  check (tipo in ('renovacion', 'mora', 'metodo_pago', 'retencion', 'venta', 'otra'));

-- ---------------------------------------------------------------- 2. persona entre productos
alter table public.crm_contactos add column dpi_hash text
  check (dpi_hash is null or dpi_hash ~ '^[0-9a-f]{64}$');
create index crm_contactos_dpi_hash_idx on public.crm_contactos (dpi_hash) where dpi_hash is not null;

-- La cuenta de la persona en cada producto: su ID en ese sistema y su segmento más reciente.
create table public.crm_cuentas (
  id uuid primary key default gen_random_uuid(),
  producto_id uuid not null references public.crm_productos (id) on delete restrict,
  contacto_id uuid not null references public.crm_contactos (id) on delete restrict,
  id_externo text,
  segmento text,
  datos jsonb not null default '{}'::jsonb,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  unique (producto_id, contacto_id)
);
create unique index crm_cuentas_externo_idx on public.crm_cuentas (producto_id, id_externo)
  where id_externo is not null;
create index crm_cuentas_contacto_idx on public.crm_cuentas (contacto_id);

-- ---------------------------------------------------------------- 3. fuentes
create table public.crm_fuentes (
  id uuid primary key default gen_random_uuid(),
  producto_id uuid not null references public.crm_productos (id) on delete restrict,
  nombre text not null unique check (char_length(btrim(nombre)) > 0),
  tipo text not null default 'fabric' check (tipo in ('fabric', 'api', 'otro')),
  activa boolean not null default true,
  llave_pista text,
  llave_generada_en timestamptz,
  ultimo_uso_en timestamptz,
  creado_por uuid references public.crm_usuarios (id),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

-- La llave nunca se guarda: solo su huella. Vive en el esquema privado, fuera de la API.
create table crm_privado.fuente_llaves (
  fuente_id uuid primary key references public.crm_fuentes (id) on delete cascade,
  llave_hash text not null unique
);
revoke all on crm_privado.fuente_llaves from public, anon, authenticated;

-- ---------------------------------------------------------------- 4. reglas
create table public.crm_reglas (
  id uuid primary key default gen_random_uuid(),
  producto_id uuid not null references public.crm_productos (id) on delete restrict,
  nombre text not null check (char_length(btrim(nombre)) > 0),
  senal_tipo text not null check (senal_tipo ~ '^[a-z0-9][a-z0-9_]{1,59}$'),
  -- Vacío = cualquier segmento. Si se indica, la regla solo toma señales de ese segmento.
  segmento text,
  campana_id uuid not null references public.crm_campanas (id) on delete restrict,
  -- Menor número = se atiende primero en la cola.
  prioridad int not null default 100 check (prioridad between 1 and 999),
  -- 'cola': el caso queda sin asignar y lo toma el equipo. 'reparto': se asigna al asesor con menos pendientes.
  asignacion text not null default 'cola' check (asignacion in ('cola', 'reparto')),
  -- Si la persona ya tuvo un caso cerrado en la campaña, se reabre solo si pasaron estos días. Vacío = nunca.
  dias_reapertura int check (dias_reapertura is null or dias_reapertura between 0 and 3650),
  activa boolean not null default true,
  creado_por uuid references public.crm_usuarios (id),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create unique index crm_reglas_unica_idx on public.crm_reglas
  (producto_id, senal_tipo, coalesce(lower(segmento), ''), campana_id);
create index crm_reglas_busqueda_idx on public.crm_reglas (producto_id, senal_tipo) where activa;
create index crm_reglas_campana_idx on public.crm_reglas (campana_id);

-- ---------------------------------------------------------------- 5. señales
create table public.crm_senales (
  id uuid primary key default gen_random_uuid(),
  fuente_id uuid not null references public.crm_fuentes (id) on delete restrict,
  producto_id uuid not null references public.crm_productos (id) on delete restrict,
  tipo text not null,
  llave text not null,
  dpi_hash text,
  id_externo text,
  nombre text,
  telefono text,
  telefono2 text,
  correo text,
  segmento text,
  datos jsonb not null default '{}'::jsonb,
  ocurrida_en timestamptz,
  recibida_en timestamptz not null default now(),
  estado text not null default 'nueva' check (estado in (
    'nueva', 'caso_creado', 'caso_actualizado', 'caso_reabierto', 'sin_regla', 'no_contactar',
    'descartada', 'invalida')),
  detalle text,
  regla_id uuid references public.crm_reglas (id) on delete set null,
  campana_id uuid references public.crm_campanas (id) on delete set null,
  contacto_id uuid references public.crm_contactos (id) on delete set null,
  caso_id uuid references public.crm_campana_contactos (id) on delete set null,
  procesada_en timestamptz,
  unique (fuente_id, llave)
);
create index crm_senales_recibida_idx on public.crm_senales (recibida_en desc);
create index crm_senales_estado_idx on public.crm_senales (producto_id, estado, recibida_en desc);
create index crm_senales_campana_idx on public.crm_senales (campana_id, recibida_en desc);
create index crm_senales_caso_idx on public.crm_senales (caso_id);

-- ---------------------------------------------------------------- casos: de dónde vienen
alter table public.crm_campana_contactos
  add column origen text not null default 'carga' check (origen in ('carga', 'senal')),
  add column senal_tipo text,
  add column segmento text,
  add column prioridad int not null default 100,
  add column ultima_senal_en timestamptz;

create or replace view public.crm_v_casos with (security_invoker = true) as
select
  cc.id, cc.campana_id, c.nombre as campana, c.tipo as campana_tipo, c.estado as campana_estado, c.max_intentos,
  cc.contacto_id, k.id_suscripcion, k.nombre, k.telefono, k.telefono2, k.correo, k.plan, k.vencimiento,
  k.estado_tarjeta, k.no_contactar, cc.asesor_id,
  crm_privado.nombre_usuario(cc.asesor_id) as asesor,
  cc.estado, cc.intentos, cc.contactado, cc.ultima_gestion_en, cc.ultimo_resultado_id,
  r.nombre as ultimo_resultado, cc.proximo_contacto_en, cc.compromiso_monto, cc.compromiso_fecha,
  cc.monto_pendiente, cc.monto_recuperado, cc.datos_extra, cc.tomado_por, cc.tomado_hasta, cc.creado_en,
  c.producto_id, p.nombre as producto, cc.origen, cc.senal_tipo, cc.segmento, cc.prioridad, cc.ultima_senal_en
from public.crm_campana_contactos cc
join public.crm_campanas c on c.id = cc.campana_id
join public.crm_productos p on p.id = c.producto_id
join public.crm_contactos k on k.id = cc.contacto_id
left join public.crm_resultados r on r.id = cc.ultimo_resultado_id;

-- ---------------------------------------------------------------- permisos y RLS
revoke all on public.crm_productos, public.crm_cuentas, public.crm_fuentes, public.crm_reglas, public.crm_senales
from anon, authenticated, public;
grant select on public.crm_productos, public.crm_cuentas, public.crm_fuentes, public.crm_reglas, public.crm_senales
to authenticated;

alter table public.crm_productos enable row level security;
alter table public.crm_cuentas enable row level security;
alter table public.crm_fuentes enable row level security;
alter table public.crm_reglas enable row level security;
alter table public.crm_senales enable row level security;
alter table crm_privado.fuente_llaves enable row level security;

-- Todo se escribe por funciones. Lectura:
create policy crm_productos_ver on public.crm_productos for select to authenticated
  using ((select crm_privado.yo()) is not null);
create policy crm_cuentas_ver on public.crm_cuentas for select to authenticated
  using (crm_privado.contacto_visible(contacto_id));
create policy crm_fuentes_ver on public.crm_fuentes for select to authenticated
  using ((select crm_privado.es_admin()));
create policy crm_reglas_ver on public.crm_reglas for select to authenticated
  using (crm_privado.puede_gestionar(campana_id));
-- Una señal sin regla todavía no es de ninguna campaña: solo la ve el administrador.
create policy crm_senales_ver on public.crm_senales for select to authenticated
  using ((select crm_privado.es_admin())
         or (campana_id is not null and crm_privado.puede_gestionar(campana_id)));

create trigger crm_tocar before update on public.crm_productos
  for each row execute function crm_privado.tocar_actualizado();
create trigger crm_tocar before update on public.crm_cuentas
  for each row execute function crm_privado.tocar_actualizado();
create trigger crm_tocar before update on public.crm_fuentes
  for each row execute function crm_privado.tocar_actualizado();
create trigger crm_tocar before update on public.crm_reglas
  for each row execute function crm_privado.tocar_actualizado();

create trigger crm_auditar after insert or update or delete on public.crm_productos
  for each row execute function crm_privado.auditar();
create trigger crm_auditar after insert or update or delete on public.crm_fuentes
  for each row execute function crm_privado.auditar();
create trigger crm_auditar after insert or update or delete on public.crm_reglas
  for each row execute function crm_privado.auditar();

-- ---------------------------------------------------------------- administración
create or replace function public.crm_guardar_producto(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede crear o editar productos' using errcode = '42501';
  end if;
  if v_id is null then
    insert into public.crm_productos (clave, nombre, activo)
    values (lower(btrim(p ->> 'clave')), btrim(p ->> 'nombre'), coalesce((p ->> 'activo')::boolean, true))
    returning id into v_id;
  else
    -- La clave no cambia: es la que usan las fuentes.
    update public.crm_productos set
      nombre = btrim(p ->> 'nombre'), activo = coalesce((p ->> 'activo')::boolean, activo)
    where id = v_id;
    if not found then raise exception 'Producto no encontrado'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.crm_guardar_fuente(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede crear o editar fuentes' using errcode = '42501';
  end if;
  if v_id is null then
    insert into public.crm_fuentes (producto_id, nombre, tipo, activa, creado_por)
    values ((p ->> 'producto_id')::uuid, btrim(p ->> 'nombre'), coalesce(nullif(p ->> 'tipo', ''), 'fabric'),
            coalesce((p ->> 'activa')::boolean, true), crm_privado.yo())
    returning id into v_id;
  else
    -- El producto de una fuente no cambia: sus señales ya quedaron en ese producto.
    update public.crm_fuentes set
      nombre = btrim(p ->> 'nombre'),
      tipo = coalesce(nullif(p ->> 'tipo', ''), tipo),
      activa = coalesce((p ->> 'activa')::boolean, activa)
    where id = v_id;
    if not found then raise exception 'Fuente no encontrada'; end if;
  end if;
  return v_id;
end $$;

-- Genera una llave nueva para la fuente y anula la anterior. La llave se muestra una sola vez.
create or replace function public.crm_generar_llave_fuente(p_fuente uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_llave text;
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede generar llaves' using errcode = '42501';
  end if;
  if not exists (select 1 from public.crm_fuentes f where f.id = p_fuente) then
    raise exception 'Fuente no encontrada';
  end if;
  v_llave := 'crm_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into crm_privado.fuente_llaves (fuente_id, llave_hash)
  values (p_fuente, encode(sha256(convert_to(v_llave, 'UTF8')), 'hex'))
  on conflict (fuente_id) do update set llave_hash = excluded.llave_hash;
  perform set_config('crm.omitir_auditoria', 'on', true);
  update public.crm_fuentes set llave_pista = right(v_llave, 4), llave_generada_en = now() where id = p_fuente;
  perform set_config('crm.omitir_auditoria', 'off', true);
  perform crm_privado.registrar_auditoria('generar_llave', 'crm_fuentes', p_fuente::text, null);
  return v_llave;
end $$;

create or replace function public.crm_guardar_regla(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_campana uuid := (p ->> 'campana_id')::uuid;
  v_producto uuid;
  v_tipo text := lower(btrim(p ->> 'senal_tipo'));
  v_segmento text := nullif(btrim(coalesce(p ->> 'segmento', '')), '');
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede crear o editar reglas' using errcode = '42501';
  end if;
  select c.producto_id into v_producto from public.crm_campanas c where c.id = v_campana;
  if v_producto is null then raise exception 'Campaña no encontrada'; end if;

  if v_id is null then
    insert into public.crm_reglas (
      producto_id, nombre, senal_tipo, segmento, campana_id, prioridad, asignacion, dias_reapertura, activa, creado_por)
    values (
      v_producto, btrim(p ->> 'nombre'), v_tipo, v_segmento, v_campana,
      coalesce(nullif(p ->> 'prioridad', '')::int, 100),
      coalesce(nullif(p ->> 'asignacion', ''), 'cola'),
      nullif(p ->> 'dias_reapertura', '')::int,
      coalesce((p ->> 'activa')::boolean, true), crm_privado.yo())
    returning id into v_id;
  else
    update public.crm_reglas set
      producto_id = v_producto, nombre = btrim(p ->> 'nombre'), senal_tipo = v_tipo, segmento = v_segmento,
      campana_id = v_campana,
      prioridad = coalesce(nullif(p ->> 'prioridad', '')::int, 100),
      asignacion = coalesce(nullif(p ->> 'asignacion', ''), 'cola'),
      dias_reapertura = nullif(p ->> 'dias_reapertura', '')::int,
      activa = coalesce((p ->> 'activa')::boolean, activa)
    where id = v_id;
    if not found then raise exception 'Regla no encontrada'; end if;
  end if;
  return v_id;
end $$;

-- La campaña ahora lleva producto. Si no viene (pantallas o pruebas anteriores), queda en Vivolife.
create or replace function public.crm_guardar_campana(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_yo uuid := crm_privado.yo();
  v_extra jsonb := coalesce(p -> 'campos_extra', '[]'::jsonb);
  v_producto uuid := nullif(p ->> 'producto_id', '')::uuid;
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede crear o editar campañas' using errcode = '42501';
  end if;
  if jsonb_typeof(v_extra) <> 'array' then v_extra := '[]'::jsonb; end if;

  if v_id is null then
    if v_producto is null then
      select pr.id into v_producto from public.crm_productos pr where pr.clave = 'vivolife';
    end if;
    insert into public.crm_campanas (
      nombre, tipo, descripcion, fecha_inicio, fecha_fin, meta_diaria, meta_total, max_intentos,
      dias_entre_intentos, guion, estado, comparte_base, campos_extra, usa_cupones,
      usa_refuerzo_whatsapp, creado_por, producto_id)
    values (
      btrim(p ->> 'nombre'), p ->> 'tipo', nullif(btrim(coalesce(p ->> 'descripcion', '')), ''),
      nullif(p ->> 'fecha_inicio', '')::date, nullif(p ->> 'fecha_fin', '')::date,
      nullif(p ->> 'meta_diaria', '')::int, nullif(p ->> 'meta_total', '')::int,
      coalesce(nullif(p ->> 'max_intentos', '')::int, 5),
      coalesce(nullif(p ->> 'dias_entre_intentos', '')::int, 1),
      nullif(p ->> 'guion', ''), coalesce(nullif(p ->> 'estado', ''), 'borrador'),
      nullif(btrim(coalesce(p ->> 'comparte_base', '')), ''), v_extra,
      coalesce((p ->> 'usa_cupones')::boolean, false),
      coalesce((p ->> 'usa_refuerzo_whatsapp')::boolean, false), v_yo, v_producto)
    returning id into v_id;
  else
    -- Una campaña con reglas de señales no puede cambiar de producto: las reglas quedarían cruzadas.
    if v_producto is not null
       and exists (select 1 from public.crm_campanas c where c.id = v_id and c.producto_id <> v_producto)
       and exists (select 1 from public.crm_reglas r where r.campana_id = v_id) then
      raise exception 'Esta campaña tiene reglas de señales; no puede cambiar de producto';
    end if;
    update public.crm_campanas set
      nombre = btrim(p ->> 'nombre'),
      tipo = p ->> 'tipo',
      descripcion = nullif(btrim(coalesce(p ->> 'descripcion', '')), ''),
      fecha_inicio = nullif(p ->> 'fecha_inicio', '')::date,
      fecha_fin = nullif(p ->> 'fecha_fin', '')::date,
      meta_diaria = nullif(p ->> 'meta_diaria', '')::int,
      meta_total = nullif(p ->> 'meta_total', '')::int,
      max_intentos = coalesce(nullif(p ->> 'max_intentos', '')::int, 5),
      dias_entre_intentos = coalesce(nullif(p ->> 'dias_entre_intentos', '')::int, 1),
      guion = nullif(p ->> 'guion', ''),
      estado = coalesce(nullif(p ->> 'estado', ''), estado),
      comparte_base = nullif(btrim(coalesce(p ->> 'comparte_base', '')), ''),
      campos_extra = v_extra,
      usa_cupones = coalesce((p ->> 'usa_cupones')::boolean, false),
      usa_refuerzo_whatsapp = coalesce((p ->> 'usa_refuerzo_whatsapp')::boolean, false),
      producto_id = coalesce(v_producto, producto_id)
    where id = v_id;
    if not found then raise exception 'Campaña no encontrada'; end if;
  end if;

  if p ? 'equipo' then
    delete from public.crm_campana_equipo e
    where e.campana_id = v_id
      and e.usuario_id not in (select (x #>> '{}')::uuid from jsonb_array_elements(p -> 'equipo') x);
    insert into public.crm_campana_equipo (campana_id, usuario_id)
    select v_id, (x #>> '{}')::uuid from jsonb_array_elements(p -> 'equipo') x
    on conflict do nothing;
  end if;

  if p ? 'resultados' then
    delete from public.crm_campana_resultados cr
    where cr.campana_id = v_id
      and cr.resultado_id not in (select (x #>> '{}')::uuid from jsonb_array_elements(p -> 'resultados') x);
    insert into public.crm_campana_resultados (campana_id, resultado_id)
    select v_id, (x #>> '{}')::uuid from jsonb_array_elements(p -> 'resultados') x
    on conflict do nothing;
  elsif not exists (select 1 from public.crm_campana_resultados cr where cr.campana_id = v_id) then
    insert into public.crm_campana_resultados (campana_id, resultado_id)
    select v_id, r.id from public.crm_resultados r where r.activo;
  end if;

  perform crm_privado.registrar_auditoria('guardar_campana', 'crm_campanas', v_id::text,
    jsonb_build_object(
      'equipo', coalesce(p -> 'equipo', 'null'::jsonb),
      'resultados', coalesce(p -> 'resultados', 'null'::jsonb)));
  return v_id;
end $$;

-- ---------------------------------------------------------------- la cola respeta la prioridad de la regla
create or replace function public.crm_tomar_siguiente(p_campana uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_yo uuid := crm_privado.yo(); v_id uuid;
begin
  if v_yo is null then raise exception 'Sin acceso al CRM' using errcode = '42501'; end if;

  select cc.id into v_id
  from public.crm_campana_contactos cc
  join public.crm_campanas c on c.id = cc.campana_id and c.estado = 'activa' and not c.archivada
  join public.crm_contactos k on k.id = cc.contacto_id and not k.no_contactar
  where cc.asesor_id is null
    and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
    and (cc.proximo_contacto_en is null or cc.proximo_contacto_en <= now())
    and (cc.tomado_por is null or cc.tomado_hasta < now())
    and (p_campana is null or cc.campana_id = p_campana)
    and exists (
      select 1 from public.crm_campana_equipo e
      where e.campana_id = cc.campana_id and e.usuario_id = v_yo)
  order by cc.prioridad, cc.proximo_contacto_en nulls first, k.vencimiento nulls last, k.id_suscripcion nulls last,
    cc.creado_en, cc.id
  limit 1
  for update of cc skip locked;

  if v_id is null then return null; end if;

  update public.crm_campana_contactos
  set asesor_id = v_yo, tomado_por = v_yo, tomado_hasta = now() + interval '5 minutes'
  where id = v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------- procesar una señal
-- Datos adicionales de la señal: solo valores simples, sin tarjetas ni documentos de identidad.
create or replace function crm_privado.limpiar_datos_senal(p jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  from jsonb_each(crm_privado.limpiar_extra(case when jsonb_typeof(p) = 'object' then p else '{}'::jsonb end)) e
  where e.key !~* '(dpi|cui|identificacion|documento|pasaporte|nit)'
$$;

-- Decide qué pasa con una señal ya guardada: busca la regla, la persona y el caso.
create or replace function crm_privado.procesar_senal(p_senal uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  s public.crm_senales;
  r public.crm_reglas;
  v_camp public.crm_campanas;
  v_contacto uuid;
  v_no_contactar boolean;
  v_caso public.crm_campana_contactos;
  v_asesor uuid;
  v_estado text;
  v_detalle text;
  v_extra jsonb;
begin
  select * into s from public.crm_senales where id = p_senal for update;
  if not found then return null; end if;
  if s.estado not in ('nueva', 'sin_regla') then return s.estado; end if;

  if s.nombre is null or s.telefono is null then
    update public.crm_senales set estado = 'invalida', procesada_en = now(),
      detalle = 'Falta el nombre o un teléfono válido' where id = p_senal;
    return 'invalida';
  end if;

  -- Regla: primero la del segmento exacto, luego la general; entre iguales, la de mayor prioridad.
  select g.* into r
  from public.crm_reglas g
  join public.crm_campanas c on c.id = g.campana_id
  where g.activa and g.producto_id = s.producto_id and g.senal_tipo = s.tipo
    and (g.segmento is null or lower(g.segmento) = lower(coalesce(s.segmento, '')))
    and c.estado in ('activa', 'pausada') and not c.archivada
  order by (g.segmento is not null) desc, g.prioridad, g.creado_en
  limit 1;
  if not found then
    update public.crm_senales set estado = 'sin_regla', procesada_en = now(),
      detalle = 'No hay una regla activa para esta señal (o su campaña no está activa)' where id = p_senal;
    return 'sin_regla';
  end if;
  select * into v_camp from public.crm_campanas where id = r.campana_id;

  perform set_config('crm.omitir_auditoria', 'on', true);
  perform set_config('crm.interno', 'on', true);

  -- Persona: por hash de DPI, luego por su ID en el producto, luego por teléfono.
  if s.dpi_hash is not null then
    select k.id into v_contacto from public.crm_contactos k
    where k.dpi_hash = s.dpi_hash order by k.creado_en limit 1;
  end if;
  if v_contacto is null and s.id_externo is not null then
    select a.contacto_id into v_contacto from public.crm_cuentas a
    where a.producto_id = s.producto_id and a.id_externo = s.id_externo;
  end if;
  if v_contacto is null then
    select k.id into v_contacto from public.crm_contactos k
    where k.telefono = s.telefono and (k.dpi_hash is null or s.dpi_hash is null)
    order by k.creado_en limit 1;
  end if;

  if v_contacto is null then
    insert into public.crm_contactos (nombre, telefono, telefono2, correo, dpi_hash, fuente)
    values (s.nombre, s.telefono, s.telefono2, s.correo, s.dpi_hash, 'señal: ' || s.tipo)
    returning id into v_contacto;
  else
    update public.crm_contactos k set
      nombre = s.nombre,
      telefono = coalesce(s.telefono, k.telefono),
      telefono2 = coalesce(s.telefono2, k.telefono2),
      correo = coalesce(s.correo, k.correo),
      dpi_hash = coalesce(k.dpi_hash, s.dpi_hash)
    where k.id = v_contacto;
  end if;

  -- Cuenta de la persona en el producto.
  insert into public.crm_cuentas (producto_id, contacto_id, id_externo, segmento, datos)
  values (s.producto_id, v_contacto, s.id_externo, s.segmento, s.datos)
  on conflict (producto_id, contacto_id) do update set
    id_externo = coalesce(public.crm_cuentas.id_externo, excluded.id_externo),
    segmento = coalesce(excluded.segmento, public.crm_cuentas.segmento),
    datos = public.crm_cuentas.datos || excluded.datos;

  select k.no_contactar into v_no_contactar from public.crm_contactos k where k.id = v_contacto;
  select * into v_caso from public.crm_campana_contactos cc
  where cc.campana_id = r.campana_id and cc.contacto_id = v_contacto for update;

  v_extra := s.datos
    || jsonb_strip_nulls(jsonb_build_object('Señal', s.tipo, 'Segmento', s.segmento));

  if v_no_contactar or v_caso.estado = 'no_contactar' then
    v_estado := 'no_contactar';
    v_detalle := 'La persona está marcada como «No contactar»';
  elsif v_caso.id is null then
    if r.asignacion = 'reparto' then
      select u.id into v_asesor
      from public.crm_campana_equipo e
      join public.crm_usuarios u on u.id = e.usuario_id and u.activo and not u.archivado and u.rol = 'asesor'
      left join public.crm_campana_contactos x
        on x.asesor_id = u.id and x.campana_id = r.campana_id
       and x.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
      where e.campana_id = r.campana_id
      group by u.id
      order by count(x.id), u.id
      limit 1;
    end if;
    insert into public.crm_campana_contactos (
      campana_id, contacto_id, asesor_id, estado, datos_extra, origen, senal_tipo, segmento, prioridad,
      ultima_senal_en)
    values (r.campana_id, v_contacto, v_asesor, 'nuevo', v_extra, 'senal', s.tipo, s.segmento, r.prioridad, now())
    returning * into v_caso;
    v_estado := 'caso_creado';
  elsif v_caso.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso') then
    update public.crm_campana_contactos cc set
      datos_extra = cc.datos_extra || v_extra,
      senal_tipo = s.tipo, segmento = coalesce(s.segmento, cc.segmento),
      prioridad = least(cc.prioridad, r.prioridad), ultima_senal_en = now()
    where cc.id = v_caso.id;
    v_estado := 'caso_actualizado';
    v_detalle := 'La persona ya tenía un caso abierto en la campaña';
  elsif r.dias_reapertura is not null
        and coalesce(v_caso.ultima_gestion_en, v_caso.resuelto_en, v_caso.creado_en)
            <= now() - make_interval(days => r.dias_reapertura) then
    -- Nueva oportunidad: vuelve a la cola con los intentos en cero. El historial de llamadas no se toca.
    update public.crm_campana_contactos cc set
      estado = 'nuevo', intentos = 0, proximo_contacto_en = null, resuelto_en = null,
      datos_extra = cc.datos_extra || v_extra,
      origen = 'senal', senal_tipo = s.tipo, segmento = coalesce(s.segmento, cc.segmento),
      prioridad = r.prioridad, ultima_senal_en = now(),
      asesor_id = case when exists (
        select 1 from public.crm_usuarios u where u.id = cc.asesor_id and u.activo and not u.archivado)
        then cc.asesor_id end
    where cc.id = v_caso.id;
    v_estado := 'caso_reabierto';
    v_detalle := 'El caso anterior estaba cerrado (' || v_caso.estado || ')';
  else
    v_estado := 'descartada';
    v_detalle := 'La persona ya tuvo un caso en esta campaña (' || v_caso.estado || ')'
      || case when r.dias_reapertura is null then ' y la regla no reabre casos'
              else ' hace menos de ' || r.dias_reapertura || ' días' end;
  end if;

  perform set_config('crm.omitir_auditoria', 'off', true);
  perform set_config('crm.interno', 'off', true);

  update public.crm_senales set
    estado = v_estado, detalle = v_detalle, procesada_en = now(), regla_id = r.id, campana_id = r.campana_id,
    contacto_id = v_contacto,
    caso_id = case when v_estado in ('caso_creado', 'caso_actualizado', 'caso_reabierto') then v_caso.id end
  where id = p_senal;
  return v_estado;
end $$;

-- ---------------------------------------------------------------- recibir señales (solo servidor)
-- La llama la función crm-senales con la llave de la fuente. Cada señal:
--   { tipo, nombre, telefono, [telefono2, correo, dpi_hash, id_externo, segmento, ocurrida_en, llave, datos{}] }
-- «llave» identifica la señal para no procesarla dos veces; si no viene, se arma con tipo + persona + día.
create or replace function public.crm_recibir_senales(p_llave text, p_senales jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_fuente public.crm_fuentes;
  f jsonb;
  v_n int := 0;
  v_tipo text; v_llave text; v_dpi text; v_tel text; v_ocurrida timestamptz; v_persona text;
  v_id uuid; v_estado text;
  v_conteo jsonb := '{}'::jsonb;
  v_resultados jsonb := '[]'::jsonb;
begin
  select fu.* into v_fuente
  from crm_privado.fuente_llaves ll join public.crm_fuentes fu on fu.id = ll.fuente_id
  where ll.llave_hash = encode(sha256(convert_to(coalesce(p_llave, ''), 'UTF8')), 'hex');
  if not found then raise exception 'Llave no válida' using errcode = '28000'; end if;
  if not v_fuente.activa then raise exception 'La fuente está desactivada' using errcode = '28000'; end if;
  if not exists (select 1 from public.crm_productos p where p.id = v_fuente.producto_id and p.activo) then
    raise exception 'El producto de la fuente está desactivado' using errcode = '28000';
  end if;
  if jsonb_typeof(p_senales) <> 'array' then raise exception 'Se espera una lista de señales'; end if;
  if jsonb_array_length(p_senales) > 2000 then raise exception 'Máximo 2000 señales por envío'; end if;

  for f in select * from jsonb_array_elements(p_senales) loop
    v_n := v_n + 1;
    v_id := null;
    begin
      if jsonb_typeof(f) <> 'object' then raise exception 'La señal no es un objeto'; end if;
      v_tipo := lower(btrim(coalesce(f ->> 'tipo', '')));
      if v_tipo !~ '^[a-z0-9][a-z0-9_]{1,59}$' then
        raise exception 'Tipo de señal no válido (use minúsculas, números y guion bajo)';
      end if;
      v_dpi := nullif(lower(btrim(coalesce(f ->> 'dpi_hash', ''))), '');
      if v_dpi is not null and v_dpi !~ '^[0-9a-f]{64}$' then
        raise exception 'dpi_hash debe ser un hash SHA-256 en hexadecimal (nunca el DPI)';
      end if;
      if crm_privado.parece_tarjeta(f ->> 'nombre') or crm_privado.parece_tarjeta(f ->> 'id_externo')
         or crm_privado.parece_tarjeta(f ->> 'segmento') then
        raise exception 'La señal trae algo que parece un número de tarjeta';
      end if;
      v_tel := crm_privado.normalizar_telefono(f ->> 'telefono');
      v_ocurrida := case when (f ->> 'ocurrida_en') ~ '^\d{4}-\d{2}-\d{2}' then (f ->> 'ocurrida_en')::timestamptz end;
      v_persona := coalesce(v_dpi, nullif(btrim(coalesce(f ->> 'id_externo', '')), ''), v_tel);
      v_llave := coalesce(
        nullif(btrim(coalesce(f ->> 'llave', '')), ''),
        v_tipo || '|' || coalesce(v_persona, '') || '|'
          || to_char(coalesce(v_ocurrida, now()) at time zone 'America/Guatemala', 'YYYY-MM-DD'));
      if v_persona is null and nullif(btrim(coalesce(f ->> 'llave', '')), '') is null then
        raise exception 'La señal no identifica a la persona (dpi_hash, id_externo o teléfono)';
      end if;

      insert into public.crm_senales (
        fuente_id, producto_id, tipo, llave, dpi_hash, id_externo, nombre, telefono, telefono2, correo,
        segmento, datos, ocurrida_en)
      values (
        v_fuente.id, v_fuente.producto_id, v_tipo, left(v_llave, 300), v_dpi,
        nullif(btrim(coalesce(f ->> 'id_externo', '')), ''),
        nullif(btrim(coalesce(f ->> 'nombre', '')), ''),
        v_tel, crm_privado.normalizar_telefono(f ->> 'telefono2'),
        nullif(lower(btrim(coalesce(f ->> 'correo', ''))), ''),
        nullif(btrim(coalesce(f ->> 'segmento', '')), ''),
        crm_privado.limpiar_datos_senal(f -> 'datos'), v_ocurrida)
      on conflict (fuente_id, llave) do nothing
      returning id into v_id;

      if v_id is null then
        v_estado := 'repetida';
      else
        v_estado := crm_privado.procesar_senal(v_id);
      end if;
      v_resultados := v_resultados || jsonb_build_object('n', v_n, 'estado', v_estado);
    exception when others then
      -- Una señal mala no detiene el envío. Lo que se alcanzó a guardar de ella se deshace.
      perform set_config('crm.omitir_auditoria', 'off', true);
      perform set_config('crm.interno', 'off', true);
      v_estado := 'error';
      v_resultados := v_resultados || jsonb_build_object('n', v_n, 'estado', v_estado, 'detalle', sqlerrm);
    end;
    v_conteo := v_conteo || jsonb_build_object(v_estado, coalesce((v_conteo ->> v_estado)::int, 0) + 1);
  end loop;

  perform set_config('crm.omitir_auditoria', 'on', true);
  update public.crm_fuentes set ultimo_uso_en = now() where id = v_fuente.id;
  perform set_config('crm.omitir_auditoria', 'off', true);
  perform crm_privado.registrar_auditoria('recibir_senales', 'crm_fuentes', v_fuente.id::text,
    jsonb_build_object('fuente', v_fuente.nombre, 'recibidas', v_n, 'resumen', v_conteo));

  return jsonb_build_object('fuente', v_fuente.nombre, 'recibidas', v_n, 'resumen', v_conteo,
    'resultados', v_resultados);
end $$;

-- Vuelve a pasar por las reglas las señales que quedaron «sin regla» (por ejemplo, después de crear la regla).
create or replace function public.crm_reprocesar_senales(p_producto uuid default null, p_tipo text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_estado text; v_n int := 0; v_conteo jsonb := '{}'::jsonb;
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede reprocesar señales' using errcode = '42501';
  end if;
  for v_id in
    select s.id from public.crm_senales s
    where s.estado = 'sin_regla'
      and (p_producto is null or s.producto_id = p_producto)
      and (p_tipo is null or s.tipo = p_tipo)
    order by s.recibida_en
    limit 5000
  loop
    v_estado := crm_privado.procesar_senal(v_id);
    v_n := v_n + 1;
    v_conteo := v_conteo || jsonb_build_object(v_estado, coalesce((v_conteo ->> v_estado)::int, 0) + 1);
  end loop;
  perform crm_privado.registrar_auditoria('reprocesar_senales', 'crm_senales', null,
    jsonb_build_object('revisadas', v_n, 'resumen', v_conteo));
  return jsonb_build_object('revisadas', v_n, 'resumen', v_conteo);
end $$;

-- Resumen para la pantalla de señales: cuántas por tipo y estado en los últimos días (según lo que el usuario ve).
create or replace function public.crm_senales_resumen(p_dias int default 30)
returns table (producto_id uuid, tipo text, estado text, total bigint, ultima timestamptz)
language sql stable security invoker set search_path = '' as $$
  select s.producto_id, s.tipo, s.estado, count(*), max(s.recibida_en)
  from public.crm_senales s
  where s.recibida_en >= now() - make_interval(days => least(greatest(coalesce(p_dias, 30), 1), 365))
  group by s.producto_id, s.tipo, s.estado
$$;

-- ---------------------------------------------------------------- quién puede ejecutar qué
revoke all on function
  public.crm_guardar_producto(jsonb), public.crm_guardar_fuente(jsonb), public.crm_generar_llave_fuente(uuid),
  public.crm_guardar_regla(jsonb), public.crm_recibir_senales(text, jsonb),
  public.crm_reprocesar_senales(uuid, text), public.crm_senales_resumen(int)
from public, anon;

grant execute on function
  public.crm_guardar_producto(jsonb), public.crm_guardar_fuente(jsonb), public.crm_generar_llave_fuente(uuid),
  public.crm_guardar_regla(jsonb), public.crm_reprocesar_senales(uuid, text), public.crm_senales_resumen(int)
to authenticated, service_role;

-- Recibir señales es solo para el servidor (función crm-senales). Nunca desde el navegador.
grant execute on function public.crm_recibir_senales(text, jsonb) to service_role;

revoke all on function crm_privado.procesar_senal(uuid), crm_privado.limpiar_datos_senal(jsonb) from public, anon;
grant execute on function crm_privado.limpiar_datos_senal(jsonb) to authenticated, service_role;
grant execute on function crm_privado.procesar_senal(uuid) to service_role;
