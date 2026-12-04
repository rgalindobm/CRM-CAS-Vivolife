-- CRM CAS · 23 · Base de clientes flexible por producto y loops por filtro
--  1. Base: un administrador sube un Excel por producto. Cada fila es un cliente (se reconoce por su
--     identificador en el producto) con TODOS los campos que traiga el archivo. Cargar de nuevo actualiza.
--  2. Campos: el CRM detecta qué columnas trae cada carga, de qué tipo son y cuáles dejaron de venir.
--  3. Loops por filtro: un loop puede definirse como condiciones sobre esos campos. Al cargar la base
--     (o con un botón) se recalcula: quien cumple entra a la cola; quien dejó de cumplir, sale.

-- ---------------------------------------------------------------- 1. base
create table public.crm_base_cargas (
  id uuid primary key default gen_random_uuid(),
  producto_id uuid not null references public.crm_productos (id) on delete restrict,
  archivo text,
  usuario_id uuid references public.crm_usuarios (id),
  completa boolean not null default true,
  estado text not null default 'en_proceso' check (estado in ('en_proceso', 'completada', 'cancelada')),
  filas int not null default 0,
  nuevos int not null default 0,
  actualizados int not null default 0,
  invalidos int not null default 0,
  ausentes int not null default 0,
  resumen jsonb,
  iniciado_en timestamptz not null default now(),
  finalizado_en timestamptz
);
create index crm_base_cargas_producto_idx on public.crm_base_cargas (producto_id, iniciado_en desc);

create table public.crm_base (
  id uuid primary key default gen_random_uuid(),
  producto_id uuid not null references public.crm_productos (id) on delete restrict,
  id_externo text not null check (char_length(btrim(id_externo)) > 0),
  nombre text,
  telefono text,
  telefono2 text,
  correo text,
  datos jsonb not null default '{}'::jsonb,
  -- Falso = no vino en la última carga completa: ya no cuenta para ningún loop.
  vigente boolean not null default true,
  ultima_carga_id uuid references public.crm_base_cargas (id) on delete set null,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  unique (producto_id, id_externo)
);
create index crm_base_vigente_idx on public.crm_base (producto_id) where vigente;
create index crm_base_datos_idx on public.crm_base using gin (datos jsonb_path_ops);

-- ---------------------------------------------------------------- 2. campos detectados
create table public.crm_base_campos (
  producto_id uuid not null references public.crm_productos (id) on delete cascade,
  clave text not null,
  etiqueta text not null,
  tipo text not null default 'texto' check (tipo in ('texto', 'numero', 'fecha', 'booleano')),
  -- Valores distintos más frecuentes (para elegirlos en el filtro). Vacío si hay demasiados.
  valores jsonb not null default '[]'::jsonb,
  con_valor int not null default 0,
  -- Última carga en la que vino esta columna.
  ultima_carga_id uuid references public.crm_base_cargas (id) on delete set null,
  visto_en timestamptz not null default now(),
  primary key (producto_id, clave)
);

alter table public.crm_reglas
  add column filtro jsonb,
  add column campo_monto text,
  add column recalculado_en timestamptz,
  add column recalculo_resumen jsonb;

revoke all on public.crm_base, public.crm_base_cargas, public.crm_base_campos from anon, authenticated, public;
grant select on public.crm_base, public.crm_base_cargas, public.crm_base_campos to authenticated;
alter table public.crm_base enable row level security;
alter table public.crm_base_cargas enable row level security;
alter table public.crm_base_campos enable row level security;
-- La base completa es solo del administrador. El resto ve a las personas cuando caen en su cola.
create policy crm_base_ver on public.crm_base for select to authenticated
  using ((select crm_privado.es_admin()) and crm_privado.en_producto_actual(producto_id));
create policy crm_base_cargas_ver on public.crm_base_cargas for select to authenticated
  using ((select crm_privado.es_admin()) and crm_privado.en_producto_actual(producto_id));
create policy crm_base_campos_ver on public.crm_base_campos for select to authenticated
  using (crm_privado.rol_en_producto(producto_id) in ('admin', 'supervisor') and crm_privado.en_producto_actual(producto_id));

-- ---------------------------------------------------------------- utilidades de tipos
create or replace function crm_privado.a_numero(p text) returns numeric
language plpgsql immutable set search_path = '' as $$
begin
  return replace(regexp_replace(btrim(p), '[Qq$\s,]', '', 'g'), '%', '')::numeric;
exception when others then return null;
end $$;

create or replace function crm_privado.a_fecha(p text) returns date
language plpgsql immutable set search_path = '' as $$
begin
  if p ~ '^\d{4}-\d{2}-\d{2}' then return left(p, 10)::date; end if;
  if p ~ '^\d{1,2}/\d{1,2}/\d{4}' then return to_date(split_part(p, ' ', 1), 'DD/MM/YYYY'); end if;
  return null;
exception when others then return null;
end $$;

-- ---------------------------------------------------------------- cargar la base
create or replace function public.crm_base_carga_iniciar(p_producto uuid, p_archivo text, p_completa boolean default true)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede cargar la base de un producto' using errcode = '42501';
  end if;
  if not exists (select 1 from public.crm_productos p where p.id = p_producto and p.activo) then
    raise exception 'Producto no encontrado';
  end if;
  update public.crm_base_cargas set estado = 'cancelada', finalizado_en = now()
  where producto_id = p_producto and estado = 'en_proceso';
  insert into public.crm_base_cargas (producto_id, archivo, usuario_id, completa)
  values (p_producto, nullif(left(btrim(coalesce(p_archivo, '')), 200), ''), crm_privado.yo(), coalesce(p_completa, true))
  returning id into v_id;
  return v_id;
end $$;

-- Filas: [{ id_externo, nombre, telefono, telefono2, correo, datos: { campo: valor, … } }]
create or replace function public.crm_base_carga_lote(p_carga uuid, p_filas jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.crm_base_cargas;
  v_total int; v_validas int; v_nuevos int; v_act int;
begin
  if not crm_privado.es_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  select * into c from public.crm_base_cargas where id = p_carga and estado = 'en_proceso' for update;
  if not found then raise exception 'Carga no encontrada o ya finalizada'; end if;
  if jsonb_typeof(p_filas) <> 'array' then raise exception 'Formato de filas no válido'; end if;
  if jsonb_array_length(p_filas) > 5000 then raise exception 'Máximo 5000 filas por lote'; end if;
  v_total := jsonb_array_length(p_filas);

  drop table if exists pg_temp.crm_base_lote;
  create temp table crm_base_lote on commit drop as
  select distinct on (id_externo) *
  from (
    select t.ord::int as n,
      nullif(btrim(coalesce(t.f ->> 'id_externo', '')), '') as id_externo,
      nullif(btrim(coalesce(t.f ->> 'nombre', '')), '') as nombre,
      crm_privado.normalizar_telefono(t.f ->> 'telefono') as telefono,
      crm_privado.normalizar_telefono(t.f ->> 'telefono2') as telefono2,
      nullif(lower(btrim(coalesce(t.f ->> 'correo', ''))), '') as correo,
      crm_privado.limpiar_datos_senal(t.f -> 'datos') as datos
    from jsonb_array_elements(p_filas) with ordinality as t (f, ord)) x
  where id_externo is not null and not crm_privado.parece_tarjeta(id_externo) and not crm_privado.parece_tarjeta(nombre)
  order by id_externo, n desc;
  select count(*) into v_validas from pg_temp.crm_base_lote;

  with cambios as (
    insert into public.crm_base as b (producto_id, id_externo, nombre, telefono, telefono2, correo, datos, vigente, ultima_carga_id)
    select c.producto_id, l.id_externo, l.nombre, l.telefono, l.telefono2, l.correo, l.datos, true, p_carga
    from pg_temp.crm_base_lote l
    on conflict (producto_id, id_externo) do update set
      nombre = coalesce(excluded.nombre, b.nombre),
      telefono = coalesce(excluded.telefono, b.telefono),
      telefono2 = coalesce(excluded.telefono2, b.telefono2),
      correo = coalesce(excluded.correo, b.correo),
      -- Los campos que vienen reemplazan su valor; los que no vinieron en esta carga se conservan.
      datos = b.datos || excluded.datos,
      vigente = true, ultima_carga_id = p_carga, actualizado_en = now()
    returning (xmax = 0) as es_nuevo)
  select count(*) filter (where es_nuevo), count(*) filter (where not es_nuevo) into v_nuevos, v_act from cambios;

  update public.crm_base_cargas set
    filas = filas + v_total, nuevos = nuevos + v_nuevos, actualizados = actualizados + v_act,
    invalidos = invalidos + (v_total - v_validas)
  where id = p_carga;
  return jsonb_build_object('filas', v_total, 'nuevos', v_nuevos, 'actualizados', v_act, 'invalidos', v_total - v_validas);
end $$;

-- ---------------------------------------------------------------- 3. filtros
-- Convierte el filtro de un loop en una condición SQL sobre crm_base b. Solo operadores conocidos;
-- nombres de campo y valores siempre van entre comillas (format %L), nunca como SQL.
--   filtro: [ { "campo": "estado_actual", "op": "en", "valor": ["MORA"] }, … ]   (todas deben cumplirse)
create or replace function crm_privado.filtro_sql(p_filtro jsonb) returns text
language plpgsql immutable set search_path = '' as $$
declare
  c jsonb; v_sql text := 'true'; v_campo text; v_op text; v_txt text; v_expr text; v_lista text;
begin
  if p_filtro is null or jsonb_typeof(p_filtro) <> 'array' then raise exception 'El filtro no es válido'; end if;
  if jsonb_array_length(p_filtro) > 20 then raise exception 'Máximo 20 condiciones por loop'; end if;
  for c in select * from jsonb_array_elements(p_filtro) loop
    v_campo := btrim(coalesce(c ->> 'campo', '')); v_op := c ->> 'op';
    if v_campo = '' then raise exception 'Falta el campo en una condición'; end if;
    v_expr := format('nullif(btrim(b.datos ->> %L), '''')', v_campo);
    v_txt := c ->> 'valor';
    if v_op in ('igual', 'distinto', 'contiene', 'mayor', 'menor', 'mayor_igual', 'menor_igual', 'proximos_dias', 'ultimos_dias',
                'antes_de', 'despues_de', 'hace_mas_de_dias') and coalesce(btrim(v_txt), '') = '' then
      raise exception 'Falta el valor de la condición sobre «%»', v_campo;
    end if;
    v_sql := v_sql || ' and ' || case v_op
      when 'igual' then format('lower(%s) = lower(%L)', v_expr, btrim(v_txt))
      when 'distinto' then format('lower(coalesce(%s, '''')) <> lower(%L)', v_expr, btrim(v_txt))
      when 'contiene' then format('position(lower(%L) in lower(coalesce(%s, ''''))) > 0', btrim(v_txt), v_expr)
      when 'vacio' then format('%s is null', v_expr)
      when 'no_vacio' then format('%s is not null', v_expr)
      when 'verdadero' then format('lower(coalesce(%s, '''')) in (''true'', ''sí'', ''si'', ''1'', ''verdadero'', ''x'')', v_expr)
      when 'falso' then format('lower(coalesce(%s, ''no'')) in (''false'', ''no'', ''0'', ''falso'')', v_expr)
      when 'mayor' then format('crm_privado.a_numero(%s) > %L::numeric', v_expr, crm_privado.a_numero(v_txt))
      when 'menor' then format('crm_privado.a_numero(%s) < %L::numeric', v_expr, crm_privado.a_numero(v_txt))
      when 'mayor_igual' then format('crm_privado.a_numero(%s) >= %L::numeric', v_expr, crm_privado.a_numero(v_txt))
      when 'menor_igual' then format('crm_privado.a_numero(%s) <= %L::numeric', v_expr, crm_privado.a_numero(v_txt))
      when 'proximos_dias' then format('crm_privado.a_fecha(%s) between current_date and current_date + %L::int', v_expr, crm_privado.a_numero(v_txt)::int)
      when 'ultimos_dias' then format('crm_privado.a_fecha(%s) between current_date - %L::int and current_date', v_expr, crm_privado.a_numero(v_txt)::int)
      when 'hace_mas_de_dias' then format('crm_privado.a_fecha(%s) < current_date - %L::int', v_expr, crm_privado.a_numero(v_txt)::int)
      when 'antes_de' then format('crm_privado.a_fecha(%s) < %L::date', v_expr, crm_privado.a_fecha(v_txt))
      when 'despues_de' then format('crm_privado.a_fecha(%s) > %L::date', v_expr, crm_privado.a_fecha(v_txt))
      when 'en' then (
        select format('lower(%s) in (%s)', v_expr, string_agg(format('lower(%L)', btrim(x)), ', '))
        from jsonb_array_elements_text(case when jsonb_typeof(c -> 'valor') = 'array' then c -> 'valor' else '[]'::jsonb end) x
        where btrim(x) <> '')
      else null end;
    if v_sql is null then raise exception 'Condición no válida sobre «%»', v_campo; end if;
  end loop;
  return v_sql;
end $$;

-- Cuántas personas (con teléfono) y cuánto valor tiene un filtro, antes de guardarlo.
create or replace function public.crm_loop_contar(p_producto uuid, p_filtro jsonb, p_campo_monto text default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_r jsonb;
begin
  if not crm_privado.es_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  execute format(
    'select jsonb_build_object(''personas'', count(*), ''con_telefono'', count(*) filter (where b.telefono is not null and b.nombre is not null),
            ''valor'', coalesce(sum(crm_privado.a_numero(b.datos ->> %L)) filter (where b.telefono is not null), 0))
     from public.crm_base b where b.producto_id = %L and b.vigente and %s',
    coalesce(p_campo_monto, ''), p_producto, crm_privado.filtro_sql(p_filtro)) into v_r;
  return v_r;
end $$;

create or replace function public.crm_guardar_filtro_loop(p_regla uuid, p_filtro jsonb, p_campo_monto text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede cambiar el filtro de un loop' using errcode = '42501';
  end if;
  if p_filtro is not null then
    if jsonb_typeof(p_filtro) <> 'array' or jsonb_array_length(p_filtro) = 0 then
      raise exception 'Agregue al menos una condición';
    end if;
    perform crm_privado.filtro_sql(p_filtro);  -- valida
  end if;
  update public.crm_reglas set filtro = p_filtro, campo_monto = nullif(btrim(coalesce(p_campo_monto, '')), '')
  where id = p_regla and accion = 'abrir';
  if not found then raise exception 'Loop no encontrado'; end if;
  perform crm_privado.registrar_auditoria('filtro_loop', 'crm_reglas', p_regla::text, jsonb_build_object('filtro', p_filtro));
end $$;

-- Aplica el filtro de un loop a la base: quien cumple entra (o se actualiza); quien ya no cumple, sale.
create or replace function crm_privado.loop_recalcular(p_regla uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r public.crm_reglas;
  v_cond text; v_filas jsonb; v_res jsonb; v_resumen jsonb := '{}'::jsonb; v_personas int := 0; v_salen int := 0;
  v_off int := 0; k text; n int;
begin
  select * into r from public.crm_reglas where id = p_regla;
  if not found or r.filtro is null then return null; end if;
  v_cond := crm_privado.filtro_sql(r.filtro);

  loop
    execute format(
      'select coalesce(jsonb_agg(f), ''[]''::jsonb) from (
         select jsonb_strip_nulls(jsonb_build_object(
           ''id_externo'', b.id_externo, ''nombre'', b.nombre, ''telefono'', b.telefono, ''telefono2'', b.telefono2,
           ''correo'', b.correo, ''monto'', crm_privado.a_numero(b.datos ->> %L), ''datos'', b.datos)) as f
         from public.crm_base b
         where b.producto_id = %L and b.vigente and b.telefono is not null and b.nombre is not null and %s
         order by b.id_externo limit 2000 offset %s) t',
      coalesce(r.campo_monto, ''), r.producto_id, v_cond, v_off) into v_filas;
    exit when jsonb_array_length(v_filas) = 0;
    v_personas := v_personas + jsonb_array_length(v_filas);
    v_res := public.crm_senales_de_fabric(p_regla, v_filas, false);
    for k, n in select e.key, (e.value #>> '{}')::int from jsonb_each(coalesce(v_res -> 'resumen', '{}'::jsonb)) e loop
      v_resumen := v_resumen || jsonb_build_object(k, coalesce((v_resumen ->> k)::int, 0) + n);
    end loop;
    exit when jsonb_array_length(v_filas) < 2000;
    v_off := v_off + 2000;
  end loop;

  -- Los casos abiertos de este loop cuya persona ya no cumple el filtro (pagó, renovó, salió de la base).
  perform set_config('crm.omitir_auditoria', 'on', true);
  perform set_config('crm.interno', 'on', true);
  execute format(
    'update public.crm_campana_contactos cc set estado = ''resuelto'', resuelto_en = now(), proximo_contacto_en = null,
            tomado_por = null, tomado_hasta = null, datos_extra = cc.datos_extra || jsonb_build_object(''Salió del loop'', to_char(now() at time zone ''America/Guatemala'', ''DD/MM/YYYY''))
     where cc.regla_id = %L and cc.estado in (''nuevo'', ''en_gestion'', ''seguimiento'', ''compromiso'')
       and not exists (
         select 1 from public.crm_cuentas a join public.crm_base b on b.producto_id = a.producto_id and b.id_externo = a.id_externo
         where a.contacto_id = cc.contacto_id and a.producto_id = %L and b.vigente and %s)',
    p_regla, r.producto_id, v_cond);
  get diagnostics v_salen = row_count;
  perform set_config('crm.omitir_auditoria', 'off', true);
  perform set_config('crm.interno', 'off', true);

  v_resumen := jsonb_build_object('personas', v_personas, 'salieron', v_salen, 'resumen', v_resumen);
  update public.crm_reglas set recalculado_en = now(), recalculo_resumen = v_resumen where id = p_regla;
  return v_resumen;
end $$;

-- Botón «Actualizar loops»: uno o todos los del producto.
create or replace function public.crm_loops_recalcular(p_regla uuid default null, p_producto uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_nombre text; v_r jsonb; v_todos jsonb := '[]'::jsonb;
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede actualizar los loops' using errcode = '42501';
  end if;
  for v_id, v_nombre in
    select g.id, g.nombre from public.crm_reglas g
    where g.filtro is not null and g.accion = 'abrir'
      and ((p_regla is not null and g.id = p_regla) or (p_regla is null and g.activa and (p_producto is null or g.producto_id = p_producto)))
    order by g.prioridad, g.nombre
  loop
    begin
      v_r := crm_privado.loop_recalcular(v_id);
    exception when others then
      v_r := jsonb_build_object('error', sqlerrm);
      update public.crm_reglas set recalculado_en = now(), recalculo_resumen = v_r where id = v_id;
    end;
    v_todos := v_todos || (jsonb_build_object('regla_id', v_id, 'nombre', v_nombre) || coalesce(v_r, '{}'::jsonb));
  end loop;
  perform crm_privado.registrar_auditoria('recalcular_loops', 'crm_reglas', p_regla::text, jsonb_build_object('loops', jsonb_array_length(v_todos)));
  return v_todos;
end $$;

-- Cierra la carga: marca ausentes (si es base completa), detecta los campos y actualiza los loops.
create or replace function public.crm_base_carga_finalizar(p_carga uuid, p_etiquetas jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.crm_base_cargas;
  v_ausentes int := 0; v_loops jsonb; v_res jsonb; v_campos int;
begin
  if not crm_privado.es_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  select * into c from public.crm_base_cargas where id = p_carga and estado = 'en_proceso' for update;
  if not found then raise exception 'Carga no encontrada o ya finalizada'; end if;

  if c.completa then
    update public.crm_base set vigente = false, actualizado_en = now()
    where producto_id = c.producto_id and vigente and ultima_carga_id is distinct from p_carga;
    get diagnostics v_ausentes = row_count;
  end if;

  -- Campos de esta carga: tipo según sus valores, y los valores más frecuentes si son pocos.
  insert into public.crm_base_campos as k (producto_id, clave, etiqueta, tipo, valores, con_valor, ultima_carga_id, visto_en)
  select c.producto_id, s.clave,
    coalesce(nullif(btrim(p_etiquetas ->> s.clave), ''), initcap(replace(s.clave, '_', ' '))),
    case
      when s.n_fecha >= s.n * 0.9 then 'fecha'
      when s.n_num >= s.n * 0.9 then 'numero'
      when s.n_bool >= s.n * 0.9 then 'booleano'
      else 'texto' end,
    case when s.distintos <= 40 then s.valores else '[]'::jsonb end,
    s.n, p_carga, now()
  from (
    select e.key as clave, count(*) as n,
      count(*) filter (where crm_privado.a_fecha(e.value #>> '{}') is not null) as n_fecha,
      count(*) filter (where (e.value #>> '{}') ~ '^\s*[Qq$]?\s*-?[\d,]+(\.\d+)?\s*%?\s*$') as n_num,
      count(*) filter (where lower(e.value #>> '{}') in ('true', 'false', 'sí', 'si', 'no')) as n_bool,
      count(distinct lower(e.value #>> '{}')) as distintos,
      (select coalesce(jsonb_agg(v order by v), '[]'::jsonb) from (
         select distinct left(x.value #>> '{}', 80) as v
         from public.crm_base b2, jsonb_each(b2.datos) x
         where b2.ultima_carga_id = p_carga and x.key = e.key limit 41) d) as valores
    from public.crm_base b, jsonb_each(b.datos) e
    where b.ultima_carga_id = p_carga
    group by e.key) s
  on conflict (producto_id, clave) do update set
    etiqueta = case when p_etiquetas ? excluded.clave then excluded.etiqueta else k.etiqueta end,
    tipo = excluded.tipo, valores = excluded.valores, con_valor = excluded.con_valor,
    ultima_carga_id = excluded.ultima_carga_id, visto_en = now();
  get diagnostics v_campos = row_count;

  update public.crm_base_cargas set estado = 'completada', finalizado_en = now(), ausentes = v_ausentes where id = p_carga;
  v_loops := public.crm_loops_recalcular(null, c.producto_id);
  select jsonb_build_object('filas', x.filas, 'nuevos', x.nuevos, 'actualizados', x.actualizados, 'invalidos', x.invalidos,
    'ausentes', x.ausentes, 'campos', v_campos, 'loops', v_loops) into v_res
  from public.crm_base_cargas x where x.id = p_carga;
  update public.crm_base_cargas set resumen = v_res where id = p_carga;
  perform crm_privado.registrar_auditoria('cargar_base_producto', 'crm_base_cargas', p_carga::text, v_res - 'loops');
  return v_res;
end $$;

-- ---------------------------------------------------------------- quién puede ejecutar qué
revoke all on function
  public.crm_base_carga_iniciar(uuid, text, boolean), public.crm_base_carga_lote(uuid, jsonb),
  public.crm_base_carga_finalizar(uuid, jsonb), public.crm_loop_contar(uuid, jsonb, text),
  public.crm_guardar_filtro_loop(uuid, jsonb, text), public.crm_loops_recalcular(uuid, uuid)
from public, anon;
grant execute on function
  public.crm_base_carga_iniciar(uuid, text, boolean), public.crm_base_carga_lote(uuid, jsonb),
  public.crm_base_carga_finalizar(uuid, jsonb), public.crm_loop_contar(uuid, jsonb, text),
  public.crm_guardar_filtro_loop(uuid, jsonb, text), public.crm_loops_recalcular(uuid, uuid)
to authenticated, service_role;
revoke all on function crm_privado.filtro_sql(jsonb), crm_privado.loop_recalcular(uuid), crm_privado.a_numero(text), crm_privado.a_fecha(text)
from public, anon, authenticated;
