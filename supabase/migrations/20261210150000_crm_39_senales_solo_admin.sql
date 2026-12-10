-- CRM CAS · 39 · La página Señales vuelve a ser solo del administrador.
-- crm_34 había abierto la lectura de fuentes a los supervisores para esa página; se regresa a la regla de crm_19.
-- El escalamiento de casos a los supervisores del loop (crm_34) no cambia.

drop policy if exists crm_fuentes_ver on public.crm_fuentes;
create policy crm_fuentes_ver on public.crm_fuentes for select to authenticated
  using ((select crm_privado.es_admin()) and crm_privado.en_producto_actual(producto_id));
