// Ayudas del flujo del ejecutivo (cola, lista de contactos y ficha).
import { fechaHora } from "@/lib/formato";
import type { Categoria, EstadoCaso, Resultado } from "@/lib/tipos";

export type Tono = "gris" | "azul" | "verde" | "ambar" | "rojo" | "morado";

/** Resultado de llamada tal como lo devuelve la base (incluye si exige fecha de próximo contacto). */
export type ResultadoLlamada = Resultado & { requiere_fecha?: boolean };

/** Estados en los que el caso ya salió de la cola. */
export const ESTADOS_FINALES: EstadoCaso[] = [
  "recuperado", "metodo_actualizado", "no_interesado", "cancelado", "agotado", "resuelto", "no_contactar",
];

/** Categorías que dejan el caso en cola (llevan próxima acción y próximo contacto). */
export const CATEGORIAS_NO_FINALES: Categoria[] = ["sin_contacto", "contactado", "seguimiento", "compromiso"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function esUuid(v: string | undefined | null): v is string {
  return !!v && UUID.test(v);
}

/** hh:mm en hora de Guatemala. */
export function hora(v: string | Date | null | undefined): string {
  const t = fechaHora(v);
  return t === "—" ? t : t.slice(-5);
}

/** "hace 3 h", "hace 2 d"… respecto a `ahora` (ambos ISO). Vacío si la fecha es futura. */
export function haceCuanto(v: string | null | undefined, ahora: string): string {
  if (!v) return "";
  const min = Math.floor((new Date(ahora).getTime() - new Date(v).getTime()) / 60000);
  if (!Number.isFinite(min) || min < 1) return "";
  if (min < 60) return `hace ${min} min`;
  if (min < 60 * 24) return `hace ${Math.floor(min / 60)} h`;
  return `hace ${Math.floor(min / (60 * 24))} d`;
}

/** Igual que el servidor: secuencia de 13 a 19 dígitos que pasa Luhn (posible número de tarjeta). */
export function pareceTarjeta(texto: string | null | undefined): boolean {
  if (!texto) return false;
  for (const m of texto.match(/(?:\d[ -]?){13,19}/g) ?? []) {
    const d = m.replace(/\D/g, "");
    if (d.length < 13 || d.length > 19) continue;
    let suma = 0;
    let doble = false;
    for (let i = d.length - 1; i >= 0; i--) {
      let n = Number(d[i]);
      if (doble) {
        n *= 2;
        if (n > 9) n -= 9;
      }
      suma += n;
      doble = !doble;
    }
    if (suma % 10 === 0) return true;
  }
  return false;
}

/**
 * Convierte el texto de un campo de monto.
 * Devuelve null si está vacío, NaN si no es un monto válido (>= 0) y el número con 2 decimales si lo es.
 */
export function aMonto(texto: string): number | null {
  const t = texto.trim().replace(/,/g, "");
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return Number.NaN;
  return Math.round(n * 100) / 100;
}

/** Monto → texto para prellenar un campo. */
export function deMonto(n: number | string | null | undefined): string {
  if (n === null || n === undefined || n === "") return "";
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? v.toFixed(2) : "";
}

/** Lanza el error de una respuesta de Supabase o devuelve sus datos. */
export function datosDe<T>(r: { data: unknown; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data as T;
}

/** Hora actual en milisegundos. Úsela solo en manejadores de eventos, nunca al dibujar. */
export function ahoraMs(): number {
  return Date.now();
}
