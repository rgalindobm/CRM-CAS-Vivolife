-- Borra el escenario de scripts/prueba-seguridad.mjs (usuarios prueba.seg.*, campañas "PRUEBA Seguridad …" y contactos SEG-*).
-- Pegar en Supabase → SQL Editor. No toca nada real.
do $$
declare v_camp uuid[]; v_cont uuid[]; v_usr uuid[];
begin
  perform set_config('crm.omitir_auditoria', 'on', true);
  perform set_config('crm.interno', 'on', true);
  select array_agg(id) into v_camp from public.crm_campanas where nombre like 'PRUEBA Seguridad %';
  select array_agg(id) into v_usr from public.crm_usuarios where email like 'prueba.seg.%@mibluemedical.com';
  select array_agg(id) into v_cont from public.crm_contactos where id_suscripcion like 'SEG-%';
  alter table public.crm_gestiones disable trigger crm_gestion_inmutable;
  delete from public.crm_gestiones where campana_id = any(v_camp) or contacto_id = any(v_cont);
  alter table public.crm_gestiones enable trigger crm_gestion_inmutable;
  delete from public.crm_cupones where campana_id = any(v_camp);
  delete from public.crm_refuerzos_whatsapp where campana_id = any(v_camp);
  delete from public.crm_campana_contactos where campana_id = any(v_camp) or contacto_id = any(v_cont);
  delete from public.crm_cargas where campana_id = any(v_camp);
  delete from public.crm_contactos where id = any(v_cont);
  delete from public.crm_campana_equipo where campana_id = any(v_camp) or usuario_id = any(v_usr);
  delete from public.crm_campanas where id = any(v_camp);
  delete from public.crm_auditoria where usuario_id = any(v_usr) or usuario_email like 'prueba.seg.%'
    or entidad_id = any(select x::text from unnest(v_camp) x) or entidad_id = any(select x::text from unnest(v_usr) x);
  delete from public.crm_usuarios where id = any(v_usr);
  delete from auth.users where email like 'prueba.seg.%@mibluemedical.com';
end $$;
