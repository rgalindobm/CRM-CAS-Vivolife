// Carga de bases: reconoce columnas por nombre, limpia valores y valida antes de enviar.
import type { Celda } from "./excel";
import { detectarFilaEncabezados, normalizar } from "./excel";
import type { CampoExtra, EstadoTarjeta, FilaBase } from "./tipos";

export type CampoBase =
  | "id_suscripcion" | "nombre" | "telefono" | "telefono2" | "correo" | "plan"
  | "vencimiento" | "estado_tarjeta" | "monto_pendiente" | "asesor_email";

export const CAMPOS_BASE: { campo: CampoBase; etiqueta: string; alias: string[] }[] = [
  { campo: "id_suscripcion", etiqueta: "ID de suscripción", alias: ["idsuscripcion", "iddesuscripcion", "suscripcion", "idsuscriptor", "nosuscripcion", "numerodesuscripcion", "numerosuscripcion", "contrato", "nocontrato", "idcontrato", "id", "codigo", "codigocliente", "idcliente", "subscriptionid", "subscriptionsid", "idsubscription"] },
  { campo: "nombre", etiqueta: "Nombre", alias: ["nombre", "nombrecompleto", "nombres", "cliente", "titular", "nombredelcliente", "nombrecliente", "nombretitular", "razonsocial"] },
  { campo: "telefono", etiqueta: "Teléfono", alias: ["telefono", "telefono1", "tel", "tel1", "celular", "movil", "numero", "numerodetelefono", "telefonoprincipal", "whatsapp"] },
  { campo: "telefono2", etiqueta: "Teléfono 2", alias: ["telefono2", "tel2", "telefonoalterno", "telefonosecundario", "otrotelefono", "celular2"] },
  { campo: "correo", etiqueta: "Correo", alias: ["correo", "email", "correoelectronico", "mail"] },
  { campo: "plan", etiqueta: "Plan", alias: ["plan", "producto", "tipodeplan", "nombredelplan", "programa"] },
  { campo: "vencimiento", etiqueta: "Vencimiento", alias: ["vencimiento", "fechavencimiento", "fechadevencimiento", "vence", "fechavence", "fechafin", "finsuscripcion"] },
  { campo: "estado_tarjeta", etiqueta: "Estado de tarjeta", alias: ["estadotarjeta", "estadodetarjeta", "estadodelatarjeta", "tarjeta", "metododepago", "metodopago"] },
  { campo: "monto_pendiente", etiqueta: "Monto pendiente", alias: ["montopendiente", "monto", "saldo", "saldopendiente", "montomora", "mora", "montoadeudado", "deuda", "pendiente", "totalpendiente", "montopendienteq", "montoq", "saldoq", "montopendientegtq"] },
  { campo: "asesor_email", etiqueta: "Correo del ejecutivo", alias: ["asesor", "correoasesor", "emailasesor", "asesoremail", "asignadoa", "correodelasesor", "agente", "agenteasignado", "correoagente", "ejecutivo", "ejecutivoasignado", "correoejecutivo"] },
];

/** Encabezados que nunca se cargan (datos de tarjeta). */
export const PROHIBIDOS = /^(numerodetarjeta|numerodelatarjeta|numerotarjeta|notarjeta|tarjetanumero|cardnumber|pan|cvv|cvc|codigodeseguridad)$/;

export interface Mapeo {
  filaEncabezados: number;
  encabezados: string[];
  /** índice de columna → campo base, "extra:<clave>" o null (ignorar). */
  columnas: (CampoBase | `extra:${string}` | null)[];
}

export function detectarMapeo(filas: Celda[][], camposExtra: CampoExtra[] = []): Mapeo {
  const conocidos = CAMPOS_BASE.flatMap((c) => c.alias);
  const filaEncabezados = detectarFilaEncabezados(filas, conocidos);
  const encabezados = (filas[filaEncabezados] ?? []).map((c) => String(c ?? "").trim());
  const usados = new Set<string>();
  const columnas: Mapeo["columnas"] = encabezados.map((e): Mapeo["columnas"][number] => {
    const n = normalizar(e);
    if (!n || PROHIBIDOS.test(n)) return null;
    // Un campo propio del loop con el mismo nombre gana sobre los alias genéricos
    // (ej. «Mora» es un campo del loop, no el monto pendiente).
    const extra = camposExtra.find((x) => normalizar(x.clave) === n || normalizar(x.etiqueta) === n)
      ?? (DOCUMENTO_COLUMNA.test(n) ? camposExtra.find((x) => esClaveDocumento(x.clave)) : undefined);
    if (extra && !usados.has(`extra:${extra.clave}`)) {
      usados.add(`extra:${extra.clave}`);
      return `extra:${extra.clave}`;
    }
    const base = CAMPOS_BASE.find((c) => c.alias.includes(n) && !usados.has(c.campo));
    if (base) {
      usados.add(base.campo);
      return base.campo;
    }
    return null;
  });
  return { filaEncabezados, encabezados, columnas };
}

/** Columnas con el documento de identidad; solo se cargan si el loop tiene un campo «DPI». */
const DOCUMENTO_COLUMNA = /^(dpi|cui|nodpi|numerodpi|numerodocidentificacion|numerodocumentoidentificacion|documentoidentificacion|docidentificacion|nodocumento|numerodocumento|numerodedocumento|documento|identificacion)$/;

/** Encabezado (normalizado) de una columna con el documento de identidad. */
export function esColumnaDocumento(n: string): boolean {
  return DOCUMENTO_COLUMNA.test(n);
}

/** Campo del loop que guarda el DPI (CUI). */
export function esClaveDocumento(clave: string): boolean {
  return /^(dpi|cui)$/i.test(clave.trim());
}

/**
 * DPI válido para guardar: exactamente 13 dígitos (se aceptan espacios y guiones). Un DPI puede pasar
 * la prueba de Luhn como si fuera tarjeta; en el campo DPI se permite solo con esa forma exacta.
 */
export function esDpi(v: string): boolean {
  return /^\d{13}$/.test(v.replace(/[\s-]/g, ""));
}

// ---------------------------------------------------------------- limpieza de valores
export function limpiarTelefono(v: Celda): string | null {
  if (v === null) return null;
  let d = String(typeof v === "number" ? Math.round(v) : v).replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("502")) d = d.slice(3);
  return d.length >= 7 && d.length <= 15 ? d : null;
}

/**
 * Separa una celda con varios teléfonos ("5555-1234 / 4444-5678", "5555-1234 y 4444-5678")
 * y devuelve los que son válidos, ya limpios.
 */
export function separarTelefonos(v: Celda): string[] {
  if (v === null || v instanceof Date) return [];
  if (typeof v === "number") {
    const t = limpiarTelefono(v);
    return t ? [t] : [];
  }
  const partes = v.split(/[/,;|\n]+|\s+(?:y|o|ó)\s+|\s{2,}/i);
  const salida: string[] = [];
  for (const p of partes) {
    const d = p.replace(/\D/g, "");
    // Dos números de 8 dígitos pegados con un solo espacio o guion.
    if (d.length === 16) {
      for (const x of [d.slice(0, 8), d.slice(8)]) salida.push(x);
      continue;
    }
    const t = limpiarTelefono(p);
    if (t) salida.push(t);
  }
  return salida;
}

export type FormatoFecha = "dd/mm/aaaa" | "mm/dd/aaaa" | "aaaa-mm-dd";

/**
 * Devuelve AAAA-MM-DD. Acepta fecha de Excel, dd/mm/aaaa, aaaa-mm-dd y número de serie.
 * Con formato "mm/dd/aaaa" las fechas con barras se leen como mes/día/año.
 */
export function limpiarFecha(v: Celda, formato?: FormatoFecha): string | null {
  if (v === null) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === "number") {
    if (v < 20000 || v > 80000) return null;
    return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
  }
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    const anio = m[3].length === 2 ? `20${m[3]}` : m[3];
    const mesDia = formato === "mm/dd/aaaa";
    const mes = Number(mesDia ? m[1] : m[2]);
    const dia = Number(mesDia ? m[2] : m[1]);
    if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
    return `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
  }
  return null;
}

/**
 * "Q 1,234.50" → "1234.50". Con `separadorDecimal` explícito: "," lee "Q 1.234,50" → "1234.50";
 * "." lee "1,234.50" → "1234.50".
 */
export function limpiarMonto(v: Celda, separadorDecimal?: "." | ","): string | null {
  if (v === null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v.toFixed(2) : null;
  if (v instanceof Date) return null;
  if (separadorDecimal) {
    const base = v.replace(/[A-Za-z$\s]/g, "");
    const t = separadorDecimal === "," ? base.replace(/\./g, "").replace(",", ".") : base.replace(/,/g, "");
    const x = Number(t);
    return t !== "" && Number.isFinite(x) ? x.toFixed(2) : null;
  }
  const s = v.replace(/[Qq$\s]/g, "").replace(/,(?=\d{3}(\D|$))/g, "").replace(",", ".");
  const n = Number(s);
  return s !== "" && Number.isFinite(n) ? n.toFixed(2) : null;
}

export function limpiarEstadoTarjeta(v: Celda): EstadoTarjeta | null {
  const n = normalizar(v);
  if (!n) return null;
  if (/(sintarjeta|notiene|noregistrad|ninguna|sinmetodo)/.test(n)) return "sin_tarjeta";
  if (/(vencid|expirad|caducad|rechazad)/.test(n)) return "vencida";
  if (/(contarjeta|vigente|activa|valida|registrada|ok|si)/.test(n)) return "con_tarjeta";
  return null;
}

function texto(v: Celda): string | null {
  if (v === null) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v).trim();
  return s === "" ? null : s;
}

/** Posible número de tarjeta: 13 a 19 dígitos que pasan Luhn. */
export function pareceTarjeta(v: string): boolean {
  for (const m of v.matchAll(/(?:\d[ -]?){13,19}/g)) {
    const d = m[0].replace(/\D/g, "");
    if (d.length < 13 || d.length > 19) continue;
    let suma = 0;
    let doble = false;
    for (let i = d.length - 1; i >= 0; i--) {
      let n = Number(d[i]);
      if (doble) { n *= 2; if (n > 9) n -= 9; }
      suma += n;
      doble = !doble;
    }
    if (suma % 10 === 0) return true;
  }
  return false;
}

export interface FilaValidada {
  /** Número de fila en el archivo (empezando en 1). */
  fila: number;
  datos: FilaBase;
  errores: string[];
  avisos: string[];
  /** Duplicada dentro del archivo: no se envía. */
  duplicada: boolean;
}

export interface Validacion {
  filas: FilaValidada[];
  validas: number;
  conError: number;
  duplicadas: number;
  conAviso: number;
}

/**
 * Transformaciones opcionales (las propone el asistente de IA). Sin opciones, `validarBase`
 * se comporta como siempre.
 */
export interface OpcionesCarga {
  /**
   * Columnas cuyo texto se une, en orden, para formar el nombre (ej. Nombres + Apellidos).
   * Solo se aplica mientras la columna asignada a «Nombre» sea la primera de la lista.
   */
  nombreCompuesto?: number[];
  /** Columna con dos teléfonos en la misma celda; se aplica si esa columna es «Teléfono». */
  telefonosEnUnaCelda?: number;
  formatoFecha?: FormatoFecha;
  separadorDecimal?: "." | ",";
  /** Valor normalizado (ver `normalizar`) → estado de tarjeta. Se consulta antes de la detección por palabras. */
  estadosTarjeta?: Record<string, EstadoTarjeta>;
}

/** Convierte la matriz del archivo en filas listas para enviar, con errores y avisos por fila. */
export function validarBase(filas: Celda[][], mapeo: Mapeo, opciones: OpcionesCarga = {}): Validacion {
  const vistos = new Map<string, number>();
  const telefonos = new Map<string, number>();
  const salida: FilaValidada[] = [];

  // Nombre compuesto: activo solo si la primera columna sigue asignada a «Nombre»;
  // las demás columnas se unen si el usuario no les dio otro destino.
  const compuesto = opciones.nombreCompuesto && opciones.nombreCompuesto.length > 1
    && mapeo.columnas[opciones.nombreCompuesto[0]] === "nombre"
    ? opciones.nombreCompuesto.filter((c, k) => k === 0 || !mapeo.columnas[c])
    : null;
  const colTelefonos = opciones.telefonosEnUnaCelda !== undefined && mapeo.columnas[opciones.telefonosEnUnaCelda] === "telefono"
    ? opciones.telefonosEnUnaCelda
    : null;

  for (let i = mapeo.filaEncabezados + 1; i < filas.length; i++) {
    const cruda = filas[i] ?? [];
    if (cruda.every((c) => c === null || String(c).trim() === "")) continue;
    const datos: FilaBase = {};
    const extra: Record<string, string | number> = {};
    const errores: string[] = [];
    const avisos: string[] = [];

    mapeo.columnas.forEach((campo, col) => {
      if (!campo) return;
      const v = cruda[col] ?? null;
      if (compuesto && campo === "nombre") {
        const partes = compuesto.map((c) => texto(cruda[c] ?? null)).filter((t): t is string => !!t);
        datos.nombre = partes.length ? partes.join(" ").replace(/\s+/g, " ") : null;
        return;
      }
      if (v === null) return;
      if (col === colTelefonos) {
        const [t1, t2] = separarTelefonos(v);
        datos.telefono = t1 ?? null;
        if (!datos.telefono) avisos.push("Teléfono no válido");
        // El segundo número va a «Teléfono 2»; si también hay columna «Teléfono 2» con dato, gana esa columna.
        if (t2 && !datos.telefono2) datos.telefono2 = t2;
        return;
      }
      if (campo.startsWith("extra:")) {
        const clave = campo.slice(6);
        if (esClaveDocumento(clave)) {
          // El DPI se guarda como texto (un número de 13 dígitos en Excel no debe perder ceros ni formato).
          const t = texto(typeof v === "number" ? String(Math.round(v)) : v);
          if (t && esDpi(t)) extra[clave] = t.replace(/[\s-]/g, "");
          else if (t && pareceTarjeta(t)) avisos.push("Se omitió un valor que parece número de tarjeta");
          else if (t) { extra[clave] = t; avisos.push("DPI sin 13 dígitos: se guarda tal como viene"); }
          return;
        }
        const t = texto(v);
        if (t && pareceTarjeta(t)) avisos.push("Se omitió un valor que parece número de tarjeta");
        else if (t) extra[clave] = typeof v === "number" ? v : t;
        return;
      }
      switch (campo as CampoBase) {
        case "telefono": {
          datos.telefono = limpiarTelefono(v);
          if (!datos.telefono) avisos.push("Teléfono no válido");
          break;
        }
        case "telefono2": {
          const t2 = limpiarTelefono(v);
          if (!t2 && String(v).trim() !== "") avisos.push("Teléfono 2 no válido");
          datos.telefono2 = t2 ?? datos.telefono2 ?? null;
          break;
        }
        case "vencimiento": {
          datos.vencimiento = limpiarFecha(v, opciones.formatoFecha);
          if (!datos.vencimiento) avisos.push("Fecha de vencimiento no reconocida");
          break;
        }
        case "monto_pendiente": {
          datos.monto_pendiente = limpiarMonto(v, opciones.separadorDecimal);
          if (datos.monto_pendiente === null) avisos.push("Monto no reconocido");
          break;
        }
        case "estado_tarjeta": {
          datos.estado_tarjeta = opciones.estadosTarjeta?.[normalizar(v)] ?? limpiarEstadoTarjeta(v);
          if (!datos.estado_tarjeta) avisos.push("Estado de tarjeta no reconocido");
          break;
        }
        case "correo": datos.correo = texto(v)?.toLowerCase() ?? null; break;
        case "asesor_email": datos.asesor_email = texto(v)?.toLowerCase() ?? null; break;
        case "id_suscripcion": datos.id_suscripcion = texto(typeof v === "number" ? String(Math.round(v)) : v); break;
        case "nombre": datos.nombre = texto(v)?.replace(/\s+/g, " ") ?? null; break;
        case "plan": datos.plan = texto(v); break;
      }
    });
    if (Object.keys(extra).length) datos.extra = extra;

    if (!datos.nombre) errores.push("Falta el nombre");
    if (!datos.id_suscripcion && !datos.telefono) errores.push("Falta ID de suscripción o teléfono");

    let duplicada = false;
    const clave = datos.id_suscripcion ? `s:${datos.id_suscripcion}` : datos.telefono ? `t:${datos.telefono}` : null;
    if (clave && errores.length === 0) {
      const antes = vistos.get(clave);
      if (antes) {
        duplicada = true;
        avisos.push(`Duplicado de la fila ${antes}`);
      } else vistos.set(clave, i + 1);
    }
    if (!duplicada && datos.telefono && datos.id_suscripcion) {
      const antes = telefonos.get(datos.telefono);
      if (antes) avisos.push(`Mismo teléfono que la fila ${antes}`);
      else telefonos.set(datos.telefono, i + 1);
    }
    salida.push({ fila: i + 1, datos, errores, avisos, duplicada });
  }

  return {
    filas: salida,
    validas: salida.filter((f) => f.errores.length === 0 && !f.duplicada).length,
    conError: salida.filter((f) => f.errores.length > 0).length,
    duplicadas: salida.filter((f) => f.duplicada).length,
    conAviso: salida.filter((f) => f.avisos.length > 0 && f.errores.length === 0 && !f.duplicada).length,
  };
}

/** Tamaño de lote para crm_carga_lote. */
export const TAMANO_LOTE = 1000;

/** Claves de las filas que se van a enviar, para crm_carga_previa (cuántos casos resolvería una base completa). */
export function clavesDeFilas(filas: FilaBase[]): { id_suscripcion: string | null; telefono: string | null }[] {
  return filas.map((f) => ({ id_suscripcion: f.id_suscripcion ?? null, telefono: f.telefono ?? null }));
}

/**
 * Mensaje para el usuario cuando un archivo no se puede abrir (Excel dañado, no es un .xlsx, etc.).
 * El detalle técnico (en inglés, de la librería que lee el archivo) va solo a la consola.
 */
export function mensajeArchivoIlegible(e: unknown): string {
  console.error("No se pudo leer el archivo:", e);
  const m = e instanceof Error ? e.message : "";
  // Mensajes propios, ya en español (por ejemplo, el del formato .xls antiguo).
  if (/\.xls antiguo/.test(m)) return m;
  return "El archivo no es un Excel válido. Ábralo en Excel y guárdelo de nuevo como .xlsx.";
}
