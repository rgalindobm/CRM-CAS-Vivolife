-- Prueba de señales y reglas (migración crm_17) en una base Postgres LOCAL. No toca Supabase.
--
-- Preparación (una vez), en una base vacía:
--   create role anon nologin; create role authenticated nologin;
--   create role service_role nologin bypassrls; create role supabase_auth_admin nologin;
--   create schema extensions; create schema auth;
--   create table auth.users (id uuid primary key default gen_random_uuid(), email text,
--     encrypted_password text, email_confirmed_at timestamptz, raw_user_meta_data jsonb,
--     raw_app_meta_data jsonb, created_at timestamptz default now(), confirmed_at timestamptz, banned_until timestamptz);
--   create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid);
--   create function auth.uid() returns uuid language sql stable as
--     $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
--   create function auth.jwt() returns jsonb language sql stable as
--     $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
--   grant usage on schema public, extensions, auth to anon, authenticated, service_role;
--   -- Igual que Supabase: toda función nueva de «public» nace ejecutable por los tres roles.
--   alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
-- Luego aplicar supabase/migrations/*.sql en orden y correr:  psql -v ON_ERROR_STOP=1 -f scripts/prueba-senales-local.sql
-- Si todo pasa termina con «TODO BIEN». Cualquier fallo detiene el script con el nombre de la regla.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on

create or replace function pg_temp.exigir(p_ok boolean, p_regla text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'FALLÓ: %', p_regla; end if;
  raise notice 'ok · %', p_regla;
end $$;

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000a1', 't.admin@mibluemedical.com', now()),
  ('00000000-0000-0000-0000-0000000000a2', 't.sup@mibluemedical.com', now()),
  ('00000000-0000-0000-0000-0000000000a3', 't.ase1@mibluemedical.com', now()),
  ('00000000-0000-0000-0000-0000000000a4', 't.ase2@mibluemedical.com', now());
insert into public.crm_usuarios (email, nombre, rol) values
  ('t.admin@mibluemedical.com', 'T Admin', 'admin'), ('t.sup@mibluemedical.com', 'T Sup', 'supervisor'),
  ('t.ase1@mibluemedical.com', 'T Ase1', 'asesor'), ('t.ase2@mibluemedical.com', 'T Ase2', 'asesor');

-- ------------------------------------------------------------ administrador: campaña, fuente y reglas
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', false) \gset x_
set role authenticated;
select public.crm_guardar_campana(jsonb_build_object('nombre', 'T Bluemeds rescate', 'tipo', 'retencion', 'estado', 'activa',
  'producto_id', (select id from public.crm_productos where clave = 'bluemeds'),
  'equipo', (select jsonb_agg(id) from public.crm_usuarios where email like 't.%' and rol <> 'admin'))) as camp \gset
select public.crm_guardar_campana(jsonb_build_object('nombre', 'T sin producto', 'tipo', 'otra')) as camp2 \gset
select pg_temp.exigir((select p.clave = 'vivolife' from public.crm_campanas c join public.crm_productos p on p.id = c.producto_id
  where c.id = :'camp2'), 'una campaña sin producto queda en Vivolife (compatibilidad)');
select public.crm_guardar_fuente(jsonb_build_object('nombre', 'T Fabric Bluemeds',
  'producto_id', (select id from public.crm_productos where clave = 'bluemeds'))) as fuente \gset
select public.crm_generar_llave_fuente(:'fuente') as llave \gset
select public.crm_guardar_regla(jsonb_build_object('nombre', 'Cancelación reciente', 'senal_tipo', 'cancelacion_reciente',
  'campana_id', :'camp', 'prioridad', 50, 'dias_reapertura', 30)) as regla \gset
select public.crm_guardar_regla(jsonb_build_object('nombre', 'Lípidos mes 6', 'senal_tipo', 'riesgo_mes',
  'segmento', 'Mes 6 lípidos', 'campana_id', :'camp', 'prioridad', 10, 'asignacion', 'reparto')) as regla2 \gset
do $$ begin
  perform public.crm_recibir_senales('x', '[]');
  raise exception 'FALLÓ: un usuario con sesión pudo enviar señales';
exception when insufficient_privilege then raise notice 'ok · un usuario con sesión no puede enviar señales';
end $$;
reset role;
select pg_temp.exigir(not exists (select 1 from public.crm_auditoria where detalle::text like '%' || :'llave' || '%'),
  'la llave no queda en el historial');
select pg_temp.exigir(not exists (select 1 from crm_privado.fuente_llaves where llave_hash = :'llave'),
  'la llave se guarda solo como huella');

-- ------------------------------------------------------------ servidor: recibir señales
select set_config('request.jwt.claims', '{"role":"service_role"}', false) \gset x_
set role service_role;
do $$ begin
  perform public.crm_recibir_senales('crm_mala', '[]');
  raise exception 'FALLÓ: se aceptó una llave mala';
exception when sqlstate '28000' then raise notice 'ok · una llave mala se rechaza';
end $$;

\set lote '[{"tipo":"cancelacion_reciente","nombre":"Ana Uno","telefono":"+502 5555-0001","dpi_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","id_externo":"B-1","segmento":"Canceló hace 2 meses","datos":{"medicamento":"Atorvastatina","dpi":"1234567890101","tarjeta":"4111111111111111"}},{"tipo":"riesgo_mes","nombre":"Beto Dos","telefono":"55550002","segmento":"mes 6 lípidos"},{"tipo":"riesgo_mes","nombre":"Caro Tres","telefono":"55550003","segmento":"Mes 3 hipertensión"},{"tipo":"cancelacion_reciente","nombre":"Sin Tel"},{"tipo":"Tipo Malo","nombre":"X","telefono":"55550009"},{"tipo":"cancelacion_reciente","nombre":"Dpi Crudo","telefono":"55550010","dpi_hash":"1234567890101"},{"tipo":"cancelacion_reciente","nombre":"Ana Uno","telefono":"55550001","dpi_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]'
select public.crm_recibir_senales(:'llave', :'lote'::jsonb) -> 'resumen' as r1 \gset
select pg_temp.exigir(:'r1'::jsonb = '{"caso_creado":2,"sin_regla":1,"error":3,"repetida":1}'::jsonb,
  'primer envío: 2 casos, 1 sin regla, 3 rechazadas (sin teléfono, tipo malo, DPI sin hash), 1 repetida en el mismo envío');
select public.crm_recibir_senales(:'llave', :'lote'::jsonb) -> 'resumen' as r2 \gset
select pg_temp.exigir(:'r2'::jsonb = '{"repetida":4,"error":3}'::jsonb, 'reenviar la misma lista no crea nada');
reset role;

select pg_temp.exigir((select count(*) = 2 from public.crm_campana_contactos where campana_id = :'camp'), 'hay 2 casos, sin duplicados');
select pg_temp.exigir((select cc.asesor_id is null and cc.prioridad = 50 and cc.origen = 'senal' and cc.segmento = 'Canceló hace 2 meses'
  from public.crm_campana_contactos cc join public.crm_contactos k on k.id = cc.contacto_id where k.nombre = 'Ana Uno'),
  'regla «cola»: el caso queda sin asignar, con prioridad, origen y segmento');
select pg_temp.exigir((select cc.asesor_id is not null and cc.prioridad = 10
  from public.crm_campana_contactos cc join public.crm_contactos k on k.id = cc.contacto_id where k.nombre = 'Beto Dos'),
  'regla por segmento (sin importar mayúsculas) con «reparto»: el caso queda asignado a un asesor');
select pg_temp.exigir((select k.telefono = '55550001' and k.dpi_hash is not null from public.crm_contactos k where k.nombre = 'Ana Uno'),
  'el teléfono se normaliza y se guarda el hash del DPI');
select pg_temp.exigir(not exists (select 1 from public.crm_senales s where s.datos ?| array['dpi', 'tarjeta'])
  and not exists (select 1 from public.crm_campana_contactos cc where cc.datos_extra ?| array['dpi', 'tarjeta']),
  'ni el DPI ni la tarjeta que venían en «datos» se guardan');
select pg_temp.exigir((select count(*) = 2 from public.crm_cuentas), 'cada persona tiene su cuenta en el producto');

-- ------------------------------------------------------------ asesor y supervisor
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', false) \gset x_
set role authenticated;
select public.crm_tomar_siguiente(null) as tomado \gset
select pg_temp.exigir((select nombre = 'Ana Uno' from public.crm_v_casos where id = :'tomado'), 'el asesor toma de la cola el caso creado por la señal');
select pg_temp.exigir((select count(*) = 0 from public.crm_senales) and (select count(*) = 0 from public.crm_fuentes)
  and (select count(*) = 0 from public.crm_reglas), 'el asesor no ve señales, fuentes ni reglas');
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', false) \gset x_
set role authenticated;
select pg_temp.exigir((select count(*) = 2 from public.crm_senales) and (select count(*) = 0 from public.crm_fuentes)
  and (select count(*) = 2 from public.crm_reglas), 'el supervisor ve las señales y reglas de su campaña, no las «sin regla» ni las fuentes');
do $$ begin
  perform public.crm_guardar_regla('{}');
  raise exception 'FALLÓ: un supervisor pudo crear reglas';
exception when insufficient_privilege then raise notice 'ok · el supervisor no crea reglas';
end $$;
reset role;

-- ------------------------------------------------------------ no contactar, caso abierto y reapertura
select set_config('crm.interno', 'on', false) \gset x_
update public.crm_contactos set no_contactar = true where nombre = 'Beto Dos';
select set_config('crm.interno', 'off', false) \gset x_
select set_config('request.jwt.claims', '{"role":"service_role"}', false) \gset x_
set role service_role;
select public.crm_recibir_senales(:'llave', '[{"tipo":"riesgo_mes","nombre":"Beto Dos","telefono":"55550002","segmento":"mes 6 lípidos","llave":"k2"},{"tipo":"cancelacion_reciente","nombre":"Ana Uno","telefono":"55550001","dpi_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","llave":"k3"}]'::jsonb) -> 'resumen' as r3 \gset
select pg_temp.exigir(:'r3'::jsonb = '{"no_contactar":1,"caso_actualizado":1}'::jsonb,
  '«No contactar» no entra; una señal nueva sobre un caso abierto solo lo actualiza');
reset role;
update public.crm_campana_contactos set estado = 'cancelado', ultima_gestion_en = now() - interval '10 days', intentos = 3
where senal_tipo = 'cancelacion_reciente';
set role service_role;
select public.crm_recibir_senales(:'llave', '[{"tipo":"cancelacion_reciente","nombre":"Ana Uno","telefono":"55550001","llave":"k4"}]'::jsonb) -> 'resumen' as r4 \gset
select pg_temp.exigir(:'r4'::jsonb = '{"descartada":1}'::jsonb, 'un caso cerrado hace menos días que los de la regla no se reabre');
reset role;
update public.crm_campana_contactos set ultima_gestion_en = now() - interval '40 days' where senal_tipo = 'cancelacion_reciente';
set role service_role;
select public.crm_recibir_senales(:'llave', '[{"tipo":"cancelacion_reciente","nombre":"Ana Uno","telefono":"55550001","llave":"k5"}]'::jsonb) -> 'resumen' as r5 \gset
select pg_temp.exigir(:'r5'::jsonb = '{"caso_reabierto":1}'::jsonb, 'pasados los días de la regla, el caso cerrado vuelve a la cola');
reset role;
select pg_temp.exigir((select estado = 'nuevo' and intentos = 0 from public.crm_campana_contactos where senal_tipo = 'cancelacion_reciente'),
  'el caso reabierto vuelve como nuevo, con los intentos en cero');

-- ------------------------------------------------------------ reprocesar y fuente desactivada
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', false) \gset x_
set role authenticated;
select public.crm_guardar_regla(jsonb_build_object('nombre', 'Riesgo general', 'senal_tipo', 'riesgo_mes', 'campana_id', :'camp')) as regla3 \gset
select public.crm_reprocesar_senales(null, null) -> 'resumen' as r6 \gset
select pg_temp.exigir(:'r6'::jsonb = '{"caso_creado":1}'::jsonb, 'al crear la regla, la señal «sin regla» se reprocesa y crea su caso');
select public.crm_guardar_fuente(jsonb_build_object('id', :'fuente', 'nombre', 'T Fabric Bluemeds', 'activa', false)) as f2 \gset
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false) \gset x_
set role service_role;
do $$ declare v text;
begin
  select 'crm_' || repeat('0', 64) into v;
  perform public.crm_recibir_senales(v, '[]');
  raise exception 'FALLÓ';
exception when sqlstate '28000' then null;
end $$;
\set ON_ERROR_STOP 0
\set VERBOSITY terse
select public.crm_recibir_senales(:'llave', '[]'::jsonb) as no_debe_pasar \gset
\set ON_ERROR_STOP 1
select pg_temp.exigir(:{?no_debe_pasar} is not true, 'una fuente desactivada no puede enviar señales');
reset role;
\echo TODO BIEN
