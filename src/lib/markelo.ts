// Hoja de Excel para Markelo.app: columnas en el orden y con los nombres que se suben a Markelo.
import type { HojaExcel } from "@/lib/excel";
import { ESTADOS_CASO } from "@/lib/formato";
import type { EstadoCaso } from "@/lib/tipos";

export const COLUMNAS_MARKELO: HojaExcel["columnas"] = [
  { titulo: "nombre", clave: "nombre", ancho: 32 },
  { titulo: "telefono", clave: "telefono", ancho: 14, formato: "texto" },
  { titulo: "telefono2", clave: "telefono2", ancho: 14, formato: "texto" },
  { titulo: "correo", clave: "correo", ancho: 28 },
  { titulo: "id_suscripcion", clave: "id_suscripcion", ancho: 18, formato: "texto" },
  { titulo: "vivo_id", clave: "vivo_id", ancho: 14, formato: "texto" },
  { titulo: "codigo_rechazo", clave: "codigo_rechazo", ancho: 18, formato: "texto" },
  { titulo: "detalle_rechazo", clave: "detalle_rechazo", ancho: 30 },
  { titulo: "procesador", clave: "procesador", ancho: 14 },
  { titulo: "banco_emisor", clave: "banco_emisor", ancho: 22 },
  { titulo: "tipo_tarjeta", clave: "tipo_tarjeta", ancho: 14 },
  { titulo: "ultimos_4", clave: "ultimos_4", ancho: 10, formato: "texto" },
  { titulo: "monto_pendiente", clave: "monto_pendiente", ancho: 16, formato: "numero" },
  { titulo: "fecha_intento", clave: "fecha_intento", ancho: 20, formato: "texto" },
  { titulo: "asesor_asignado", clave: "asesor_asignado", ancho: 26 },
  { titulo: "estado", clave: "estado", ancho: 16 },
  { titulo: "fecha_ingreso", clave: "fecha_ingreso", ancho: 14, formato: "texto" },
];

/** Filas de crm_exportar_markelo → hoja lista para generar el .xlsx (el estado va con su nombre legible). */
export function hojaMarkelo(filas: Record<string, unknown>[]): HojaExcel {
  return {
    nombre: "Markelo",
    columnas: COLUMNAS_MARKELO,
    filas: filas.map((x) => ({ ...x, estado: ESTADOS_CASO[x.estado as EstadoCaso]?.etiqueta ?? x.estado })),
  };
}
