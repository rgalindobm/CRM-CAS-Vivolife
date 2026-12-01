// Códigos de error de Postgres que las pantallas de administración traducen a mensajes propios.
// 23505 = valor repetido (único) · 23503 = el registro está en uso (llave foránea).

/** Código SQLSTATE de un error de Supabase, o null si no lo trae. */
export function codigoError(e: unknown): string | null {
  if (!e || typeof e !== "object") return null;
  const codigo = (e as { code?: unknown }).code;
  return typeof codigo === "string" ? codigo : null;
}
