"use client";

import { Aviso, Boton, Insignia, Tarjeta, useAvisar } from "@/components/ui";
import { ESTADOS_CUPON, fecha } from "@/lib/formato";
import type { Cupon, EstadoCaso } from "@/lib/tipos";

/**
 * Cupón del caso: muestra el código en grande o permite asignar uno.
 * Solo se asigna cuando el caso quedó en «Pagó / renovó» y nadie más lo está gestionando.
 */
export function CuponCaso({ cupon, codigoNuevo, estadoCaso, bloqueadoPorOtro, asignando, cargando, error, onAsignar }: {
  cupon: Cupon | null;
  codigoNuevo: string | null;
  estadoCaso: EstadoCaso;
  bloqueadoPorOtro: boolean;
  asignando: boolean;
  /** La ficha se está actualizando. */
  cargando: boolean;
  /** Error del servidor al asignar, en español. */
  error: string | null;
  onAsignar: () => void;
}) {
  const avisar = useAvisar();
  const codigo = cupon?.codigo ?? codigoNuevo;
  const puedeAsignar = estadoCaso === "recuperado" && !bloqueadoPorOtro;

  async function copiar() {
    if (!codigo) return;
    try {
      await navigator.clipboard.writeText(codigo);
      avisar("Código copiado", "exito");
    } catch {
      avisar("No se pudo copiar. Seleccione el código y cópielo a mano.", "error");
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
      ) : puedeAsignar ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-700">El cliente pagó o renovó: asígnele su cupón y entrégueselo.</p>
            <Boton variante="exito" className="min-h-11" onClick={onAsignar} cargando={asignando} disabled={cargando}>Asignar cupón</Boton>
          </div>
          {error && <Aviso tipo="error">{error}</Aviso>}
        </div>
      ) : (
        <p className="text-sm text-slate-600">
          {bloqueadoPorOtro
            ? "Otra persona está gestionando este contacto. Podrá asignar el cupón cuando lo suelte."
            : "Este contacto todavía no tiene cupón. Se asigna cuando el caso queda en «Pagó / renovó»: registre primero la gestión «Pagó o renovó»."}
        </p>
      )}
    </Tarjeta>
  );
}
