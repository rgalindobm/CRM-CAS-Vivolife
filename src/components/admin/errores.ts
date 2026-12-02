// Códigos de error de Postgres que las pantallas de administración traducen a mensajes propios.
// 23505 = valor repetido (único) · 23503 = el registro está en uso (llave foránea).

/** Código SQLSTATE de un error de Supabase, o null si no lo trae. */
export function codigoError(e: unknown): string | null {
  if (!e || typeof e !== "object") return null;
  const codigo = (e as { code?: unknown }).code;
  return typeof codigo === "string" ? codigo : null;
}

/**
 * Mensaje en español para errores de las pantallas de administración.
 * 42501 = sin permiso: el servidor ya manda su motivo en español (p. ej. «No puede cambiar su propio rol…»);
 * si viene el texto genérico en inglés, se explica qué hacer.
 */
export function mensajeAdmin(e: unknown, traducir: (e: unknown) => string): string {
  if (codigoError(e) === "42501") {
    const m = (e as { message?: unknown }).message;
    if (typeof m === "string" && m.trim() && !/permission denied|row-level security|not authorized/i.test(m)) return m;
    return "No tiene permiso para este cambio. Si es sobre su propio usuario, pídalo a otro administrador.";
  }
  return traducir(e);
}
