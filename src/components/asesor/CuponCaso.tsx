"use client";

import { Boton, Insignia, Tarjeta, useAvisar } from "@/components/ui";
import { ESTADOS_CUPON, fecha } from "@/lib/formato";
import type { Cupon } from "@/lib/tipos";

/** Cupón del caso: muestra el código en grande o permite asignar uno. */
export function CuponCaso({ cupon, codigoNuevo, asignando, puedeAsignar, onAsignar }: {
  cupon: Cupon | null; codigoNuevo: string | null; asignando: boolean; puedeAsignar: boolean; onAsignar: () => void;
}) {
  const avisar = useAvisar();
  const codigo = cupon?.codigo ?? codigoNuevo;

  async function copiar() {
    if (!codigo) return;
    try {
      await navigator.clipboard.writeText(codigo);
      avisar("Código copiado", "exito");
    } catch {
      avisar("No se pudo copiar", "error");
    }
  }

  return (
    <Tarjeta titulo="Cupón">
      {codigo ? (
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <p className="select-all break-all font-mono text-2xl font-bold text-slate-900">{codigo}</p>
            {cupon && <Insignia tono={ESTADOS_CUPON[cupon.estado].tono}>{ESTADOS_CUPON[cupon.estado].etiqueta}</Insignia>}
            <Boton variante="secundario" className="min-h-11" onClick={copiar}>Copiar</Boton>
          </div>
          {cupon && (
            <p className="mt-2 text-sm text-slate-600">
              {cupon.asignado_en && <>Asignado el {fecha(cupon.asignado_en)}. </>}
              {cupon.estado === "canjeado" && (
                <>Canjeado{cupon.canjeado_en ? ` el ${fecha(cupon.canjeado_en)}` : ""}{cupon.canje_sede ? ` en ${cupon.canje_sede}` : ""}.</>
              )}
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">
            Este contacto todavía no tiene cupón. Asígnelo cuando el cliente pague o renueve.
          </p>
          <Boton variante="exito" className="min-h-11" onClick={onAsignar} cargando={asignando} disabled={!puedeAsignar}>Asignar cupón</Boton>
        </div>
      )}
    </Tarjeta>
  );
}
