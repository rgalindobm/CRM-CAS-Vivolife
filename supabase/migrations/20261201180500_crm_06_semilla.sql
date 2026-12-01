-- CRM CAS · 06 · Datos iniciales: administrador, resultados, motivos, 3 campañas y 450 cupones

insert into public.crm_usuarios (email, nombre, rol)
values ('rgalindo@mibluemedical.com', 'R. Galindo', 'admin')
on conflict (email) do nothing;

insert into public.crm_resultados (nombre, categoria, requiere_motivo, orden) values
  ('No contesta', 'sin_contacto', false, 10),
  ('Buzón de voz', 'sin_contacto', false, 20),
  ('Número errado', 'sin_contacto', false, 30),
  ('Contactado', 'contactado', false, 40),
  ('Seguimiento agendado', 'seguimiento', false, 50),
  ('Compromiso de pago o renovación', 'compromiso', false, 60),
  ('Pagó o renovó', 'exito', false, 70),
  ('Actualizó método de pago', 'actualizo_pago', false, 80),
  ('No interesado', 'no_interesado', true, 90),
  ('Cancelado', 'cancelado', false, 100),
  ('No contactar', 'no_contactar', false, 110)
on conflict (nombre) do nothing;

insert into public.crm_motivos (nombre, orden) values
  ('Precio', 10),
  ('Ya tiene seguro médico', 20),
  ('No usa el servicio', 30),
  ('Problema con la tarjeta', 40),
  ('Mala experiencia', 50),
  ('Otro', 60)
on conflict (nombre) do nothing;

insert into public.crm_campanas (
  nombre, tipo, descripcion, fecha_inicio, max_intentos, dias_entre_intentos, guion, estado,
  comparte_base, campos_extra, usa_cupones, usa_refuerzo_whatsapp, creado_por)
select v.nombre, v.tipo, v.descripcion, (now() at time zone 'America/Guatemala')::date, 5, 1, v.guion,
  'activa', v.comparte_base, v.campos_extra::jsonb, v.usa_cupones, v.usa_refuerzo,
  (select id from public.crm_usuarios where email = 'rgalindo@mibluemedical.com')
from (values
  ('Renovación de suscripciones anuales', 'renovacion',
   'Usuarios al día cuya suscripción vence en el mes y usuarios con suscripción vencida. Reporte diario de avance y recuperación.',
   E'1. Saludo: "Buenos días, le saluda [nombre] de Blue Medical / Vivolife."\n2. Confirme que habla con el titular.\n3. Motivo: su suscripción anual vence este mes (o ya venció) y queremos ayudarle a renovarla.\n4. Beneficio vigente: al renovar recibe un cupón para una consulta de medicina interna.\n5. Si acepta: confirme el método de pago y registre el compromiso o la renovación. Asigne el cupón desde la ficha.\n6. Si no acepta: registre el motivo.\n7. Cierre: agradezca y confirme la próxima acción.\n\nNunca pida ni anote el número de tarjeta en el CRM.',
   'Marcela Alvarado Prado y Elías Vega (equipo de Vivolife)',
   '[{"clave":"segmento","etiqueta":"Segmento (por vencer / vencida)","tipo":"texto"}]',
   true, false),
  ('Recuperación de mora', 'mora',
   'Continuidad de la campaña activa. Base diaria de clientes con pagos pendientes, compartida con Vivolife. Vivolife envía un WhatsApp de refuerzo.',
   E'1. Saludo: "Buenos días, le saluda [nombre] de Blue Medical / Vivolife."\n2. Confirme que habla con el titular.\n3. Motivo: tiene un pago pendiente de su suscripción por Q[monto].\n4. Pregunte si recibió el mensaje de WhatsApp de Vivolife.\n5. Ofrezca las formas de pago y acuerde fecha y monto. Registre el compromiso.\n6. Si ya pagó: regístrelo como "Pagó o renovó" con el monto.\n7. Cierre: confirme fecha del compromiso y agradezca.\n\nNunca pida ni anote el número de tarjeta en el CRM.',
   'Vivolife (base diaria de mora)',
   '[{"clave":"dias_mora","etiqueta":"Días de mora","tipo":"numero"}]',
   false, true),
  ('Error en el cobro con tarjeta', 'metodo_pago',
   'Usuarios con tarjeta vencida y usuarios con suscripción sin tarjeta registrada. Meta: que actualicen su método de pago y se recuperen los cobros.',
   E'1. Saludo: "Buenos días, le saluda [nombre] de Blue Medical / Vivolife."\n2. Confirme que habla con el titular.\n3. Motivo: no pudimos realizar el cobro de su suscripción porque la tarjeta está vencida o no hay una tarjeta registrada.\n4. Guíe al cliente para actualizar su método de pago por el canal oficial.\n5. Cuando lo actualice: registre "Actualizó método de pago" y, si el cobro se recupera, el monto.\n6. Si necesita tiempo: agende seguimiento.\n7. Cierre: agradezca.\n\nNunca pida ni anote el número de tarjeta en el CRM.',
   'Vivolife (flujo de cobros)',
   '[{"clave":"motivo_rechazo","etiqueta":"Motivo del rechazo del cobro","tipo":"texto"}]',
   false, false)
) as v (nombre, tipo, descripcion, guion, comparte_base, campos_extra, usa_cupones, usa_refuerzo)
on conflict (nombre) do nothing;

-- Todas las campañas iniciales usan todos los resultados.
insert into public.crm_campana_resultados (campana_id, resultado_id)
select c.id, r.id from public.crm_campanas c cross join public.crm_resultados r
on conflict do nothing;

-- 450 cupones de la campaña 1: Vivolifemedicina2026interna1 … Vivolifemedicina2026interna450
insert into public.crm_cupones (campana_id, codigo, numero)
select c.id, 'Vivolifemedicina2026interna' || n, n
from public.crm_campanas c cross join generate_series(1, 450) n
where c.nombre = 'Renovación de suscripciones anuales'
on conflict do nothing;
