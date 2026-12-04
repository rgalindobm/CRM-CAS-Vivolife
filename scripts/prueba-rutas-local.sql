-- Prueba de rutas de atención y lotes (migración crm_21) en una base Postgres LOCAL.
-- Misma preparación que scripts/prueba-senales-local.sql.   psql -v ON_ERROR_STOP=1 -f scripts/prueba-rutas-local.sql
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
  ('00000000-0000-0000-0000-0000000000d1', 'r.admin@mibluemedical.com', now()),
  ('00000000-0000-0000-0000-0000000000d2', 'r.ase@mibluemedical.com', now());
insert into public.crm_usuarios (email, nombre, rol) values
  ('r.admin@mibluemedical.com', 'R Admin', 'admin'), ('r.ase@mibluemedical.com', 'R Asesor', 'asesor');
select id as vivolife from public.crm_productos where clave = 'vivolife' \gset
\set admin '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}'
\set ase '{"sub":"00000000-0000-0000-0000-0000000000d2","role":"authenticated"}'
\set servidor '{"role":"service_role"}'

select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select public.crm_guardar_campana(jsonb_build_object('nombre', 'R Vivolife mora', 'tipo', 'mora', 'estado', 'activa', 'max_intentos', 2,
  'producto_id', :'vivolife', 'equipo', (select jsonb_agg(id) from public.crm_usuarios where email = 'r.ase@mibluemedical.com'))) as camp \gset
select public.crm_guardar_canal(jsonb_build_object('nombre', 'R Voz', 'tipo', 'voz_agente', 'hora_inicio', '00:00', 'hora_fin', '23:59:59',
  'domingos', true, 'minutos_bloqueo', 1440)) as canal \gset
select public.crm_generar_llave_canal(:'canal') as llave \gset
select usuario_id as u_canal from public.crm_canales where id = :'canal' \gset
select public.crm_guardar_fuente(jsonb_build_object('nombre', 'R Fabric', 'producto_id', :'vivolife')) as fuente \gset
select public.crm_generar_llave_fuente(:'fuente') as llave_f \gset
select public.crm_guardar_regla(jsonb_build_object('nombre', 'R Mora 30', 'senal_tipo', 'r_mora', 'segmento', 'Mora 30 días', 'campana_id', :'camp',
  'familia', 'reactivo', 'prioridad', 20, 'asignacion', 'canal', 'canal_id', :'canal', 'traspaso_a_humano', true, 'agotados_a_humano', true)) as loop30 \gset
select public.crm_guardar_regla(jsonb_build_object('nombre', 'R Mora 90', 'senal_tipo', 'r_mora', 'segmento', 'Mora 90 días', 'campana_id', :'camp',
  'prioridad', 10, 'asignacion', 'canal', 'canal_id', :'canal')) as loop90 \gset
select public.crm_guardar_regla(jsonb_build_object('nombre', 'R Solo humano', 'senal_tipo', 'r_tarjeta', 'campana_id', :'camp',
  'familia', 'preventivo', 'asignacion', 'cola', 'traspaso_a_humano', true)) as loop_h \gset
reset role;
select pg_temp.exigir((select not traspaso_a_humano from public.crm_reglas where id = :'loop_h'), 'una ruta solo humana no guarda traspaso');

select set_config('request.jwt.claims', :'servidor', false) \gset x_
set role service_role;
select public.crm_recibir_senales(:'llave_f', '[
  {"tipo":"r_mora","segmento":"Mora 30 días","nombre":"Rita Uno","telefono":"55553001","id_externo":"R-1","monto":150},
  {"tipo":"r_mora","segmento":"Mora 30 días","nombre":"Raúl Dos","telefono":"55553002","id_externo":"R-2","monto":150},
  {"tipo":"r_mora","segmento":"Mora 30 días","nombre":"Rosa Tres","telefono":"55553003","id_externo":"R-3","monto":150},
  {"tipo":"r_mora","segmento":"Mora 90 días","nombre":"Rubén Cuatro","telefono":"55553004","id_externo":"R-4","monto":450},
  {"tipo":"r_tarjeta","nombre":"Regina Cinco","telefono":"55553005","id_externo":"R-5"}]'::jsonb) -> 'resumen' as r1 \gset
select public.crm_agente_lote(:'llave', null, :'loop30', 50) as lote \gset
select public.crm_agente_lote(:'llave', null, null, 50) as lote2 \gset
select public.crm_agente_lote(:'llave', null, null, 50) as lote3 \gset
reset role;
select pg_temp.exigir(jsonb_array_length(:'lote'::jsonb -> 'casos') = 3 and :'lote'::jsonb -> 'casos' -> 0 ->> 'loop' = 'R Mora 30'
  and (:'lote'::jsonb -> 'casos' -> 0 ->> 'monto_mensual')::numeric = 150 and :'lote'::jsonb -> 'horario' ->> 'zona' = 'America/Guatemala',
  'el lote de un loop trae sus casos con nombre, teléfono, loop, monto y el horario permitido');
select pg_temp.exigir(jsonb_array_length(:'lote2'::jsonb -> 'casos') = 1 and :'lote2'::jsonb -> 'casos' -> 0 ->> 'nombre' = 'Rubén Cuatro'
  and jsonb_array_length(:'lote3'::jsonb -> 'casos') = 0, 'un caso ya entregado no vuelve a salir en otro lote; el de la cola humana nunca sale');
select pg_temp.exigir(pg_temp.codigo(format('select public.crm_agente_lote(%L)', :'llave')) = 'sin_error', 'sanidad');

-- Resultados que devuelve el proveedor, con el mismo caso_id.
select c ->> 'caso_id' as k1 from jsonb_array_elements(:'lote'::jsonb -> 'casos') c where c ->> 'nombre' = 'Rita Uno' \gset
select c ->> 'caso_id' as k2 from jsonb_array_elements(:'lote'::jsonb -> 'casos') c where c ->> 'nombre' = 'Raúl Dos' \gset
select c ->> 'caso_id' as k3 from jsonb_array_elements(:'lote'::jsonb -> 'casos') c where c ->> 'nombre' = 'Rosa Tres' \gset
select :'lote2'::jsonb -> 'casos' -> 0 ->> 'caso_id' as k4 \gset
set role service_role;
select public.crm_agente_resultado(:'llave', :'k1', jsonb_build_object('categoria', 'contactado', 'comentario', 'Quiere ponerse al día, pide que le llamen para pagar',
  'proxima_fecha', now() + interval '1 day')) as g1 \gset
select public.crm_agente_resultado(:'llave', :'k2', '{"categoria":"sin_contacto","comentario":"No contestó"}'::jsonb) as g2 \gset
select public.crm_agente_resultado(:'llave', :'k4', jsonb_build_object('categoria', 'contactado', 'comentario', 'Interesado', 'proxima_fecha', now() + interval '1 day')) as g4 \gset
reset role;
select pg_temp.exigir((select cc.asesor_id is null and cc.prioridad = 1 and cc.calificado_en is not null and cc.calificado_por = :'canal'
    and cc.calificado_resumen like 'Quiere ponerse al día%' and cc.proximo_contacto_en <= now() and cc.tomado_por is null
  from public.crm_campana_contactos cc where cc.id = :'k1'), 'lo que el canal califica como exitoso pasa a la bandeja humana, de primero y con el resumen');
select pg_temp.exigir((select cc.asesor_id = :'u_canal' and cc.calificado_en is null from public.crm_campana_contactos cc where cc.id = :'k2'),
  'lo que no fue exitoso sigue con el canal para otro intento');
select pg_temp.exigir((select cc.asesor_id = :'u_canal' and cc.calificado_en is null from public.crm_campana_contactos cc where cc.id = :'k4'),
  'en un loop «solo canal», un exitoso no pasa a personas');

select set_config('request.jwt.claims', :'ase', false) \gset x_
set role authenticated;
select public.crm_tomar_siguiente(null) as tomado \gset
select pg_temp.exigir(:'tomado' = :'k1' and (select calificado_por = 'R Voz' from public.crm_v_casos where id = :'tomado'),
  'el asesor recibe primero el caso calificado y ve qué canal lo calificó');
reset role;

-- Señal «exitoso» que manda el proveedor aunque el resultado no esté en la lista, y agotados que pasan a personas.
select set_config('request.jwt.claims', :'servidor', false) \gset x_
update public.crm_campana_contactos set proximo_contacto_en = null where id = :'k2';
set role service_role;
select public.crm_agente_resultado(:'llave', :'k3', '{"categoria":"sin_contacto","comentario":"Dejó recado: que le llamen","detalle":{"exitoso":true}}'::jsonb) as g3 \gset
select public.crm_agente_resultado(:'llave', :'k2', '{"categoria":"sin_contacto","comentario":"No contestó, segundo intento"}'::jsonb) as g2b \gset
reset role;
select pg_temp.exigir((select cc.asesor_id is null and cc.calificado_en is not null from public.crm_campana_contactos cc where cc.id = :'k3'),
  'el proveedor puede marcar exitoso con detalle.exitoso');
select pg_temp.exigir((select cc.asesor_id is null and cc.estado = 'en_gestion' and cc.intentos = 0 and cc.calificado_en is null and cc.prioridad = 20
  from public.crm_campana_contactos cc where cc.id = :'k2'), 'lo que el canal agota pasa a personas con los intentos en cero (si el loop lo pide)');

select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select pg_temp.exigir((select t.asignacion = 'canal' and t.traspaso_a_humano and t.personas = 3 and t.calificados = 2 and t.con_canal = 0 and t.valor_mensual = 450
  from public.crm_tablero_loops() t where t.regla_id = :'loop30'), 'el tablero muestra la ruta, cuántos tiene el canal y cuántos calificó');
select pg_temp.exigir((select t.con_canal = 1 and t.calificados = 0 from public.crm_tablero_loops() t where t.regla_id = :'loop90'), 'y lo que sigue en manos del canal');
select pg_temp.exigir(pg_temp.codigo(format('select public.crm_agente_lote(%L)', :'llave')) = '42501', 'un usuario con sesión no puede pedir lotes');
reset role;
\echo TODO BIEN
