// Utilidades del área de campañas.
import { fecha } from "@/lib/formato";
import { supabase } from "@/lib/supabase/client";
import type { Campana, CampoExtra, EstadoCampana } from "@/lib/tipos";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function esUuid(v: string | undefined | null): v is string {
  return typeof v === "string" && UUID.test(v);
}

/** Los campos extra vienen de un jsonb: se descarta lo que no tenga la forma esperada. */
export function camposExtraDe(valor: unknown): CampoExtra[] {
  if (!Array.isArray(valor)) return [];
  return valor.filter(
    (c): c is CampoExtra =>
      typeof c === "object" && c !== null &&
      typeof (c as CampoExtra).clave === "string" && typeof (c as CampoExtra).etiqueta === "string",
  );
}

/** Lee una campaña. Devuelve null si no existe (o si el id de la ruta no es válido). */
export async function leerCampana(id: string): Promise<Campana | null> {
  if (!esUuid(id)) return null;
  const { data, error } = await supabase().from("crm_campanas").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const campana = data as Campana;
  return { ...campana, campos_extra: camposExtraDe(campana.campos_extra) };
}

const ORDEN_ESTADO: Record<EstadoCampana, number> = { activa: 0, pausada: 1, borrador: 2, cerrada: 3 };

/** Activas primero; dentro de cada estado, la más reciente arriba. */
export function ordenarCampanas(lista: Campana[]): Campana[] {
  return [...lista].sort(
    (a, b) =>
      ORDEN_ESTADO[a.estado] - ORDEN_ESTADO[b.estado] ||
      (b.fecha_inicio ?? "").localeCompare(a.fecha_inicio ?? "") ||
      a.nombre.localeCompare(b.nombre, "es"),
  );
}

/** "01/12/2026 – 31/12/2026", "Desde 01/12/2026", "Hasta …" o "Sin fechas". */
export function rangoFechas(inicio: string | null, fin: string | null): string {
  if (inicio && fin) return `${fecha(inicio)} – ${fecha(fin)}`;
  if (inicio) return `Desde ${fecha(inicio)}`;
  if (fin) return `Hasta ${fecha(fin)}`;
  return "Sin fechas";
}

/** Clave de un campo extra a partir de su etiqueta: "Código de cupón" → "codigo_de_cupon". */
export function claveDeEtiqueta(etiqueta: string): string {
  return etiqueta
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Claves que el servidor descarta al cargar porque son datos de tarjeta
 * (misma regla que crm_privado.limpiar_extra). Estos campos no se pueden crear.
 */
export const CLAVE_BLOQUEADA =
  /^(numero_?(de_?)?(la_?)?tarjeta|no_?tarjeta|tarjeta_?numero|card_?number|pan|cvv|cvc|codigo_?de_?seguridad)$/i;

export const TIPOS_CAMPO_EXTRA: Record<CampoExtra["tipo"], string> = {
  texto: "Texto",
  numero: "Número",
  fecha: "Fecha",
};
