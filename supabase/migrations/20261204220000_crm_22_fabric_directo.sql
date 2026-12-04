-- CRM CAS · 22 · Buscar señales en Fabric desde el CRM
-- Cada loop guarda de dónde salen sus personas: el modelo de Fabric y la consulta. La función
-- crm-fabric corre esa consulta (con un botón o a diario) y entrega las filas aquí. Así, agregar un
-- loop nuevo es llenar un formulario en el CRM: nadie descarga ni sube archivos.

alter table public.crm_reglas
  add column fabric_workspace text,
  add column fabric_modelo text,
  add column fabric_consulta text,
  add column busqueda_en timestamptz,
  add column busqueda_resumen jsonb,
  add constraint crm_reglas_fabric_ids_check check (
    (fabric_workspace is null or fabric_workspace ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    and (fabric_modelo is null or fabric_modelo ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'));

-- Guarda (solo administrador) de dónde salen las personas de un loop.
create or replace function public.crm_guardar_origen_fabric(p_regla uuid, p_workspace text, p_modelo text, p_consulta text)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_consulta text := nullif(btrim(coalesce(p_consulta, '')), '');
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede cambiar el origen de un loop' using errcode = '42501';
  end if;
  if v_consulta is not null and (nullif(btrim(coalesce(p_modelo, '')), '') is null or nullif(btrim(coalesce(p_workspace, '')), '') is null) then
    raise exception 'Indique el workspace y el modelo de Fabric';
  end if;
  if v_consulta is not null and v_consulta !~* '\mevaluate\M' then
    raise exception 'La consulta debe ser DAX y contener EVALUATE';
  end if;
  update public.crm_reglas set
    fabric_workspace = case when v_consulta is null then null else lower(btrim(p_workspace)) end,
    fabric_modelo = case when v_consulta is null then null else lower(btrim(p_modelo)) end,
    fabric_consulta = v_consulta
  where id = p_regla and accion = 'abrir';
  if not found then raise exception 'Loop no encontrado'; end if;
  perform crm_privado.registrar_auditoria('origen_fabric', 'crm_reglas', p_regla::text,
    jsonb_build_object('con_consulta', v_consulta is not null));
end $$;

-- Entrega al CRM las filas que devolvió la consulta de un loop (solo servidor: función crm-fabric).
-- Todas entran como señales de ese loop: mismo tipo y, si el loop lo fija, mismo segmento.
create or replace function public.crm_senales_de_fabric(p_regla uuid, p_filas jsonb, p_cerrar boolean default true)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r public.crm_reglas;
  v_fuente uuid;
  v_llave text;
  v_filas jsonb;
  v_res jsonb;
begin
  select * into r from public.crm_reglas where id = p_regla;
  if not found then raise exception 'Loop no encontrado'; end if;
  if jsonb_typeof(p_filas) <> 'array' then raise exception 'Se espera una lista de filas'; end if;

  -- Fuente automática del producto, con una llave interna de un solo uso que nunca sale de aquí.
  select f.id into v_fuente from public.crm_fuentes f
  where f.producto_id = r.producto_id and f.tipo = 'fabric' and f.nombre like 'Fabric directo · %' limit 1;
  perform set_config('crm.omitir_auditoria', 'on', true);
  if v_fuente is null then
    insert into public.crm_fuentes (producto_id, nombre, tipo)
    select r.producto_id, 'Fabric directo · ' || p.nombre, 'fabric' from public.crm_productos p where p.id = r.producto_id
    returning id into v_fuente;
  end if;
  v_llave := 'crm_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into crm_privado.fuente_llaves (fuente_id, llave_hash)
  values (v_fuente, encode(sha256(convert_to(v_llave, 'UTF8')), 'hex'))
  on conflict (fuente_id) do update set llave_hash = excluded.llave_hash;
  update public.crm_fuentes set activa = true where id = v_fuente and not activa;
  perform set_config('crm.omitir_auditoria', 'off', true);

  select coalesce(jsonb_agg(f || jsonb_build_object('tipo', r.senal_tipo)
           || case when r.segmento is not null then jsonb_build_object('segmento', r.segmento) else '{}'::jsonb end), '[]'::jsonb)
  into v_filas from jsonb_array_elements(p_filas) f where jsonb_typeof(f) = 'object';

  v_res := public.crm_recibir_senales(v_llave, v_filas);
  if p_cerrar then
    update public.crm_reglas set busqueda_en = now(),
      busqueda_resumen = jsonb_build_object('filas', jsonb_array_length(v_filas), 'resumen', v_res -> 'resumen')
    where id = p_regla;
  end if;
  return jsonb_build_object('filas', jsonb_array_length(v_filas), 'resumen', v_res -> 'resumen');
end $$;

-- Deja anotado un intento fallido (para que el tablero lo muestre).
create or replace function public.crm_busqueda_fallida(p_regla uuid, p_error text) returns void
language sql security definer set search_path = '' as $$
  update public.crm_reglas set busqueda_en = now(), busqueda_resumen = jsonb_build_object('error', left(coalesce(p_error, 'Error'), 300))
  where id = p_regla
$$;

revoke all on function public.crm_guardar_origen_fabric(uuid, text, text, text) from public, anon;
grant execute on function public.crm_guardar_origen_fabric(uuid, text, text, text) to authenticated, service_role;
revoke all on function public.crm_senales_de_fabric(uuid, jsonb, boolean), public.crm_busqueda_fallida(uuid, text)
from public, anon, authenticated;
grant execute on function public.crm_senales_de_fabric(uuid, jsonb, boolean), public.crm_busqueda_fallida(uuid, text) to service_role;
