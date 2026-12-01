// Carga de bases: reconoce columnas por nombre, limpia valores y valida antes de enviar.
import type { Celda } from "./excel";
import { detectarFilaEncabezados, normalizar } from "./excel";
import type { CampoExtra, EstadoTarjeta, FilaBase } from "./tipos";

export type CampoBase =
  | "id_suscripcion" | "nombre" | "telefono" | "telefono2" | "correo" | "plan"
  | "vencimiento" | "estado_tarjeta" | "monto_pendiente" | "asesor_email";

export const CAMPOS_BASE: { campo: CampoBase; etiqueta: string; alias: string[] }[] = [
  { campo: "id_suscripcion", etiqueta: "ID de suscripción", alias: ["idsuscripcion", "iddesuscripcion", "suscripcion", "idsuscriptor", "nosuscripcion", "numerodesuscripcion", "numerosuscripcion", "contrato", "nocontrato", "idcontrato", "id", "codigo", "codigocliente", "idcliente"] },
  { campo: "nombre", etiqueta: "Nombre", alias: ["nombre", "nombrecompleto", "nombres", "cliente", "titular", "nombredelcliente", "nombrecliente", "nombretitular", "razonsocial"] },
  { campo: "telefono", etiqueta: "Teléfono", alias: ["telefono", "telefono1", "tel", "tel1", "celular", "movil", "numero", "numerodetelefono", "telefonoprincipal", "whatsapp"] },
  { campo: "telefono2", etiqueta: "Teléfono 2", alias: ["telefono2", "tel2", "telefonoalterno", "telefonosecundario", "otrotelefono", "celular2"] },
  { campo: "correo", etiqueta: "Correo", alias: ["correo", "email", "correoelectronico", "mail"] },
  { campo: "plan", etiqueta: "Plan", alias: ["plan", "producto", "tipodeplan", "nombredelplan", "programa"] },
  { campo: "vencimiento", etiqueta: "Vencimiento", alias: ["vencimiento", "fechavencimiento", "fechadevencimiento", "vence", "fechavence", "fechafin", "finsuscripcion"] },
  { campo: "estado_tarjeta", etiqueta: "Estado de tarjeta", alias: ["estadotarjeta", "estadodetarjeta", "estadodelatarjeta", "tarjeta", "metododepago", "metodopago"] },
  { campo: "monto_pendiente", etiqueta: "Monto pendiente", alias: ["montopendiente", "monto", "saldo", "saldopendiente", "montomora", "mora", "montoadeudado", "deuda", "pendiente", "totalpendiente"] },
  { campo: "asesor_email", etiqueta: "Correo del asesor", alias: ["asesor", "correoasesor", "emailasesor", "asesoremail", "asignadoa", "correodelasesor"] },
];

/** Encabezados que nunca se cargan (datos de tarjeta). */
const PROHIBIDOS = /^(numerodetarjeta|numerodelatarjeta|numerotarjeta|notarjeta|tarjetanumero|cardnumber|pan|cvv|cvc|codigodeseguridad)$/;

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
    const base = CAMPOS_BASE.find((c) => c.alias.includes(n) && !usados.has(c.campo));
    if (base) {
      usados.add(base.campo);
      return base.campo;
    }
    const extra = camposExtra.find((x) => normalizar(x.clave) === n || normalizar(x.etiqueta) === n);
    if (extra && !usados.has(`extra:${extra.clave}`)) {
      usados.add(`extra:${extra.clave}`);
      return `extra:${extra.clave}`;
    }
    return null;
  });
  return { filaEncabezados, encabezados, columnas };
}

// ---------------------------------------------------------------- limpieza de valores
export function limpiarTelefono(v: Celda): string | null {
  if (v === null) return null;
  let d = String(typeof v === "number" ? Math.round(v) : v).replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("502")) d = d.slice(3);
  return d.length >= 7 && d.length <= 15 ? d : null;
}

/** Devuelve AAAA-MM-DD. Acepta fecha de Excel, dd/mm/aaaa, aaaa-mm-dd y número de serie. */
export function limpiarFecha(v: Celda): string | null {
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
    const mes = Number(m[2]);
    const dia = Number(m[1]);
    if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
    return `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
  }
  return null;
}

/** "Q 1,234.50" → "1234.50" */
export function limpiarMonto(v: Celda): string | null {
  if (v === null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v.toFixed(2) : null;
  if (v instanceof Date) return null;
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

/** Convierte la matriz del archivo en filas listas para enviar, con errores y avisos por fila. */
export function validarBase(filas: Celda[][], mapeo: Mapeo): Validacion {
  const vistos = new Map<string, number>();
  const telefonos = new Map<string, number>();
  const salida: FilaValidada[] = [];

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
      if (v === null) return;
      if (campo.startsWith("extra:")) {
        const t = texto(v);
        if (t && pareceTarjeta(t)) avisos.push("Se omitió un valor que parece número de tarjeta");
        else if (t) extra[campo.slice(6)] = typeof v === "number" ? v : t;
        return;
      }
      switch (campo as CampoBase) {
        case "telefono": {
          datos.telefono = limpiarTelefono(v);
          if (!datos.telefono) avisos.push("Teléfono no válido");
          break;
        }
        case "telefono2": datos.telefono2 = limpiarTelefono(v); break;
        case "vencimiento": {
          datos.vencimiento = limpiarFecha(v);
          if (!datos.vencimiento) avisos.push("Fecha de vencimiento no reconocida");
          break;
        }
        case "monto_pendiente": {
          datos.monto_pendiente = limpiarMonto(v);
          if (datos.monto_pendiente === null) avisos.push("Monto no reconocido");
          break;
        }
        case "estado_tarjeta": {
          datos.estado_tarjeta = limpiarEstadoTarjeta(v);
          if (!datos.estado_tarjeta) avisos.push("Estado de tarjeta no reconocido");
          break;
        }
        case "correo": datos.correo = texto(v)?.toLowerCase() ?? null; break;
        case "asesor_email": datos.asesor_email = texto(v)?.toLowerCase() ?? null; break;
        case "id_suscripcion": datos.id_suscripcion = texto(typeof v === "number" ? String(Math.round(v)) : v); break;
        case "nombre": datos.nombre = texto(v); break;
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
