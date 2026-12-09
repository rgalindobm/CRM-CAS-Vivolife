"use client";

// Menú lateral de la app, con accesos directos a "Mis loops" bajo «Loops».
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { BotonCodigoFijo } from "@/components/admin/CodigoFijo";
import { InterruptorArchivados } from "@/components/admin/verArchivados";
import { Marca } from "@/components/marca/Marca";
import { SelectorProducto } from "@/components/navegacion/SelectorProducto";
import { Boton, Modal, cx } from "@/components/ui";
import { useMisCampanas } from "@/lib/campanas";
import { ROLES, num } from "@/lib/formato";
import { cerrarSesion, usePerfil } from "@/lib/perfil";
import { supabase } from "@/lib/supabase/client";
import type { Rol } from "@/lib/tipos";

const MENU: { href: string; etiqueta: string; roles: Rol[] }[] = [
  { href: "/", etiqueta: "Inicio", roles: ["asesor", "supervisor", "admin"] },
  { href: "/contactos", etiqueta: "Contactos", roles: ["asesor", "supervisor", "admin"] },
  // El loop es el loop: equipo, guion, intentos, prioridad y su propia base.
  { href: "/campanas", etiqueta: "Loops", roles: ["asesor", "supervisor", "admin"] },
  { href: "/avances", etiqueta: "Avances", roles: ["supervisor", "admin"] },
  { href: "/resultados", etiqueta: "Resultados", roles: ["admin"] },
  { href: "/escalamientos", etiqueta: "Escalamientos", roles: ["asesor", "supervisor", "admin"] },
  { href: "/senales", etiqueta: "Señales", roles: ["supervisor", "admin"] },
  { href: "/cupones", etiqueta: "Cupones", roles: ["supervisor", "admin"] },
  { href: "/reportes", etiqueta: "Reportes", roles: ["supervisor", "admin"] },
  { href: "/historial", etiqueta: "Historial", roles: ["supervisor", "admin"] },
  { href: "/usuarios", etiqueta: "Usuarios", roles: ["supervisor", "admin"] },
  { href: "/configuracion", etiqueta: "Configuración", roles: ["admin"] },
];

/** Máximo de loops que se listan en el menú; si hay más, aparece «Ver todas». */
const MAX_EN_MENU = 8;

/** Lista de "Mis loops" (activas y pausadas) debajo del enlace «Loops». */
function MisCampanasMenu({ ruta, alElegir }: { ruta: string; alElegir: () => void }) {
  const { esAdmin, esAsesor } = usePerfil();
  const { campanas, error, recargar } = useMisCampanas();

  if (error && !campanas) {
    return (
      <p className="mb-2 ml-3 border-l border-white/20 py-1 pl-3 text-xs text-blue-100">
        No se pudieron cargar sus loops.{" "}
        <button type="button" onClick={() => void recargar()} className="font-medium text-blue-50 underline-offset-2 hover:underline">
          Reintentar
        </button>
      </p>
    );
  }
  // Mientras llega la lista, el menú se dibuja igual (sin la lista).
  if (!campanas) return null;

  const visibles = campanas.filter((c) => c.estado === "activa" || c.estado === "pausada");
  if (visibles.length === 0) {
    // El administrador ve todas los loops aunque no esté en ningún equipo.
    if (esAdmin) return null;
    return (
      <p className="mb-2 ml-3 border-l border-white/20 py-1 pl-3 text-xs text-blue-100">
        {campanas.length === 0 ? "Sin loops asignados" : "Sin loops activos"}
      </p>
    );
  }

  const lista = visibles.slice(0, MAX_EN_MENU);
  return (
    <ul aria-label="Mis loops" className="mb-2 ml-3 space-y-0.5 border-l border-white/20 pl-2">
      {lista.map((c) => {
        const actual = ruta === `/campanas/${c.id}` || ruta.startsWith(`/campanas/${c.id}/`);
        return (
          <li key={c.id}>
            <Link
              href={`/campanas/${c.id}`} onClick={alElegir} aria-current={actual ? "page" : undefined}
              title={c.nombre}
              className={cx(
                "flex min-h-11 items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white lg:pointer-fine:min-h-8",
                actual ? "bg-white font-bold text-blue-600" : "text-blue-100 hover:bg-blue-700 hover:text-white",
              )}
            >
              <span className="min-w-0 flex-1 truncate">
                {c.nombre}
                {c.estado === "pausada" && <span className={actual ? "text-blue-400" : "text-blue-200"}> · pausada</span>}
              </span>
              {esAsesor && c.pendientes > 0 && (
                <span
                  className={cx(
                    "tabular shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-semibold",
                    actual ? "bg-blue-100 text-blue-700" : "bg-blue-700 text-blue-50",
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
            className="flex min-h-11 items-center rounded-md px-2.5 py-1.5 text-[13px] font-medium text-sky-200 hover:bg-blue-700 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white lg:pointer-fine:min-h-8"
          >
            Ver todas ({num(visibles.length)})
          </Link>
        </li>
      )}
    </ul>
  );
}

/** `franja`: hay una franja fija arriba de la app (modo «Mostrar archivados»); el menú queda debajo de ella. */
export function MenuLateral({ franja = false }: { franja?: boolean }) {
  const { perfil } = usePerfil();
  const ruta = usePathname();
  // El menú móvil recuerda en qué ruta se abrió: al navegar a otra, se cierra solo.
  const [abiertoEn, setAbiertoEn] = useState<string | null>(null);
  const abierto = abiertoEn === ruta;
  const enlaces = MENU.filter((m) => m.roles.includes(perfil.rol));
  // Escalamientos pendientes que esta persona puede atender (la base solo devuelve los suyos y los de sus loops).
  const [pendientes, setPendientes] = useState<number | null>(null);
  useEffect(() => {
    let vivo = true;
    void supabase().from("crm_escalamientos").select("id", { count: "exact", head: true }).eq("estado", "pendiente")
      .then(({ count, error }) => { if (vivo && !error) setPendientes(count ?? 0); });
    return () => { vivo = false; };
  }, [ruta]);
  const cerrar = () => setAbiertoEn(null);
  const [salir, setSalir] = useState(false);
  const [saliendo, setSaliendo] = useState<"aqui" | "todos" | null>(null);
  const confirmarSalida = (todos: boolean) => {
    setSaliendo(todos ? "todos" : "aqui");
    void cerrarSesion(todos);
  };

  // En un loop concreta se resalta el loop en la lista; «Loops» queda marcado más suave.
  const enUnaCampana = /^\/campanas\/(?!nueva(?:\/|$))[^/]+/.test(ruta);
  const activo = (href: string) => (href === "/" ? ruta === "/" : ruta === href || ruta.startsWith(`${href}/`));

  return (
    <aside
      className={cx(
        "sticky z-40 bg-blue-600 text-blue-50 lg:fixed lg:bottom-0 lg:w-56 lg:overflow-y-auto",
        franja ? "top-14 sm:top-10 lg:top-10" : "top-0 lg:top-0",
      )}
    >
      <div className="flex items-center justify-between px-5 py-2 lg:py-4">
        <Link href="/" onClick={cerrar} aria-label="Blue Medical · CRM CAS, ir a Inicio" className="flex min-h-11 items-center rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"><Marca oscuro /></Link>
        <button
          type="button" className="min-h-11 min-w-11 rounded-md px-4 text-sm font-medium ring-1 ring-white/40 lg:hidden"
          onClick={() => setAbiertoEn(abierto ? null : ruta)} aria-expanded={abierto} aria-controls="menu-principal"
        >
          {abierto ? "Cerrar" : "Menú"}
        </button>
      </div>
      <SelectorProducto ruta={ruta} />
      <nav
        id="menu-principal"
        className={cx(
          "px-3 pb-3 lg:block",
          abierto ? "block max-h-[calc(100dvh-7.5rem)] overflow-y-auto overscroll-contain lg:max-h-none" : "hidden",
        )}
      >
        {enlaces.map((m) => {
          const esCampanas = m.href === "/campanas";
          const marcado = activo(m.href);
          const suave = esCampanas && marcado && enUnaCampana;
          return (
            <div key={m.href}>
              <Link
                href={m.href} onClick={cerrar} aria-current={marcado && !suave ? "page" : undefined}
                className={cx(
                  "mb-1 flex min-h-11 items-center rounded-full px-4 py-2.5 text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-white",
                  marcado && !suave && "bg-white font-black text-blue-600",
                  suave && "bg-blue-700 text-white",
                  !marcado && "text-blue-100 hover:bg-blue-700 hover:text-white",
                )}
              >
                <span className="min-w-0 flex-1">{m.etiqueta}</span>
                {m.href === "/escalamientos" && (pendientes ?? 0) > 0 && (
                  <span
                    className="tabular ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white"
                    title={`${num(pendientes ?? 0)} escalamientos pendientes`}
                  >
                    {num(pendientes ?? 0)}
                    <span className="sr-only"> pendientes</span>
                  </span>
                )}
              </Link>
              {esCampanas && <MisCampanasMenu ruta={ruta} alElegir={cerrar} />}
            </div>
          );
        })}
        <div className="mt-4 border-t border-white/20 px-3 pt-4 text-xs text-blue-100">
          <p className="truncate font-medium text-blue-50">{perfil.nombre}</p>
          <p className="truncate">{perfil.email}</p>
          <p className="mt-0.5">{ROLES[perfil.rol]}</p>
          <button
            type="button" onClick={() => setSalir(true)}
            className="mt-1 min-h-11 rounded text-sm font-medium text-blue-50 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
          >
            Cerrar sesión
          </button>
          {perfil.rol === "admin" && (
            <>
              <BotonCodigoFijo />
              <InterruptorArchivados oscuro />
            </>
          )}
        </div>
      </nav>
      <Modal
        abierto={salir} titulo="¿Cerrar sesión?" onCerrar={() => setSalir(false)}
        pie={
          <>
            <Boton variante="secundario" onClick={() => setSalir(false)} disabled={saliendo !== null}>Cancelar</Boton>
            <Boton variante="secundario" onClick={() => confirmarSalida(true)} cargando={saliendo === "todos"} disabled={saliendo !== null}>
              En todos mis dispositivos
            </Boton>
            <Boton onClick={() => confirmarSalida(false)} cargando={saliendo === "aqui"} disabled={saliendo !== null}>
              Cerrar aquí
            </Boton>
          </>
        }
      >
        <div className="text-sm text-slate-700">
          <p>«Cerrar aquí» cierra la sesión solo en este equipo.</p>
          <p className="mt-2">
            «En todos mis dispositivos» cierra también la sesión en su celular u otras computadoras
            (úselo si perdió un equipo o entró en uno compartido). Para volver a entrar necesitará un código nuevo
            {perfil.rol === "admin" ? " o su código fijo" : ""}.
          </p>
        </div>
      </Modal>
    </aside>
  );
}
