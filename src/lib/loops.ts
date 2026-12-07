// Colores y prioridad de los loops, para pintarlos igual en la bandeja, la ficha y los tableros.
// Las clases van escritas completas para que Tailwind las incluya.
import type { ColorLoop } from "@/lib/tipos";

export const COLORES_LOOP: Record<ColorLoop, { etiqueta: string; solido: string; suave: string; borde: string; punto: string }> = {
  azul: { etiqueta: "Azul", solido: "bg-blue-600 text-white", suave: "bg-blue-50 text-blue-700 ring-blue-200", borde: "border-l-blue-600", punto: "bg-blue-600" },
  celeste: { etiqueta: "Celeste", solido: "bg-sky-500 text-white", suave: "bg-sky-50 text-sky-700 ring-sky-200", borde: "border-l-sky-500", punto: "bg-sky-500" },
  verde: { etiqueta: "Verde", solido: "bg-emerald-600 text-white", suave: "bg-emerald-50 text-emerald-700 ring-emerald-200", borde: "border-l-emerald-600", punto: "bg-emerald-600" },
  ambar: { etiqueta: "Ámbar", solido: "bg-amber-500 text-slate-900", suave: "bg-amber-50 text-amber-800 ring-amber-200", borde: "border-l-amber-500", punto: "bg-amber-500" },
  violeta: { etiqueta: "Violeta", solido: "bg-violet-600 text-white", suave: "bg-violet-50 text-violet-700 ring-violet-200", borde: "border-l-violet-600", punto: "bg-violet-600" },
  gris: { etiqueta: "Gris", solido: "bg-slate-500 text-white", suave: "bg-slate-100 text-slate-700 ring-slate-300", borde: "border-l-slate-400", punto: "bg-slate-500" },
};
export const CLAVES_COLOR = Object.keys(COLORES_LOOP) as ColorLoop[];
const AUTOMATICOS: ColorLoop[] = ["azul", "celeste", "verde", "ambar", "violeta"];

/** Color del loop: el que eligió el administrador o, si no eligió, uno fijo según su identificador. */
export function colorDeLoop(l: { id: string | null; color: string | null } | null | undefined) {
  if (!l || !l.id) return COLORES_LOOP.gris;
  if (l.color && l.color in COLORES_LOOP) return COLORES_LOOP[l.color as ColorLoop];
  let n = 0;
  for (const c of l.id) n = (n * 31 + c.charCodeAt(0)) % 9973;
  return COLORES_LOOP[AUTOMATICOS[n % AUTOMATICOS.length]];
}

/** Tono de la nota de prioridad según el lugar del loop en el barrido (1.º, 2.º, 3.º…). */
export function clasePrioridad(lugar: number): string {
  if (lugar <= 1) return "bg-blue-800 text-white ring-blue-800";
  if (lugar === 2) return "bg-sky-500 text-white ring-sky-500";
  if (lugar === 3) return "bg-sky-100 text-blue-800 ring-sky-200";
  return "bg-white text-slate-700 ring-slate-300";
}
