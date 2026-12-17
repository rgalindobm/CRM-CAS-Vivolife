-- crm_42: señales incrementales, reparto automático por cuotas y exportación para Markelo.
--
-- 1. Señales (crm-senales → crm_recibir_senales → procesar_senal)
--    - La persona se busca primero por crm_contactos.id_suscripcion = id_externo de la señal, luego por la
--      cuenta del producto, luego por hash del DPI y al final por teléfono. El teléfono ya no une dos
--      suscripciones distintas que comparten número.
--    - Un contacto marcado «No contactar» se omite sin tocar sus datos.
--    - Un caso abierto en el loop no se duplica ni cambia de ejecutivo: solo se actualizan ultima_senal_en
--      y los datos nuevos de datos_extra (los vacíos no borran nada y la llave «backoffice», que escribe la
--      sincronización del Back Office, nunca se pisa desde una señal).
--    - La respuesta trae el resumen del lote: insertados, reabiertos, actualizados, omitidos y reparto.
-- 2. Reparto automático (regla con asignacion = 'reparto')
--    - crm_campana_equipo.cuota: peso de cada persona en el reparto (1 = parejo, 0 = no recibe casos).
--    - Cada caso nuevo va a quien más lejos está de su proporción, contando sus casos activos del loop.
--    - Si el loop no tiene ejecutivos activos con cuota, el caso queda sin asignar.
-- 3. Exportación para Markelo: crm_exportar_markelo, con los mismos filtros de la lista de contactos.

-- ---------------------------------------------------------------- cuotas del equipo
alter table public.crm_campana_equipo
  add column if not exists cuota integer not null default 1
  constraint crm_campana_equipo_cuota_check check (cuota between 0 and 1000);

comment on column public.crm_campana_equipo.cuota is
  'Peso en el reparto automático de casos nuevos (1 = parejo; 0 = no recibe casos automáticos).';

create or replace function public.crm_guardar_cuotas(p_campana uuid, p_cuotas jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare v_n int;
begin
  if not crm_privado.puede_gestionar(p_campana) then
    raise exception 'No tiene acceso a este loop' using errcode = '42501';
  end if;
  if jsonb_typeof(p_cuotas) <> 'object' then raise exception 'Formato de cuotas no válido'; end if;
  if exists (
    select 1 from jsonb_each_text(p_cuotas) e
    where e.value !~ '^\d{1,4}$' or e.value::int > 1000) then
    raise exception 'Cada cuota debe ser un número entero entre 0 y 1000';
  end if;

  update public.crm_campana_equipo e set cuota = (p_cuotas ->> e.usuario_id::text)::int
  where e.campana_id = p_campana and p_cuotas ? e.usuario_id::text
    and e.cuota is distinct from (p_cuotas ->> e.usuario_id::text)::int;
  get diagnostics v_n = row_count;

  if v_n > 0 then
    perform crm_privado.registrar_auditoria('guardar_cuotas', 'crm_campanas', p_campana::text,
      jsonb_build_object('cuotas', (
        select jsonb_object_agg(coalesce(u.nombre, e.usuario_id::text), e.cuota)
        from public.crm_campana_equipo e left join public.crm_usuarios u on u.id = e.usuario_id
        where e.campana_id = p_campana)));
  end if;
  return v_n;
end $$;

revoke all on function public.crm_guardar_cuotas(uuid, jsonb) from public, anon;
grant execute on function public.crm_guardar_cuotas(uuid, jsonb) to authenticated;

-- A quién le toca el siguiente caso automático del loop. Método de cocientes (D'Hondt) sobre los casos
-- activos: gana quien tiene menor (activos + 1) / cuota. Así, con cualquier volumen diario, los casos
-- activos de cada ejecutivo se mantienen en la proporción de su cuota.
create or replace function crm_privado.asesor_para_reparto(p_campana uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare v uuid;
begin
  -- Dos envíos simultáneos al mismo loop no deben ver los mismos conteos.
  perform pg_advisory_xact_lock(hashtextextended('crm_reparto:' || p_campana::text, 0));
  select m.usuario_id into v
  from (
    select e.usuario_id, e.cuota,
      (select count(*) from public.crm_campana_contactos x
       where x.campana_id = p_campana and x.asesor_id = e.usuario_id
         and x.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')) as activos
    from public.crm_campana_equipo e
    join public.crm_campanas c on c.id = e.campana_id
    join public.crm_usuarios u on u.id = e.usuario_id
    left join public.crm_producto_usuarios pu on pu.producto_id = c.producto_id and pu.usuario_id = u.id
    where e.campana_id = p_campana and e.cuota > 0
      and u.activo and not u.archivado and not u.es_sistema
      and coalesce(pu.rol, u.rol) = 'asesor'
  ) m
  order by (m.activos + 1)::numeric / m.cuota, m.cuota desc, m.activos, m.usuario_id
  limit 1;
  return v;
end $$;

revoke all on function crm_privado.asesor_para_reparto(uuid) from public;

-- ---------------------------------------------------------------- señales
-- Quita valores vacíos (null o texto en blanco) para que una señal nunca borre datos existentes.
create or replace function crm_privado.sin_vacios(p jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  from jsonb_each(case when jsonb_typeof(p) = 'object' then p else '{}'::jsonb end) e
  where jsonb_typeof(e.value) <> 'null'
    and not (jsonb_typeof(e.value) = 'string' and btrim(e.value #>> '{}') = '')
$$;

revoke all on function crm_privado.sin_vacios(jsonb) from public;

create or replace function crm_privado.contacto_de_senal(s public.crm_senales)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v uuid;
begin
  -- 1. ID de suscripción (el mismo que usan las cargas de Excel). Se ignora si ese contacto solo
  --    existe en loops de otros productos (los ID de distintos sistemas pueden coincidir).
  if s.id_externo is not null then
    select k.id into v from public.crm_contactos k
    where k.id_suscripcion = s.id_externo
      and not (
        exists (select 1 from public.crm_campana_contactos x where x.contacto_id = k.id)
        and not exists (
          select 1 from public.crm_campana_contactos x
          join public.crm_campanas c on c.id = x.campana_id
          where x.contacto_id = k.id and c.producto_id = s.producto_id));
  end if;
  -- 2. Cuenta del producto con ese ID externo.
  if v is null and s.id_externo is not null then
    select a.contacto_id into v from public.crm_cuentas a
    where a.producto_id = s.producto_id and a.id_externo = s.id_externo;
  end if;
  -- 3. Hash del DPI (la misma persona en cualquier producto).
  if v is null and s.dpi_hash is not null then
    select k.id into v from public.crm_contactos k where k.dpi_hash = s.dpi_hash order by k.creado_en limit 1;
  end if;
  -- 4. Teléfono, sin unir dos suscripciones distintas que comparten número.
  if v is null and s.telefono is not null then
    select k.id into v from public.crm_contactos k
    where k.telefono = s.telefono
      and (k.dpi_hash is null or s.dpi_hash is null)
      and (s.id_externo is null or k.id_suscripcion is null or k.id_suscripcion = s.id_externo)
      and (s.id_externo is null or not exists (
        select 1 from public.crm_cuentas a
        where a.contacto_id = k.id and a.producto_id = s.producto_id
          and a.id_externo is not null and a.id_externo <> s.id_externo))
    order by k.creado_en limit 1;
  end if;
  return v;
end $$;

revoke all on function crm_privado.contacto_de_senal(public.crm_senales) from public;

create or replace function crm_privado.procesar_senal(p_senal uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.crm_senales;
  r public.crm_reglas;
  v_contacto uuid;
  v_no_contactar boolean := false;
  v_caso public.crm_campana_contactos;
  v_otro public.crm_campana_contactos;
  v_asesor uuid;
  v_estado text;
  v_detalle text;
  v_extra jsonb;
  v_datos jsonb;
  v_monto numeric;
begin
  select * into s from public.crm_senales where id = p_senal for update;
  if not found then return null; end if;
  if s.estado not in ('nueva', 'sin_regla') then return s.estado; end if;

  -- Regla: primero la del segmento exacto, luego la general; entre iguales, la de mayor prioridad.
  select g.* into r
  from public.crm_reglas g
  join public.crm_campanas c on c.id = g.campana_id
  where g.activa and g.producto_id = s.producto_id and g.senal_tipo = s.tipo
    and (g.segmento is null or lower(g.segmento) = lower(coalesce(s.segmento, '')))
    and c.estado in ('activa', 'pausada') and not c.archivada
  order by (g.segmento is not null) desc, g.prioridad, g.creado_en
  limit 1;
  if not found then
    update public.crm_senales set estado = 'sin_regla', procesada_en = now(),
      detalle = 'No hay una regla activa para esta señal (o su campaña no está activa)' where id = p_senal;
    return 'sin_regla';
  end if;

  v_contacto := crm_privado.contacto_de_senal(s);
  -- Los datos de la señal nunca traen vacíos ni pisan lo que escribe el Back Office.
  v_datos := crm_privado.sin_vacios(s.datos) - 'backoffice';
  perform set_config('crm.omitir_auditoria', 'on', true);
  perform set_config('crm.interno', 'on', true);

  if r.accion = 'cerrar' then
    -- Señal de resultado (ej. «ya pagó»): cierra el caso abierto de la persona en la campaña.
    select * into v_caso from public.crm_campana_contactos cc
    where cc.campana_id = r.campana_id and cc.contacto_id = v_contacto
      and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso') for update;
    if v_caso.id is null then
      v_estado := 'descartada';
      v_detalle := 'La persona no tenía un caso abierto que cerrar';
    else
      v_monto := case when (s.datos ->> 'monto') ~ '^\d+(\.\d+)?$' then round((s.datos ->> 'monto')::numeric, 2) end;
      update public.crm_campana_contactos cc set
        estado = 'recuperado', recuperado_en = now(), proximo_contacto_en = null, tomado_por = null, tomado_hasta = null,
        monto_recuperado = cc.monto_recuperado + coalesce(s.monto, v_monto, cc.monto_pendiente, 0),
        compromiso_cumplido = cc.compromiso_cumplido or cc.compromiso_en is not null,
        datos_extra = cc.datos_extra || jsonb_build_object('Cerrado por señal', s.tipo), ultima_senal_en = now()
      where cc.id = v_caso.id;
      v_estado := 'caso_cerrado';
      v_detalle := case when v_caso.contactado then 'Ya se le había contactado' else 'Se cerró sin haberle contactado' end;
    end if;
  elsif s.nombre is null or s.telefono is null then
    v_estado := 'invalida';
    v_detalle := 'Falta el nombre o un teléfono válido';
  else
    if v_contacto is not null then
      select k.no_contactar into v_no_contactar from public.crm_contactos k where k.id = v_contacto;
    end if;

    if coalesce(v_no_contactar, false) then
      -- Se omite sin tocar sus datos.
      v_estado := 'no_contactar';
      v_detalle := 'La persona está marcada como «No contactar»';
    else
      if v_contacto is null then
        insert into public.crm_contactos (id_suscripcion, nombre, telefono, telefono2, correo, dpi_hash, fuente)
        values (
          case when s.id_externo is not null
                and not exists (select 1 from public.crm_contactos k where k.id_suscripcion = s.id_externo)
               then s.id_externo end,
          s.nombre, s.telefono, s.telefono2, s.correo, s.dpi_hash, 'señal: ' || s.tipo)
        returning id into v_contacto;
      else
        update public.crm_contactos k set
          nombre = coalesce(s.nombre, k.nombre),
          telefono = coalesce(s.telefono, k.telefono),
          telefono2 = coalesce(s.telefono2, k.telefono2),
          correo = coalesce(s.correo, k.correo),
          dpi_hash = coalesce(k.dpi_hash, s.dpi_hash),
          id_suscripcion = coalesce(k.id_suscripcion, case
            when s.id_externo is not null
             and not exists (select 1 from public.crm_contactos o where o.id_suscripcion = s.id_externo and o.id <> k.id)
            then s.id_externo end)
        where k.id = v_contacto;
      end if;

      -- Cuenta del producto: el ID externo solo se guarda si no lo tiene ya otra persona.
      insert into public.crm_cuentas (producto_id, contacto_id, id_externo, segmento, datos)
      values (s.producto_id, v_contacto,
        case when s.id_externo is not null and not exists (
          select 1 from public.crm_cuentas a
          where a.producto_id = s.producto_id and a.id_externo = s.id_externo and a.contacto_id <> v_contacto)
        then s.id_externo end,
        s.segmento, v_datos)
      on conflict (producto_id, contacto_id) do update set
        id_externo = coalesce(public.crm_cuentas.id_externo, excluded.id_externo),
        segmento = coalesce(excluded.segmento, public.crm_cuentas.segmento),
        datos = public.crm_cuentas.datos || excluded.datos,
        actualizado_en = now();

      select * into v_caso from public.crm_campana_contactos cc
      where cc.campana_id = r.campana_id and cc.contacto_id = v_contacto for update;
      if v_caso.id is null or v_caso.estado not in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso') then
        -- Si la persona ya está abierta en otro loop de señales del producto, el caso se mueve de loop.
        select cc.* into v_otro from public.crm_campana_contactos cc
        join public.crm_campanas c2 on c2.id = cc.campana_id and c2.producto_id = s.producto_id
          and c2.estado in ('activa', 'pausada') and not c2.archivada
        where cc.contacto_id = v_contacto and cc.campana_id <> r.campana_id and cc.regla_id is not null
          and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
        order by cc.prioridad, cc.creado_en limit 1 for update of cc;
        if v_otro.id is not null then v_caso := v_otro; end if;
      end if;

      v_extra := v_datos || jsonb_strip_nulls(jsonb_build_object('Señal', s.tipo, 'Segmento', s.segmento));

      if v_caso.estado = 'no_contactar' then
        v_estado := 'no_contactar';
        v_detalle := 'El caso está marcado como «No contactar»';
      elsif v_caso.id is null then
        v_asesor := case r.asignacion
          when 'canal' then (select ca.usuario_id from public.crm_canales ca where ca.id = r.canal_id and ca.activo)
          when 'reparto' then crm_privado.asesor_para_reparto(r.campana_id)
        end;
        insert into public.crm_campana_contactos (
          campana_id, contacto_id, asesor_id, estado, datos_extra, origen, senal_tipo, segmento, prioridad,
          ultima_senal_en, regla_id, monto_pendiente)
        values (r.campana_id, v_contacto, v_asesor, 'nuevo', v_extra, 'senal', s.tipo, s.segmento, r.prioridad, now(),
                r.id, s.monto)
        returning * into v_caso;
        v_estado := 'caso_creado';
      elsif v_caso.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso') then
        -- Ya está en la cola: no se duplica ni cambia de ejecutivo.
        update public.crm_campana_contactos cc set
          datos_extra = cc.datos_extra || v_extra,
          senal_tipo = s.tipo, segmento = coalesce(s.segmento, cc.segmento),
          prioridad = least(cc.prioridad, r.prioridad), ultima_senal_en = now(),
          regla_id = coalesce(cc.regla_id, r.id), monto_pendiente = coalesce(s.monto, cc.monto_pendiente)
        where cc.id = v_caso.id;
        v_estado := 'caso_actualizado';
        v_detalle := 'La persona ya tenía un caso abierto en la campaña';
      elsif r.dias_reapertura is not null
            and coalesce(v_caso.ultima_gestion_en, v_caso.resuelto_en, v_caso.creado_en)
                <= now() - make_interval(days => r.dias_reapertura) then
        -- Nueva oportunidad: vuelve a la fila con los intentos en cero. El historial de llamadas no se toca.
        -- Conserva a su ejecutivo si sigue activo; si no, se asigna según la regla.
        v_asesor := case
          when r.asignacion = 'canal' then (select ca.usuario_id from public.crm_canales ca where ca.id = r.canal_id and ca.activo)
          when exists (select 1 from public.crm_usuarios u
                       where u.id = v_caso.asesor_id and u.activo and not u.archivado and not u.es_sistema)
            then v_caso.asesor_id
          when r.asignacion = 'reparto' then crm_privado.asesor_para_reparto(v_caso.campana_id)
        end;
        update public.crm_campana_contactos cc set
          estado = 'nuevo', intentos = 0, proximo_contacto_en = null, resuelto_en = null,
          datos_extra = cc.datos_extra || v_extra,
          origen = 'senal', senal_tipo = s.tipo, segmento = coalesce(s.segmento, cc.segmento),
          prioridad = r.prioridad, ultima_senal_en = now(), escalado_en = null, escalado_motivo = null,
          regla_id = r.id, monto_pendiente = coalesce(s.monto, cc.monto_pendiente),
          asesor_id = v_asesor
        where cc.id = v_caso.id;
        v_estado := 'caso_reabierto';
        v_detalle := 'El caso anterior estaba cerrado (' || v_caso.estado || ')';
      else
        v_estado := 'descartada';
        v_detalle := 'La persona ya tuvo un caso en esta campaña (' || v_caso.estado || ')'
          || case when r.dias_reapertura is null then ' y la regla no reabre casos'
                  else ' hace menos de ' || r.dias_reapertura || ' días' end;
      end if;
    end if;
  end if;

  if v_estado in ('caso_creado', 'caso_actualizado', 'caso_reabierto') then
    perform crm_privado.caso_en_loop(v_caso.id, r.id, s.monto, s.datos, v_estado = 'caso_reabierto');
  end if;
  perform set_config('crm.omitir_auditoria', 'off', true);
  perform set_config('crm.interno', 'off', true);

  update public.crm_senales set
    estado = v_estado, detalle = v_detalle, procesada_en = now(), regla_id = r.id, campana_id = r.campana_id,
    contacto_id = v_contacto,
    caso_id = case when v_estado like 'caso_%' then v_caso.id end
  where id = p_senal;
  return v_estado;
end $$;

revoke all on function crm_privado.procesar_senal(uuid) from public;

create or replace function public.crm_recibir_senales(p_llave text, p_senales jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fuente public.crm_fuentes;
  f jsonb;
  v_n int := 0;
  v_tipo text; v_llave text; v_dpi text; v_tel text; v_ocurrida timestamptz; v_persona text; v_externo text;
  v_id uuid; v_estado text;
  v_ids uuid[] := '{}';
  v_conteo jsonb := '{}'::jsonb;
  v_resultados jsonb := '[]'::jsonb;
  v_asignados jsonb;
  v_resumen jsonb;
begin
  select fu.* into v_fuente
  from crm_privado.fuente_llaves ll join public.crm_fuentes fu on fu.id = ll.fuente_id
  where ll.llave_hash = encode(sha256(convert_to(coalesce(p_llave, ''), 'UTF8')), 'hex');
  if not found then raise exception 'Llave no válida' using errcode = '28000'; end if;
  if not v_fuente.activa then raise exception 'La fuente está desactivada' using errcode = '28000'; end if;
  if not exists (select 1 from public.crm_productos p where p.id = v_fuente.producto_id and p.activo) then
    raise exception 'El producto de la fuente está desactivado' using errcode = '28000';
  end if;
  if jsonb_typeof(p_senales) <> 'array' then raise exception 'Se espera una lista de señales'; end if;
  if jsonb_array_length(p_senales) > 2000 then raise exception 'Máximo 2000 señales por envío'; end if;

  for f in select * from jsonb_array_elements(p_senales) loop
    v_n := v_n + 1;
    v_id := null;
    v_externo := null;
    begin
      if jsonb_typeof(f) <> 'object' then raise exception 'La señal no es un objeto'; end if;
      v_externo := nullif(btrim(coalesce(f ->> 'id_externo', f ->> 'id_suscripcion', '')), '');
      v_tipo := lower(btrim(coalesce(f ->> 'tipo', '')));
      if v_tipo !~ '^[a-z0-9][a-z0-9_]{1,59}$' then
        raise exception 'Tipo de señal no válido (use minúsculas, números y guion bajo)';
      end if;
      v_dpi := nullif(lower(btrim(coalesce(f ->> 'dpi_hash', ''))), '');
      if v_dpi is not null and v_dpi !~ '^[0-9a-f]{64}$' then
        raise exception 'dpi_hash debe ser un hash SHA-256 en hexadecimal (nunca el DPI)';
      end if;
      if crm_privado.parece_tarjeta(f ->> 'nombre') or crm_privado.parece_tarjeta(v_externo)
         or crm_privado.parece_tarjeta(f ->> 'segmento') then
        raise exception 'La señal trae algo que parece un número de tarjeta';
      end if;
      v_tel := crm_privado.normalizar_telefono(f ->> 'telefono');
      v_ocurrida := case when (f ->> 'ocurrida_en') ~ '^\d{4}-\d{2}-\d{2}' then (f ->> 'ocurrida_en')::timestamptz end;
      v_persona := coalesce(v_dpi, v_externo, v_tel);
      v_llave := coalesce(
        nullif(btrim(coalesce(f ->> 'llave', '')), ''),
        v_tipo || '|' || coalesce(v_persona, '') || '|'
          || to_char(coalesce(v_ocurrida, now()) at time zone 'America/Guatemala', 'YYYY-MM-DD'));
      if v_persona is null and nullif(btrim(coalesce(f ->> 'llave', '')), '') is null then
        raise exception 'La señal no identifica a la persona (id_externo, dpi_hash o teléfono)';
      end if;

      insert into public.crm_senales (
        fuente_id, producto_id, tipo, llave, dpi_hash, id_externo, nombre, telefono, telefono2, correo,
        segmento, datos, ocurrida_en, monto)
      values (
        v_fuente.id, v_fuente.producto_id, v_tipo, left(v_llave, 300), v_dpi, v_externo,
        nullif(btrim(coalesce(f ->> 'nombre', '')), ''),
        v_tel, crm_privado.normalizar_telefono(f ->> 'telefono2'),
        nullif(lower(btrim(coalesce(f ->> 'correo', ''))), ''),
        nullif(btrim(coalesce(f ->> 'segmento', '')), ''),
        crm_privado.limpiar_datos_senal(f -> 'datos'), v_ocurrida,
        case when (f ->> 'monto') ~ '^\d+(\.\d+)?$' then round((f ->> 'monto')::numeric, 2) end)
      on conflict (fuente_id, llave) do nothing
      returning id into v_id;

      if v_id is null then
        v_estado := 'repetida';
      else
        v_ids := v_ids || v_id;
        v_estado := crm_privado.procesar_senal(v_id);
      end if;
      v_resultados := v_resultados || jsonb_strip_nulls(jsonb_build_object('n', v_n, 'id_externo', v_externo, 'estado', v_estado));
    exception when others then
      -- Una señal mala no detiene el envío. Lo que se alcanzó a guardar de ella se deshace.
      perform set_config('crm.omitir_auditoria', 'off', true);
      perform set_config('crm.interno', 'off', true);
      v_estado := 'error';
      v_resultados := v_resultados || jsonb_strip_nulls(jsonb_build_object(
        'n', v_n, 'id_externo', v_externo, 'estado', v_estado, 'detalle', sqlerrm));
    end;
    v_conteo := v_conteo || jsonb_build_object(v_estado, coalesce((v_conteo ->> v_estado)::int, 0) + 1);
  end loop;

  -- Casos nuevos o reabiertos de este envío, por ejecutivo.
  select coalesce(jsonb_agg(jsonb_build_object('asesor', x.nombre, 'email', x.email, 'casos', x.n)
                            order by x.n desc, x.nombre), '[]'::jsonb)
  into v_asignados
  from (
    select coalesce(u.nombre, 'Sin asignar') as nombre, u.email, count(*) as n
    from public.crm_senales sn
    join public.crm_campana_contactos cc on cc.id = sn.caso_id
    left join public.crm_usuarios u on u.id = cc.asesor_id
    where sn.id = any (v_ids) and sn.estado in ('caso_creado', 'caso_reabierto')
    group by u.nombre, u.email
  ) x;

  v_resumen := jsonb_build_object(
    'recibidas', v_n,
    'insertados', coalesce((v_conteo ->> 'caso_creado')::int, 0),
    'reabiertos', coalesce((v_conteo ->> 'caso_reabierto')::int, 0),
    'actualizados', coalesce((v_conteo ->> 'caso_actualizado')::int, 0),
    'cerrados', coalesce((v_conteo ->> 'caso_cerrado')::int, 0),
    'omitidos_duplicados', coalesce((v_conteo ->> 'repetida')::int, 0) + coalesce((v_conteo ->> 'descartada')::int, 0),
    'omitidos_no_contactar', coalesce((v_conteo ->> 'no_contactar')::int, 0),
    'sin_regla', coalesce((v_conteo ->> 'sin_regla')::int, 0),
    'invalidas', coalesce((v_conteo ->> 'invalida')::int, 0),
    'errores', coalesce((v_conteo ->> 'error')::int, 0),
    'asignados_por_asesor', v_asignados);

  perform set_config('crm.omitir_auditoria', 'on', true);
  update public.crm_fuentes set ultimo_uso_en = now() where id = v_fuente.id;
  perform set_config('crm.omitir_auditoria', 'off', true);
  perform crm_privado.registrar_auditoria('recibir_senales', 'crm_fuentes', v_fuente.id::text,
    jsonb_build_object('fuente', v_fuente.nombre, 'recibidas', v_n, 'resumen', v_conteo,
      'lote', v_resumen - 'recibidas'));

  return jsonb_build_object('fuente', v_fuente.nombre) || v_resumen
    || jsonb_build_object('resumen', v_conteo, 'resultados', v_resultados);
end $$;

revoke all on function public.crm_recibir_senales(text, jsonb) from public, anon, authenticated;
grant execute on function public.crm_recibir_senales(text, jsonb) to service_role;

-- ---------------------------------------------------------------- filtros de la lista de contactos
-- Código de rechazo de un caso: el que trajo la carga o la señal (varias formas de nombrarlo).
create or replace function crm_privado.codigo_rechazo(p jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(btrim(coalesce(p ->> 'codigo_rechazo', p ->> 'codigo', p ->> 'Código', p ->> 'codigo_respuesta', '')), '')
$$;

revoke all on function crm_privado.codigo_rechazo(jsonb) from public;
grant execute on function crm_privado.codigo_rechazo(jsonb) to authenticated;

drop function if exists public.crm_buscar_casos(uuid, text, uuid, boolean, text, boolean, integer, integer);

create or replace function public.crm_buscar_casos(
  p_campana uuid default null, p_estado text default null, p_asesor uuid default null,
  p_sin_asignar boolean default false, p_texto text default null, p_pendientes boolean default false,
  p_pagina integer default 1, p_por_pagina integer default 50,
  p_desde date default null, p_hasta date default null, p_codigo text default null,
  p_sin_gestionar boolean default false)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_txt text := nullif(btrim(coalesce(p_texto, '')), '');
  v_patron text;
  v_dig text := regexp_replace(coalesce(p_texto, ''), '\D', '', 'g');
  v_codigo text := nullif(btrim(coalesce(p_codigo, '')), '');
  v_ini timestamptz := case when p_desde is null then null else p_desde::timestamp at time zone 'America/Guatemala' end;
  v_fin timestamptz := case when p_hasta is null then null else (p_hasta + 1)::timestamp at time zone 'America/Guatemala' end;
  v_total bigint; v_filas jsonb;
  v_lim int := least(greatest(p_por_pagina, 1), 200);
  v_off int := (greatest(p_pagina, 1) - 1) * least(greatest(p_por_pagina, 1), 200);
begin
  if v_txt is not null then
    v_patron := '%' || extensions.unaccent(
      replace(replace(replace(v_txt, '\', '\\'), '%', '\%'), '_', '\_')) || '%';
  end if;
  with base as (
    select * from public.crm_v_casos v
    where (p_campana is null or v.campana_id = p_campana)
      and (p_estado is null or v.estado = p_estado)
      and (not p_pendientes or v.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso'))
      and (p_asesor is null or v.asesor_id = p_asesor)
      and (not p_sin_asignar or v.asesor_id is null)
      and (v_ini is null or v.creado_en >= v_ini)
      and (v_fin is null or v.creado_en < v_fin)
      and (v_codigo is null or crm_privado.codigo_rechazo(v.datos_extra) = v_codigo or v.segmento = v_codigo)
      and (not p_sin_gestionar or (v.intentos = 0 and v.ultima_gestion_en is null))
      and (v_patron is null
           or extensions.unaccent(v.nombre) ilike v_patron
           or v.id_suscripcion ilike v_patron
           or (length(v_dig) >= 4 and (v.telefono like '%' || v_dig || '%' or v.telefono2 like '%' || v_dig || '%')))
  )
  select (select count(*) from base),
         (select coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb) from (select * from base order by nombre, id limit v_lim offset v_off) p)
  into v_total, v_filas;
  return jsonb_build_object('total', v_total, 'filas', v_filas);
end $$;

revoke all on function public.crm_buscar_casos(uuid, text, uuid, boolean, text, boolean, integer, integer, date, date, text, boolean) from public, anon;
grant execute on function public.crm_buscar_casos(uuid, text, uuid, boolean, text, boolean, integer, integer, date, date, text, boolean) to authenticated;

-- Valores para el filtro de código de rechazo / segmento de un loop (con cuántos casos tiene cada uno).
create or replace function public.crm_codigos_loop(p_campana uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('valor', x.valor, 'casos', x.n) order by x.n desc, x.valor), '[]'::jsonb)
  from (
    select coalesce(crm_privado.codigo_rechazo(v.datos_extra), v.segmento) as valor, count(*) as n
    from public.crm_v_casos v
    where v.campana_id = p_campana
      and coalesce(crm_privado.codigo_rechazo(v.datos_extra), v.segmento) is not null
    group by 1
    order by 2 desc
    limit 100
  ) x
$$;

revoke all on function public.crm_codigos_loop(uuid) from public, anon;
grant execute on function public.crm_codigos_loop(uuid) to authenticated;

-- ---------------------------------------------------------------- exportación para Markelo
-- Base limpia de un loop para subir a Markelo.app. Siempre excluye «No contactar»; por defecto solo
-- casos abiertos (nuevo, en gestión, seguimiento, compromiso). Queda en el historial como exportación.
create or replace function public.crm_exportar_markelo(
  p_campana uuid, p_estado text default null, p_asesor uuid default null, p_sin_asignar boolean default false,
  p_texto text default null, p_desde date default null, p_hasta date default null, p_codigo text default null,
  p_sin_gestionar boolean default false, p_incluir_cerrados boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nombre text;
  v_filas jsonb;
  v_txt text := nullif(btrim(coalesce(p_texto, '')), '');
  v_patron text;
  v_dig text := regexp_replace(coalesce(p_texto, ''), '\D', '', 'g');
  v_codigo text := nullif(btrim(coalesce(p_codigo, '')), '');
  v_ini timestamptz := case when p_desde is null then null else p_desde::timestamp at time zone 'America/Guatemala' end;
  v_fin timestamptz := case when p_hasta is null then null else (p_hasta + 1)::timestamp at time zone 'America/Guatemala' end;
begin
  if not crm_privado.es_gestor() then
    raise exception 'Solo supervisores y administradores pueden exportar' using errcode = '42501';
  end if;
  select c.nombre into v_nombre from public.crm_campanas c where c.id = p_campana;
  if not found then raise exception 'Loop no encontrado'; end if;
  if not crm_privado.puede_gestionar(p_campana) then
    raise exception 'No tiene acceso a este loop' using errcode = '42501';
  end if;
  if v_txt is not null then
    v_patron := '%' || extensions.unaccent(
      replace(replace(replace(v_txt, '\', '\\'), '%', '\%'), '_', '\_')) || '%';
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) - 'orden' order by x.orden, x.id_suscripcion), '[]'::jsonb) into v_filas
  from (
    select
      k.nombre as orden,
      k.nombre,
      case when length(k.telefono) = 8 then '502' || k.telefono else k.telefono end as telefono,
      case when length(k.telefono2) = 8 then '502' || k.telefono2 else k.telefono2 end as telefono2,
      k.correo,
      k.id_suscripcion,
      coalesce(cc.datos_extra ->> 'vivoid', cc.datos_extra ->> 'vivo_id', cc.datos_extra ->> 'VivoID') as vivo_id,
      crm_privado.codigo_rechazo(cc.datos_extra) as codigo_rechazo,
      coalesce(cc.datos_extra ->> 'detalle_rechazo', cc.datos_extra ->> 'motivo_rechazo') as detalle_rechazo,
      cc.datos_extra ->> 'procesador' as procesador,
      cc.datos_extra ->> 'banco_emisor' as banco_emisor,
      cc.datos_extra ->> 'tipo_tarjeta' as tipo_tarjeta,
      cc.datos_extra ->> 'ultimos_4' as ultimos_4,
      cc.monto_pendiente,
      cc.datos_extra ->> 'fecha_intento' as fecha_intento,
      u.nombre as asesor_asignado,
      cc.estado,
      to_char(cc.creado_en at time zone 'America/Guatemala', 'YYYY-MM-DD') as fecha_ingreso
    from public.crm_campana_contactos cc
    join public.crm_contactos k on k.id = cc.contacto_id
    left join public.crm_usuarios u on u.id = cc.asesor_id
    where cc.campana_id = p_campana
      and not k.no_contactar and cc.estado <> 'no_contactar'
      and (p_estado is null or cc.estado = p_estado)
      and (p_estado is not null or p_incluir_cerrados or cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso'))
      and (p_asesor is null or cc.asesor_id = p_asesor)
      and (not p_sin_asignar or cc.asesor_id is null)
      and (v_ini is null or cc.creado_en >= v_ini)
      and (v_fin is null or cc.creado_en < v_fin)
      and (v_codigo is null or crm_privado.codigo_rechazo(cc.datos_extra) = v_codigo or cc.segmento = v_codigo)
      and (not p_sin_gestionar or (cc.intentos = 0 and cc.ultima_gestion_en is null))
      and (v_patron is null
           or extensions.unaccent(k.nombre) ilike v_patron
           or k.id_suscripcion ilike v_patron
           or (length(v_dig) >= 4 and (k.telefono like '%' || v_dig || '%' or k.telefono2 like '%' || v_dig || '%')))
  ) x;

  perform crm_privado.registrar_auditoria('exportar', 'crm_campanas', p_campana::text,
    jsonb_build_object('tipo', 'markelo', 'campana', v_nombre, 'filas', jsonb_array_length(v_filas),
      'filtros', jsonb_strip_nulls(jsonb_build_object(
        'estado', p_estado, 'asesor_id', p_asesor, 'sin_asignar', nullif(p_sin_asignar, false), 'texto', v_txt,
        'desde', p_desde, 'hasta', p_hasta, 'codigo', v_codigo, 'sin_gestionar', nullif(p_sin_gestionar, false),
        'incluir_cerrados', nullif(p_incluir_cerrados, false)))));

  return jsonb_build_object('campana', v_nombre, 'filas', v_filas);
end $$;

revoke all on function public.crm_exportar_markelo(uuid, text, uuid, boolean, text, date, date, text, boolean, boolean) from public, anon;
grant execute on function public.crm_exportar_markelo(uuid, text, uuid, boolean, text, date, date, text, boolean, boolean) to authenticated;
