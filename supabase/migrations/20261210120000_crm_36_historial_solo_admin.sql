-- CRM CAS · 36 · El historial (crm_auditoria) solo lo ven los administradores.
drop policy if exists crm_auditoria_ver on public.crm_auditoria;
create policy crm_auditoria_ver on public.crm_auditoria for select to authenticated
  using ((select crm_privado.es_admin()));
