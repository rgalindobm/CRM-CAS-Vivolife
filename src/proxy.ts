import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Revisión rápida: sin cookie de sesión no se entra a la app.
// La autorización real la hace Supabase (RLS) en cada consulta.
export function proxy(request: NextRequest) {
  const tieneSesion = request.cookies
    .getAll()
    .some((c) => /^sb-.+-auth-token(\.\d+)?$/.test(c.name) && c.value.length > 0);
  if (!tieneSesion) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!login|auth|_next/static|_next/image|favicon.ico|plantillas|.*\\.(?:svg|png|jpg|ico|xlsx|csv)$).*)"],
};
