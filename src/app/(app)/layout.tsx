"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { BotonCodigoFijo } from "@/components/admin/CodigoFijo";
import { Boton, Cargando, ProveedorAvisos, cx } from "@/components/ui";
import { ROLES } from "@/lib/formato";
import { ProveedorPerfil, cerrarSesion, useEstadoPerfil } from "@/lib/perfil";
import type { Rol } from "@/lib/tipos";

const MENU: { href: string; etiqueta: string; roles: Rol[] }[] = [
  { href: "/", etiqueta: "Inicio", roles: ["asesor", "supervisor", "admin"] },
  { href: "/contactos", etiqueta: "Contactos", roles: ["asesor", "supervisor", "admin"] },
  { href: "/campanas", etiqueta: "Campañas", roles: ["asesor", "supervisor", "admin"] },
  { href: "/cupones", etiqueta: "Cupones", roles: ["supervisor", "admin"] },
  { href: "/reportes", etiqueta: "Reportes", roles: ["supervisor", "admin"] },
  { href: "/historial", etiqueta: "Historial", roles: ["supervisor", "admin"] },
  { href: "/usuarios", etiqueta: "Usuarios", roles: ["supervisor", "admin"] },
  { href: "/configuracion", etiqueta: "Configuración", roles: ["admin"] },
];

function Centro({ children }: { children: ReactNode }) {
  return <div className="flex min-h-screen items-center justify-center p-6">{children}</div>;
}

export default function LayoutApp({ children }: { children: ReactNode }) {
  const estado = useEstadoPerfil();
  const ruta = usePathname();
  const [menuAbierto, setMenuAbierto] = useState(false);

  useEffect(() => {
    if (estado.fase === "sin_sesion") window.location.href = "/login";
  }, [estado.fase]);

  if (estado.fase === "cargando" || estado.fase === "sin_sesion") {
    return <Centro><Cargando /></Centro>;
  }
  if (estado.fase === "error") {
    return (
      <Centro>
        <div className="max-w-md text-center">
          <h1 className="text-lg font-semibold">No se pudo cargar su perfil</h1>
          <p className="mt-2 text-sm text-slate-600">{estado.mensaje}</p>
          <Boton className="mt-4" onClick={() => window.location.reload()}>Reintentar</Boton>
        </div>
      </Centro>
    );
  }
  if (estado.fase === "sin_acceso") {
    return (
      <Centro>
        <div className="max-w-md rounded-xl bg-white p-8 text-center shadow-sm ring-1 ring-slate-200">
          <h1 className="text-lg font-semibold text-slate-900">Sin acceso al CRM CAS</h1>
          <p className="mt-2 text-sm text-slate-600">
            El correo <strong>{estado.email}</strong> todavía no está registrado como usuario.
            Pida al administrador que lo agregue en la pantalla Usuarios.
          </p>
          <Boton variante="secundario" className="mt-5" onClick={cerrarSesion}>Cerrar sesión</Boton>
        </div>
      </Centro>
    );
  }

  const { perfil } = estado;
  const enlaces = MENU.filter((m) => m.roles.includes(perfil.rol));
  const activo = (href: string) => (href === "/" ? ruta === "/" : ruta.startsWith(href));

  return (
    <ProveedorPerfil perfil={perfil}>
      <ProveedorAvisos>
        <div className="min-h-screen lg:flex">
          <aside className="bg-slate-900 text-slate-100 lg:fixed lg:inset-y-0 lg:w-56">
            <div className="flex items-center justify-between px-5 py-4">
              <Link href="/" className="text-lg font-bold tracking-tight">CRM CAS</Link>
              <button
                type="button" className="rounded-md px-2 py-1 text-sm ring-1 ring-slate-600 lg:hidden"
                onClick={() => setMenuAbierto((v) => !v)} aria-expanded={menuAbierto}
              >
                Menú
              </button>
            </div>
            <nav className={cx("px-3 pb-3 lg:block", menuAbierto ? "block" : "hidden")}>
              {enlaces.map((m) => (
                <Link
                  key={m.href} href={m.href} onClick={() => setMenuAbierto(false)}
                  className={cx(
                    "mb-1 block rounded-lg px-3 py-2.5 text-sm font-medium",
                    activo(m.href) ? "bg-blue-600 text-white" : "text-slate-300 hover:bg-slate-800 hover:text-white",
                  )}
                >
                  {m.etiqueta}
                </Link>
              ))}
              <div className="mt-4 border-t border-slate-700 px-3 pt-4 text-xs text-slate-400">
                <p className="truncate font-medium text-slate-200">{perfil.nombre}</p>
                <p className="truncate">{perfil.email}</p>
                <p className="mt-0.5">{ROLES[perfil.rol]}</p>
                <button type="button" onClick={cerrarSesion} className="mt-3 text-sm font-medium text-slate-200 underline-offset-2 hover:underline">
                  Cerrar sesión
                </button>
                {perfil.rol === "admin" && <BotonCodigoFijo />}
              </div>
            </nav>
          </aside>
          <main className="min-w-0 flex-1 p-4 sm:p-6 lg:ml-56">
            <div className="mx-auto max-w-7xl">{children}</div>
          </main>
        </div>
      </ProveedorAvisos>
    </ProveedorPerfil>
  );
}
