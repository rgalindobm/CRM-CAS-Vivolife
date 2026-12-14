-- CRM CAS · 34 · Escalar a los supervisores del loop sin configurar destinos.
-- Un ejecutivo puede escalar sin elegir destino: el caso sigue con él, sube de prioridad y queda en la bandeja
-- «Escalamientos» de los supervisores de ese loop (ya la ven por puede_gestionar), que le dan seguimiento.
-- Además, los supervisores pueden ver (sin editar) las fuentes de señales de los productos donde son supervisores.
create or replace function public.crm_escalar(p_caso uuid, p_destino uuid, p_motivo text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_yo uuid := crm_privado.yo(); v_caso public.crm_campana_contactos;
begin
  if v_yo is null then raise exception 'Sin acceso al CRM' using errcode = '42501'; end if;
  select * into v_caso from public.crm_campana_contactos where id = p_caso;
  if not found or not (crm_privado.puede_gestionar(v_caso.campana_id) or v_caso.asesor_id = v_yo) then
    raise exception 'Contacto no encontrado o no asignado a usted' using errcode = '42501';
  end if;
  -- p_destino vacío = a los supervisores del loop.
  return crm_privado.escalar(p_caso, p_destino, p_motivo, null, v_yo, null);
end $$;

drop policy if exists crm_fuentes_ver on public.crm_fuentes;
create policy crm_fuentes_ver on public.crm_fuentes for select to authenticated using (
  ((select crm_privado.es_admin()) or crm_privado.rol_en_producto(producto_id) = 'supervisor')
  and crm_privado.en_producto_actual(producto_id));
