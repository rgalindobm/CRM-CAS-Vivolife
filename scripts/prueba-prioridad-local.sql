-- Prueba de la prioridad entre loops y dentro del loop (migración crm_25), base Postgres LOCAL.
-- Misma preparación que scripts/prueba-senales-local.sql.   psql -v ON_ERROR_STOP=1 -f scripts/prueba-prioridad-local.sql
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
-- Nombre de la persona del siguiente caso que entrega la cola.
create or replace function pg_temp.siguiente() returns text language plpgsql as $$
declare v_id uuid := public.crm_tomar_siguiente(null);
begin
  return coalesce((select k.nombre from public.crm_campana_contactos cc join public.crm_contactos k on k.id = cc.contacto_id
                   where cc.id = v_id), 'nadie');
end $$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000e1', 'p.admin@mibluemedical.com', now()),
  ('00000000-0000-0000-0000-0000000000e2', 'p.eje@mibluemedical.com', now());
insert into public.crm_usuarios (email, nombre, rol) values
  ('p.admin@mibluemedical.com', 'P Admin', 'admin'), ('p.eje@mibluemedical.com', 'P Ejecutivo', 'asesor');
select id as vivolife from public.crm_productos where clave = 'vivolife' \gset
\set admin '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}'
\set eje '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated"}'

select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select public.crm_guardar_campana(jsonb_build_object('nombre', 'P Cobranza', 'tipo', 'mora', 'estado', 'activa', 'producto_id', :'vivolife',
  'equipo', (select jsonb_agg(id) from public.crm_usuarios where email = 'p.eje@mibluemedical.com'))) as camp1 \gset
select public.crm_guardar_campana(jsonb_build_object('nombre', 'P Preventivos', 'tipo', 'mora', 'estado', 'activa', 'producto_id', :'vivolife',
  'equipo', (select jsonb_agg(id) from public.crm_usuarios where email = 'p.eje@mibluemedical.com'))) as camp2 \gset
select public.crm_base_carga_iniciar(:'vivolife', 'base.xlsx', true) as c1 \gset
select public.crm_base_carga_lote(:'c1', '[
  {"id_externo":"P-A","nombre":"Ana A","telefono":"55557001","datos":{"dias_mora":70,"valor":100,"vence_pronto":"SI","tipo_tarjeta":"Crédito"}},
  {"id_externo":"P-B","nombre":"Beto B","telefono":"55557002","datos":{"dias_mora":65,"valor":500,"vence_pronto":"NO","tipo_tarjeta":"Débito"}},
  {"id_externo":"P-C","nombre":"Caro C","telefono":"55557003","datos":{"dias_mora":0,"valor":900,"vence_pronto":"SI","tipo_tarjeta":"Débito"}},
  {"id_externo":"P-D","nombre":"Dani D","telefono":"55557004","datos":{"dias_mora":0,"valor":200,"vence_pronto":"SI","tipo_tarjeta":"CRÉDITO"}},
  {"id_externo":"P-E","nombre":"Edu E","telefono":"55557005","datos":{"dias_mora":35,"valor":300,"vence_pronto":"NO","tipo_tarjeta":"Débito"}},
  {"id_externo":"P-F","nombre":"Fer F","telefono":"55557006","datos":{"dias_mora":0,"valor":800,"vence_pronto":"SI","tipo_tarjeta":"crédito"}}]'::jsonb) as l1 \gset
select public.crm_base_carga_finalizar(:'c1') as f1 \gset

-- Tres loops con nota de prioridad 1, 2 y 3. El tercero cae en otra campaña.
select public.crm_guardar_regla(jsonb_build_object('nombre', 'P Mora 60', 'senal_tipo', 'p_mora_60', 'campana_id', :'camp1', 'prioridad', 1)) as mora60 \gset
select public.crm_guardar_regla(jsonb_build_object('nombre', 'P Tarjeta por vencer', 'senal_tipo', 'p_tarjeta', 'campana_id', :'camp1', 'prioridad', 2)) as tarjeta \gset
select public.crm_guardar_regla(jsonb_build_object('nombre', 'P Mora 30', 'senal_tipo', 'p_mora_30', 'campana_id', :'camp2', 'prioridad', 3)) as mora30 \gset
select public.crm_guardar_filtro_loop(:'mora60', '[{"campo":"dias_mora","op":"mayor_igual","valor":"60"}]'::jsonb, 'valor');
select public.crm_guardar_filtro_loop(:'tarjeta', '[{"campo":"vence_pronto","op":"igual","valor":"SI"}]'::jsonb, 'valor');
select public.crm_guardar_filtro_loop(:'mora30', '[{"campo":"dias_mora","op":"mayor_igual","valor":"30"}]'::jsonb, 'valor');
-- Dentro del loop de tarjeta: crédito antes que débito. Los otros dos, por monto (por omisión).
select public.crm_guardar_orden_loop(:'tarjeta', 'valores', 'tipo_tarjeta', array['Crédito', 'Débito'], 'celeste');
select pg_temp.exigir(pg_temp.codigo(format('select public.crm_guardar_orden_loop(%L, %L, null, null, null)', :'mora60', 'valores')) <> 'sin_error',
  'ordenar por valores exige el campo y la lista');
select public.crm_loops_recalcular(null, :'vivolife') as r1 \gset
reset role;

select pg_temp.exigir((select count(*) = 6 from public.crm_campana_contactos where estado = 'nuevo')
  and (select count(*) = 1 from public.crm_campana_contactos cc join public.crm_contactos k on k.id = cc.contacto_id where k.nombre = 'Ana A'),
  'quien cumple tres loops tiene un solo caso: se le llama una vez');
select pg_temp.exigir((select cc.regla_id = :'mora60' and cc.prioridad = 1
     and (select count(*) = 3 from public.crm_caso_loops l where l.caso_id = cc.id and l.vigente)
   from public.crm_campana_contactos cc join public.crm_contactos k on k.id = cc.contacto_id where k.nombre = 'Ana A'),
  'el caso queda bajo el loop de mayor prioridad y recuerda los tres loops');

select set_config('request.jwt.claims', :'eje', false) \gset x_
set role authenticated;
select pg_temp.exigir((select jsonb_agg(jsonb_build_array(nombre, prioridad, disponibles) order by prioridad)
     = '[["P Cobranza",1,5],["P Preventivos",3,1]]'::jsonb from public.crm_mi_bandeja_loops()),
  'el ejecutivo ve su bandeja agrupada por loop (campaña), en orden de prioridad');
select pg_temp.exigir((select count(*) = 0 from public.crm_v_casos), 'el ejecutivo no ve casos de la cola que aún no ha tomado');
select pg_temp.siguiente() as s1 \gset
select pg_temp.siguiente() as s2 \gset
select pg_temp.siguiente() as s3 \gset
select pg_temp.siguiente() as s4 \gset
select pg_temp.siguiente() as s5 \gset
select pg_temp.siguiente() as s6 \gset
select pg_temp.exigir((select jsonb_array_length(loops) = 3 and loops -> 0 ->> 'nombre' = 'P Mora 60' and loops -> 1 ->> 'color' = 'celeste'
   from public.crm_v_casos where nombre = 'Ana A'), 'la ficha del caso trae sus loops con color');
select pg_temp.exigir(:'s1' = 'Beto B' and :'s2' = 'Ana A', 'primero se barre el loop de prioridad 1, del mayor al menor monto');
select pg_temp.exigir(:'s3' = 'Fer F' and :'s4' = 'Dani D' and :'s5' = 'Caro C',
  'luego el de prioridad 2: crédito antes que débito y, dentro de cada uno, mayor monto primero');
select pg_temp.exigir(:'s6' = 'Edu E' and pg_temp.siguiente() = 'nadie', 'al final el de prioridad 3, aunque sea de otra campaña');
select pg_temp.exigir((select jsonb_agg(jsonb_build_array(nombre, mios) order by prioridad)
     = '[["P Cobranza",5],["P Preventivos",1]]'::jsonb from public.crm_mi_bandeja_loops()),
  'lo que tomó queda en su bandeja, separado por loop');
select pg_temp.exigir(pg_temp.codigo(format('select public.crm_guardar_orden_loop(%L, %L)', :'mora60', 'monto')) = '42501',
  'un ejecutivo no puede cambiar el orden de un loop');
reset role;

-- Segunda carga: Ana ya pagó la mora, pero su tarjeta sigue por vencer.
select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select public.crm_base_carga_iniciar(:'vivolife', 'base2.xlsx', false) as c2 \gset
select public.crm_base_carga_lote(:'c2', '[
  {"id_externo":"P-A","nombre":"Ana A","telefono":"55557001","datos":{"dias_mora":0}},
  {"id_externo":"P-E","nombre":"Edu E","telefono":"55557005","datos":{"dias_mora":0}}]'::jsonb) as l2 \gset
select public.crm_base_carga_finalizar(:'c2') as f2 \gset
select pg_temp.exigir((select personas = 1 from public.crm_tablero_loops() where regla_id = :'mora60')
  and (select personas = 4 from public.crm_tablero_loops() where regla_id = :'tarjeta'),
  'el tablero cuenta a cada persona en el loop bajo el que se trabaja');
reset role;
select pg_temp.exigir((select cc.estado = 'nuevo' and cc.regla_id = :'tarjeta' and cc.prioridad = 2
     and (select count(*) = 1 from public.crm_caso_loops l where l.caso_id = cc.id and l.vigente)
   from public.crm_campana_contactos cc join public.crm_contactos k on k.id = cc.contacto_id where k.nombre = 'Ana A'),
  'quien sale de su loop principal pero sigue en otro, continúa abierto bajo el siguiente');
select pg_temp.exigir((select cc.estado = 'resuelto' from public.crm_campana_contactos cc join public.crm_contactos k on k.id = cc.contacto_id where k.nombre = 'Edu E'),
  'quien ya no está en ningún loop sale de la cola');

-- Cambiar la nota de un loop reordena sus casos abiertos en el acto.
select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select public.crm_guardar_regla(jsonb_build_object('id', :'mora30', 'nombre', 'P Mora 30', 'senal_tipo', 'p_mora_30', 'campana_id', :'camp2', 'prioridad', 1)) as x \gset
select public.crm_guardar_regla(jsonb_build_object('id', :'mora60', 'nombre', 'P Mora 60', 'senal_tipo', 'p_mora_60', 'campana_id', :'camp1', 'prioridad', 5)) as y \gset
reset role;
select pg_temp.exigir((select cc.regla_id = :'mora30' and cc.prioridad = 1 from public.crm_campana_contactos cc
   join public.crm_contactos k on k.id = cc.contacto_id where k.nombre = 'Beto B'),
  'al cambiar la prioridad de los loops, el caso pasa al loop que ahora manda');

-- La campaña es el loop: lista de prioridad y reordenar por campaña.
select set_config('request.jwt.claims', :'eje', false) \gset x_
set role authenticated;
select pg_temp.exigir(pg_temp.codigo(format('select public.crm_ordenar_loops(array[%L]::uuid[])', :'camp1')) = '42501',
  'un ejecutivo no puede reordenar los loops');
reset role;
select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select pg_temp.exigir((select valor = 2500 and personas = 5 from public.crm_loops_prioridad() where campana_id = :'camp1')
  and (select personas = 0 from public.crm_loops_prioridad() where campana_id = :'camp2'),
  'la lista de prioridad trae las personas y la facturación de cada loop');
select public.crm_ordenar_loops(array[:'camp2', :'camp1']::uuid[]);
reset role;
select pg_temp.exigir((select prioridad = 1 from public.crm_campanas where id = :'camp2')
  and (select prioridad = 2 from public.crm_campanas where id = :'camp1')
  and (select prioridad = 2 from public.crm_reglas where id = :'mora60') and (select prioridad = 1 from public.crm_reglas where id = :'mora30'),
  'al reordenar la lista, los loops toman la nota 1, 2, 3 en ese orden');

-- Base cargada directo al loop (sin filtro): el caso toma la prioridad de su loop y se ordena por monto.
insert into public.crm_contactos (nombre, telefono, fuente) values ('Gil G', '55557101', 'prueba'), ('Hilda H', '55557102', 'prueba');
insert into public.crm_campana_contactos (campana_id, contacto_id, estado, monto_pendiente)
select :'camp2', k.id, 'nuevo', case k.nombre when 'Gil G' then 300 else 700 end from public.crm_contactos k where k.nombre in ('Gil G', 'Hilda H');
insert into public.crm_campana_contactos (campana_id, contacto_id, estado, monto_pendiente)
select :'camp1', k.id, 'nuevo', 50 from public.crm_contactos k where k.nombre = 'Gil G';
select pg_temp.exigir((select bool_and(cc.prioridad = 1 and cc.orden_loop = -cc.monto_pendiente) from public.crm_campana_contactos cc
   join public.crm_contactos k on k.id = cc.contacto_id where cc.campana_id = :'camp2' and k.nombre in ('Gil G', 'Hilda H')),
  'un caso cargado al loop toma su prioridad y se ordena de mayor a menor monto');
select set_config('request.jwt.claims', :'eje', false) \gset x_
set role authenticated;
select pg_temp.siguiente() as t1 \gset
select pg_temp.siguiente() as t2 \gset
select pg_temp.exigir(:'t1' = 'Hilda H' and :'t2' = 'Gil G', 'la cola entrega primero el loop 1 y, dentro, el de mayor monto');
select pg_temp.exigir((select jsonb_array_length(loops) = 2 and loops -> 0 ->> 'nombre' = 'P Preventivos' and loops -> 1 ->> 'nombre' = 'P Cobranza'
   from public.crm_v_casos where nombre = 'Gil G' and campana = 'P Preventivos'),
  'la ficha muestra el loop del caso y los otros loops en que está la persona');
reset role;
select set_config('request.jwt.claims', :'admin', false) \gset x_
set role authenticated;
select public.crm_guardar_prioridad_loop(:'camp2', 7, 'verde');
reset role;
select pg_temp.exigir((select bool_and(cc.prioridad = 7) from public.crm_campana_contactos cc join public.crm_contactos k on k.id = cc.contacto_id
   where cc.campana_id = :'camp2' and k.nombre in ('Gil G', 'Hilda H'))
  and (select color = 'verde' from public.crm_campanas where id = :'camp2'),
  'al cambiar la nota del loop, sus casos abiertos la siguen');
select pg_temp.exigir((select count(*) = 0 from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'v' and c.relname like 'crm\_%'
     and not coalesce(c.reloptions @> array['security_invoker=true'], false)),
  'todas las vistas del CRM respetan RLS de quien consulta (security_invoker)');
\echo TODO BIEN
