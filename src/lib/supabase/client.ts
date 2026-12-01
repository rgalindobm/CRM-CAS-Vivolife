import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

let cliente: SupabaseClient | undefined;

/** Cliente de Supabase para el navegador (una sola instancia). La seguridad la aplica RLS. */
export function supabase(): SupabaseClient {
  if (!cliente) {
    cliente = createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    );
  }
  return cliente;
}

/** Convierte un error de Supabase en un mensaje corto para mostrar. */
export function mensajeError(e: unknown): string {
  if (!e) return "Ocurrió un error";
  if (typeof e === "string") return e;
  const m = (e as { message?: string }).message;
  if (!m) return "Ocurrió un error";
  if (/row-level security|permission denied/i.test(m)) return "No tiene permiso para esta acción";
  if (/duplicate key/i.test(m)) return "Ya existe un registro con esos datos";
  if (/Failed to fetch|NetworkError/i.test(m)) return "Sin conexión. Intente de nuevo";
  return m;
}
