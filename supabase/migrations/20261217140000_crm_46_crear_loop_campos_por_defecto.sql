-- crm_46: crm_crear_loop_senal pone los campos extra por defecto también cuando el envío no trae
-- «campos_extra» (jsonb_typeof(null) es null y la condición no se cumplía).
do $parche$
declare d text := pg_get_functiondef('public.crm_crear_loop_senal(text, jsonb)'::regprocedure);
begin
  if strpos(d, $q$      if jsonb_typeof(v_extra) <> 'array' then$q$) = 0 then
    raise exception 'crm_46: no se encontró el texto a cambiar en crm_crear_loop_senal';
  end if;
  execute replace(d, $q$      if jsonb_typeof(v_extra) <> 'array' then$q$,
                     $q$      if v_extra is null or jsonb_typeof(v_extra) <> 'array' then$q$);
end $parche$;
