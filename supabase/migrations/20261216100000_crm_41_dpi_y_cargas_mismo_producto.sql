-- crm_41: el DPI se puede guardar en el campo «DPI» de un loop, y la carga ya no descarta contactos
-- que están en otro loop del mismo producto.
--
-- 1. DPI. Un DPI (CUI) tiene 13 dígitos y cerca de 1 de cada 10 pasa la prueba de Luhn, así que
--    limpiar_extra lo descartaba como si fuera tarjeta. Ahora, solo en la clave «dpi» o «cui» y solo
--    con exactamente 13 dígitos (se aceptan espacios y guiones), el valor se guarda. Cualquier otro
--    valor con forma de tarjeta se sigue descartando. Las señales (limpiar_datos_senal) siguen sin
--    guardar documentos de identidad.
--
-- 2. Carga. Antes, un supervisor que subía un contacto que ya estaba en un loop que él no administra
--    perdía esa fila («bloqueados»). Ahora solo se bloquean los contactos que están en loops de OTRO
--    producto. Si el contacto está en otro loop del mismo producto, se crea el caso en este loop pero no
--    se modifican los datos generales del contacto (nombre, teléfonos, correo, plan…), para no pisar lo
--    que usa el otro loop. Un administrador sigue sin bloqueos.

create or replace function crm_privado.limpiar_extra(p jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  from jsonb_each(coalesce(p, '{}'::jsonb)) e
  where jsonb_typeof(e.value) in ('string', 'number', 'boolean')
    and (
      not crm_privado.parece_tarjeta(e.value #>> '{}')
      or (e.key ~* '^(dpi|cui)$' and regexp_replace(e.value #>> '{}', '[\s-]', '', 'g') ~ '^\d{13}$')
    )
    and e.key !~* '^(numero_?(de_?)?(la_?)?tarjeta|no_?tarjeta|tarjeta_?numero|card_?number|pan|cvv|cvc|codigo_?de_?seguridad)$'
$$;

do $parche$
declare
  f text := pg_get_functiondef('public.crm_carga_lote(uuid,jsonb)'::regprocedure);
  par text[][] := array[
    array[
      'v_bloq int := 0; v_bloq_ids jsonb := ''[]''::jsonb;',
      'v_bloq int := 0; v_bloq_ids jsonb := ''[]''::jsonb;
  v_prod uuid;'],
    array[
      '  if jsonb_typeof(p_filas) <> ''array'' then',
      '  select c.producto_id into v_prod from public.crm_campanas c where c.id = v_carga.campana_id;
  if jsonb_typeof(p_filas) <> ''array'' then'],
    array[
      '    false as es_nuevo
',
      '    false as es_nuevo,
    false as ajeno
'],
    array[
      '      select 1 from public.crm_campana_contactos x
      where x.contacto_id = l.contacto_id and not crm_privado.puede_gestionar(x.campana_id))',
      '      select 1 from public.crm_campana_contactos x
      join public.crm_campanas c2 on c2.id = x.campana_id
      where x.contacto_id = l.contacto_id and not crm_privado.puede_gestionar(x.campana_id)
        and c2.producto_id is distinct from v_prod)'],
    array[
      '  into v_bloq, v_bloq_ids from d;',
      '  into v_bloq, v_bloq_ids from d;

  -- Contactos que también están en otro loop del mismo producto que el usuario no administra:
  -- se agregan a este loop, pero sus datos generales no se modifican (paso 5).
  update pg_temp.crm_lote l set ajeno = true
  where l.contacto_id is not null and exists (
    select 1 from public.crm_campana_contactos x
    where x.contacto_id = l.contacto_id and not crm_privado.puede_gestionar(x.campana_id));'],
    array[
      '  where k.id = l.contacto_id and not l.es_nuevo;',
      '  where k.id = l.contacto_id and not l.es_nuevo and not l.ajeno;']
  ];
  i int;
begin
  for i in 1 .. array_length(par, 1) loop
    if position(par[i][1] in f) = 0 then
      raise exception 'crm_41: no se encontró el fragmento % de crm_carga_lote', i;
    end if;
    f := replace(f, par[i][1], par[i][2]);
  end loop;
  execute f;
end
$parche$;

-- La función reemplazada conserva sus permisos (solo authenticated).
