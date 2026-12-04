-- Prueba de la base flexible por producto y los loops por filtro (migración crm_23), base Postgres LOCAL.
-- Misma preparación que scripts/prueba-senales-local.sql.   psql -v ON_ERROR_STOP=1 -f scripts/prueba-base-local.sql
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
create or replace function pg_temp.exigir(p_ok boolean, p_regla text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'FALLÓ: %', p_regla; end if;
  raise notice 'ok · %', p_regla;
end $$;
create or replace function pg_temp.codigo(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return 'sin_error'; exception when others then return sqlstate; end $$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000f1', 'b.admin@mibluemedical.com', now()),
  ('00000000-0000-0000-0000-0000000000f2', 'b.ase@mibluemedical.com', now());
insert into public.crm_usuarios (email, nombre, rol) values
  ('b.admin@mibluemedical.com', 'B Admin', 'admin'), ('b.ase@mibluemedical.com', 'B Ejecutivo', 'asesor');
select id as vivolife from public.crm_productos where clave = 'vivolife' \gset
\set admin '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}'
\set ase '{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated"}'

select set_config('request.jwt.claims', :'ase', false) \gset x_
set role authenticated;
select pg_temp.exigir(pg_temp.codigo(format('select public.crm_base_carga_iniciar(%L, %L, true)', :'vivolife', 'x.xlsx')) = '42501',
  'un ejecutivo no puede cargar la base');
reset role;

select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select public.crm_guardar_campana(jsonb_build_object('nombre', 'B Vivolife cobranza', 'tipo', 'mora', 'estado', 'activa', 'producto_id', :'vivolife',
  'equipo', (select jsonb_agg(id) from public.crm_usuarios where email = 'b.ase@mibluemedical.com'))) as camp \gset
-- Primera carga: sin la columna de vencimiento de tarjeta.
select public.crm_base_carga_iniciar(:'vivolife', 'base-dic.xlsx', true) as c1 \gset
select public.crm_base_carga_lote(:'c1', '[
  {"id_externo":"V-1","nombre":"Bea Uno","telefono":"5555-6001","datos":{"estado_actual":"MORA","frecuencia_pago":"MENSUAL","valor_suscripcion":"Q150.00","dias_mora":35,"dpi":"1234567890101"}},
  {"id_externo":"V-2","nombre":"Beto Dos","telefono":"55556002","datos":{"estado_actual":"MORA","frecuencia_pago":"ANUAL","valor_suscripcion":1200,"dias_mora":70}},
  {"id_externo":"V-3","nombre":"Bibi Tres","telefono":"55556003","datos":{"estado_actual":"ACTIVO","frecuencia_pago":"ANUAL","valor_suscripcion":1500,"fecha_expiracion":"2020-01-01"}},
  {"id_externo":"V-4","nombre":"Boris Cuatro","datos":{"estado_actual":"MORA","frecuencia_pago":"MENSUAL","valor_suscripcion":150,"dias_mora":40}},
  {"nombre":"Sin Id","telefono":"55556009","datos":{"estado_actual":"MORA"}}]'::jsonb) as l1 \gset
select public.crm_base_carga_finalizar(:'c1', '{"dias_mora":"Días en mora"}'::jsonb) as f1 \gset
select pg_temp.exigir((:'f1'::jsonb ->> 'nuevos')::int = 4 and (:'f1'::jsonb ->> 'invalidos')::int = 1, 'la carga crea 4 clientes y descarta la fila sin identificador');
select pg_temp.exigir((select count(*) = 5 from public.crm_base_campos where producto_id = :'vivolife')
  and (select tipo = 'numero' and etiqueta = 'Días en mora' from public.crm_base_campos where clave = 'dias_mora')
  and (select tipo = 'fecha' from public.crm_base_campos where clave = 'fecha_expiracion')
  and (select tipo = 'texto' and valores @> '["MORA"]'::jsonb from public.crm_base_campos where clave = 'estado_actual')
  and (select tipo = 'numero' from public.crm_base_campos where clave = 'valor_suscripcion'),
  'el CRM detecta los campos del archivo, su tipo y sus valores (y no guarda el DPI)');

-- Loop por filtro: mora de 30 a 59 días.
select public.crm_guardar_regla(jsonb_build_object('nombre', 'B Mora 30', 'senal_tipo', 'filtro_b_mora_30', 'campana_id', :'camp', 'prioridad', 10,
  'descripcion', 'Clientes con 30 a 59 días de mora')) as loop \gset
\set filtro '[{"campo":"estado_actual","op":"en","valor":["mora"]},{"campo":"dias_mora","op":"mayor_igual","valor":"30"},{"campo":"dias_mora","op":"menor","valor":"60"}]'
select public.crm_loop_contar(:'vivolife', :'filtro'::jsonb, 'valor_suscripcion') as cuenta \gset
select pg_temp.exigir(:'cuenta'::jsonb = '{"personas":2,"con_telefono":1,"valor":150}'::jsonb, 'la vista previa cuenta personas, cuántas tienen teléfono y su valor');
select pg_temp.exigir(pg_temp.codigo($$select public.crm_loop_contar('00000000-0000-0000-0000-000000000000', '[{"campo":"x'' or 1=1 --","op":"igual","valor":"a'' or ''1''=''1"}]'::jsonb, null)$$) = 'sin_error',
  'un nombre de campo o un valor con comillas no rompe ni altera la consulta');
select pg_temp.exigir(pg_temp.codigo($$select public.crm_guardar_filtro_loop(gen_random_uuid(), '[{"campo":"a","op":"borrar_todo","valor":"1"}]'::jsonb, null)$$) <> 'sin_error',
  'un operador desconocido se rechaza');
select public.crm_guardar_filtro_loop(:'loop', :'filtro'::jsonb, 'valor_suscripcion');
select public.crm_loops_recalcular(:'loop', null) -> 0 as r1 \gset
reset role;
select pg_temp.exigir((:'r1'::jsonb ->> 'personas')::int = 1 and :'r1'::jsonb -> 'resumen' = '{"caso_creado":1}'::jsonb
  and (select cc.monto_pendiente = 150 and cc.datos_extra ->> 'dias_mora' = '35' and cc.estado = 'nuevo'
       from public.crm_campana_contactos cc where cc.regla_id = :'loop'),
  'al actualizar el loop entra la persona que cumple (con teléfono), con su valor y sus campos');

-- Segunda carga: ahora viene una columna nueva, V-1 ya pagó, V-2 bajó a 45 días y V-3 ya no viene.
select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select public.crm_base_carga_iniciar(:'vivolife', 'base-ene.xlsx', true) as c2 \gset
select public.crm_base_carga_lote(:'c2', '[
  {"id_externo":"V-1","nombre":"Bea Uno","telefono":"55556001","datos":{"estado_actual":"ACTIVO","dias_mora":0,"vence_tarjeta":"2027-01-31"}},
  {"id_externo":"V-2","nombre":"Beto Dos","telefono":"55556002","datos":{"estado_actual":"MORA","dias_mora":45,"vence_tarjeta":"2030-05-31"}},
  {"id_externo":"V-4","nombre":"Boris Cuatro","telefono":"55556004","datos":{"estado_actual":"MORA","dias_mora":50}}]'::jsonb) as l2 \gset
select public.crm_base_carga_finalizar(:'c2') as f2 \gset
reset role;
select pg_temp.exigir((:'f2'::jsonb ->> 'actualizados')::int = 3 and (:'f2'::jsonb ->> 'ausentes')::int = 1
  and (select not vigente from public.crm_base where id_externo = 'V-3'), 'la segunda carga actualiza y marca al que ya no vino');
select pg_temp.exigir((select datos ->> 'frecuencia_pago' = 'MENSUAL' and datos ->> 'estado_actual' = 'ACTIVO' from public.crm_base where id_externo = 'V-1'),
  'un campo que no vino en esta carga conserva su valor; el que vino, se actualiza');
select pg_temp.exigir((select count(*) = 6 from public.crm_base_campos where producto_id = :'vivolife')
  and (select tipo = 'fecha' and ultima_carga_id = :'c2' from public.crm_base_campos where clave = 'vence_tarjeta')
  and (select ultima_carga_id = :'c1' from public.crm_base_campos where clave = 'fecha_expiracion'),
  'aparece el campo nuevo y se sabe cuál dejó de venir');
select pg_temp.exigir((select count(*) = 2 from public.crm_campana_contactos where regla_id = :'loop' and estado = 'nuevo')
  and (select cc.estado = 'resuelto' and cc.datos_extra ? 'Salió del loop' from public.crm_campana_contactos cc
       join public.crm_contactos k on k.id = cc.contacto_id where cc.regla_id = :'loop' and k.nombre = 'Bea Uno'),
  'al cargar, los loops se actualizan solos: entran los que ahora cumplen y sale quien ya pagó');

select set_config('request.jwt.claims', :'ase', false) \gset x_
set role authenticated;
select pg_temp.exigir((select count(*) = 0 from public.crm_base) and public.crm_tomar_siguiente(null) is not null,
  'el ejecutivo no ve la base completa, pero recibe en su bandeja a quien cae en el loop');
reset role;
\echo TODO BIEN
