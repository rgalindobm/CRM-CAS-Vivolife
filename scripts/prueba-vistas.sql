-- Debe devolver 0 filas: toda vista crm_ expuesta en public respeta RLS de quien consulta.
select c.relname as vista_sin_security_invoker
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'v' and c.relname like 'crm\_%'
  and not coalesce(c.reloptions @> array['security_invoker=true'], false);
