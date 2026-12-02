import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

let cliente: SupabaseClient | undefined;

/** Clave de localStorage del modo administrador «Mostrar archivados». */
export const LLAVE_VER_ARCHIVADOS = "crm_ver_archivados";
const CABECERA_ARCHIVADOS = "x-crm-ver-archivados";

/** ¿Está encendido «Mostrar archivados» en este navegador? Nunca lanza error. */
export function verArchivadosActivo(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(LLAVE_VER_ARCHIVADOS) === "on";
  } catch {
    return false;
  }
}

/** Enciende o apaga «Mostrar archivados» (solo lo guarda; quien llama recarga la página). */
export function fijarVerArchivados(activo: boolean): void {
  try {
    if (activo) window.localStorage.setItem(LLAVE_VER_ARCHIVADOS, "on");
    else window.localStorage.removeItem(LLAVE_VER_ARCHIVADOS);
  } catch {
    // Almacenamiento bloqueado: el modo no se puede guardar.
  }
}

/**
 * fetch que agrega la cabecera del modo «Mostrar archivados». El valor se lee en CADA petición
 * (el cliente se crea una sola vez). El servidor ignora la cabecera para cualquier rol que no sea administrador.
 */
function fetchConArchivados(entrada: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  // Solo las consultas a la base de datos (/rest/v1/) llevan la cabecera: las funciones de Supabase
  // (acceso, asistente de IA) tienen su propia lista de cabeceras permitidas y la rechazarían.
  const direccion = typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
  if (!verArchivadosActivo() || !direccion.includes("/rest/v1/")) return fetch(entrada, init);
  const cabeceras = new Headers(init?.headers ?? (entrada instanceof Request ? entrada.headers : undefined));
  cabeceras.set(CABECERA_ARCHIVADOS, "on");
  return fetch(entrada, { ...init, headers: cabeceras });
}

/** Cliente de Supabase para el navegador (una sola instancia). La seguridad la aplica RLS. */
export function supabase(): SupabaseClient {
  if (!cliente) {
    cliente = createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { global: { fetch: fetchConArchivados } },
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
  // Los mensajes propios del CRM (en español) se muestran tal cual, aunque vengan con código de permiso.
  if (/row-level security|permission denied/i.test(m)) return "No tiene permiso para esta acción";
  if (/duplicate key/i.test(m)) return "Ya existe un registro con esos datos";
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "Sin conexión con el CRM. Revise su internet e intente de nuevo";
  if (/JWT expired|session.*not.*found/i.test(m)) return "Su sesión venció. Vuelva a entrar";
  return m;
}
