"use client";

// Menú lateral de la app, con accesos directos a "Mis campañas" bajo «Campañas».
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { BotonCodigoFijo } from "@/components/admin/CodigoFijo";
import { cx } from "@/components/ui";
import { useMisCampanas } from "@/lib/campanas";
import { ROLES, num } from "@/lib/formato";
import { cerrarSesion, usePerfil } from "@/lib/perfil";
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

/** Máximo de campañas que se listan en el menú; si hay más, aparece «Ver todas». */
const MAX_EN_MENU = 8;

/** Lista de "Mis campañas" (activas y pausadas) debajo del enlace «Campañas». */
function MisCampanasMenu({ ruta, alElegir }: { ruta: string; alElegir: () => void }) {
  const { esAdmin, esAsesor } = usePerfil();
  const { campanas, error, recargar } = useMisCampanas();

  if (error && !campanas) {
    return (
      <p className="mb-2 ml-3 border-l border-slate-700 py-1 pl-3 text-xs text-slate-400">
        No se pudieron cargar sus campañas.{" "}
        <button type="button" onClick={() => void recargar()} className="font-medium text-slate-200 underline-offset-2 hover:underline">
          Reintentar
        </button>
      </p>
    );
  }
  // Mientras llega la lista, el menú se dibuja igual (sin la lista).
  if (!campanas) return null;

  const visibles = campanas.filter((c) => c.estado === "activa" || c.estado === "pausada");
  if (visibles.length === 0) {
    // El administrador ve todas las campañas aunque no esté en ningún equipo.
    if (esAdmin) return null;
    return (
      <p className="mb-2 ml-3 border-l border-slate-700 py-1 pl-3 text-xs text-slate-400">
        {campanas.length === 0 ? "Sin campañas asignadas" : "Sin campañas activas"}
      </p>
    );
  }

  const lista = visibles.slice(0, MAX_EN_MENU);
  return (
    <ul aria-label="Mis campañas" className="mb-2 ml-3 space-y-0.5 border-l border-slate-700 pl-2">
      {lista.map((c) => {
        const actual = ruta === `/campanas/${c.id}` || ruta.startsWith(`/campanas/${c.id}/`);
        return (
          <li key={c.id}>
            <Link
              href={`/campanas/${c.id}`} onClick={alElegir} aria-current={actual ? "page" : undefined}
              title={c.nombre}
              className={cx(
                "flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px]",
                actual ? "bg-blue-600 font-semibold text-white" : "text-slate-300 hover:bg-slate-800 hover:text-white",
              )}
            >
              <span className="min-w-0 flex-1 truncate">
                {c.nombre}
                {c.estado === "pausada" && <span className={actual ? "text-blue-100" : "text-slate-500"}> · pausada</span>}
              </span>
              {esAsesor && c.pendientes > 0 && (
                <span
                  className={cx(
                    "tabular shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-semibold",
                    actual ? "bg-white/20 text-white" : "bg-slate-700 text-slate-100",
                  )}
                  title={`${num(c.pendientes)} pendientes`}
                >
                  {num(c.pendientes)}
                  <span className="sr-only"> pendientes</span>
                </span>
              )}
            </Link>
          </li>
        );
      })}
      {visibles.length > MAX_EN_MENU && (
        <li>
          <Link
            href="/campanas" onClick={alElegir}
            className="block rounded-md px-2.5 py-1.5 text-[13px] font-medium text-blue-300 hover:bg-slate-800 hover:text-white"
          >
            Ver todas ({num(visibles.length)})
          </Link>
        </li>
      )}
    </ul>
  );
}

export function MenuLateral() {
  const { perfil } = usePerfil();
  const ruta = usePathname();
  const [abierto, setAbierto] = useState(false);
  const enlaces = MENU.filter((m) => m.roles.includes(perfil.rol));
  const cerrar = () => setAbierto(false);

  // En una campaña concreta se resalta la campaña en la lista; «Campañas» queda marcado más suave.
  const enUnaCampana = /^\/campanas\/(?!nueva(?:\/|$))[^/]+/.test(ruta);
  const activo = (href: string) => (href === "/" ? ruta === "/" : ruta === href || ruta.startsWith(`${href}/`));

  return (
    <aside className="bg-slate-900 text-slate-100 lg:fixed lg:inset-y-0 lg:w-56 lg:overflow-y-auto">
      <div className="flex items-center justify-between px-5 py-4">
        <Link href="/" className="text-lg font-bold tracking-tight">CRM CAS</Link>
        <button
          type="button" className="rounded-md px-2 py-1 text-sm ring-1 ring-slate-600 lg:hidden"
          onClick={() => setAbierto((v) => !v)} aria-expanded={abierto}
        >
          Menú
        </button>
      </div>
      <nav className={cx("px-3 pb-3 lg:block", abierto ? "block" : "hidden")}>
        {enlaces.map((m) => {
          const esCampanas = m.href === "/campanas";
          const marcado = activo(m.href);
          const suave = esCampanas && marcado && enUnaCampana;
          return (
            <div key={m.href}>
              <Link
                href={m.href} onClick={cerrar} aria-current={marcado && !suave ? "page" : undefined}
                className={cx(
                  "mb-1 block rounded-lg px-3 py-2.5 text-sm font-medium",
                  marcado && !suave && "bg-blue-600 text-white",
                  suave && "bg-slate-800 text-white",
                  !marcado && "text-slate-300 hover:bg-slate-800 hover:text-white",
                )}
              >
                {m.etiqueta}
              </Link>
              {esCampanas && <MisCampanasMenu ruta={ruta} alElegir={cerrar} />}
            </div>
          );
        })}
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
  );
}
