"use client";

// Franja bajo el nombre: la última gestión de este contacto en esta campaña (o aviso de primera llamada).
import { Insignia } from "@/components/ui";
import { CATEGORIAS, fechaHora } from "@/lib/formato";
import type { Gestion } from "@/lib/tipos";
import type { Nombres } from "./HistorialGestiones";

function irAlHistorial() {
  document.getElementById("historial")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export function UltimaGestion({ gestion, nombres }: { gestion: Gestion | null; nombres: Nombres }) {
  if (!gestion) {
    return (
      <div className="rounded-xl border-l-4 border-l-blue-500 bg-white px-4 py-3 text-sm font-semibold text-slate-800 shadow-sm ring-1 ring-slate-200">
        Primera llamada a este contacto
      </div>
    );
  }
  const categoria = CATEGORIAS[gestion.categoria];
  return (
    <section
      aria-label="Última gestión"
      className="rounded-xl border-l-4 border-l-blue-500 bg-white px-4 py-3 shadow-sm ring-1 ring-slate-200"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">Última gestión</span>
        <span className="tabular text-sm font-semibold text-slate-900">{fechaHora(gestion.fecha_hora)}</span>
        <span className="text-sm text-slate-600">{nombres.usuarios[gestion.asesor_id] ?? "Usuario"}</span>
        <Insignia tono={categoria?.tono ?? "gris"}>{nombres.resultados[gestion.resultado_id] ?? categoria?.etiqueta ?? "Resultado"}</Insignia>
      </div>
      <p className="mt-1.5 line-clamp-2 break-words text-sm text-slate-800">{gestion.comentario}</p>
      <button
        type="button" onClick={irAlHistorial}
        className="mt-0.5 inline-flex min-h-11 items-center text-sm font-semibold text-blue-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:pointer-fine:min-h-8"
      >
        Ver historial
      </button>
    </section>
  );
}
