-- crm_45: loops nuevos desde la fuente de señales (acción «crear_loop» de crm-senales) y errores sin loop.
-- - crm_crear_loop_senal: con la llave de la fuente crea un loop (metodo_pago, activo) en el producto de la
--   fuente, su equipo con cuotas y su regla (abrir, reparto automático, reapertura a 14 días). Si el tipo de
--   error ya tiene regla activa, devuelve ese loop sin duplicar. Reprocesa las señales de ese tipo que
--   llegaron sin regla en los últimos 30 días.
-- - procesar_senal: si una señal no tiene regla propia, usa la regla comodín «sin_clasificar» del producto
--   cuando el administrador creó una (loop «Errores por clasificar»); si no, queda «sin regla» para revisión.
-- - crm_recibir_senales: la respuesta trae «tipos_sin_regla» (qué errores necesitan loop).

-- procesar_senal (regla comodín «sin_clasificar») y crm_recibir_senales («tipos_sin_regla»): se cambian
-- solo las líneas indicadas sobre la versión de crm_42; si alguna no está, la migración falla sin cambiar nada.
do $parche$
declare d text;
begin
  d := pg_get_functiondef('crm_privado.procesar_senal(uuid)'::regprocedure);
  if strpos(d, $q$  where g.activa and g.producto_id = s.producto_id and g.senal_tipo = s.tipo
    and (g.segmento is null or lower(g.segmento) = lower(coalesce(s.segmento, '')))
    and c.estado in ('activa', 'pausada') and not c.archivada
  order by (g.segmento is not null) desc, g.prioridad, g.creado_en$q$) = 0 then raise exception 'crm_45: no se encontró el texto a cambiar en crm_privado.procesar_senal(uuid)'; end if;
  d := replace(d, $q$  where g.activa and g.producto_id = s.producto_id and g.senal_tipo = s.tipo
    and (g.segmento is null or lower(g.segmento) = lower(coalesce(s.segmento, '')))
    and c.estado in ('activa', 'pausada') and not c.archivada
  order by (g.segmento is not null) desc, g.prioridad, g.creado_en$q$, $q$  where g.activa and g.producto_id = s.producto_id
    and (g.senal_tipo = s.tipo or (g.senal_tipo = 'sin_clasificar' and g.accion = 'abrir'))
    and (g.segmento is null or lower(g.segmento) = lower(coalesce(s.segmento, '')))
    and c.estado in ('activa', 'pausada') and not c.archivada
  order by (g.senal_tipo = s.tipo) desc, (g.segmento is not null) desc, g.prioridad, g.creado_en$q$);
  if strpos(d, $q$  if v_estado in ('caso_creado', 'caso_actualizado', 'caso_reabierto') then
    perform crm_privado.caso_en_loop$q$) = 0 then raise exception 'crm_45: no se encontró el texto a cambiar en crm_privado.procesar_senal(uuid)'; end if;
  d := replace(d, $q$  if v_estado in ('caso_creado', 'caso_actualizado', 'caso_reabierto') then
    perform crm_privado.caso_en_loop$q$, $q$  if r.senal_tipo <> s.tipo and v_estado in ('caso_creado', 'caso_actualizado', 'caso_reabierto') then
    v_detalle := coalesce(v_detalle || '. ', '') || 'Sin loop propio para «' || s.tipo || '»: entró al loop para clasificar';
  end if;

  if v_estado in ('caso_creado', 'caso_actualizado', 'caso_reabierto') then
    perform crm_privado.caso_en_loop$q$);
  execute d;

  d := pg_get_functiondef('public.crm_recibir_senales(text, jsonb)'::regprocedure);
  if strpos(d, $q$  v_resumen jsonb;
begin$q$) = 0 then raise exception 'crm_45: no se encontró el texto a cambiar en public.crm_recibir_senales(text, jsonb)'; end if;
  d := replace(d, $q$  v_resumen jsonb;
begin$q$, $q$  v_resumen jsonb;
  v_sin_regla jsonb;
begin$q$);
  if strpos(d, $q$  v_resumen := jsonb_build_object($q$) = 0 then raise exception 'crm_45: no se encontró el texto a cambiar en public.crm_recibir_senales(text, jsonb)'; end if;
  d := replace(d, $q$  v_resumen := jsonb_build_object($q$, $q$  select coalesce(jsonb_agg(jsonb_build_object('tipo', x.tipo, 'senales', x.n) order by x.n desc, x.tipo), '[]'::jsonb)
  into v_sin_regla
  from (select sn.tipo, count(*) as n from public.crm_senales sn
        where sn.id = any (v_ids) and sn.estado = 'sin_regla' group by sn.tipo) x;

  v_resumen := jsonb_build_object($q$);
  if strpos(d, $q$    'asignados_por_asesor', v_asignados);$q$) = 0 then raise exception 'crm_45: no se encontró el texto a cambiar en public.crm_recibir_senales(text, jsonb)'; end if;
  d := replace(d, $q$    'asignados_por_asesor', v_asignados);$q$, $q$    'asignados_por_asesor', v_asignados,
    'tipos_sin_regla', v_sin_regla);$q$);
  execute d;
end $parche$;

-- La fuente dueña de una llave (activa, con su producto activo). Error 28000 si no.
create or replace function crm_privado.fuente_de_llave(p_llave text)
returns public.crm_fuentes
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v public.crm_fuentes;
begin
  select fu.* into v
  from crm_privado.fuente_llaves ll join public.crm_fuentes fu on fu.id = ll.fuente_id
  where ll.llave_hash = encode(sha256(convert_to(coalesce(p_llave, ''), 'UTF8')), 'hex');
  if not found then raise exception 'Llave no válida' using errcode = '28000'; end if;
  if not v.activa then raise exception 'La fuente está desactivada' using errcode = '28000'; end if;
  if not exists (select 1 from public.crm_productos p where p.id = v.producto_id and p.activo) then
    raise exception 'El producto de la fuente está desactivado' using errcode = '28000';
  end if;
  return v;
end $$;

revoke all on function crm_privado.fuente_de_llave(text) from public;

-- Crea desde una fuente (Grok Bot) un loop nuevo y su regla para un tipo de error que aún no tiene loop.
-- Si ya hay una regla activa para ese tipo (y segmento), no crea nada y devuelve el loop existente.
-- p: { nombre, senal_tipo, segmento?, guion?, descripcion?, usa_refuerzo_whatsapp?, max_intentos?,
--      dias_entre_intentos?, dias_reapertura? (14), prioridad? (100), campos_extra?,
--      equipo?: [{ email, cuota? }] | equipo_de?: "nombre o id de un loop del producto",
--      reprocesar_sin_regla? (true) }
create or replace function public.crm_crear_loop_senal(p_llave text, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fuente public.crm_fuentes := crm_privado.fuente_de_llave(p_llave);
  v_tipo text := lower(btrim(coalesce(p ->> 'senal_tipo', '')));
  v_segmento text := nullif(btrim(coalesce(p ->> 'segmento', '')), '');
  v_nombre text := nullif(regexp_replace(btrim(coalesce(p ->> 'nombre', '')), '\s+', ' ', 'g'), '');
  v_dias int := coalesce(nullif(p ->> 'dias_reapertura', '')::int, 14);
  v_prioridad int := coalesce(nullif(p ->> 'prioridad', '')::int, 100);
  v_extra jsonb := p -> 'campos_extra';
  v_regla public.crm_reglas;
  v_camp public.crm_campanas;
  v_base uuid;
  v_base_nombre text;
  v_equipo jsonb := '[]'::jsonb;
  v_faltan text;
  v_creado boolean := false;
  v_regla_nueva boolean := false;
  v_id uuid;
  v_estado text;
  v_reproc jsonb := '{}'::jsonb;
begin
  if jsonb_typeof(p) <> 'object' then raise exception 'Se espera { "loop": { … } }'; end if;
  if v_tipo !~ '^[a-z0-9][a-z0-9_]{1,59}$' or v_tipo = 'sin_clasificar' then
    raise exception 'senal_tipo no válido (minúsculas, números y guion bajo)';
  end if;
  if v_nombre is null or char_length(v_nombre) > 120 then raise exception 'El loop necesita un nombre de hasta 120 letras'; end if;
  if v_dias < 0 or v_dias > 3650 then raise exception 'dias_reapertura va de 0 a 3650'; end if;
  if v_prioridad < 1 or v_prioridad > 999 then raise exception 'prioridad va de 1 a 999'; end if;
  if crm_privado.parece_tarjeta(v_nombre) or crm_privado.parece_tarjeta(v_segmento) then
    raise exception 'El loop trae algo que parece un número de tarjeta';
  end if;

  -- ¿Ya existe un loop para este tipo de error? Entonces no se duplica.
  select g.* into v_regla
  from public.crm_reglas g join public.crm_campanas c on c.id = g.campana_id
  where g.activa and g.accion = 'abrir' and g.producto_id = v_fuente.producto_id and g.senal_tipo = v_tipo
    and coalesce(lower(g.segmento), '') = coalesce(lower(v_segmento), '')
    and c.estado in ('activa', 'pausada') and not c.archivada
  order by g.prioridad, g.creado_en limit 1;

  if v_regla.id is null then
    select c.* into v_camp from public.crm_campanas c where lower(c.nombre) = lower(v_nombre);
    if v_camp.id is not null and (v_camp.producto_id <> v_fuente.producto_id or v_camp.archivada or v_camp.estado = 'cerrada') then
      raise exception 'Ya existe un loop llamado «%» que no se puede usar (otro producto, archivado o cerrado)', v_nombre;
    end if;

    if v_camp.id is null then
      -- Equipo: el que viene en el envío, el de un loop indicado o, por defecto, el del último loop
      -- del producto con reparto automático (con sus cuotas).
      if jsonb_typeof(p -> 'equipo') = 'array' and jsonb_array_length(p -> 'equipo') > 0 then
        select string_agg(e.email, ', ') into v_faltan
        from (select lower(btrim(x ->> 'email')) as email from jsonb_array_elements(p -> 'equipo') x) e
        where not exists (
          select 1 from public.crm_usuarios u
          where lower(u.email) = e.email and u.activo and not u.archivado and not u.es_sistema
            and (u.rol = 'admin' or exists (select 1 from public.crm_producto_usuarios pu
                                            where pu.usuario_id = u.id and pu.producto_id = v_fuente.producto_id)));
        if v_faltan is not null then
          raise exception 'Estas personas no existen, no están activas o no son del producto: %', v_faltan;
        end if;
        select coalesce(jsonb_agg(jsonb_build_object('usuario_id', u.id,
                 'cuota', least(greatest(coalesce(nullif(x ->> 'cuota', '')::int, 1), 0), 1000))), '[]'::jsonb)
        into v_equipo
        from jsonb_array_elements(p -> 'equipo') x
        join public.crm_usuarios u on lower(u.email) = lower(btrim(x ->> 'email'));
      else
        if nullif(btrim(coalesce(p ->> 'equipo_de', '')), '') is not null then
          select c.id, c.nombre into v_base, v_base_nombre from public.crm_campanas c
          where c.producto_id = v_fuente.producto_id and not c.archivada
            and (c.id::text = btrim(p ->> 'equipo_de') or lower(c.nombre) = lower(btrim(p ->> 'equipo_de')));
          if v_base is null then raise exception 'No se encontró el loop «%» del producto', p ->> 'equipo_de'; end if;
        else
          select c.id, c.nombre into v_base, v_base_nombre
          from public.crm_campanas c
          where c.producto_id = v_fuente.producto_id and not c.archivada and c.estado in ('activa', 'pausada')
            and exists (select 1 from public.crm_reglas g where g.campana_id = c.id and g.activa and g.asignacion = 'reparto')
          order by c.creado_en desc limit 1;
        end if;
        if v_base is not null then
          select coalesce(jsonb_agg(jsonb_build_object('usuario_id', e.usuario_id, 'cuota', e.cuota)), '[]'::jsonb)
          into v_equipo
          from public.crm_campana_equipo e join public.crm_usuarios u on u.id = e.usuario_id
          where e.campana_id = v_base and u.activo and not u.archivado and not u.es_sistema;
        end if;
      end if;

      if jsonb_typeof(v_extra) <> 'array' then
        v_extra := '[{"tipo":"texto","clave":"vivoid","etiqueta":"Vivo ID"},
          {"tipo":"texto","clave":"codigo_rechazo","etiqueta":"Código"},
          {"tipo":"texto","clave":"detalle_rechazo","etiqueta":"Detalle del rechazo"},
          {"tipo":"texto","clave":"procesador","etiqueta":"Procesador"},
          {"tipo":"texto","clave":"banco_emisor","etiqueta":"Banco emisor"},
          {"tipo":"texto","clave":"marca","etiqueta":"Marca"},
          {"tipo":"texto","clave":"tipo_tarjeta","etiqueta":"Tipo de tarjeta"},
          {"tipo":"texto","clave":"ultimos_4","etiqueta":"Últimos 4"},
          {"tipo":"texto","clave":"fecha_intento","etiqueta":"Fecha del intento (hora GT)"},
          {"tipo":"texto","clave":"estado_suscripcion","etiqueta":"Estado actual de la suscripción"}]'::jsonb;
      end if;

      insert into public.crm_campanas (
        nombre, tipo, descripcion, max_intentos, dias_entre_intentos, guion, estado, campos_extra,
        usa_cupones, usa_refuerzo_whatsapp, creado_por, producto_id)
      values (
        v_nombre, 'metodo_pago',
        coalesce(nullif(btrim(coalesce(p ->> 'descripcion', '')), ''), 'Creado por la fuente «' || v_fuente.nombre || '» para el error «' || v_tipo || '»'),
        least(greatest(coalesce(nullif(p ->> 'max_intentos', '')::int, 5), 1), 50),
        least(greatest(coalesce(nullif(p ->> 'dias_entre_intentos', '')::int, 1), 0), 60),
        coalesce(nullif(btrim(coalesce(p ->> 'guion', '')), ''),
          'Saludo: Buen día, le saludamos de Vivolife. Le llamamos porque el cobro de su suscripción no se pudo completar'
          || ' (' || coalesce(v_segmento, v_tipo) || '). ¿Nos ayuda a actualizar su método de pago o a realizar el pago?'),
        'activa', v_extra, false, coalesce((p ->> 'usa_refuerzo_whatsapp')::boolean, false),
        v_fuente.creado_por, v_fuente.producto_id)
      returning * into v_camp;
      insert into public.crm_campana_equipo (campana_id, usuario_id, cuota)
      select v_camp.id, (x ->> 'usuario_id')::uuid, (x ->> 'cuota')::int from jsonb_array_elements(v_equipo) x
      on conflict (campana_id, usuario_id) do update set cuota = excluded.cuota;
      v_creado := true;
    end if;

    insert into public.crm_reglas (
      producto_id, nombre, senal_tipo, segmento, campana_id, prioridad, asignacion, dias_reapertura, activa,
      creado_por, accion, familia, descripcion)
    values (
      v_fuente.producto_id, v_nombre, v_tipo, v_segmento, v_camp.id, v_prioridad, 'reparto', v_dias, true,
      v_fuente.creado_por, 'abrir', 'reactivo',
      'Personas con el error «' || coalesce(v_segmento, v_tipo) || '» en el cobro: se les llama para recuperar el pago.')
    on conflict (producto_id, senal_tipo, coalesce(lower(segmento), ''), campana_id) do update set activa = true, asignacion = 'reparto'
    returning * into v_regla;
    v_regla_nueva := true;

    perform crm_privado.registrar_auditoria('crear_loop_senal', 'crm_campanas', v_camp.id::text,
      jsonb_build_object('fuente', v_fuente.nombre, 'loop', v_camp.nombre, 'senal_tipo', v_tipo, 'segmento', v_segmento,
        'loop_nuevo', v_creado, 'equipo_de', v_base_nombre, 'personas_equipo', jsonb_array_length(v_equipo)));

    -- Señales de este tipo que llegaron sin regla en los últimos 30 días: ahora sí tienen loop.
    if coalesce((p ->> 'reprocesar_sin_regla')::boolean, true) then
      for v_id in
        select sn.id from public.crm_senales sn
        where sn.producto_id = v_fuente.producto_id and sn.tipo = v_tipo and sn.estado = 'sin_regla'
          and sn.recibida_en > now() - interval '30 days'
          and (v_segmento is null or lower(sn.segmento) = lower(v_segmento))
        order by sn.recibida_en
      loop
        v_estado := crm_privado.procesar_senal(v_id);
        v_reproc := v_reproc || jsonb_build_object(v_estado, coalesce((v_reproc ->> v_estado)::int, 0) + 1);
      end loop;
    end if;
  else
    select c.* into v_camp from public.crm_campanas c where c.id = v_regla.campana_id;
  end if;

  return jsonb_build_object(
    'creado', v_creado, 'regla_creada', v_regla_nueva,
    'campana_id', v_camp.id, 'campana', v_camp.nombre, 'regla_id', v_regla.id,
    'senal_tipo', v_regla.senal_tipo, 'segmento', v_regla.segmento, 'dias_reapertura', v_regla.dias_reapertura,
    'asignacion', v_regla.asignacion, 'equipo_heredado_de', v_base_nombre,
    'equipo', (select coalesce(jsonb_agg(jsonb_build_object('nombre', u.nombre, 'email', u.email, 'cuota', e.cuota)
                                         order by e.cuota desc, u.nombre), '[]'::jsonb)
               from public.crm_campana_equipo e join public.crm_usuarios u on u.id = e.usuario_id
               where e.campana_id = v_camp.id),
    'reprocesadas', v_reproc);
end $$;

revoke all on function public.crm_crear_loop_senal(text, jsonb) from public, anon, authenticated;
grant execute on function public.crm_crear_loop_senal(text, jsonb) to service_role;
