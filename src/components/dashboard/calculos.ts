// Cálculos derivados del resultado de crm_dashboard, compartidos por el dashboard y los reportes.
import type { DashboardPeriodo } from "@/lib/tipos";

/** Convierte a número lo que venga de la base (los montos pueden llegar como texto). */
export function n(v: number | string | null | undefined): number {
  const x = typeof v === "string" ? Number(v) : v;
  return typeof x === "number" && Number.isFinite(x) ? x : 0;
}

export interface Recuperaciones {
  /** Gestiones "pagó o renovó" dentro del rango. */
  porGestion: number;
  /** Casos que la base confirmó como resueltos en el rango y que habían sido contactados. */
  porBase: number;
  cantidad: number;
  montoPorGestion: number;
  montoPorBase: number;
  monto: number;
}

/** Recuperaciones efectivas del periodo: las registradas en gestión más las confirmadas por la base. */
export function recuperacionesEfectivas(p: DashboardPeriodo): Recuperaciones {
  const porGestion = n(p.recuperaciones);
  const porBase = n(p.resueltos_base?.con_gestion);
  const montoPorGestion = n(p.monto_recuperado);
  const montoPorBase = n(p.resueltos_base?.monto_con_gestion);
  return {
    porGestion,
    porBase,
    cantidad: porGestion + porBase,
    montoPorGestion,
    montoPorBase,
    monto: montoPorGestion + montoPorBase,
  };
}

/** Porcentaje a/b como número (0 si no hay base). */
export function razon(a: number, b: number): number {
  return b > 0 ? (100 * a) / b : 0;
}
