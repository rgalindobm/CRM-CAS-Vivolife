"use client";

// Promoción del cliente: aviso grande en la ficha y etiqueta corta en la bandeja.
import { Boton, cx, useAvisar } from "@/components/ui";
import { fecha } from "@/lib/formato";
import type { Promocion } from "@/lib/promocion";

const vigencia = (v: string) => (/^\d{4}-\d{2}-\d{2}/.test(v) ? fecha(v.slice(0, 10)) : v);

/** Aviso de la ficha: qué ofrecerle al cliente y con qué código. */
export function AvisoPromocion({ promocion }: { promocion: Promocion }) {
  const avisar = useAvisar();
  async function copiar() {
    try {
      await navigator.clipboard.writeText(promocion.codigo ?? "");
      avisar("Código copiado", "exito");
    } catch {
      avisar("No se pudo copiar", "error");
    }
  }
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-emerald-50 px-4 py-3 ring-1 ring-inset ring-emerald-200">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-black uppercase tracking-wider text-emerald-700">Promoción disponible</p>
        <p className="mt-0.5 break-words text-lg font-black leading-snug text-slate-900">{promocion.texto}</p>
        {promocion.vence && <p className="text-xs text-slate-600">Vigencia: {vigencia(promocion.vence)}</p>}
      </div>
      {promocion.codigo && (
        <div className="flex items-center gap-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-emerald-700">Código</p>
            <p className="tabular break-all text-xl font-black text-slate-900">{promocion.codigo}</p>
          </div>
          <Boton variante="secundario" className="min-h-11" onClick={copiar}>Copiar</Boton>
        </div>
      )}
    </div>
  );
}

/** Etiqueta corta para las tarjetas y la tabla de la bandeja. */
export function EtiquetaPromocion({ promocion, className }: { promocion: Promocion; className?: string }) {
  return (
    <span
      title={promocion.codigo ? `${promocion.texto} · Código ${promocion.codigo}` : promocion.texto}
      className={cx("inline-flex max-w-full items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700 ring-1 ring-inset ring-emerald-200", className)}
    >
      <span className="shrink-0 font-black">Promo:</span>
      <span className="truncate">{promocion.texto}</span>
    </span>
  );
}
