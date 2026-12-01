// Lectura y escritura de Excel/CSV en el navegador. Las librerías se cargan solo cuando se usan.

export type Celda = string | number | Date | null;
export interface Hoja {
  nombre: string;
  /** Matriz de celdas tal como vienen en el archivo (fila 0 = primera fila). */
  filas: Celda[][];
}

function valorCelda(v: unknown): Celda {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === "number") return v;
  if (typeof v === "string") return v.trim() === "" ? null : v.trim();
  if (typeof v === "boolean") return v ? "sí" : "no";
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if ("result" in o) return valorCelda(o.result); // fórmula
    if ("richText" in o && Array.isArray(o.richText)) {
      return valorCelda((o.richText as { text: string }[]).map((t) => t.text).join(""));
    }
    if ("text" in o) return valorCelda(o.text); // hipervínculo
    if ("error" in o) return null;
  }
  return String(v);
}

/** Lee un .xlsx o .csv y devuelve sus hojas como matrices. */
export async function leerLibro(archivo: File): Promise<Hoja[]> {
  const nombre = archivo.name.toLowerCase();
  if (nombre.endsWith(".csv") || nombre.endsWith(".txt")) {
    const Papa = (await import("papaparse")).default;
    // Excel suele guardar los CSV en Latin-1: si no es UTF-8 válido, se lee como windows-1252.
    const bytes = await archivo.arrayBuffer();
    let texto: string;
    try {
      texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      texto = new TextDecoder("windows-1252").decode(bytes);
    }
    texto = texto.replace(/^\uFEFF/, "");
    const r = Papa.parse<string[]>(texto, { skipEmptyLines: false });
    return [{ nombre: archivo.name, filas: r.data.map((f) => f.map((c) => valorCelda(c))) }];
  }
  if (nombre.endsWith(".xls")) {
    throw new Error("El formato .xls antiguo no se admite. Guarde el archivo como .xlsx o .csv.");
  }
  const ExcelJS = (await import("exceljs")).default;
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(await archivo.arrayBuffer());
  const hojas: Hoja[] = [];
  libro.eachSheet((hoja) => {
    const filas: Celda[][] = [];
    hoja.eachRow({ includeEmpty: false }, (fila, numero) => {
      const valores = fila.values as unknown[]; // índice 0 vacío
      const celdas: Celda[] = [];
      for (let i = 1; i < valores.length; i++) celdas.push(valorCelda(valores[i]));
      // Las filas vacías se conservan como [] para que el número de fila coincida con el de Excel.
      while (filas.length < numero - 1) filas.push([]);
      filas.push(celdas);
    });
    hojas.push({ nombre: hoja.name, filas });
  });
  return hojas;
}

/** Normaliza un encabezado: minúsculas, sin tildes ni símbolos. "Teléfono 1" → "telefono1" */
export function normalizar(texto: unknown): string {
  return String(texto ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Encuentra la fila de encabezados: la que más coincide con los nombres conocidos
 * dentro de las primeras 15 filas. Devuelve su índice (0 si no reconoce ninguna).
 */
export function detectarFilaEncabezados(filas: Celda[][], conocidos: string[]): number {
  const set = new Set(conocidos);
  let mejor = 0;
  let puntos = 0;
  filas.slice(0, 15).forEach((fila, i) => {
    const p = fila.filter((c) => typeof c === "string" && set.has(normalizar(c))).length;
    if (p > puntos) {
      puntos = p;
      mejor = i;
    }
  });
  return mejor;
}

export interface HojaExcel {
  nombre: string;
  columnas: { titulo: string; clave: string; ancho?: number; formato?: "moneda" | "numero" | "texto" }[];
  filas: Record<string, unknown>[];
}

/** Genera y descarga un .xlsx con una o varias hojas. */
export async function descargarExcel(nombreArchivo: string, hojas: HojaExcel[]): Promise<void> {
  const ExcelJS = (await import("exceljs")).default;
  const libro = new ExcelJS.Workbook();
  libro.creator = "CRM CAS";
  for (const h of hojas) {
    const hoja = libro.addWorksheet(h.nombre.slice(0, 31).replace(/[\\/*?:[\]]/g, " "));
    hoja.columns = h.columnas.map((c) => ({
      header: c.titulo,
      key: c.clave,
      width: c.ancho ?? Math.max(12, Math.min(40, c.titulo.length + 6)),
      style: c.formato === "moneda" ? { numFmt: '"Q" #,##0.00' } : c.formato === "texto" ? { numFmt: "@" } : {},
    }));
    hoja.getRow(1).font = { bold: true };
    hoja.views = [{ state: "frozen", ySplit: 1 }];
    for (const f of h.filas) {
      const fila: Record<string, unknown> = {};
      for (const c of h.columnas) {
        const v = f[c.clave];
        fila[c.clave] = v === null || v === undefined ? "" : typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : v;
      }
      hoja.addRow(fila);
    }
  }
  const datos = await libro.xlsx.writeBuffer();
  const blob = new Blob([datos], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombreArchivo.endsWith(".xlsx") ? nombreArchivo : `${nombreArchivo}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
