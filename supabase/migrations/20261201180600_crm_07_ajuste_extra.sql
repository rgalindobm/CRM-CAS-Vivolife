-- CRM CAS · 07 · El filtro de campos extra era demasiado amplio:
-- descartaba columnas como "compañía" o "estado_tarjeta" por contener "pan" o "tarjeta".
-- Ahora solo descarta nombres que son claramente datos de tarjeta.
create or replace function crm_privado.limpiar_extra(p jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  from jsonb_each(coalesce(p, '{}'::jsonb)) e
  where jsonb_typeof(e.value) in ('string', 'number', 'boolean')
    and not crm_privado.parece_tarjeta(e.value #>> '{}')
    and e.key !~* '^(numero_?(de_?)?(la_?)?tarjeta|no_?tarjeta|tarjeta_?numero|card_?number|pan|cvv|cvc|codigo_?de_?seguridad)$'
$$;
