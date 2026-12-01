// Lectura del Excel de canjes de Vivolife (hoja "Detalle", encabezados en la fila 4).
import { limpiarFecha } from "@/lib/carga";
import type { Celda, Hoja } from "@/lib/excel";
import { detectarFilaEncabezados, normalizar } from "@/lib/excel";

export interface FilaCanje {
  codigo: string;
  estado: "canjeado" | "sin canjear";
  /** AAAA-MM-DD HH:mm:ss, AAAA-MM-DD o null (hora de Guatemala). */
  fecha: string | null;
  sede: string | null;
  /** Número de pedido de Vivolife. */
  referencia: string | null;
}

export interface LecturaCanjes {
  hoja: string;
  /** Número de la fila de encabezados entre las filas con datos (empezando en 1). */
  filaEncabezados: number;
  /** De dónde sale el estado de cada cupón. */
  criterio: "estado" | "usos" | "todos";
  columnas: { codigo: string; estado: string | null; usos: string | null; fecha: string | null; sede: string | null; referencia: string | null };
  filas: FilaCanje[];
  canjeados: number;
  sinCanjear: number;
  repetidos: number;
}

const COL_CODIGO = ["codigo", "codigocupon", "cupon"];
const COL_FECHA = ["fechapedido", "fechacanje", "fecha"];
const COL_REFERENCIA = ["pedido", "referencia"];
const CONOCIDOS = [...COL_CODIGO, "estado", ...COL_FECHA, "sede", ...COL_REFERENCIA, "usos"];

function dos(x: number): string {
  return String(x).padStart(2, "0");
}

/** Las fechas de Excel llegan como Date con la hora del archivo en UTC: se conserva tal cual. */
function deDate(d: Date): string | null {
  if (Number.isNaN(d.getTime())) return null;
  const dia = d.toISOString().slice(0, 10);
  const hora = `${dos(d.getUTCHours())}:${dos(d.getUTCMinutes())}:${dos(d.getUTCSeconds())}`;
  return hora === "00:00:00" ? dia : `${dia} ${hora}`;
}

/** Convierte la celda de fecha a "AAAA-MM-DD HH:mm:ss" o "AAAA-MM-DD". */
export function fechaCanje(v: Celda): string | null {
  if (v === null) return null;
  if (v instanceof Date) return deDate(v);
  if (typeof v === "number") {
    if (v < 20000 || v > 80000) return null;
    return deDate(new Date(Math.round((v - 25569) * 86400000)));
  }
  const dia = limpiarFecha(v);
  if (!dia) return null;
  const m = v.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap])?/i);
  if (!m) return dia;
  let hora = Number(m[1]);
  const tarde = m[4]?.toLowerCase();
  if (tarde === "p" && hora < 12) hora += 12;
  if (tarde === "a" && hora === 12) hora = 0;
  if (hora > 23 || Number(m[2]) > 59) return dia;
  return `${dia} ${dos(hora)}:${m[2]}:${m[3] ?? "00"}`;
}

function texto(v: Celda | undefined): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = (typeof v === "number" ? String(v) : v).trim();
  return s === "" ? null : s;
}

function esCanjeado(v: Celda | undefined): boolean {
  const e = normalizar(v);
  return e.startsWith("canjead") || ["usado", "redimido", "si", "1"].includes(e);
}

function usosMayorQueCero(v: Celda | undefined): boolean {
  if (typeof v === "number") return v > 0;
  if (typeof v === "string") return Number(v.replace(",", ".")) > 0;
  return false;
}

interface Ubicacion {
  fila: number;
  encabezados: string[];
  titulos: string[];
  codigo: number;
}

function ubicar(hoja: Hoja): Ubicacion | null {
  const fila = detectarFilaEncabezados(hoja.filas, CONOCIDOS);
  const cruda = hoja.filas[fila] ?? [];
  const encabezados = cruda.map((c) => normalizar(c));
  const codigo = COL_CODIGO.map((c) => encabezados.indexOf(c)).find((i) => i >= 0);
  if (codigo === undefined) return null;
  return { fila, encabezados, titulos: cruda.map((c) => String(c ?? "").trim()), codigo };
}

/**
 * Interpreta el libro: prefiere la hoja "Detalle"; si no existe (o no trae códigos), la primera hoja
 * que tenga una columna de código. Lanza un error con un mensaje claro si no encuentra ninguna.
 */
export function leerCanjes(hojas: Hoja[]): LecturaCanjes {
  const orden = [
    ...hojas.filter((h) => normalizar(h.nombre) === "detalle"),
    ...hojas.filter((h) => normalizar(h.nombre) !== "detalle"),
  ];
  let hoja: Hoja | undefined;
  let u: Ubicacion | null = null;
  for (const h of orden) {
    u = ubicar(h);
    if (u) {
      hoja = h;
      break;
    }
  }
  if (!hoja || !u) {
    throw new Error("No se encontró una columna \"Código\" en el archivo. Revise que sea el reporte de cupones de Vivolife.");
  }

  const col = (nombres: string[]) => {
    for (const nombre of nombres) {
      const i = u.encabezados.indexOf(nombre);
      if (i >= 0) return i;
    }
    return -1;
  };
  const cEstado = col(["estado"]);
  const cUsos = col(["usos"]);
  const cFecha = col(COL_FECHA);
  const cSede = col(["sede"]);
  const cRef = col(COL_REFERENCIA);
  const titulo = (i: number) => (i >= 0 ? u.titulos[i] || null : null);

  const porCodigo = new Map<string, FilaCanje>();
  let repetidos = 0;
  for (let i = u.fila + 1; i < hoja.filas.length; i++) {
    const cruda = hoja.filas[i] ?? [];
    const codigo = texto(cruda[u.codigo]);
    if (!codigo) continue;

    let canjeado: boolean;
    const celdaEstado = cEstado >= 0 ? cruda[cEstado] ?? null : null;
    if (cEstado >= 0 && celdaEstado !== null) canjeado = esCanjeado(celdaEstado);
    else if (cUsos >= 0) canjeado = usosMayorQueCero(cruda[cUsos]);
    else canjeado = cEstado < 0; // sin Estado ni Usos: todo el archivo son canjes

    const fila: FilaCanje = {
      codigo,
      estado: canjeado ? "canjeado" : "sin canjear",
      fecha: cFecha >= 0 ? fechaCanje(cruda[cFecha] ?? null) : null,
      sede: cSede >= 0 ? texto(cruda[cSede]) : null,
      referencia: cRef >= 0 ? texto(cruda[cRef]) : null,
    };
    const clave = codigo.toLowerCase();
    const previa = porCodigo.get(clave);
    if (previa) {
      repetidos++;
      // Si el código aparece varias veces, manda la fila que dice que se canjeó.
      if (previa.estado === "canjeado" || fila.estado !== "canjeado") continue;
    }
    porCodigo.set(clave, fila);
  }

  const filas = [...porCodigo.values()];
  const canjeados = filas.filter((f) => f.estado === "canjeado").length;
  return {
    hoja: hoja.nombre,
    filaEncabezados: u.fila + 1,
    criterio: cEstado >= 0 ? "estado" : cUsos >= 0 ? "usos" : "todos",
    columnas: {
      codigo: u.titulos[u.codigo] || "Código",
      estado: titulo(cEstado),
      usos: titulo(cUsos),
      fecha: titulo(cFecha),
      sede: titulo(cSede),
      referencia: titulo(cRef),
    },
    filas,
    canjeados,
    sinCanjear: filas.length - canjeados,
    repetidos,
  };
}
