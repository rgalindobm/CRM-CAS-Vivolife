-- crm_25 · Una persona en varios loops, una sola bandeja ordenada por prioridad.
--
-- 1. Pertenencia: una persona puede cumplir varios loops del mismo producto. Sigue teniendo UN solo caso abierto
--    (se le llama una vez); `crm_caso_loops` guarda todos los loops en que está. El caso se trabaja bajo su loop
--    principal: el de prioridad más alta (número más bajo). Si sale de ese loop pero sigue en otro, el caso pasa
--    al siguiente; solo se cierra cuando ya no está en ninguno.
-- 2. Orden dentro del loop: por monto (mayor primero, por omisión), por un campo numérico, o por el orden de los
--    valores de un campo (ej. tipo de tarjeta: crédito antes que débito, y dentro de cada uno, mayor monto primero).
-- 3. La cola y la bandeja se barren por prioridad del loop y, dentro, por ese orden.

alter table public.crm_reglas
  add column if not exists orden_modo text not null default 'monto'
    constraint crm_reglas_orden_modo check (orden_modo in ('monto', 'mayor', 'menor', 'valores')),
  add column if not exists orden_campo text,
  add column if not exists orden_valores text[],
  add column if not exists color text
    constraint crm_reglas_color check (color in ('azul', 'celeste', 'verde', 'ambar', 'violeta', 'gris'));

alter table public.crm_campana_contactos add column if not exists orden_loop numeric;

create table if not exists public.crm_caso_loops (
  caso_id uuid not null references public.crm_campana_contactos (id) on delete cascade,
  regla_id uuid not null references public.crm_reglas (id) on delete cascade,
  vigente boolean not null default true,
  monto numeric,
  orden numeric,
  entro_en timestamptz not null default now(),
  salio_en timestamptz,
  primary key (caso_id, regla_id)
);
create index if not exists crm_caso_loops_regla on public.crm_caso_loops (regla_id) where vigente;
create index if not exists crm_cc_cola_prioridad on public.crm_campana_contactos (prioridad, orden_loop)
  where estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso');

revoke all on public.crm_caso_loops from anon, authenticated, public;
grant select on public.crm_caso_loops to authenticated;
alter table public.crm_caso_loops enable row level security;
-- Se ve la pertenencia de los casos que uno puede ver (la política del caso decide).
create policy crm_caso_loops_ver on public.crm_caso_loops for select to authenticated
  using (exists (select 1 from public.crm_campana_contactos cc where cc.id = caso_id));

-- Los casos que ya salieron de un loop quedan registrados en él.
insert into public.crm_caso_loops (caso_id, regla_id, vigente, monto, entro_en)
select cc.id, cc.regla_id, cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso'), cc.monto_pendiente, cc.creado_en
from public.crm_campana_contactos cc where cc.regla_id is not null
on conflict do nothing;

-- ---------------------------------------------------------------- orden dentro del loop
-- Número con el que se ordena a la persona dentro de su loop: menor = se atiende antes. Sin dato = al final.
create or replace function crm_privado.orden_en_loop(r public.crm_reglas, p_datos jsonb, p_monto numeric)
returns numeric language plpgsql stable set search_path = '' as $$
declare v_txt text := btrim(coalesce(p_datos ->> coalesce(r.orden_campo, ''), '')); v_pos int;
begin
  case r.orden_modo
    when 'mayor' then return -crm_privado.a_numero(v_txt);
    when 'menor' then return crm_privado.a_numero(v_txt);
    when 'valores' then
      select min(i) into v_pos from unnest(coalesce(r.orden_valores, '{}')) with ordinality as t(v, i)
      where lower(btrim(t.v)) = lower(v_txt);
      -- Dentro de cada valor, mayor monto primero. Los valores fuera de la lista van al final.
      return coalesce(v_pos, 999) * 1000000000000::numeric - coalesce(p_monto, 0);
    else return -p_monto;
  end case;
end $$;

-- Fija el loop principal de cada caso: el vigente de prioridad más alta. Quien llama pone `crm.interno`.
create or replace function crm_privado.casos_loop_principal(p_casos uuid[])
returns void language sql security definer set search_path = '' as $$
  update public.crm_campana_contactos cc set
    regla_id = m.regla_id,
    -- Un caso que un canal calificó conserva su prioridad 1 aunque su loop sea de menor prioridad.
    prioridad = case when cc.calificado_en is not null then least(cc.prioridad, m.prioridad) else m.prioridad end,
    orden_loop = m.orden,
    senal_tipo = m.senal_tipo,
    monto_pendiente = coalesce(m.monto, cc.monto_pendiente)
  from (
    select distinct on (l.caso_id) l.caso_id, l.regla_id, l.orden, l.monto, g.prioridad, g.senal_tipo
    from public.crm_caso_loops l
    join public.crm_reglas g on g.id = l.regla_id
    where l.vigente and l.caso_id = any (p_casos)
    order by l.caso_id, g.prioridad, g.creado_en, g.id) m
  where cc.id = m.caso_id
    and (cc.regla_id, cc.prioridad, cc.orden_loop, cc.senal_tipo, cc.monto_pendiente) is distinct from
        (m.regla_id, case when cc.calificado_en is not null then least(cc.prioridad, m.prioridad) else m.prioridad end,
         m.orden, m.senal_tipo, coalesce(m.monto, cc.monto_pendiente));
$$;

-- La persona del caso está en el loop. `p_reiniciar`: el caso se reabrió, sus loops anteriores ya no cuentan.
create or replace function crm_privado.caso_en_loop(p_caso uuid, p_regla uuid, p_monto numeric, p_datos jsonb, p_reiniciar boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.crm_reglas;
begin
  select * into r from public.crm_reglas where id = p_regla;
  if p_reiniciar then
    update public.crm_caso_loops set vigente = false, salio_en = now() where caso_id = p_caso and regla_id <> p_regla and vigente;
  end if;
  insert into public.crm_caso_loops (caso_id, regla_id, monto, orden)
  values (p_caso, p_regla, p_monto, crm_privado.orden_en_loop(r, p_datos, p_monto))
  on conflict (caso_id, regla_id) do update set
    entro_en = case when public.crm_caso_loops.vigente then public.crm_caso_loops.entro_en else now() end,
    vigente = true, salio_en = null,
    monto = coalesce(excluded.monto, public.crm_caso_loops.monto),
    orden = crm_privado.orden_en_loop(r, p_datos, coalesce(excluded.monto, public.crm_caso_loops.monto));
  perform crm_privado.casos_loop_principal(array[p_caso]);
end $$;

-- Loops vigentes de un caso, del más al menos prioritario, para pintarlos en la bandeja.
create or replace function crm_privado.loops_de_caso(p_caso uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'nombre', g.nombre, 'color', g.color, 'prioridad', g.prioridad,
           'familia', g.familia) order by g.prioridad, g.creado_en, g.id), '[]'::jsonb)
  from public.crm_caso_loops l join public.crm_reglas g on g.id = l.regla_id
  where l.caso_id = p_caso and l.vigente
$$;

-- ---------------------------------------------------------------- la señal registra la pertenencia
do $$
declare v_def text; v_nuevo text;
begin
  v_def := pg_get_functiondef('crm_privado.procesar_senal(uuid)'::regprocedure);

  -- Si la persona ya tiene un caso abierto de otro loop del mismo producto (en otra campaña), se usa ese:
  -- no se abre un segundo caso para llamarla dos veces.
  v_nuevo := replace(v_def,
    'where cc.campana_id = r.campana_id and cc.contacto_id = v_contacto for update;',
    'where cc.campana_id = r.campana_id and cc.contacto_id = v_contacto for update;
    if v_caso.id is null or v_caso.estado not in (''nuevo'', ''en_gestion'', ''seguimiento'', ''compromiso'') then
      select cc.* into v_otro from public.crm_campana_contactos cc
      join public.crm_campanas c2 on c2.id = cc.campana_id and c2.producto_id = s.producto_id
        and c2.estado in (''activa'', ''pausada'') and not c2.archivada
      where cc.contacto_id = v_contacto and cc.campana_id <> r.campana_id and cc.regla_id is not null
        and cc.estado in (''nuevo'', ''en_gestion'', ''seguimiento'', ''compromiso'')
      order by cc.prioridad, cc.creado_en limit 1 for update of cc;
      if v_otro.id is not null then v_caso := v_otro; end if;
    end if;');
  if v_nuevo = v_def then raise exception 'crm_25: no se encontró dónde buscar el caso de otro loop'; end if;
  v_def := v_nuevo;

  v_nuevo := replace(v_def, 'v_caso public.crm_campana_contactos;',
    'v_caso public.crm_campana_contactos;
  v_otro public.crm_campana_contactos;');
  if v_nuevo = v_def then raise exception 'crm_25: no se encontró la declaración del caso'; end if;
  v_def := v_nuevo;

  v_nuevo := replace(v_def,
    'perform set_config(''crm.omitir_auditoria'', ''off'', true);
  perform set_config(''crm.interno'', ''off'', true);

  update public.crm_senales set',
    'if v_estado in (''caso_creado'', ''caso_actualizado'', ''caso_reabierto'') then
    perform crm_privado.caso_en_loop(v_caso.id, r.id, s.monto, s.datos, v_estado = ''caso_reabierto'');
  end if;
  perform set_config(''crm.omitir_auditoria'', ''off'', true);
  perform set_config(''crm.interno'', ''off'', true);

  update public.crm_senales set');
  if v_nuevo = v_def then raise exception 'crm_25: no se encontró el cierre de procesar_senal'; end if;
  execute v_nuevo;
end $$;

-- ---------------------------------------------------------------- salir de un loop
-- Antes: quien dejaba de cumplir el filtro se cerraba. Ahora sale de ese loop y, si sigue en otro, el caso continúa.
create or replace function crm_privado.loop_salidas(p_regla uuid, p_producto uuid, p_cond text)
returns int language plpgsql security definer set search_path = '' as $$
declare v_casos uuid[]; v_cerrar uuid[]; v_n int := 0;
begin
  execute format(
    'with fuera as (
       update public.crm_caso_loops l set vigente = false, salio_en = now()
       from public.crm_campana_contactos cc
       where l.regla_id = %L and l.vigente and cc.id = l.caso_id
         and cc.estado in (''nuevo'', ''en_gestion'', ''seguimiento'', ''compromiso'')
         and not exists (
           select 1 from public.crm_cuentas a join public.crm_base b on b.producto_id = a.producto_id and b.id_externo = a.id_externo
           where a.contacto_id = cc.contacto_id and a.producto_id = %L and b.vigente and %s)
       returning l.caso_id)
     select array_agg(caso_id) from fuera', p_regla, p_producto, p_cond) into v_casos;
  if v_casos is null then return 0; end if;

  select array_agg(c) into v_cerrar from unnest(v_casos) c
  where not exists (select 1 from public.crm_caso_loops l where l.caso_id = c and l.vigente);
  if v_cerrar is not null then
    update public.crm_campana_contactos cc set estado = 'resuelto', resuelto_en = now(), proximo_contacto_en = null,
      tomado_por = null, tomado_hasta = null,
      datos_extra = cc.datos_extra || jsonb_build_object('Salió del loop', to_char(now() at time zone 'America/Guatemala', 'DD/MM/YYYY'))
    where cc.id = any (v_cerrar);
    get diagnostics v_n = row_count;
  end if;
  perform crm_privado.casos_loop_principal(v_casos);
  return v_n;
end $$;

do $$
declare v_def text; v_ini int; v_fin int; v_nuevo text;
begin
  v_def := pg_get_functiondef('crm_privado.loop_recalcular(uuid)'::regprocedure);
  v_ini := position('  execute format(
    ''update public.crm_campana_contactos cc set estado = ''''resuelto''''' in v_def);
  v_fin := position('  get diagnostics v_salen = row_count;' in v_def);
  if v_ini = 0 or v_fin = 0 or v_fin < v_ini then raise exception 'crm_25: no se encontró el cierre de casos de loop_recalcular'; end if;
  v_nuevo := substr(v_def, 1, v_ini - 1)
    || '  v_salen := crm_privado.loop_salidas(p_regla, r.producto_id, v_cond);' || chr(10)
    || substr(v_def, v_fin + length('  get diagnostics v_salen = row_count;') + 1);
  execute v_nuevo;
end $$;

-- ---------------------------------------------------------------- la cola se barre por prioridad y orden del loop
do $$
declare f regprocedure; v_def text; v_nuevo text;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('crm_tomar_siguiente', 'crm_agente_siguiente', 'crm_agente_lote') loop
    v_def := pg_get_functiondef(f);
    v_nuevo := replace(v_def, 'order by cc.prioridad, ', 'order by cc.prioridad, cc.orden_loop nulls last, ');
    if v_nuevo = v_def then raise exception 'crm_25: % no ordena por prioridad', f; end if;
    execute v_nuevo;
  end loop;
end $$;

-- Al cambiar la prioridad de un loop, sus casos abiertos se reordenan en el acto.
create or replace function crm_privado.regla_prioridad_cambio() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_casos uuid[];
begin
  select array_agg(l.caso_id) into v_casos
  from public.crm_caso_loops l join public.crm_campana_contactos cc on cc.id = l.caso_id
  where l.regla_id = new.id and l.vigente and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso');
  if v_casos is not null then
    perform set_config('crm.omitir_auditoria', 'on', true);
    perform set_config('crm.interno', 'on', true);
    perform crm_privado.casos_loop_principal(v_casos);
    perform set_config('crm.omitir_auditoria', 'off', true);
    perform set_config('crm.interno', 'off', true);
  end if;
  return null;
end $$;
drop trigger if exists crm_reglas_prioridad on public.crm_reglas;
create trigger crm_reglas_prioridad after update of prioridad on public.crm_reglas
  for each row when (old.prioridad is distinct from new.prioridad) execute function crm_privado.regla_prioridad_cambio();

-- ---------------------------------------------------------------- configurar el orden y el color
create or replace function public.crm_guardar_orden_loop(
  p_regla uuid, p_modo text, p_campo text default null, p_valores text[] default null, p_color text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.crm_reglas; v_casos uuid[];
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede cambiar el orden de un loop' using errcode = '42501';
  end if;
  if p_modo not in ('monto', 'mayor', 'menor', 'valores') then raise exception 'Forma de ordenar no válida'; end if;
  if p_modo <> 'monto' and nullif(btrim(coalesce(p_campo, '')), '') is null then
    raise exception 'Elija el campo por el que se ordena';
  end if;
  if p_modo = 'valores' and coalesce(array_length(p_valores, 1), 0) = 0 then
    raise exception 'Indique el orden de los valores (el primero se atiende antes)';
  end if;
  update public.crm_reglas set
    orden_modo = p_modo,
    orden_campo = case when p_modo = 'monto' then null else btrim(p_campo) end,
    orden_valores = case when p_modo = 'valores' then p_valores end,
    color = nullif(btrim(coalesce(p_color, '')), '')
  where id = p_regla and accion = 'abrir'
  returning * into r;
  if not found then raise exception 'Loop no encontrado'; end if;

  -- Reordena a quienes ya están en el loop, con los datos más recientes de su cuenta.
  with nuevo as (
    update public.crm_caso_loops l set orden = crm_privado.orden_en_loop(r, coalesce(a.datos, '{}'::jsonb), l.monto)
    from public.crm_campana_contactos cc
    left join public.crm_cuentas a on a.contacto_id = cc.contacto_id and a.producto_id = r.producto_id
    where l.regla_id = p_regla and l.vigente and cc.id = l.caso_id
      and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
    returning l.caso_id)
  select array_agg(caso_id) into v_casos from nuevo;
  if v_casos is not null then
    perform set_config('crm.omitir_auditoria', 'on', true);
    perform set_config('crm.interno', 'on', true);
    perform crm_privado.casos_loop_principal(v_casos);
    perform set_config('crm.omitir_auditoria', 'off', true);
    perform set_config('crm.interno', 'off', true);
  end if;
  perform crm_privado.registrar_auditoria('orden_loop', 'crm_reglas', p_regla::text,
    jsonb_build_object('modo', p_modo, 'campo', p_campo, 'valores', p_valores, 'color', p_color));
end $$;

-- ---------------------------------------------------------------- vista de casos: orden y loops
do $$
declare v_def text; v_nuevo text;
begin
  v_def := pg_get_viewdef('public.crm_v_casos'::regclass);
  v_nuevo := regexp_replace(v_def, 'AS calificado_por\s+FROM',
    'AS calificado_por, cc.orden_loop, crm_privado.loops_de_caso(cc.id) AS loops FROM');
  if v_nuevo = v_def then raise exception 'crm_25: no se pudo ampliar crm_v_casos'; end if;
  -- OJO: `create or replace view` sin WITH borra las opciones; sin security_invoker la vista se salta RLS.
  execute 'create or replace view public.crm_v_casos with (security_invoker = true) as ' || v_nuevo;
end $$;

-- ---------------------------------------------------------------- mi bandeja, por loop
-- Lo que el usuario tiene pendiente y lo que puede tomar de la cola, agrupado por loop y en orden de barrido.
create or replace function public.crm_mi_bandeja_loops()
returns table (regla_id uuid, nombre text, color text, prioridad int, familia text, descripcion text,
               mios bigint, disponibles bigint, valor numeric)
language sql stable security definer set search_path = '' as $$
  select g.id, coalesce(g.nombre, 'Sin loop'), g.color, coalesce(g.prioridad, min(cc.prioridad)), g.familia, g.descripcion,
    count(*) filter (where cc.asesor_id = crm_privado.yo()),
    count(*) filter (where cc.asesor_id is null),
    coalesce(sum(cc.monto_pendiente), 0)
  from public.crm_campana_contactos cc
  join public.crm_campanas c on c.id = cc.campana_id and c.estado = 'activa' and not c.archivada
  join public.crm_contactos k on k.id = cc.contacto_id and not k.no_contactar
  left join public.crm_reglas g on g.id = cc.regla_id
  where cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
    and crm_privado.yo() is not null
    and crm_privado.rol_en_producto(c.producto_id) is not null
    and crm_privado.en_producto_actual(c.producto_id)
    and (cc.asesor_id = crm_privado.yo()
      or (cc.asesor_id is null and (cc.proximo_contacto_en is null or cc.proximo_contacto_en <= now())
          and exists (select 1 from public.crm_campana_equipo e where e.campana_id = cc.campana_id and e.usuario_id = crm_privado.yo())))
  group by g.id
  order by 4, 2
$$;

-- ---------------------------------------------------------------- tablero de loops: color, orden y compartidos
drop function if exists public.crm_tablero_loops();
create function public.crm_tablero_loops()
returns table(regla_id uuid, nombre text, familia text, descripcion text, senal_tipo text, segmento text, activa boolean,
  producto_id uuid, producto text, campana_id uuid, campana text, canal text, personas bigint, valor_mensual numeric,
  sin_gestionar bigint, gestionados bigint, contactados bigint, en_seguimiento bigint, denegados bigint, recuperados bigint,
  agotados bigint, escalados bigint, monto_recuperado numeric, ultima_senal timestamptz, prioridad int, asignacion text,
  traspaso_a_humano boolean, con_canal bigint, calificados bigint,
  color text, orden_modo text, orden_campo text, orden_valores text[], en_otro_loop bigint)
language sql stable security definer set search_path = '' as $$
  select g.id, g.nombre, g.familia, g.descripcion, g.senal_tipo, g.segmento, g.activa,
    g.producto_id, p.nombre, g.campana_id, c.nombre, ca.nombre,
    count(cc.id),
    coalesce(sum(cc.monto_pendiente), 0),
    count(cc.id) filter (where cc.intentos = 0 and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')),
    count(cc.id) filter (where cc.intentos > 0),
    count(cc.id) filter (where cc.contactado),
    count(cc.id) filter (where cc.estado in ('seguimiento', 'compromiso')),
    count(cc.id) filter (where cc.estado in ('no_interesado', 'cancelado', 'no_contactar')),
    count(cc.id) filter (where cc.estado in ('recuperado', 'metodo_actualizado')),
    count(cc.id) filter (where cc.estado = 'agotado'),
    count(cc.id) filter (where cc.escalado_en is not null),
    coalesce(sum(cc.monto_recuperado), 0),
    max(cc.ultima_senal_en),
    g.prioridad, g.asignacion, g.traspaso_a_humano,
    count(cc.id) filter (where crm_privado.es_canal(cc.asesor_id)
                         and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')),
    count(cc.id) filter (where cc.calificado_en is not null),
    g.color, g.orden_modo, g.orden_campo, g.orden_valores,
    -- Personas que cumplen este loop pero se están trabajando bajo otro de mayor prioridad.
    (select count(*) from public.crm_caso_loops l join public.crm_campana_contactos x on x.id = l.caso_id
     where l.regla_id = g.id and l.vigente and x.regla_id is distinct from g.id
       and x.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso'))
  from public.crm_reglas g
  join public.crm_productos p on p.id = g.producto_id
  join public.crm_campanas c on c.id = g.campana_id
  left join public.crm_canales ca on ca.id = g.canal_id
  left join public.crm_campana_contactos cc on cc.regla_id = g.id
  where g.accion = 'abrir'
    and crm_privado.puede_gestionar(g.campana_id)
    and crm_privado.en_producto_actual(g.producto_id)
    and (not c.archivada or crm_privado.ver_archivados())
  group by g.id, p.nombre, c.nombre, ca.nombre
  order by p.nombre, g.prioridad, g.familia, g.nombre
$$;

revoke all on function public.crm_guardar_orden_loop(uuid, text, text, text[], text), public.crm_mi_bandeja_loops(),
  public.crm_tablero_loops() from public, anon;
grant execute on function public.crm_guardar_orden_loop(uuid, text, text, text[], text), public.crm_mi_bandeja_loops(),
  public.crm_tablero_loops() to authenticated, service_role;
revoke all on function crm_privado.orden_en_loop(public.crm_reglas, jsonb, numeric), crm_privado.casos_loop_principal(uuid[]),
  crm_privado.caso_en_loop(uuid, uuid, numeric, jsonb, boolean), crm_privado.loop_salidas(uuid, uuid, text),
  crm_privado.regla_prioridad_cambio(), crm_privado.loops_de_caso(uuid) from public, anon, authenticated;
grant execute on function crm_privado.loops_de_caso(uuid) to authenticated, service_role;
