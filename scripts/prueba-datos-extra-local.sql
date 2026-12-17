-- Prueba de ordenar y filtrar la lista por datos extra (migración crm_47), base Postgres LOCAL.
-- Misma preparación que scripts/prueba-senales-local.sql.   psql -v ON_ERROR_STOP=1 -f scripts/prueba-datos-extra-local.sql
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
create or replace function pg_temp.exigir(p_ok boolean, p_regla text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'FALLÓ: %', p_regla; end if;
  raise notice 'ok · %', p_regla;
end $$;
-- Pacientes (por número) que devuelve la búsqueda, en su orden.
create or replace function pg_temp.lista(p_camp uuid, p_filtros jsonb, p_orden jsonb) returns text language sql as $$
  select coalesce(string_agg(replace(f ->> 'nombre', 'Paciente ', ''), ',' order by o), '')
  from jsonb_array_elements(public.crm_buscar_casos(p_campana => p_camp, p_filtros => p_filtros, p_orden => p_orden) -> 'filas') with ordinality t(f, o) $$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000d1', 'x.admin@mibluemedical.com', now()), ('00000000-0000-0000-0000-0000000000d2', 'x.eje@mibluemedical.com', now());
insert into public.crm_usuarios (email, nombre, rol) values ('x.admin@mibluemedical.com', 'X Admin', 'admin'), ('x.eje@mibluemedical.com', 'X Eje', 'asesor');
\set admin '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}'
\set eje '{"sub":"00000000-0000-0000-0000-0000000000d2","role":"authenticated"}'
select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select public.crm_guardar_campana(jsonb_build_object('nombre', 'X Bluemeds', 'tipo', 'retencion', 'estado', 'activa',
  'producto_id', (select id from public.crm_productos where clave = 'bluemeds'),
  'equipo', (select jsonb_agg(id) from public.crm_usuarios where email = 'x.eje@mibluemedical.com'))) as camp \gset
reset role;
insert into public.crm_contactos (nombre, telefono, fuente) select 'Paciente ' || n, '5555' || (7200 + n), 'prueba' from generate_series(1, 6) n;
insert into public.crm_campana_contactos (campana_id, contacto_id, estado, datos_extra, asesor_id)
select :'camp', k.id, 'nuevo', d.j, case when d.n <= 2 then (select id from public.crm_usuarios where email = 'x.eje@mibluemedical.com') end
from (values
  (1, '{"Aseguradora":"Seguros G&T","Última canasta":"Q329.00","Fecha último cobro":"2026-09-30","Grupo":"Lípidos","Tiene seguro":"Sí"}'::jsonb),
  (2, '{"Aseguradora":"Mapfre","Última canasta":"Q95","Fecha último cobro":"2026-03-25","Grupo":"Diabetes","Tiene seguro":"Sí"}'),
  (3, '{"Aseguradora":"","Última canasta":"Q1,250.50","Fecha último cobro":"15/11/2026","Grupo":"Lípidos","Tiene seguro":"No"}'),
  (4, '{"Aseguradora":"Seguros G&T","Última canasta":"80","Fecha último cobro":"2026-01-10","Grupo":"Hipertensión","Tiene seguro":"Sí"}'),
  (5, '{"Aseguradora":"mapfre","Última canasta":"Q410.75","Fecha último cobro":"","Grupo":"Diabetes","Tiene seguro":"Sí","Medicamento":"Metformina 850"}'),
  (6, '{"Última canasta":"Q15","Grupo":"Lípidos","Tiene seguro":"No","Dato nuevo":"abc"}')) d(n, j)
join public.crm_contactos k on k.nombre = 'Paciente ' || d.n;

select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select pg_temp.exigir((select jsonb_object_agg(clave, tipo) = '{"Grupo":"texto","Tiene seguro":"booleano","Última canasta":"numero","Aseguradora":"texto","Fecha último cobro":"fecha","Dato nuevo":"texto","Medicamento":"texto"}'::jsonb
  from public.crm_campos_extra(:'camp')), 'el catálogo reconoce solo cada dato extra y su tipo: texto, número, fecha o sí/no');
select pg_temp.exigir((select minimo = '15' and maximo = '1250.50' from public.crm_campos_extra(:'camp') where clave = 'Última canasta')
  and (select valores = '["Mapfre", "Seguros G&T"]'::jsonb from public.crm_campos_extra(:'camp') where clave = 'Aseguradora'),
  'el catálogo da el rango de los números y los valores distintos de los textos');
select pg_temp.exigir(pg_temp.lista(:'camp', null, '{"campo":"Última canasta","tipo":"numero","dir":"desc"}') = '3,5,1,2,4,6',
  'ordena montos como números: Q1,250.50 > Q410.75 > Q329 > Q95 > 80 > Q15');
select pg_temp.exigir(pg_temp.lista(:'camp', null, '{"campo":"Fecha último cobro","tipo":"fecha","dir":"desc"}') = '3,1,2,4,5,6',
  'ordena fechas de la más reciente a la más antigua, en cualquier formato, con los vacíos al final');
select pg_temp.exigir(pg_temp.lista(:'camp', null, '{"campo":"Aseguradora","tipo":"texto","dir":"asc"}') = '2,5,1,4,3,6', 'ordena texto de la A a la Z sin distinguir mayúsculas');
select pg_temp.exigir(pg_temp.lista(:'camp', '[{"campo":"Tiene seguro","op":"verdadero"},{"campo":"Última canasta","op":"mayor_igual","valor":"300"}]',
  '{"campo":"Última canasta","tipo":"numero","dir":"desc"}') = '5,1', 'combina filtros: con seguro y canasta de Q300 o más');
select pg_temp.exigir(pg_temp.lista(:'camp', '[{"campo":"Aseguradora","op":"en","valor":["Mapfre"]}]', null) = '2,5', 'filtra por una aseguradora específica');
select pg_temp.exigir(pg_temp.lista(:'camp', '[{"campo":"Aseguradora","op":"no_vacio"}]', null) = '1,2,4,5', 'filtra solo los que tienen aseguradora');
select pg_temp.exigir(pg_temp.lista(:'camp', '[{"campo":"Fecha último cobro","op":"fecha_desde","valor":"2026-03-01"},{"campo":"Fecha último cobro","op":"fecha_hasta","valor":"2026-10-31"}]', null) = '1,2',
  'filtra por un rango de fechas');
select pg_temp.exigir(pg_temp.lista(:'camp', '[{"campo":"x'') or true --","op":"igual","valor":"a'' or ''1''=''1"}]', null) = '',
  'un nombre de campo o un valor con comillas no altera la consulta');
select pg_temp.exigir(pg_temp.lista(:'camp', null, '{"columna":"nombre","dir":"desc"}') = '6,5,4,3,2,1', 'también ordena por columnas propias de la lista');
select pg_temp.exigir((public.crm_buscar_casos(p_campana => :'camp', p_filtros => '[{"campo":"Grupo","op":"igual","valor":"lípidos"}]') ->> 'total')::int = 3, 'el total respeta los filtros');
reset role;
select set_config('request.jwt.claims', :'eje', false) \gset x_
set role authenticated;
select pg_temp.exigir(pg_temp.lista(:'camp', null, '{"campo":"Última canasta","tipo":"numero","dir":"desc"}') = '1,2'
  and (select count(*) = 5 from public.crm_campos_extra(:'camp')), 'el ejecutivo ordena y filtra solo sobre los contactos que puede ver');
reset role;
\echo TODO BIEN
