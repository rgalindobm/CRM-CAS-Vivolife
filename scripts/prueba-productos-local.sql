-- Prueba de roles por producto, producto activo y tablero de loops (migración crm_19) en una base
-- Postgres LOCAL. Misma preparación que scripts/prueba-senales-local.sql.
--   psql -v ON_ERROR_STOP=1 -f scripts/prueba-productos-local.sql
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on

create or replace function pg_temp.exigir(p_ok boolean, p_regla text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'FALLÓ: %', p_regla; end if;
  raise notice 'ok · %', p_regla;
end $$;
create or replace function pg_temp.codigo(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'sin_error';
exception when others then return sqlstate;
end $$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000c1', 'p.admin@mibluemedical.com', now()),
  ('00000000-0000-0000-0000-0000000000c2', 'p.sup@mibluemedical.com', now()),
  ('00000000-0000-0000-0000-0000000000c3', 'p.ase@mibluemedical.com', now());
insert into public.crm_usuarios (email, nombre, rol) values
  ('p.admin@mibluemedical.com', 'P Admin', 'admin'), ('p.sup@mibluemedical.com', 'P Sup', 'supervisor'),
  ('p.ase@mibluemedical.com', 'P Asesor', 'asesor');
select id as u_sup from public.crm_usuarios where email = 'p.sup@mibluemedical.com' \gset
select id as u_ase from public.crm_usuarios where email = 'p.ase@mibluemedical.com' \gset
select id as bluemeds from public.crm_productos where clave = 'bluemeds' \gset
select id as vivolife from public.crm_productos where clave = 'vivolife' \gset
select id as res_nc from public.crm_resultados where categoria = 'sin_contacto' and activo order by orden limit 1 \gset

\set admin '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}'
\set sup '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated"}'
\set ase '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}'
\set servidor '{"role":"service_role"}'

-- ------------------------------------------------------------ administrador arma dos productos
select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select public.crm_guardar_campana(jsonb_build_object('nombre', 'P Bluemeds preventivo', 'tipo', 'retencion', 'estado', 'activa',
  'producto_id', :'bluemeds', 'equipo', jsonb_build_array(:'u_sup', :'u_ase'))) as c_blu \gset
select public.crm_guardar_campana(jsonb_build_object('nombre', 'P Vivolife mora', 'tipo', 'mora', 'estado', 'activa',
  'producto_id', :'vivolife', 'equipo', jsonb_build_array(:'u_sup'))) as c_viv \gset
select pg_temp.exigir((select count(*) = 3 from public.crm_productos), 'el administrador ve todos los productos');
reset role;
select pg_temp.exigir((select count(*) = 2 from public.crm_producto_usuarios where usuario_id = :'u_sup' and rol = 'supervisor')
  and (select count(*) = 1 from public.crm_producto_usuarios where usuario_id = :'u_ase' and producto_id = :'bluemeds' and rol = 'asesor'),
  'al entrar al equipo de una campaña, la persona queda con acceso a ese producto con su rol');

-- Supervisor en Bluemeds, asesor en Vivolife.
select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select public.crm_guardar_roles_producto(:'u_sup', jsonb_build_object(:'bluemeds', 'supervisor', :'vivolife', 'asesor'));
reset role;
select pg_temp.exigir((select rol = 'supervisor' from public.crm_usuarios where id = :'u_sup'), 'el rol general resume los productos: supervisor si lo es en alguno');

select set_config('request.jwt.claims', :'sup', false) \gset x_
set role authenticated;
select pg_temp.exigir(public.crm_puede_gestionar(:'c_blu') and not public.crm_puede_gestionar(:'c_viv'),
  'el mismo usuario gestiona la campaña de Bluemeds pero no la de Vivolife');
select pg_temp.exigir((select count(*) = 2 from public.crm_campanas where nombre like 'P %')
  and (select count(*) = 2 from public.crm_productos), 've las campañas y los productos donde tiene rol');
select pg_temp.exigir(pg_temp.codigo(format('select public.crm_guardar_roles_producto(%L, %L::jsonb)', :'u_sup', '{}')) = '42501',
  'solo el administrador cambia roles por producto');
-- Producto activo: Bluemeds.
select set_config('request.headers', json_build_object('x-crm-producto', :'bluemeds')::text, false) \gset x_
select pg_temp.exigir((select count(*) = 1 and min(nombre) = 'P Bluemeds preventivo' from public.crm_campanas where nombre like 'P %')
  and (select count(*) = 1 from public.crm_mis_campanas() where nombre like 'P %')
  and (select count(*) = 1 from public.crm_cola_disponibles() where campana like 'P %'),
  'con Bluemeds activo solo aparecen las campañas y colas de Bluemeds');
select set_config('request.headers', '{"x-crm-producto":"no-es-un-id"}', false) \gset x_
select pg_temp.exigir((select count(*) = 2 from public.crm_campanas where nombre like 'P %'), 'un producto activo inválido se ignora (muestra todos los permitidos)');
select set_config('request.headers', '', false) \gset x_
reset role;

-- ------------------------------------------------------------ loops: señales con monto y avance
select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select public.crm_guardar_fuente(jsonb_build_object('nombre', 'P Fabric', 'producto_id', :'bluemeds')) as fuente \gset
select public.crm_generar_llave_fuente(:'fuente') as llave \gset
select public.crm_guardar_regla(jsonb_build_object('nombre', 'P Vence en 30 días', 'senal_tipo', 'p_vence_30', 'campana_id', :'c_blu',
  'familia', 'preventivo', 'descripcion', 'Llamar antes de que venza para tramitar el seguro', 'prioridad', 10)) as loop_prev \gset
select public.crm_guardar_regla(jsonb_build_object('nombre', 'P Baja con crónico', 'senal_tipo', 'p_baja_cronico', 'campana_id', :'c_blu',
  'familia', 'reactivo', 'dias_reapertura', 0)) as loop_reac \gset
select public.crm_guardar_regla(jsonb_build_object('nombre', 'P Ya cobró', 'senal_tipo', 'p_cobro', 'campana_id', :'c_blu', 'accion', 'cerrar')) as loop_cierre \gset
reset role;
select set_config('request.jwt.claims', :'servidor', false) \gset x_
set role service_role;
select public.crm_recibir_senales(:'llave', '[
  {"tipo":"p_vence_30","nombre":"Pía Uno","telefono":"55552001","id_externo":"P-1","monto":"645.50"},
  {"tipo":"p_vence_30","nombre":"Paco Dos","telefono":"55552002","id_externo":"P-2","monto":300},
  {"tipo":"p_vence_30","nombre":"Pili Tres","telefono":"55552003","id_externo":"P-3"},
  {"tipo":"p_baja_cronico","nombre":"Pepe Cuatro","telefono":"55552004","id_externo":"P-4","monto":"1200"}]'::jsonb) -> 'resumen' as r1 \gset
reset role;
select pg_temp.exigir(:'r1'::jsonb = '{"caso_creado":4}'::jsonb
  and (select count(*) = 3 and sum(monto_pendiente) = 945.50 from public.crm_campana_contactos where regla_id = :'loop_prev'),
  'cada caso recuerda su loop y lo que factura la persona al mes');

-- Llegaron en el mismo instante: se les da un orden fijo para que la prueba sea repetible (Pía primero).
update public.crm_campana_contactos cc set creado_en = now() - make_interval(mins => 10 - right(k.telefono, 1)::int)
from public.crm_contactos k where k.id = cc.contacto_id and cc.campana_id = :'c_blu';
-- El asesor llama a uno; luego llega la señal de cobro de ese y de otro que nadie llamó.
select set_config('request.jwt.claims', :'ase', false) \gset x_
set role authenticated;
select public.crm_tomar_siguiente(null) as caso1 \gset
insert into public.crm_gestiones (campana_contacto_id, campana_id, contacto_id, asesor_id, resultado_id, categoria, comentario, intento_numero)
select :'caso1', :'c_blu', cc.contacto_id, :'u_ase', :'res_nc', 'x', 'No contestó', 0 from public.crm_campana_contactos cc where cc.id = :'caso1';
select pg_temp.exigir(pg_temp.codigo('select * from public.crm_tablero_loops()') = 'sin_error'
  and (select count(*) = 0 from public.crm_tablero_loops()), 'un asesor no ve el tablero de loops');
reset role;
select set_config('request.jwt.claims', :'servidor', false) \gset x_
set role service_role;
select public.crm_recibir_senales(:'llave', '[{"tipo":"p_cobro","id_externo":"P-2"},{"tipo":"p_cobro","id_externo":"P-4","monto":1000}]'::jsonb) -> 'resumen' as r2 \gset
reset role;
select pg_temp.exigir(:'r2'::jsonb = '{"caso_cerrado":2}'::jsonb, 'las señales de cobro cierran los dos casos');

select set_config('request.jwt.claims', :'sup', false) \gset x_
set role authenticated;
select pg_temp.exigir((select count(*) = 2 from public.crm_tablero_loops() where nombre like 'P %'), 'el tablero muestra los loops que abren casos (no las reglas de cierre)');
select pg_temp.exigir((select t.familia = 'preventivo' and t.personas = 3 and t.valor_mensual = 945.50 and t.gestionados = 1
    and t.contactados = 0 and t.sin_gestionar = 1 and t.recuperados = 1 and t.monto_recuperado = 300
  from public.crm_tablero_loops() t where t.regla_id = :'loop_prev'),
  'loop preventivo: 3 personas, Q945.50 al mes, 1 llamada, 1 sin gestionar, 1 recuperada por Q300 (su valor mensual)');
select pg_temp.exigir((select t.familia = 'reactivo' and t.personas = 1 and t.recuperados = 1 and t.monto_recuperado = 1000
  from public.crm_tablero_loops() t where t.regla_id = :'loop_reac'), 'loop reactivo: recuperado con el monto que trajo la señal');
select pg_temp.exigir((select count(*) = 3 from public.crm_v_casos where regla_id = :'loop_prev'), 'se puede listar a las personas de un loop');
select set_config('request.headers', json_build_object('x-crm-producto', :'vivolife')::text, false) \gset x_
select pg_temp.exigir((select count(*) = 0 from public.crm_tablero_loops() where nombre like 'P %')
  and (select count(*) = 0 from public.crm_reglas where nombre like 'P %') and (select count(*) = 0 from public.crm_senales where tipo like 'p_%'),
  'con Vivolife activo no aparecen loops, reglas ni señales de Bluemeds');
select set_config('request.headers', '', false) \gset x_
reset role;

-- ------------------------------------------------------------ quitar el acceso a un producto y cambio de rol general
select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select public.crm_guardar_roles_producto(:'u_sup', jsonb_build_object(:'vivolife', null));
reset role;
select pg_temp.exigir(not exists (select 1 from public.crm_campana_equipo where campana_id = :'c_viv' and usuario_id = :'u_sup'),
  'sin acceso al producto, la persona sale de los equipos de sus campañas');
select set_config('request.jwt.claims', :'sup', false) \gset x_
set role authenticated;
select pg_temp.exigir((select count(*) = 1 from public.crm_campanas where nombre like 'P %') and (select count(*) = 1 from public.crm_productos),
  'sin rol en Vivolife ya no ve ese producto ni sus campañas');
reset role;
select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
update public.crm_usuarios set rol = 'asesor' where id = :'u_sup';
reset role;
select pg_temp.exigir((select bool_and(rol = 'asesor') from public.crm_producto_usuarios where usuario_id = :'u_sup'),
  'cambiar el rol general en Usuarios lo aplica a todos sus productos');
select set_config('request.jwt.claims', :'sup', false) \gset x_
set role authenticated;
select pg_temp.exigir(not public.crm_puede_gestionar(:'c_blu'), 'y deja de gestionar la campaña');
reset role;
\echo TODO BIEN
