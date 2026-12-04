-- CRM CAS · 20 · Las funciones «solo servidor» no las puede ejecutar un usuario con sesión
-- En Supabase toda función nueva de «public» nace con permiso para anon, authenticated y service_role.
-- Las migraciones 17 y 18 lo quitaban a public y anon, pero no a authenticated. Sin la llave de la
-- fuente o del canal no se lograba nada, pero la regla es que el navegador no pueda ni llamarlas.
revoke all on function
  public.crm_recibir_senales(text, jsonb),
  public.crm_agente_siguiente(text, uuid),
  public.crm_agente_resultado(text, uuid, jsonb),
  public.crm_agente_soltar(text, uuid)
from public, anon, authenticated;

grant execute on function
  public.crm_recibir_senales(text, jsonb),
  public.crm_agente_siguiente(text, uuid),
  public.crm_agente_resultado(text, uuid, jsonb),
  public.crm_agente_soltar(text, uuid)
to service_role;
