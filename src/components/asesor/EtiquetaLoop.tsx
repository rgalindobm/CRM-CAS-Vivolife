// Nota de prioridad y nombre del loop, con su color. Se usa en la bandeja, las tarjetas y la ficha.
import { cx } from "@/components/ui";
import { clasePrioridad, colorDeLoop } from "@/lib/loops";
import type { LoopCaso } from "@/lib/tipos";

export function NotaPrioridad({ prioridad, lugar, className }: { prioridad: number; lugar?: number; className?: string }) {
  return (
    <span
      title={`Prioridad ${prioridad}: entre más baja, antes se atiende`}
      className={cx("tabular inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-black ring-1 ring-inset",
        clasePrioridad(lugar ?? prioridad), className)}
    >
      <span className="sr-only">Prioridad </span>{prioridad}
    </span>
  );
}

export function EtiquetaLoop({ loop, suave, className }: { loop: Pick<LoopCaso, "id" | "nombre" | "color">; suave?: boolean; className?: string }) {
  const color = colorDeLoop(loop);
  return (
    <span className={cx("inline-flex max-w-full items-center rounded-full px-3 py-1 text-xs font-bold",
      suave ? cx("ring-1 ring-inset", color.suave) : color.solido, className)}>
      <span className="truncate">{loop.nombre}</span>
    </span>
  );
}

/** Loop principal del caso (con su nota) y, en suave, los demás loops en que está la persona. */
export function LoopsDeCaso({ loops, lugares, compacto }: { loops: LoopCaso[] | null | undefined; lugares?: Map<string, number>; compacto?: boolean }) {
  if (!loops || loops.length === 0) return <span className="text-xs text-slate-500">Sin loop</span>;
  const [principal, ...otros] = loops;
  return (
    <span className={cx("flex items-center gap-1.5", !compacto && "flex-wrap")}>
      <NotaPrioridad prioridad={principal.prioridad} lugar={lugares?.get(principal.id)} />
      <EtiquetaLoop loop={principal} />
      {compacto && otros.length > 0
        ? <span className="text-xs font-bold text-slate-600" title={otros.map((o) => o.nombre).join(" · ")}>+{otros.length}</span>
        : otros.map((o) => <EtiquetaLoop key={o.id} loop={o} suave />)}
    </span>
  );
}
