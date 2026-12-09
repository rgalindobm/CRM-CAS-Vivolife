-- CRM CAS · 33 · El administrador puede eliminar loops (campañas) de prueba por completo.
-- Archivar sigue siendo lo indicado para loops reales: no borra nada. Eliminar borra el loop y todo lo que
-- cuelga de él (casos, gestiones, cupones, refuerzos, cargas, escalamientos y reglas), más los contactos que
-- solo existían en esos loops. Pide escribir ELIMINAR y queda una fila en el historial con lo que se borró.

-- Las gestiones siguen siendo inmutables; solo se pueden borrar dentro de crm_eliminar_campanas.
create or replace function crm_privado.gestion_inmutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('crm.eliminando_campana', true), '') = 'on' then
    return old;
  end if;
  raise exception 'Las gestiones no se pueden modificar ni borrar';
end $$;

-- Qué se borraría (para mostrarlo antes de confirmar).
create or replace function public.crm_resumen_eliminar_campanas(p_campanas uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede eliminar loops' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'nombre', c.nombre, 'estado', c.estado, 'archivada', c.archivada,
      'casos', (select count(*) from public.crm_campana_contactos cc where cc.campana_id = c.id),
      'gestiones', (select count(*) from public.crm_gestiones g where g.campana_id = c.id),
      'cupones_usados', (select count(*) from public.crm_cupones q where q.campana_id = c.id and q.estado <> 'disponible'),
      'contactos_solo_aqui', (select count(*) from public.crm_campana_contactos cc
                              where cc.campana_id = c.id and not exists (
                                select 1 from public.crm_campana_contactos x
                                where x.contacto_id = cc.contacto_id and not (x.campana_id = any (p_campanas)))))
    order by c.nombre), '[]'::jsonb)
  into v
  from public.crm_campanas c where c.id = any (coalesce(p_campanas, '{}'));
  return v;
end $$;

create or replace function public.crm_eliminar_campanas(p_campanas uuid[], p_confirmacion text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_resumen jsonb; v_casos uuid[]; v_contactos uuid[];
  n_camp int; n_casos int; n_gest int; n_cont int;
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede eliminar loops' using errcode = '42501';
  end if;
  if upper(btrim(coalesce(p_confirmacion, ''))) <> 'ELIMINAR' then
    raise exception 'Escriba ELIMINAR para confirmar';
  end if;
  if coalesce(array_length(p_campanas, 1), 0) = 0 then raise exception 'Elija al menos un loop'; end if;
  if array_length(p_campanas, 1) > 50 then raise exception 'Elimine como máximo 50 loops a la vez'; end if;

  v_resumen := public.crm_resumen_eliminar_campanas(p_campanas);
  n_camp := jsonb_array_length(v_resumen);
  if n_camp = 0 then raise exception 'Los loops elegidos ya no existen'; end if;

  perform set_config('crm.omitir_auditoria', 'on', true);
  perform set_config('crm.interno', 'on', true);
  perform set_config('crm.eliminando_campana', 'on', true);

  select coalesce(array_agg(cc.id), '{}'), coalesce(array_agg(distinct cc.contacto_id), '{}')
  into v_casos, v_contactos
  from public.crm_campana_contactos cc where cc.campana_id = any (p_campanas);
  n_casos := coalesce(array_length(v_casos, 1), 0);

  delete from public.crm_escalamientos e where e.campana_id = any (p_campanas) or e.caso_id = any (v_casos);
  delete from public.crm_gestiones g where g.campana_id = any (p_campanas);
  get diagnostics n_gest = row_count;
  delete from public.crm_cupones q where q.campana_id = any (p_campanas);
  delete from public.crm_refuerzos_whatsapp w where w.campana_id = any (p_campanas);
  delete from public.crm_campana_contactos cc where cc.campana_id = any (p_campanas);
  delete from public.crm_cargas k where k.campana_id = any (p_campanas);
  delete from public.crm_destinos d where d.campana_id = any (p_campanas);
  delete from public.crm_reglas r where r.campana_id = any (p_campanas);
  delete from public.crm_campanas c where c.id = any (p_campanas);

  -- Contactos que solo existían en estos loops (sin otros casos ni historial).
  with huerfanos as (
    select k.id from public.crm_contactos k
    where k.id = any (v_contactos)
      and not exists (select 1 from public.crm_campana_contactos x where x.contacto_id = k.id)
      and not exists (select 1 from public.crm_gestiones g where g.contacto_id = k.id)
      and not exists (select 1 from public.crm_escalamientos e where e.contacto_id = k.id)
  ), c1 as (
    delete from public.crm_cuentas a using huerfanos h where a.contacto_id = h.id returning 1
  ), c2 as (
    delete from public.crm_refuerzos_whatsapp w using huerfanos h where w.contacto_id = h.id returning 1
  )
  select count(*) into n_cont from huerfanos;
  delete from public.crm_contactos k
  where k.id = any (v_contactos)
    and not exists (select 1 from public.crm_campana_contactos x where x.contacto_id = k.id)
    and not exists (select 1 from public.crm_gestiones g where g.contacto_id = k.id)
    and not exists (select 1 from public.crm_escalamientos e where e.contacto_id = k.id)
    and not exists (select 1 from public.crm_cuentas a where a.contacto_id = k.id)
    and not exists (select 1 from public.crm_refuerzos_whatsapp w where w.contacto_id = k.id);
  get diagnostics n_cont = row_count;

  perform set_config('crm.eliminando_campana', 'off', true);
  perform set_config('crm.interno', 'off', true);
  perform set_config('crm.omitir_auditoria', 'off', true);

  perform crm_privado.registrar_auditoria('eliminar_campanas', 'crm_campanas', null,
    jsonb_build_object('loops', v_resumen, 'casos', n_casos, 'gestiones', n_gest, 'contactos_borrados', n_cont));

  return jsonb_build_object('loops', n_camp, 'casos', n_casos, 'gestiones', n_gest, 'contactos', n_cont);
end $$;

revoke all on function public.crm_resumen_eliminar_campanas(uuid[]) from public, anon;
revoke all on function public.crm_eliminar_campanas(uuid[], text) from public, anon;
grant execute on function public.crm_resumen_eliminar_campanas(uuid[]) to authenticated;
grant execute on function public.crm_eliminar_campanas(uuid[], text) to authenticated;
