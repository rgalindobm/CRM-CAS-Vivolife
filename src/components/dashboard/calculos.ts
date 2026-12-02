// Cálculos derivados del resultado de crm_dashboard, compartidos por el dashboard y los reportes.
// Todas las métricas de recuperación y compromiso cuentan CASOS (clientes) distintos, no gestiones.
import type { DashboardFoto, DashboardPeriodo } from "@/lib/tipos";

/** Convierte a número lo que venga de la base (los montos pueden llegar como texto). */
export function n(v: number | string | null | undefined): number {
  const x = typeof v === "string" ? Number(v) : v;
  return typeof x === "number" && Number.isFinite(x) ? x : 0;
}

export interface Recuperaciones {
  /** Casos con al menos una gestión "pagó o renovó" dentro del rango. */
  porGestion: number;
  /** Gestiones "pagó o renovó" del rango (un mismo cliente puede tener varias). */
  gestionesExito: number;
  /** Casos que la base confirmó como resueltos en el rango y que habían sido contactados. */
  porBase: number;
  /** Casos recuperados en total (por gestión + confirmados por la base). */
  cantidad: number;
  montoPorGestion: number;
  montoPorBase: number;
  monto: number;
}

/** Recuperaciones efectivas del periodo: casos registrados en gestión más los confirmados por la base. */
export function recuperacionesEfectivas(p: DashboardPeriodo): Recuperaciones {
  const porGestion = n(p.recuperaciones);
  const porBase = n(p.resueltos_base?.con_gestion);
  const montoPorGestion = n(p.monto_recuperado);
  const montoPorBase = n(p.resueltos_base?.monto_con_gestion);
  return {
    porGestion,
    gestionesExito: Math.max(n(p.gestiones_exito), porGestion),
    porBase,
    cantidad: porGestion + porBase,
    montoPorGestion,
    montoPorBase,
    monto: montoPorGestion + montoPorBase,
  };
}

export interface BaseVigente {
  /** Contactos cargados en la campaña (incluye los que la base ya resolvió). */
  cargados: number;
  /** Casos que la base completa marcó como resueltos (ya no venían en el archivo). */
  resueltos: number;
  /** De los resueltos, los que ya tenían gestión (cuentan como recuperados). */
  resueltosConGestion: number;
  /** Resueltos sin ninguna gestión: salieron de la campaña sin trabajo del equipo. */
  resueltosSinGestion: number;
  /** Base sobre la que se calculan los porcentajes: cargados − resueltos sin gestión. */
  vigente: number;
}

/** Base vigente: los casos que la base resolvió sin gestión no cuentan para los porcentajes. */
export function baseVigente(foto: DashboardFoto): BaseVigente {
  const cargados = n(foto.base);
  const resueltos = n(foto.resueltos);
  const resueltosConGestion = Math.min(n(foto.resueltos_con_gestion), resueltos);
  const resueltosSinGestion = Math.max(0, resueltos - resueltosConGestion);
  return { cargados, resueltos, resueltosConGestion, resueltosSinGestion, vigente: Math.max(0, cargados - resueltosSinGestion) };
}

/** "1 cliente" / "3 clientes". */
export function clientes(cantidad: number, fmt: (x: number) => string = String): string {
  return `${fmt(cantidad)} ${cantidad === 1 ? "cliente" : "clientes"}`;
}

/** Nota cuando hay más gestiones que casos: " (3 gestiones de pago)". Vacía si coinciden. */
export function notaGestiones(gestiones: number, casos: number, que: string, fmt: (x: number) => string = String): string {
  return gestiones > casos ? ` (${fmt(gestiones)} ${gestiones === 1 ? "gestión" : "gestiones"} de ${que})` : "";
}

/** Porcentaje a/b como número (0 si no hay base). */
export function razon(a: number, b: number): number {
  return b > 0 ? (100 * a) / b : 0;
}
