-- CRM CAS · 37 · Corregir una carga de base: moverla a otro loop o eliminarla.
-- Cada caso guarda ahora la carga que lo creó (carga_origen_id). Para las cargas anteriores se reconstruye por el
-- momento de creación. Mover o eliminar solo toca los casos que esa carga CREÓ; los que solo actualizó no se tocan.
-- Lo puede hacer el administrador o un supervisor del loop. Los casos con llamadas registradas no se mueven, y solo
-- el administrador puede eliminarlos (marcando la opción). Todo queda en el historial.
-- Solo se actúa sobre los casos que siguen en el loop actual de la carga (los que ya se movieron a otro loop no se tocan).

alter table public.crm_campana_contactos
  add column if not exists carga_origen_id uuid references public.crm_cargas (id) on delete set null;
create index if not exists crm_campana_contactos_carga_origen_idx on public.crm_campana_contactos (carga_origen_id);

alter table public.crm_cargas
  add column if not exists eliminada_en timestamptz,
  add column if not exists eliminada_por uuid references public.crm_usuarios (id),
  add column if not exists movida_desde uuid references public.crm_campanas (id) on delete set null,
  add column if not exists movida_en timestamptz,
  add column if not exists movida_por uuid references public.crm_usuarios (id);

-- Reconstruir el origen de los casos ya cargados: casos de carga creados en la ventana de cada carga.
update public.crm_campana_contactos cc set carga_origen_id = k.id
from public.crm_cargas k
where cc.carga_origen_id is null
  and cc.campana_id = k.campana_id
  and coalesce(cc.origen, 'carga') = 'carga'
  and cc.creado_en >= k.iniciado_en - interval '5 seconds'
  and cc.creado_en <= coalesce(k.finalizado_en, k.iniciado_en + interval '2 hours') + interval '5 seconds';

-- Las cargas nuevas marcan los casos que crean.
create or replace function crm_privado.tmp_parchear(p_fn regprocedure, p_viejo text, p_nuevo text)
returns void language plpgsql set search_path = '' as $$
declare v_def text := pg_get_functiondef(p_fn);
begin
  if position(p_viejo in v_def) = 0 then raise exception 'Parche no aplicable en %: %', p_fn, left(p_viejo, 80); end if;
  execute replace(v_def, p_viejo, p_nuevo);
end $$;
select crm_privado.tmp_parchear('public.crm_carga_lote(uuid, jsonb)'::regprocedure,
  $v$    datos_extra, ultima_carga_id)
  select v_carga.campana_id, l.contacto_id,$v$,
  $v$    datos_extra, ultima_carga_id, carga_origen_id)
  select v_carga.campana_id, l.contacto_id,$v$);
select crm_privado.tmp_parchear('public.crm_carga_lote(uuid, jsonb)'::regprocedure,
  $v$l.monto_pendiente, coalesce(l.estado_tarjeta, k.estado_tarjeta), l.extra, p_carga
  from pg_temp.crm_lote l$v$,
  $v$l.monto_pendiente, coalesce(l.estado_tarjeta, k.estado_tarjeta), l.extra, p_carga, p_carga
  from pg_temp.crm_lote l$v$);
drop function crm_privado.tmp_parchear(regprocedure, text, text);

-- Quién puede corregir una carga.
create or replace function crm_privado.puede_corregir_carga(p_carga public.crm_cargas) returns boolean
language sql stable security definer set search_path = '' as $$
  select crm_privado.es_admin() or crm_privado.puede_gestionar(p_carga.campana_id)
$$;

-- Resumen antes de mover o eliminar.
create or replace function public.crm_resumen_carga(p_carga uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare k public.crm_cargas; v jsonb;
begin
  select * into k from public.crm_cargas where id = p_carga;
  if not found or not crm_privado.puede_corregir_carga(k) then
    raise exception 'Carga no encontrada' using errcode = '42501';
  end if;
  with casos as (
    select cc.id, cc.contacto_id,
      exists (select 1 from public.crm_gestiones g where g.campana_contacto_id = cc.id) as con_llamadas,
      exists (select 1 from public.crm_escalamientos e where e.caso_id = cc.id) as con_escalamiento,
      exists (select 1 from public.crm_cupones q where q.campana_contacto_id = cc.id) as con_cupon
    from public.crm_campana_contactos cc where cc.carga_origen_id = p_carga and cc.campana_id = k.campana_id
  )
  select jsonb_build_object(
    'carga_id', k.id, 'archivo', k.archivo, 'campana_id', k.campana_id,
    'campana', (select c.nombre from public.crm_campanas c where c.id = k.campana_id),
    'base_completa', k.base_completa, 'resueltos', k.resueltos, 'actualizados', k.actualizados,
    'eliminada_en', k.eliminada_en,
    'casos', (select count(*) from casos),
    'con_llamadas', (select count(*) from casos where con_llamadas),
    'movibles', (select count(*) from casos where not con_llamadas and not con_escalamiento and not con_cupon),
    'contactos_solo_aqui', (select count(*) from casos s where not exists (
      select 1 from public.crm_campana_contactos x where x.contacto_id = s.contacto_id and x.id <> s.id)))
  into v;
  return v;
end $$;

-- Eliminar los casos que creó una carga.
create or replace function public.crm_eliminar_carga(p_carga uuid, p_confirmacion text, p_incluir_con_llamadas boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare k public.crm_cargas; v_casos uuid[]; v_contactos uuid[]; v_omitidos int; n_gest int; n_cont int;
begin
  select * into k from public.crm_cargas where id = p_carga for update;
  if not found or not crm_privado.puede_corregir_carga(k) then
    raise exception 'Carga no encontrada' using errcode = '42501';
  end if;
  if upper(btrim(coalesce(p_confirmacion, ''))) <> 'ELIMINAR' then raise exception 'Escriba ELIMINAR para confirmar'; end if;
  if k.eliminada_en is not null then raise exception 'Esta carga ya fue eliminada'; end if;
  if k.estado = 'en_proceso' and k.iniciado_en > now() - interval '30 minutes' then
    raise exception 'La carga todavía se está procesando. Espere a que termine';
  end if;
  if p_incluir_con_llamadas and not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede eliminar casos que ya tienen llamadas registradas' using errcode = '42501';
  end if;

  select coalesce(array_agg(cc.id), '{}'), coalesce(array_agg(distinct cc.contacto_id), '{}')
  into v_casos, v_contactos
  from public.crm_campana_contactos cc
  where cc.carga_origen_id = p_carga and cc.campana_id = k.campana_id
    and (p_incluir_con_llamadas or not exists (select 1 from public.crm_gestiones g where g.campana_contacto_id = cc.id));
  select count(*) into v_omitidos from public.crm_campana_contactos cc
  where cc.carga_origen_id = p_carga and cc.campana_id = k.campana_id and not (cc.id = any (v_casos));

  perform set_config('crm.omitir_auditoria', 'on', true);
  perform set_config('crm.interno', 'on', true);
  perform set_config('crm.eliminando_campana', 'on', true);

  delete from public.crm_escalamientos e where e.caso_id = any (v_casos);
  delete from public.crm_gestiones g where g.campana_contacto_id = any (v_casos);
  get diagnostics n_gest = row_count;
  -- Cupones de esos casos: los asignados vuelven a estar disponibles; los canjeados conservan su canje.
  update public.crm_cupones q set
    estado = case when q.estado = 'asignado' then 'disponible' else q.estado end,
    contacto_id = null, campana_contacto_id = null,
    asignado_por = case when q.estado = 'asignado' then null else q.asignado_por end,
    asignado_en = case when q.estado = 'asignado' then null else q.asignado_en end
  where q.campana_contacto_id = any (v_casos);
  delete from public.crm_refuerzos_whatsapp w where w.campana_id = k.campana_id and w.contacto_id = any (v_contactos)
    and not exists (select 1 from public.crm_campana_contactos x where x.campana_id = k.campana_id and x.contacto_id = w.contacto_id and not (x.id = any (v_casos)));
  delete from public.crm_campana_contactos cc where cc.id = any (v_casos);

  -- Contactos que solo existían por esta carga.
  delete from public.crm_cuentas a where a.contacto_id = any (v_contactos)
    and not exists (select 1 from public.crm_campana_contactos x where x.contacto_id = a.contacto_id);
  delete from public.crm_contactos c
  where c.id = any (v_contactos)
    and not exists (select 1 from public.crm_campana_contactos x where x.contacto_id = c.id)
    and not exists (select 1 from public.crm_gestiones g where g.contacto_id = c.id)
    and not exists (select 1 from public.crm_escalamientos e where e.contacto_id = c.id)
    and not exists (select 1 from public.crm_refuerzos_whatsapp w where w.contacto_id = c.id)
    and not exists (select 1 from public.crm_cupones q where q.contacto_id = c.id)
    and not exists (select 1 from public.crm_cuentas a where a.contacto_id = c.id);
  get diagnostics n_cont = row_count;

  update public.crm_cargas set eliminada_en = now(), eliminada_por = crm_privado.yo() where id = p_carga;

  perform set_config('crm.eliminando_campana', 'off', true);
  perform set_config('crm.interno', 'off', true);
  perform set_config('crm.omitir_auditoria', 'off', true);

  perform crm_privado.registrar_auditoria('eliminar_carga', 'crm_campanas', k.campana_id::text,
    jsonb_build_object('carga_id', p_carga, 'archivo', k.archivo, 'casos', coalesce(array_length(v_casos, 1), 0),
      'gestiones', n_gest, 'contactos_borrados', n_cont, 'omitidos_con_llamadas', v_omitidos));

  return jsonb_build_object('casos', coalesce(array_length(v_casos, 1), 0), 'gestiones', n_gest,
    'contactos', n_cont, 'omitidos', v_omitidos);
end $$;

-- Mover los casos que creó una carga a otro loop (los que aún no tienen llamadas, escalamientos ni cupón).
create or replace function public.crm_mover_carga(p_carga uuid, p_destino uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k public.crm_cargas; d public.crm_campanas; n_mov int; n_dup int; n_bloq int; n_quedan int;
begin
  select * into k from public.crm_cargas where id = p_carga for update;
  if not found or not crm_privado.puede_corregir_carga(k) then
    raise exception 'Carga no encontrada' using errcode = '42501';
  end if;
  if k.eliminada_en is not null then raise exception 'Esta carga fue eliminada'; end if;
  if k.estado = 'en_proceso' and k.iniciado_en > now() - interval '30 minutes' then
    raise exception 'La carga todavía se está procesando. Espere a que termine';
  end if;
  select * into d from public.crm_campanas where id = p_destino;
  if not found or not (crm_privado.es_admin() or crm_privado.puede_gestionar(p_destino)) then
    raise exception 'Loop de destino no encontrado o sin permiso' using errcode = '42501';
  end if;
  if d.archivada then raise exception 'El loop de destino está archivado'; end if;
  if d.producto_id is distinct from (select c.producto_id from public.crm_campanas c where c.id = k.campana_id) then
    raise exception 'Solo se puede mover a un loop del mismo producto. Para otro producto elimine la carga y súbala en el loop correcto';
  end if;
  if d.id = k.campana_id then raise exception 'Elija un loop distinto al actual'; end if;

  perform set_config('crm.omitir_auditoria', 'on', true);
  perform set_config('crm.interno', 'on', true);

  -- Ya existen en el destino: no se mueven (quedan en el loop actual).
  select count(*) into n_dup from public.crm_campana_contactos cc
  where cc.carga_origen_id = p_carga and cc.campana_id = k.campana_id
    and exists (select 1 from public.crm_campana_contactos x where x.campana_id = p_destino and x.contacto_id = cc.contacto_id);
  -- Con llamadas, escalamientos o cupón: no se mueven.
  select count(*) into n_bloq from public.crm_campana_contactos cc
  where cc.carga_origen_id = p_carga and cc.campana_id = k.campana_id
    and (exists (select 1 from public.crm_gestiones g where g.campana_contacto_id = cc.id)
      or exists (select 1 from public.crm_escalamientos e where e.caso_id = cc.id)
      or exists (select 1 from public.crm_cupones q where q.campana_contacto_id = cc.id));

  with mov as (
    select cc.id from public.crm_campana_contactos cc
    where cc.carga_origen_id = p_carga and cc.campana_id = k.campana_id
      and not exists (select 1 from public.crm_campana_contactos x where x.campana_id = p_destino and x.contacto_id = cc.contacto_id)
      and not exists (select 1 from public.crm_gestiones g where g.campana_contacto_id = cc.id)
      and not exists (select 1 from public.crm_escalamientos e where e.caso_id = cc.id)
      and not exists (select 1 from public.crm_cupones q where q.campana_contacto_id = cc.id)
  ), quitar_loops as (
    delete from public.crm_caso_loops l using mov where l.caso_id = mov.id returning 1
  )
  update public.crm_campana_contactos cc set
    campana_id = p_destino,
    asesor_id = case when exists (select 1 from public.crm_campana_equipo e where e.campana_id = p_destino and e.usuario_id = cc.asesor_id)
                     then cc.asesor_id end,
    regla_id = null, tomado_por = null, tomado_hasta = null
  from mov where cc.id = mov.id;
  get diagnostics n_mov = row_count;

  select count(*) into n_quedan from public.crm_campana_contactos cc where cc.carga_origen_id = p_carga and cc.campana_id = k.campana_id;
  -- Si se movió todo, la carga pasa a ser del loop de destino (aparece en su pestaña Cargas).
  if n_quedan = 0 then
    update public.crm_cargas set campana_id = p_destino, movida_desde = k.campana_id, movida_en = now(),
      movida_por = crm_privado.yo() where id = p_carga;
  end if;

  perform set_config('crm.interno', 'off', true);
  perform set_config('crm.omitir_auditoria', 'off', true);

  perform crm_privado.registrar_auditoria('mover_carga', 'crm_campanas', k.campana_id::text,
    jsonb_build_object('carga_id', p_carga, 'archivo', k.archivo, 'destino_id', p_destino, 'destino', d.nombre,
      'movidos', n_mov, 'ya_en_destino', n_dup, 'con_actividad', n_bloq));
  return jsonb_build_object('movidos', n_mov, 'ya_en_destino', n_dup, 'con_actividad', n_bloq, 'quedan', n_quedan,
    'destino', d.nombre);
end $$;

revoke all on function public.crm_resumen_carga(uuid) from public, anon;
revoke all on function public.crm_eliminar_carga(uuid, text, boolean) from public, anon;
revoke all on function public.crm_mover_carga(uuid, uuid) from public, anon;
revoke all on function crm_privado.puede_corregir_carga(public.crm_cargas) from public, anon;
grant execute on function crm_privado.puede_corregir_carga(public.crm_cargas) to authenticated;
grant execute on function public.crm_resumen_carga(uuid) to authenticated;
grant execute on function public.crm_eliminar_carga(uuid, text, boolean) to authenticated;
grant execute on function public.crm_mover_carga(uuid, uuid) to authenticated;
