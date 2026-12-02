"use client";

// Resumen ("1,825 contactos · página 3 de 37") y botones de página de las listas de contactos.
import { Paginacion } from "@/components/ui";
import { num } from "@/lib/formato";

export function ResumenLista({ total, pagina, porPagina, cargando }: {
  total: number; pagina: number; porPagina: number; cargando?: boolean;
}) {
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  return (
    <p className="mb-2 text-sm font-medium text-slate-700" aria-live="polite">
      {num(total)} {total === 1 ? "contacto" : "contactos"}
      {paginas > 1 && <> · página {num(pagina)} de {num(paginas)}</>}
      {cargando && <span className="ml-2 font-normal text-slate-600">Actualizando…</span>}
    </p>
  );
}

/** Botones Anterior / Siguiente (Paginacion) con tamaño táctil; al cambiar de página vuelve al inicio de la lista. */
export function PiePagina({ pagina, porPagina, total, onCambio }: {
  pagina: number; porPagina: number; total: number; onCambio: (p: number) => void;
}) {
  if (total <= porPagina) return null;
  return (
    <div
      className={[
        "[&>div]:flex-col [&>div]:items-stretch [&>div]:gap-2 [&>div>div]:w-full",
        "[&_button]:min-h-11 [&_button]:flex-1",
        "sm:[&>div]:flex-row sm:[&>div]:items-center sm:[&>div>div]:w-auto sm:[&_button]:flex-none sm:pointer-fine:[&_button]:min-h-9",
      ].join(" ")}
    >
      <Paginacion
        pagina={pagina} porPagina={porPagina} total={total}
        onCambio={(p) => {
          onCambio(p);
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />
    </div>
  );
}
