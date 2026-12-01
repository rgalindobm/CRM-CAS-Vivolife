// Lectura del Excel de refuerzos de WhatsApp: ID de suscripción y/o Teléfono, y Fecha (opcional).
import { CAMPOS_BASE, limpiarFecha, limpiarTelefono } from "@/lib/carga";
import type { Celda, Hoja } from "@/lib/excel";
import { detectarFilaEncabezados, normalizar } from "@/lib/excel";

export interface FilaRefuerzo {
  id_suscripcion: string | null;
  telefono: string | null;
  /** AAAA-MM-DD o null si el archivo no la trae. */
  fecha: string | null;
}

export interface LecturaRefuerzos {
  hoja: string;
  columnas: { id: string | null; telefono: string | null; fecha: string | null };
  filas: FilaRefuerzo[];
  conId: number;
  soloTelefono: number;
  sinFecha: number;
  /** Filas sin ID ni teléfono válido: no se envían. */
  omitidas: number;
}

const ALIAS_ID = CAMPOS_BASE.find((c) => c.campo === "id_suscripcion")?.alias ?? ["idsuscripcion", "suscripcion", "id"];
const ALIAS_TELEFONO = CAMPOS_BASE.find((c) => c.campo === "telefono")?.alias ?? ["telefono", "celular", "whatsapp"];
const ALIAS_FECHA = [
  "fecha", "fechaenvio", "fechadeenvio", "fechadelenvio", "fechaenviado", "fechawhatsapp", "fechadewhatsapp",
  "fechamensaje", "fechadelmensaje", "fecharefuerzo", "enviado", "enviadoel", "dia",
];

function textoId(v: Celda | undefined): string | null {
  if (v === null || v === undefined || v instanceof Date) return null;
  const s = (typeof v === "number" ? String(Math.round(v)) : v).trim();
  return s === "" ? null : s;
}

export function leerRefuerzos(hojas: Hoja[]): LecturaRefuerzos {
  const conocidos = [...ALIAS_ID, ...ALIAS_TELEFONO, ...ALIAS_FECHA];
  for (const hoja of hojas) {
    const filaEnc = detectarFilaEncabezados(hoja.filas, conocidos);
    const cruda = hoja.filas[filaEnc] ?? [];
    const encabezados = cruda.map((c) => normalizar(c));
    const buscar = (alias: string[]) => encabezados.findIndex((e) => e !== "" && alias.includes(e));
    const cId = buscar(ALIAS_ID);
    const cTel = buscar(ALIAS_TELEFONO);
    if (cId < 0 && cTel < 0) continue;
    const cFecha = buscar(ALIAS_FECHA);
    const titulo = (i: number) => (i >= 0 ? String(cruda[i] ?? "").trim() || null : null);

    const filas: FilaRefuerzo[] = [];
    let omitidas = 0;
    for (let i = filaEnc + 1; i < hoja.filas.length; i++) {
      const f = hoja.filas[i] ?? [];
      if (f.every((c) => c === null || String(c).trim() === "")) continue;
      const id = cId >= 0 ? textoId(f[cId]) : null;
      const tel = cTel >= 0 ? limpiarTelefono(f[cTel] ?? null) : null;
      if (!id && !tel) {
        omitidas++;
        continue;
      }
      filas.push({ id_suscripcion: id, telefono: tel, fecha: cFecha >= 0 ? limpiarFecha(f[cFecha] ?? null) : null });
    }
    return {
      hoja: hoja.nombre,
      columnas: { id: titulo(cId), telefono: titulo(cTel), fecha: titulo(cFecha) },
      filas,
      conId: filas.filter((x) => x.id_suscripcion).length,
      soloTelefono: filas.filter((x) => !x.id_suscripcion).length,
      sinFecha: filas.filter((x) => !x.fecha).length,
      omitidas,
    };
  }
  throw new Error("No se encontró una columna de \"ID de suscripción\" ni de \"Teléfono\" en el archivo.");
}
