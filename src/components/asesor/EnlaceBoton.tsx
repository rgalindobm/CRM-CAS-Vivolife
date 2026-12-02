"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/components/ui";

const VARIANTES = {
  primario: "bg-blue-600 text-white hover:bg-blue-700 focus-visible:outline-blue-600",
  secundario: "bg-white text-slate-800 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 focus-visible:outline-slate-400",
  fantasma: "text-slate-700 hover:bg-slate-100 focus-visible:outline-slate-400",
};
const TAMANOS = {
  // Igual que `Boton`: al menos 44 px de alto en pantallas táctiles.
  sm: "min-h-11 px-3 py-1.5 text-sm sm:pointer-fine:min-h-9",
  md: "min-h-11 px-4 py-2.5 text-sm sm:pointer-fine:min-h-10",
  lg: "px-5 py-3.5 text-base",
};

/** Enlace con aspecto de botón (misma apariencia que `Boton`). */
export function EnlaceBoton({ href, variante = "primario", tamano = "md", className, children }: {
  href: string; variante?: keyof typeof VARIANTES; tamano?: keyof typeof TAMANOS; className?: string; children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className={cx(
        "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg font-semibold transition-colors",
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2",
        VARIANTES[variante], TAMANOS[tamano], className,
      )}
    >
      {children}
    </Link>
  );
}
