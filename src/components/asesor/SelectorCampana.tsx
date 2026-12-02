"use client";

// Botones para elegir con qué campaña trabajar en la cola de Inicio.
import { cx } from "@/components/ui";
import type { MiCampana } from "@/lib/campanas";
import { num } from "@/lib/formato";

function Chip({ activo, onClick, children, cuenta }: {
  activo: boolean; onClick: () => void; children: string; cuenta: number;
}) {
  return (
    <button
      type="button" onClick={onClick} aria-pressed={activo}
      className={cx(
        "inline-flex min-h-11 items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold ring-1 ring-inset transition-colors",
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600",
        activo ? "bg-blue-600 text-white ring-blue-600" : "bg-white text-slate-700 ring-slate-300 hover:bg-blue-50 hover:text-blue-800",
      )}
    >
      <span className="max-w-[16rem] truncate">{children}</span>
      <span
        className={cx("tabular rounded-full px-2 py-0.5 text-xs", activo ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700")}
        title={`${num(cuenta)} pendientes`}
      >
        {num(cuenta)}
        <span className="sr-only"> pendientes</span>
      </span>
    </button>
  );
}

/** "Todas mis campañas" + una por campaña, con los pendientes del usuario en cada una. */
export function SelectorCampana({ campanas, valor, onCambio }: {
  campanas: MiCampana[]; valor: string | null; onCambio: (id: string | null) => void;
}) {
  const total = campanas.reduce((s, c) => s + c.pendientes, 0);
  return (
    <section aria-label="Campaña de trabajo" className="mb-4">
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-600">Trabajar en</p>
      <div className="flex flex-wrap gap-2">
        <Chip activo={valor === null} onClick={() => onCambio(null)} cuenta={total}>Todas mis campañas</Chip>
        {campanas.map((c) => (
          <Chip key={c.id} activo={valor === c.id} onClick={() => onCambio(c.id)} cuenta={c.pendientes}>{c.nombre}</Chip>
        ))}
      </div>
    </section>
  );
}
