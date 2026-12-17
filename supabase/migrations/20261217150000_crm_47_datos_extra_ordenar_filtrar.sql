-- CRM CAS · 47 · Ordenar y filtrar la lista de contactos por cualquier dato extra de la base.
--
-- Los datos extra de cada contacto (aseguradora, fecha del último cobro, última canasta, medicamento, grupo…) viven
-- en crm_campana_contactos.datos_extra (jsonb). Hasta ahora solo se veían en la ficha. Aquí:
--   1. crm_campos_extra(loop)  catálogo automático: qué datos extra tiene el loop y de qué tipo es cada uno
--                              (texto, número, fecha o sí/no), detectado por sus valores. Un dato nuevo que llegue
--                              en la próxima base aparece solo, sin tocar nada.
--   2. crm_buscar_casos        acepta filtros sobre esos datos (varios a la vez) y un orden por cualquiera de ellos,
--                              comparando según su tipo: Q329 es mayor que Q95 y 2026-09-30 va después de 2026-03-25.
-- Todo corre con los permisos de quien consulta (RLS): un ejecutivo solo ordena y filtra lo que ya puede ver.

-- ---------------------------------------------------------------- tipos
-- Fechas: AAAA-MM-DD, DD/MM/AAAA y DD-MM-AAAA (con o sin hora).
create or replace function crm_privado.a_fecha(p text) returns date
language plpgsql immutable set search_path = '' as $$
begin
  if p ~ '^\d{4}-\d{2}-\d{2}' then return left(p, 10)::date; end if;
  if p ~ '^\d{1,2}/\d{1,2}/\d{4}' then return to_date(split_part(p, ' ', 1), 'DD/MM/YYYY'); end if;
  if p ~ '^\d{1,2}-\d{1,2}-\d{4}' then return to_date(split_part(p, ' ', 1), 'DD-MM-YYYY'); end if;
  return null;
exception when others then return null;
end $$;

-- Valor de un dato extra como texto limpio (null si está vacío). `p_datos` es el nombre de la columna jsonb.
create or replace function crm_privado.extra_expr(p_datos text, p_campo text) returns text
language sql immutable set search_path = '' as $$
  select format('nullif(btrim(%s ->> %L), '''')', p_datos, p_campo)
$$;

-- Condición SQL de una lista de filtros sobre datos extra (todas deben cumplirse). Solo operadores conocidos;
-- el nombre del campo y los valores van siempre como literales (format %L), nunca como SQL.
--   [ { "campo": "Aseguradora", "op": "en", "valor": ["Seguros G&T"] }, { "campo": "Última canasta", "op": "mayor_igual", "valor": "300" } ]
create or replace function crm_privado.filtro_extra_sql(p_filtro jsonb, p_datos text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  c jsonb; v_sql text := 'true'; v_campo text; v_op text; v_txt text; x text; v_cond text; v_num numeric; v_fecha date;
begin
  if p_datos not in ('v.datos_extra', 'cc.datos_extra') then raise exception 'Columna de datos no válida'; end if;
  if p_filtro is null or jsonb_typeof(p_filtro) <> 'array' then raise exception 'El filtro no es válido'; end if;
  if jsonb_array_length(p_filtro) > 12 then raise exception 'Máximo 12 filtros a la vez'; end if;
  for c in select * from jsonb_array_elements(p_filtro) loop
    v_campo := coalesce(c ->> 'campo', ''); v_op := c ->> 'op';
    if btrim(v_campo) = '' or length(v_campo) > 120 then raise exception 'Falta el campo en un filtro'; end if;
    x := crm_privado.extra_expr(p_datos, v_campo);
    v_txt := btrim(coalesce(c ->> 'valor', ''));
    v_cond := null;
    if v_op in ('mayor', 'menor', 'mayor_igual', 'menor_igual', 'ultimos_dias', 'proximos_dias', 'hace_mas_de_dias') then
      v_num := crm_privado.a_numero(v_txt);
      if v_num is null then raise exception 'Escriba un número para filtrar «%»', v_campo; end if;
    elsif v_op in ('fecha_desde', 'fecha_hasta') then
      v_fecha := crm_privado.a_fecha(v_txt);
      if v_fecha is null then raise exception 'Escriba una fecha para filtrar «%»', v_campo; end if;
    elsif v_op in ('igual', 'distinto', 'contiene') and v_txt = '' then
      raise exception 'Falta el valor del filtro sobre «%»', v_campo;
    end if;
    v_cond := case v_op
      when 'igual' then format('lower(%s) = lower(%L)', x, v_txt)
      when 'distinto' then format('lower(coalesce(%s, '''')) <> lower(%L)', x, v_txt)
      when 'contiene' then format('position(lower(%L) in lower(coalesce(%s, ''''))) > 0', v_txt, x)
      when 'vacio' then format('%s is null', x)
      when 'no_vacio' then format('%s is not null', x)
      when 'verdadero' then format('lower(coalesce(%s, '''')) in (''true'', ''sí'', ''si'', ''1'', ''verdadero'', ''x'')', x)
      when 'falso' then format('lower(coalesce(%s, ''no'')) in (''false'', ''no'', ''0'', ''falso'')', x)
      when 'mayor' then format('crm_privado.a_numero(%s) > %L::numeric', x, v_num)
      when 'menor' then format('crm_privado.a_numero(%s) < %L::numeric', x, v_num)
      when 'mayor_igual' then format('crm_privado.a_numero(%s) >= %L::numeric', x, v_num)
      when 'menor_igual' then format('crm_privado.a_numero(%s) <= %L::numeric', x, v_num)
      when 'fecha_desde' then format('crm_privado.a_fecha(%s) >= %L::date', x, v_fecha)
      when 'fecha_hasta' then format('crm_privado.a_fecha(%s) <= %L::date', x, v_fecha)
      when 'ultimos_dias' then format('crm_privado.a_fecha(%s) between current_date - %L::int and current_date', x, v_num::int)
      when 'proximos_dias' then format('crm_privado.a_fecha(%s) between current_date and current_date + %L::int', x, v_num::int)
      when 'hace_mas_de_dias' then format('crm_privado.a_fecha(%s) < current_date - %L::int', x, v_num::int)
      when 'en' then (
        select format('lower(%s) in (%s)', x, string_agg(format('lower(%L)', btrim(e)), ', '))
        from jsonb_array_elements_text(case when jsonb_typeof(c -> 'valor') = 'array' then c -> 'valor' else '[]'::jsonb end) e
        where btrim(e) <> '')
      else null end;
    if v_cond is null then raise exception 'Filtro no válido sobre «%»', v_campo; end if;
    v_sql := v_sql || ' and ' || v_cond;
  end loop;
  return v_sql;
end $$;

-- Cláusula ORDER BY. { "campo": "Última canasta", "tipo": "numero", "dir": "desc" } ordena por un dato extra según
-- su tipo; { "columna": "monto_pendiente", "dir": "desc" } por una columna propia de la lista. Los vacíos van al final.
create or replace function crm_privado.orden_casos_sql(p_orden jsonb) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_dir text := case when lower(coalesce(p_orden ->> 'dir', 'asc')) = 'desc' then 'desc' else 'asc' end;
  v_col text := p_orden ->> 'columna'; v_campo text := p_orden ->> 'campo'; x text;
begin
  if p_orden is null or jsonb_typeof(p_orden) <> 'object' then return 'v.nombre, v.id'; end if;
  if v_col is not null then
    if v_col not in ('nombre', 'monto_pendiente', 'intentos', 'creado_en', 'ultima_gestion_en', 'proximo_contacto_en', 'prioridad', 'estado') then
      raise exception 'No se puede ordenar por esa columna';
    end if;
    return format('v.%I %s nulls last, v.nombre, v.id', v_col, v_dir);
  end if;
  if coalesce(btrim(v_campo), '') = '' or length(v_campo) > 120 then return 'v.nombre, v.id'; end if;
  x := crm_privado.extra_expr('v.datos_extra', v_campo);
  return case p_orden ->> 'tipo'
    when 'numero' then format('crm_privado.a_numero(%s) %s nulls last', x, v_dir)
    when 'fecha' then format('crm_privado.a_fecha(%s) %s nulls last', x, v_dir)
    else format('lower(extensions.unaccent(%s)) %s nulls last', x, v_dir) end || ', v.nombre, v.id';
end $$;

-- ---------------------------------------------------------------- 1. catálogo de datos extra de un loop
-- Tipo detectado por los valores: fecha o número si casi todos (95 %) lo son; sí/no si todos lo son; si no, texto.
-- `valores`: los valores distintos cuando son pocos, del más al menos frecuente, para elegirlos en el filtro.
create or replace function public.crm_campos_extra(p_campana uuid)
returns table (clave text, etiqueta text, tipo text, con_valor bigint, distintos bigint, valores jsonb, minimo text, maximo text)
language sql stable set search_path = '' as $$
  with pares as (
    select e.key as clave, nullif(btrim(e.value #>> '{}'), '') as v
    from public.crm_v_casos c, jsonb_each(c.datos_extra) e
    where c.campana_id = p_campana and jsonb_typeof(e.value) in ('string', 'number', 'boolean')
      and e.key !~* '^(dpi|cui|no\.? ?de dpi)$'),
  cuenta as (select p.clave, lower(p.v) as vl, min(p.v) as v, count(*) as n from pares p where p.v is not null group by p.clave, lower(p.v)),
  resumen as (
    select p.clave, count(p.v) as con_valor,
      count(p.v) filter (where crm_privado.a_fecha(p.v) is not null) as fechas,
      count(p.v) filter (where crm_privado.a_fecha(p.v) is null and crm_privado.a_numero(p.v) is not null) as numeros,
      count(p.v) filter (where lower(p.v) in ('true', 'false', 'sí', 'si', 'no')) as booleanos,
      min(crm_privado.a_fecha(p.v)) as f_min, max(crm_privado.a_fecha(p.v)) as f_max,
      min(crm_privado.a_numero(p.v)) as n_min, max(crm_privado.a_numero(p.v)) as n_max
    from pares p group by p.clave),
  tipado as (
    select r.*, case
        when r.con_valor = 0 then 'texto'
        when r.booleanos = r.con_valor then 'booleano'
        when r.fechas >= r.con_valor * 0.95 then 'fecha'
        when r.numeros >= r.con_valor * 0.95 then 'numero'
        else 'texto' end as tipo,
      (select count(*) from cuenta q where q.clave = r.clave) as distintos
    from resumen r)
  select t.clave,
    coalesce((select x ->> 'etiqueta' from public.crm_campanas k, jsonb_array_elements(coalesce(k.campos_extra, '[]'::jsonb)) x
              where k.id = p_campana and x ->> 'clave' = t.clave limit 1), t.clave),
    t.tipo, t.con_valor, t.distintos,
    case when t.distintos <= 40 and t.tipo in ('texto', 'booleano')
      then (select jsonb_agg(q.v order by q.n desc, q.v) from cuenta q where q.clave = t.clave) else '[]'::jsonb end,
    case t.tipo when 'fecha' then t.f_min::text when 'numero' then t.n_min::text end,
    case t.tipo when 'fecha' then t.f_max::text when 'numero' then t.n_max::text end
  from tipado t
  where t.con_valor > 0
  order by t.con_valor desc, t.clave
$$;

-- ---------------------------------------------------------------- 2. búsqueda con filtros y orden por datos extra
drop function if exists public.crm_buscar_casos(uuid, text, uuid, boolean, text, boolean, integer, integer, date, date, text, boolean);

create function public.crm_buscar_casos(
  p_campana uuid default null, p_estado text default null, p_asesor uuid default null,
  p_sin_asignar boolean default false, p_texto text default null, p_pendientes boolean default false,
  p_pagina integer default 1, p_por_pagina integer default 50,
  p_desde date default null, p_hasta date default null, p_codigo text default null, p_sin_gestionar boolean default false,
  p_filtros jsonb default null, p_orden jsonb default null)
returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_txt text := nullif(btrim(coalesce(p_texto, '')), '');
  v_patron text;
  v_dig text := regexp_replace(coalesce(p_texto, ''), '\D', '', 'g');
  v_codigo text := nullif(btrim(coalesce(p_codigo, '')), '');
  v_ini timestamptz := case when p_desde is null then null else p_desde::timestamp at time zone 'America/Guatemala' end;
  v_fin timestamptz := case when p_hasta is null then null else (p_hasta + 1)::timestamp at time zone 'America/Guatemala' end;
  v_total bigint; v_filas jsonb;
  v_lim int := least(greatest(p_por_pagina, 1), 200);
  v_off int := (greatest(p_pagina, 1) - 1) * least(greatest(p_por_pagina, 1), 200);
  v_extra text := case when p_filtros is null or jsonb_typeof(p_filtros) <> 'array' or jsonb_array_length(p_filtros) = 0
                       then 'true' else crm_privado.filtro_extra_sql(p_filtros, 'v.datos_extra') end;
  v_orden text := crm_privado.orden_casos_sql(p_orden);
begin
  if v_txt is not null then
    v_patron := '%' || extensions.unaccent(
      replace(replace(replace(v_txt, '\', '\\'), '%', '\%'), '_', '\_')) || '%';
  end if;
  execute format($q$
    with base as (
      select * from public.crm_v_casos v
      where ($1 is null or v.campana_id = $1)
        and ($2 is null or v.estado = $2)
        and (not $3 or v.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso'))
        and ($4 is null or v.asesor_id = $4)
        and (not $5 or v.asesor_id is null)
        and ($6 is null or v.creado_en >= $6)
        and ($7 is null or v.creado_en < $7)
        and ($8 is null or crm_privado.codigo_rechazo(v.datos_extra) = $8 or v.segmento = $8)
        and (not $9 or (v.intentos = 0 and v.ultima_gestion_en is null))
        and ($10 is null
             or extensions.unaccent(v.nombre) ilike $10
             or v.id_suscripcion ilike $10
             or (length($11) >= 4 and (v.telefono like '%%' || $11 || '%%' or v.telefono2 like '%%' || $11 || '%%')))
        and (%s)
    )
    select (select count(*) from base),
           (select coalesce(jsonb_agg(to_jsonb(p) order by p.n_), '[]'::jsonb)
            from (select v.*, row_number() over (order by %s) as n_ from base v order by %s limit $12 offset $13) p)
  $q$, v_extra, v_orden, v_orden)
  into v_total, v_filas
  using p_campana, p_estado, coalesce(p_pendientes, false), p_asesor, coalesce(p_sin_asignar, false), v_ini, v_fin, v_codigo,
        coalesce(p_sin_gestionar, false), v_patron, v_dig, v_lim, v_off;
  return jsonb_build_object('total', v_total, 'filas', v_filas);
end $$;

revoke all on function public.crm_buscar_casos(uuid, text, uuid, boolean, text, boolean, integer, integer, date, date, text, boolean, jsonb, jsonb),
  public.crm_campos_extra(uuid) from public, anon;
grant execute on function public.crm_buscar_casos(uuid, text, uuid, boolean, text, boolean, integer, integer, date, date, text, boolean, jsonb, jsonb),
  public.crm_campos_extra(uuid) to authenticated;
-- Funciones puras (texto → número, fecha o SQL): las usa la búsqueda con los permisos de quien consulta.
revoke all on function crm_privado.filtro_extra_sql(jsonb, text), crm_privado.orden_casos_sql(jsonb), crm_privado.extra_expr(text, text) from public, anon;
grant execute on function crm_privado.a_numero(text), crm_privado.a_fecha(text), crm_privado.filtro_extra_sql(jsonb, text),
  crm_privado.orden_casos_sql(jsonb), crm_privado.extra_expr(text, text) to authenticated, service_role;
