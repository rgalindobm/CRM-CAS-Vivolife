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

/** Formato de una columna o celda al exportar. */
export type FormatoExcel = "moneda" | "numero" | "texto" | "fecha" | "fechaHora" | "porcentaje";

export interface HojaExcel {
  nombre: string;
  columnas: { titulo: string; clave: string; ancho?: number; formato?: FormatoExcel }[];
  filas: Record<string, unknown>[];
  /** Formato de una celda concreta; tiene prioridad sobre el de la columna (p. ej. la hoja Resumen). */
  formatoCelda?: (fila: Record<string, unknown>, clave: string) => FormatoExcel | undefined;
  /** Filtro automático en los encabezados. Por defecto sí (hojas de detalle). */
  filtro?: boolean;
}

const NUM_FMT: Record<FormatoExcel, string | undefined> = {
  moneda: '"Q" #,##0.00',
  numero: undefined,
  texto: "@",
  fecha: "dd/mm/yyyy",
  fechaHora: "dd/mm/yyyy hh:mm",
  porcentaje: "0.0%",
};

const FECHA_TEXTO = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;

/**
 * Texto de fecha del servidor ('AAAA-MM-DD' o 'AAAA-MM-DD HH:MI', ya en hora de Guatemala) → Date para Excel.
 * La fecha se arma con esos mismos componentes como UTC: Excel guarda la hora "de reloj" sin zona y
 * ExcelJS convierte el Date usando su valor UTC, así que en Excel se lee exactamente la hora de Guatemala.
 * Si el texto trae zona (ISO con Z u offset), primero se pasa a hora de Guatemala.
 */
export function fechaParaExcel(v: unknown): Date | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v !== "string" || v.trim() === "") return null;
  const t = v.trim();
  const m = FECHA_TEXTO.exec(t);
  if (m) {
    const [, a, mes, d, h = "0", mi = "0", s = "0"] = m;
    const r = new Date(Date.UTC(Number(a), Number(mes) - 1, Number(d), Number(h), Number(mi), Number(s)));
    return Number.isNaN(r.getTime()) ? null : r;
  }
  const conZona = new Date(t);
  if (Number.isNaN(conZona.getTime())) return null;
  const p: Record<string, string> = {};
  for (const x of new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Guatemala", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(conZona)) p[x.type] = x.value;
  return new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute)));
}

/** Valor listo para la celda según su formato. null = la celda queda realmente vacía. */
function valorParaExcel(v: unknown, formato: FormatoExcel | undefined): unknown {
  if (v === null || v === undefined) return null;
  if (typeof v === "string" && v.trim() === "") return null;
  if (formato === "fecha" || formato === "fechaHora") return fechaParaExcel(v) ?? v;
  if (formato === "moneda" || formato === "numero" || formato === "porcentaje") {
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v);
    return v;
  }
  if (formato === "texto") return typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : String(v);
  if (typeof v === "object" && !(v instanceof Date)) return JSON.stringify(v);
  return v;
}

/** Genera el contenido de un .xlsx con una o varias hojas (sin descargarlo). */
export async function generarLibroExcel(hojas: HojaExcel[]): Promise<ArrayBuffer> {
  const ExcelJS = (await import("exceljs")).default;
  const libro = new ExcelJS.Workbook();
  libro.creator = "CRM CAS";
  for (const h of hojas) {
    const hoja = libro.addWorksheet(h.nombre.slice(0, 31).replace(/[\\/*?:[\]]/g, " "));
    hoja.columns = h.columnas.map((c) => ({
      header: c.titulo,
      key: c.clave,
      width: c.ancho ?? Math.max(12, Math.min(40, c.titulo.length + 6)),
    }));
    const encabezados = hoja.getRow(1);
    encabezados.font = { bold: true };
    encabezados.alignment = { vertical: "middle", wrapText: true };
    hoja.views = [{ state: "frozen", ySplit: 1 }];
    if (h.filtro !== false && h.columnas.length > 0) {
      hoja.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: h.columnas.length } };
    }
    for (const f of h.filas) {
      const fila = hoja.addRow([]);
      h.columnas.forEach((c, i) => {
        const formato = h.formatoCelda?.(f, c.clave) ?? c.formato;
        const valor = valorParaExcel(f[c.clave], formato);
        // Las celdas vacías no se escriben: así Excel las reconoce como «(Vacías)» en los filtros.
        if (valor === null) return;
        const celda = fila.getCell(i + 1);
        celda.value = valor as never;
        const numFmt = formato ? NUM_FMT[formato] : undefined;
        if (numFmt) celda.numFmt = numFmt;
      });
    }
  }
  return (await libro.xlsx.writeBuffer()) as ArrayBuffer;
}

/** Genera y descarga un .xlsx con una o varias hojas. */
export async function descargarExcel(nombreArchivo: string, hojas: HojaExcel[]): Promise<void> {
  const datos = await generarLibroExcel(hojas);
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
