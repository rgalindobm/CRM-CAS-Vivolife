-- Prueba de canales agénticos, API de agentes, escalamiento y cierre por señal (migración crm_18)
-- en una base Postgres LOCAL. Misma preparación que scripts/prueba-senales-local.sql.
--   psql -v ON_ERROR_STOP=1 -f scripts/prueba-agentes-local.sql
-- Si todo pasa termina con «TODO BIEN».
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on

create or replace function pg_temp.exigir(p_ok boolean, p_regla text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'FALLÓ: %', p_regla; end if;
  raise notice 'ok · %', p_regla;
end $$;
-- Corre una instrucción que debe fallar y devuelve el código de error (o 'sin_error').
create or replace function pg_temp.codigo(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'sin_error';
exception when others then return sqlstate;
end $$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000b1', 'g.admin@mibluemedical.com', now()),
  ('00000000-0000-0000-0000-0000000000b2', 'g.ase@mibluemedical.com', now()),
  ('00000000-0000-0000-0000-0000000000b3', 'g.medico@mibluemedical.com', now());
insert into public.crm_usuarios (email, nombre, rol) values
  ('g.admin@mibluemedical.com', 'G Admin', 'admin'), ('g.ase@mibluemedical.com', 'G Asesor', 'asesor'),
  ('g.medico@mibluemedical.com', 'G Médico', 'asesor');
insert into public.crm_motivos (nombre) values ('G Efectos secundarios'), ('G Precio');

\set admin '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}'
\set asesor '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}'
\set medico '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated"}'
\set servidor '{"role":"service_role"}'

-- ------------------------------------------------------------ administrador: canal, destinos, reglas
select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select id as bluemeds from public.crm_productos where clave = 'bluemeds' \gset
select public.crm_guardar_campana(jsonb_build_object('nombre', 'G Bluemeds agente', 'tipo', 'retencion', 'estado', 'activa',
  'producto_id', :'bluemeds', 'equipo', (select jsonb_agg(id) from public.crm_usuarios where email = 'g.ase@mibluemedical.com'))) as camp \gset
select public.crm_guardar_campana(jsonb_build_object('nombre', 'G Médicos', 'tipo', 'otra', 'estado', 'activa',
  'producto_id', :'bluemeds', 'equipo', (select jsonb_agg(id) from public.crm_usuarios where email = 'g.medico@mibluemedical.com'))) as camp_med \gset
-- Canal disponible a toda hora para que la prueba no dependa del reloj.
select public.crm_guardar_canal(jsonb_build_object('nombre', 'G Agente de voz', 'tipo', 'voz_agente',
  'hora_inicio', '00:00', 'hora_fin', '23:59:59', 'domingos', true)) as canal \gset
select public.crm_generar_llave_canal(:'canal') as llave \gset
select usuario_id as u_canal from public.crm_canales where id = :'canal' \gset
select public.crm_guardar_destino(jsonb_build_object('nombre', 'G Médico de guardia', 'tipo', 'campana', 'campana_id', :'camp_med')) as d_medico \gset
select public.crm_guardar_destino(jsonb_build_object('nombre', 'G WhatsApp back office', 'tipo', 'whatsapp', 'valor', '50255550000')) as d_wa \gset
select public.crm_motivo_escalamiento((select id from public.crm_motivos where nombre = 'G Efectos secundarios'), true, :'d_medico');
select public.crm_guardar_fuente(jsonb_build_object('nombre', 'G Fabric', 'producto_id', :'bluemeds')) as fuente \gset
select public.crm_generar_llave_fuente(:'fuente') as llave_f \gset
select public.crm_guardar_regla(jsonb_build_object('nombre', 'G al agente', 'senal_tipo', 'g_cancelacion', 'campana_id', :'camp',
  'asignacion', 'canal', 'canal_id', :'canal', 'dias_reapertura', 0)) as regla \gset
select public.crm_guardar_regla(jsonb_build_object('nombre', 'G ya pagó', 'senal_tipo', 'g_cobro', 'campana_id', :'camp', 'accion', 'cerrar')) as regla_c \gset

select pg_temp.exigir((select es_sistema and rol = 'asesor' and email like 'canal-%@canal.crm' and auth_user_id is null
  from public.crm_usuarios where id = :'u_canal'), 'el canal es un usuario de sistema sin cuenta de acceso');
select pg_temp.exigir(pg_temp.codigo(format('update public.crm_usuarios set rol = ''admin'' where id = %L', :'u_canal')) <> 'sin_error'
  and (select rol = 'asesor' from public.crm_usuarios where id = :'u_canal'), 'nadie puede volver administrador a un canal');
select pg_temp.exigir(pg_temp.codigo($$insert into public.crm_usuarios (email, nombre, rol, es_sistema) values ('canal-x@canal.crm', 'X', 'asesor', true)$$) = '42501',
  'un usuario de sistema no se crea desde la pantalla de usuarios');
select pg_temp.exigir(pg_temp.codigo(format('select public.crm_agente_siguiente(%L, null)', :'llave')) = '42501',
  'un usuario con sesión no puede usar la API de agentes');
reset role;
select pg_temp.exigir(pg_temp.codigo($$insert into auth.users (email, email_confirmed_at) values ('canal-x@canal.crm', now())$$) <> 'sin_error',
  'el correo de un canal no puede tener cuenta de acceso');

-- ------------------------------------------------------------ señales → casos del agente
select set_config('request.jwt.claims', :'servidor', false) \gset x_
set role service_role;
select public.crm_recibir_senales(:'llave_f', '[
  {"tipo":"g_cancelacion","nombre":"Gala Uno","telefono":"55551001","id_externo":"G-1","segmento":"Canceló por precio"},
  {"tipo":"g_cancelacion","nombre":"Gael Dos","telefono":"55551002","id_externo":"G-2"},
  {"tipo":"g_cancelacion","nombre":"Gema Tres","telefono":"55551003","id_externo":"G-3"},
  {"tipo":"g_cancelacion","nombre":"Gil Cuatro","telefono":"55551004","id_externo":"G-4"}]'::jsonb) -> 'resumen' as r1 \gset
reset role;
-- Llegaron en el mismo instante: se les da un orden fijo para que la prueba sea repetible.
update public.crm_campana_contactos cc set creado_en = now() - make_interval(mins => 10 - right(k.telefono, 1)::int)
from public.crm_contactos k where k.id = cc.contacto_id and cc.campana_id = :'camp';
select pg_temp.exigir(:'r1'::jsonb = '{"caso_creado":4}'::jsonb
  and (select count(*) = 4 from public.crm_campana_contactos where campana_id = :'camp' and asesor_id = :'u_canal'),
  'la regla asigna los casos al canal');

select set_config('request.jwt.claims', :'asesor', false) \gset x_
set role authenticated;
select pg_temp.exigir(public.crm_tomar_siguiente(null) is null, 'la cola humana no toma los casos que tiene el agente');
reset role;

-- ------------------------------------------------------------ el agente trabaja
select set_config('request.jwt.claims', :'servidor', false) \gset x_
set role service_role;
select pg_temp.exigir(pg_temp.codigo($$select public.crm_agente_siguiente('crmc_mala', null)$$) = '28000', 'una llave de canal mala se rechaza');
select public.crm_agente_siguiente(:'llave', null) -> 'caso' as c1 \gset
select pg_temp.exigir(:'c1'::jsonb -> 'persona' ->> 'telefono' = '55551001' and :'c1'::jsonb -> 'motivo_contacto' ->> 'segmento' = 'Canceló por precio'
  and jsonb_array_length(:'c1'::jsonb -> 'resultados') > 0, 'el agente recibe el caso con teléfono, motivo del contacto y resultados posibles');
select public.crm_agente_siguiente(:'llave', null) -> 'caso' as c2 \gset
select pg_temp.exigir(:'c2'::jsonb ->> 'caso_id' <> :'c1'::jsonb ->> 'caso_id', 'dos pedidos seguidos no entregan el mismo caso');

-- 1) No contestó: queda para otro intento, sigue con el agente.
select public.crm_agente_resultado(:'llave', (:'c1'::jsonb ->> 'caso_id')::uuid,
  '{"categoria":"sin_contacto","comentario":"No contestó, buzón de voz","detalle":{"duracion_seg":12,"tarjeta":"4111111111111111"}}'::jsonb) as g1 \gset
reset role;
select pg_temp.exigir((select g.asesor_id = :'u_canal' and g.canal_id = :'canal' and g.detalle = '{"duracion_seg":12}'::jsonb and g.intento_numero = 1
  from public.crm_gestiones g where g.id = (:'g1'::jsonb ->> 'gestion_id')::uuid),
  'la gestión queda a nombre del canal, con el detalle de la llamada y sin datos de tarjeta');
select pg_temp.exigir((select cc.estado = 'en_gestion' and cc.intentos = 1 and cc.asesor_id = :'u_canal' and cc.tomado_por is null and cc.proximo_contacto_en > now()
  from public.crm_campana_contactos cc where cc.id = (:'c1'::jsonb ->> 'caso_id')::uuid),
  'el caso suma el intento, se libera y queda programado para después');

-- 2) El agente no puede resolver: escala a la cola humana.
set role service_role;
select public.crm_agente_resultado(:'llave', (:'c2'::jsonb ->> 'caso_id')::uuid,
  jsonb_build_object('categoria', 'contactado', 'comentario', 'Pide hablar con una persona', 'proxima_fecha', now() + interval '1 day',
    'escalar', true, 'escalar_motivo', 'Pide hablar con una persona')) as g2 \gset
select pg_temp.exigir((:'g2'::jsonb ->> 'escalado')::boolean, 'el agente escala cuando no puede resolver');
select pg_temp.exigir(pg_temp.codigo(format('select public.crm_agente_resultado(%L, %L, %L::jsonb)', :'llave', :'c2'::jsonb ->> 'caso_id',
  '{"categoria":"contactado","comentario":"otra vez"}')) = '42501', 'el agente ya no puede registrar en un caso que escaló');
reset role;
select pg_temp.exigir((select cc.asesor_id is null and cc.prioridad = 1 and cc.escalado_motivo = 'Pide hablar con una persona'
  from public.crm_campana_contactos cc where cc.id = (:'c2'::jsonb ->> 'caso_id')::uuid), 'el caso escalado vuelve a la cola humana, de primero');
select set_config('request.jwt.claims', :'asesor', false) \gset x_
set role authenticated;
select public.crm_tomar_siguiente(null) as tomado \gset
select pg_temp.exigir(:'tomado' = :'c2'::jsonb ->> 'caso_id', 'el asesor toma de la cola el caso escalado');
select pg_temp.exigir((select count(*) = 1 from public.crm_escalamientos where estado = 'pendiente'), 'el asesor ve el escalamiento de su caso');
insert into public.crm_gestiones (campana_contacto_id, campana_id, contacto_id, asesor_id, resultado_id, categoria, comentario, intento_numero, canal_id, detalle, proxima_fecha)
select :'tomado', :'camp', cc.contacto_id, :'u_canal', r.id, 'x', 'Atendido por una persona', 0, :'canal', '{"falso":true}'::jsonb, now() + interval '1 day'
from public.crm_campana_contactos cc, public.crm_resultados r where cc.id = :'tomado' and r.categoria = 'contactado' limit 1;
reset role;
select pg_temp.exigir((select g.canal_id is null and g.detalle is null and g.asesor_id <> :'u_canal'
  from public.crm_gestiones g where g.campana_contacto_id = :'tomado' order by g.fecha_hora desc limit 1),
  'una persona no puede hacerse pasar por un canal al registrar');
select pg_temp.exigir((select estado = 'atendido' and atendido_por is not null from public.crm_escalamientos where caso_id = :'tomado'),
  'cuando una persona atiende el caso, el escalamiento queda atendido');

-- 3) Motivo que escala siempre: efectos secundarios → equipo médico.
select r.nombre as res_cancelado from public.crm_resultados r where r.categoria = 'cancelado' and r.activo order by orden limit 1 \gset
select set_config('request.jwt.claims', :'servidor', false) \gset x_
set role service_role;
select public.crm_agente_siguiente(:'llave', null) -> 'caso' as c3 \gset
select public.crm_agente_resultado(:'llave', (:'c3'::jsonb ->> 'caso_id')::uuid,
  jsonb_build_object('resultado', :'res_cancelado',
    'comentario', 'Dejó el tratamiento por náuseas', 'motivo', 'g efectos secundarios')) as g3 \gset
reset role;
select pg_temp.exigir((:'g3'::jsonb ->> 'escalado')::boolean
  and (select count(*) = 1 from public.crm_campana_contactos cc where cc.campana_id = :'camp_med' and cc.origen = 'escalamiento' and cc.prioridad = 1 and cc.asesor_id is null),
  'un motivo que «escala siempre» crea el caso en la cola del equipo médico aunque el agente no lo pida');
select set_config('request.jwt.claims', :'medico', false) \gset x_
set role authenticated;
select pg_temp.exigir(public.crm_tomar_siguiente(null) is not null, 'el equipo médico toma el caso escalado de su cola');
reset role;

-- 4) Escalamiento de una persona a un destino externo, y permisos.
select set_config('request.jwt.claims', :'asesor', false) \gset x_
set role authenticated;
select public.crm_escalar(:'tomado', :'d_wa', 'Trámite con la aseguradora') as esc \gset
select pg_temp.exigir(pg_temp.codigo(format('select public.crm_escalar(%L, %L, %L)', :'c1'::jsonb ->> 'caso_id', :'d_wa', 'no es mío')) = '42501',
  'un asesor no puede escalar un caso que no es suyo');
select public.crm_atender_escalamiento(:'esc', 'Enviado por WhatsApp');
reset role;
select pg_temp.exigir((select estado = 'atendido' and nota_atencion = 'Enviado por WhatsApp' from public.crm_escalamientos where id = :'esc'),
  'un escalamiento a WhatsApp queda en la bandeja y se marca atendido');

-- 5) Señal de cierre: «ya pagó» cierra el caso abierto.
select set_config('request.jwt.claims', :'servidor', false) \gset x_
set role service_role;
select public.crm_recibir_senales(:'llave_f', '[{"tipo":"g_cobro","id_externo":"G-1","datos":{"monto":"645.00"}},{"tipo":"g_cobro","id_externo":"G-999"}]'::jsonb) -> 'resumen' as r5 \gset
select pg_temp.exigir(:'r5'::jsonb = '{"caso_cerrado":1,"descartada":1}'::jsonb, 'la señal de cobro cierra el caso abierto; si no hay caso, se descarta');
select public.crm_agente_siguiente(:'llave', null) -> 'caso' ->> 'caso_id' as c4 \gset
reset role;
select pg_temp.exigir(:'c4' = (select cc.id::text from public.crm_campana_contactos cc
  join public.crm_contactos k on k.id = cc.contacto_id where k.nombre = 'Gil Cuatro' and cc.campana_id = :'camp'),
  'el agente ya no recibe el caso cerrado: sigue con el siguiente');
select pg_temp.exigir((select cc.estado = 'recuperado' and cc.monto_recuperado = 645 from public.crm_campana_contactos cc where cc.id = (:'c1'::jsonb ->> 'caso_id')::uuid),
  'el caso cerrado por señal queda como recuperado con su monto');

-- 6) Horario y canal desactivado.
select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select public.crm_guardar_canal(jsonb_build_object('id', :'canal', 'nombre', 'G Agente de voz',
  'hora_inicio', to_char((now() at time zone 'America/Guatemala') + interval '2 hours', 'HH24:MI'),
  'hora_fin', '23:59:59')) as x \gset
reset role;
set role service_role;
select pg_temp.exigir(
  -- Cerca de medianoche «dentro de 2 horas» ya es mañana y el horario queda inválido: la prueba no aplica.
  extract(hour from now() at time zone 'America/Guatemala') >= 21
  or public.crm_agente_siguiente(:'llave', null) ->> 'motivo' = 'fuera_de_horario', 'fuera de su horario el canal no recibe casos');
reset role;
select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select public.crm_guardar_canal(jsonb_build_object('id', :'canal', 'nombre', 'G Agente de voz', 'activo', false)) as x \gset
reset role;
set role service_role;
select pg_temp.exigir(pg_temp.codigo(format('select public.crm_agente_siguiente(%L, null)', :'llave')) = '28000', 'un canal desactivado no puede pedir casos');
reset role;
\echo TODO BIEN
