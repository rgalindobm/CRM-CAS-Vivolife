"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { usePerfil } from "@/lib/perfil";
import type { Rol } from "@/lib/tipos";

const PLURAL: Record<Rol, string> = { asesor: "asesores", supervisor: "supervisores", admin: "administradores" };

/** Muestra el contenido solo a los roles indicados. La seguridad real la aplica la base de datos. */
export function SoloRol({ roles, children }: { roles: Rol[]; children: ReactNode }) {
  const { rol } = usePerfil();
  if (!roles.includes(rol)) {
    const para = roles.map((r) => PLURAL[r]).join(" y ");
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
        <h1 className="text-base font-semibold text-slate-900">Esta pantalla no está disponible para su rol</h1>
        <p className="mt-1 text-sm text-slate-600">
          Es solo para {para}. Vuelva a Inicio para seguir con su trabajo.
        </p>
        <Link
          href="/"
          className="mt-4 inline-flex min-h-11 items-center justify-center rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          Ir a mi cola
        </Link>
      </div>
    );
  }
  return <>{children}</>;
}
