-- Borra los usuarios de prueba (prueba.*@mibluemedical.com) y las campañas "PRUEBA …"
-- con todos sus contactos, gestiones, cupones y cargas. No toca las campañas reales.
-- Pegar en Supabase → SQL Editor y ejecutar.
do $$
declare v_camp uuid[]; v_cont uuid[]; v_usr uuid[];
begin
  perform set_config('crm.omitir_auditoria', 'on', true);
  perform set_config('crm.interno', 'on', true);
  select array_agg(id) into v_camp from public.crm_campanas where nombre like 'PRUEBA%';
  select array_agg(id) into v_usr from public.crm_usuarios where email like 'prueba.%@mibluemedical.com';
  select array_agg(distinct contacto_id) into v_cont from public.crm_campana_contactos where campana_id = any(v_camp);

  alter table public.crm_gestiones disable trigger crm_gestion_inmutable;
  delete from public.crm_gestiones where campana_id = any(v_camp);
  alter table public.crm_gestiones enable trigger crm_gestion_inmutable;

  delete from public.crm_cupones where campana_id = any(v_camp);
  delete from public.crm_refuerzos_whatsapp where campana_id = any(v_camp);
  delete from public.crm_campana_contactos where campana_id = any(v_camp);
  delete from public.crm_cargas where campana_id = any(v_camp);
  delete from public.crm_contactos k where k.id = any(v_cont)
    and not exists (select 1 from public.crm_campana_contactos cc where cc.contacto_id = k.id);
  delete from public.crm_campanas where id = any(v_camp);
  -- Si un usuario de prueba gestionó contactos reales, sus gestiones lo referencian y no se puede borrar:
  -- en ese caso solo se desactiva (pierde el acceso y su código fijo).
  update public.crm_usuarios u set activo = false where u.id = any(v_usr)
    and exists (select 1 from public.crm_gestiones g where g.asesor_id = u.id);
  delete from public.crm_campana_equipo where usuario_id = any(v_usr);
  delete from public.crm_usuarios u where u.id = any(v_usr)
    and not exists (select 1 from public.crm_gestiones g where g.asesor_id = u.id);
  delete from auth.users a where a.email like 'prueba.%@mibluemedical.com'
    and not exists (select 1 from public.crm_usuarios u where u.auth_user_id = a.id);
end $$;
