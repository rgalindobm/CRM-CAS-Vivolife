-- Borra el escenario de scripts/prueba-permisos.mjs (usuarios prueba.perm.* y campañas "PRUEBA PERMISOS …").
do $$
declare v_camp uuid[]; v_cont uuid[]; v_usr uuid[];
begin
  perform set_config('crm.omitir_auditoria', 'on', true);
  select array_agg(id) into v_camp from public.crm_campanas where nombre like 'PRUEBA PERMISOS%';
  select array_agg(id) into v_usr from public.crm_usuarios where email like 'prueba.perm.%@mibluemedical.com';
  select array_agg(distinct contacto_id) into v_cont from public.crm_campana_contactos where campana_id = any(v_camp);
  alter table public.crm_gestiones disable trigger crm_gestion_inmutable;
  delete from public.crm_gestiones where campana_id = any(v_camp);
  alter table public.crm_gestiones enable trigger crm_gestion_inmutable;
  delete from public.crm_cupones where campana_id = any(v_camp);
  delete from public.crm_refuerzos_whatsapp where campana_id = any(v_camp);
  delete from public.crm_campana_contactos where campana_id = any(v_camp);
  delete from public.crm_cargas where campana_id = any(v_camp);
  delete from public.crm_contactos where id = any(v_cont);
  delete from public.crm_campanas where id = any(v_camp);
  delete from public.crm_auditoria where usuario_id = any(v_usr) or usuario_email like 'prueba.perm.%'
    or entidad_id = any(select x::text from unnest(v_camp) x)
    or (entidad = 'crm_usuarios' and (detalle #>> '{despues,email}' like 'prueba.perm.%' or detalle #>> '{antes,email}' like 'prueba.perm.%'));
  delete from public.crm_usuarios where id = any(v_usr);
  delete from auth.users where email like 'prueba.perm.%@mibluemedical.com';
end $$;
