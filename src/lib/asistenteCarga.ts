// Asistente de IA para la carga de bases.
//
// Qué sale hacia la IA (función crm-asistente-carga): los encabezados, las primeras filas del archivo y
// hasta 5 muestras por columna, todo ENMASCARADO, más estadísticas por columna y los valores de las
// columnas categóricas (ej. "Vencida", "Vivo Familiar"). La base completa nunca sale del navegador:
// la IA devuelve un plan y `aplicarPlan` lo aplica aquí a todas las filas.
import { CAMPOS_BASE, PROHIBIDOS, esClaveDocumento, esColumnaDocumento, esDpi, pareceTarjeta } from "./carga";
import type { CampoBase, FormatoFecha, Mapeo, OpcionesCarga } from "./carga";
import { normalizar } from "./excel";
import type { Celda } from "./excel";
import type { Campana, CampoExtra, EstadoTarjeta } from "./tipos";

// ---------------------------------------------------------------- tipos del intercambio con la función

export type TipoEstimado = "numero" | "fecha" | "texto" | "vacio";

export interface ColumnaResumen {
  indice: number;
  /** Encabezado tal como viene (o enmascarado si parece un dato personal). */
  encabezado_detectado: string;
  /** Hasta 5 valores distintos, enmascarados. */
  muestras: string[];
  distintos: number;
  vacios: number;
  /**
   * Valores reales, solo si la columna es categórica (<= 15 distintos y >= 20 filas), tiene encabezado,
   * el encabezado no es de un dato personal (nombre, teléfono, asesor…) y ningún valor parece personal.
   */
  categorias?: string[];
  tipo_estimado: TipoEstimado;
}

/** Lo que se envía a la función crm-asistente-carga (y se muestra en «Ver lo enviado»). */
export interface ResumenAsistente {
  campana_id: string;
  archivo: string;
  hoja: string;
  /** Hasta 12 primeras filas del archivo; solo la fila de encabezados va sin enmascarar. */
  filas_superiores: string[][];
  columnas: ColumnaResumen[];
  campos_destino: { campo: CampoBase; etiqueta: string; descripcion: string }[];
  campos_extra: { clave: string; etiqueta: string; tipo: CampoExtra["tipo"] }[];
}

export type DestinoIA = CampoBase | `extra:${string}` | "ignorar" | "sensible_descartar";

export interface PlanColumna {
  indice: number;
  destino: DestinoIA;
  /** En español, una línea. */
  motivo: string;
}

/** Plan que devuelve la IA. Los índices de columna son 0-based; `fila_encabezados` es 0-based dentro de `filas_superiores`. */
export interface PlanCarga {
  fila_encabezados: number;
  columnas: PlanColumna[];
  /** Si el nombre viene partido (nombres + apellidos): índices a unir en orden. */
  nombre_compuesto?: number[] | null;
  /** Columna con dos teléfonos juntos ("5555-1234 / 4444-5678"). */
  telefonos_en_una_celda?: number | null;
  formato_fecha?: FormatoFecha | null;
  separador_decimal?: "." | "," | null;
  /** Solo con valores de `categorias`. */
  estado_tarjeta_valores?: { valor: string; estado: EstadoTarjeta }[] | null;
  /** En español, para el usuario. */
  advertencias: string[];
}

export type RespuestaAsistente =
  | { configurado: false }
  | { configurado: true; plan: PlanCarga }
  | { configurado: true; error: string };

// ---------------------------------------------------------------- límites

export const MAX_COLUMNAS = 60;
export const MAX_FILAS_SUPERIORES = 12;
export const MAX_MUESTRAS = 5;
export const MAX_TEXTO = 80;
const MAX_CATEGORIAS = 15;
const MIN_FILAS_CATEGORIA = 20;

const DESCRIPCIONES: Record<CampoBase, string> = {
  // Máximo 80 caracteres cada una (la función recorta lo que pase de ahí).
  id_suscripcion: "ID único del cliente, suscripción o contrato (código, No. de contrato).",
  nombre: "Nombre completo del cliente titular.",
  telefono: "Teléfono principal del cliente (8 dígitos en Guatemala).",
  telefono2: "Teléfono alterno o secundario del cliente.",
  correo: "Correo electrónico del cliente.",
  plan: "Plan o producto contratado (ej. Vivo Familiar).",
  vencimiento: "Vencimiento de la suscripción o del pago. NO el vencimiento de la tarjeta.",
  estado_tarjeta: "Método de pago: con tarjeta vigente, tarjeta vencida o sin tarjeta.",
  monto_pendiente: "Monto adeudado, en quetzales.",
  asesor_email: "Correo del ejecutivo del contact center al que se asigna el caso.",
};

// ---------------------------------------------------------------- enmascarado

const RE_FECHA =
  /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/. ](?:\d{1,2}|[a-záéíóú]{3,10})[-/. ]\d{2,4})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]\.?\s?m\.?)?)?$/i;
const RE_MONTO = /^[-+]?\s*(?:Q|GTQ|US\$|USD|\$)?\.?\s*[-+]?\d[\d.,\s]*$/i;
const RE_CORREO = /[^\s@<>()[\]"',;]+@[^\s@<>()[\]"',;]+\.[^\s@<>()[\]"',;]+/g;
/** 13 o más dígitos seguidos (se permite un espacio o guion entre ellos): posible tarjeta o DPI. */
const RE_LARGO = /\d(?:[ -]?\d){12,}/g;
/** Tokens: grupos de dígitos (con separadores sueltos, como un teléfono "5555 1234") o palabras. */
const RE_TOKEN = /\d(?:[ .-]?\d)*|[^\s/|;,()]+/gu;

function recortar(s: string): string {
  return s.length > MAX_TEXTO ? s.slice(0, MAX_TEXTO) : s;
}

function esFecha(s: string): boolean {
  return RE_FECHA.test(s.trim());
}

/** Monto corto: hasta 7 dígitos, con moneda o decimales (o hasta 5 dígitos sin nada más). */
function esMonto(s: string): boolean {
  const t = s.trim();
  if (!RE_MONTO.test(t)) return false;
  const digitos = t.replace(/\D/g, "").length;
  if (digitos === 0 || digitos > 7) return false;
  return /[Q$]|usd|gtq/i.test(t) || /[.,]\d{1,2}$/.test(t) || digitos <= 5;
}

function enmascararCorreo(c: string): string {
  const [local, dominio] = [c.slice(0, c.lastIndexOf("@")), c.slice(c.lastIndexOf("@") + 1)];
  return `${[...local].slice(0, 2).join("")}***@${dominio}`;
}

function enmascararToken(t: string): string {
  if (t.includes("@")) return t; // correo ya enmascarado
  const alnum = t.match(/[\p{L}\p{N}]/gu) ?? [];
  const n = alnum.length;
  if (n === 0) return t;
  if (!/\d/.test(t)) {
    // Palabra: primeras 2 letras + ***
    if (n <= 2) return t;
    let vistas = 0;
    let fin = 0;
    for (const ch of t) {
      fin += ch.length;
      if (/[\p{L}\p{N}]/u.test(ch) && ++vistas === 2) break;
    }
    return `${t.slice(0, fin)}***`;
  }
  // Con dígitos (teléfono, ID): conserva separadores y los 2 primeros y 2 últimos caracteres.
  if (n <= 4) return t;
  let k = 0;
  let salida = "";
  for (const ch of t) {
    if (!/[\p{L}\p{N}]/u.test(ch)) {
      salida += ch;
      continue;
    }
    salida += k < 2 || k >= n - 2 ? ch : /\d/.test(ch) ? "#" : "*";
    k++;
  }
  return salida;
}

function enmascararTexto(texto: string): string {
  const s = texto.normalize("NFC").trim();
  if (!s) return "";
  if (esFecha(s) || esMonto(s)) return recortar(s);
  const r = s
    .replace(RE_CORREO, enmascararCorreo)
    .replace(RE_LARGO, (m) => m.replace(/\d/g, "#"))
    .replace(RE_TOKEN, enmascararToken);
  return recortar(r);
}

function fechaISO(d: Date): string {
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

/**
 * Oculta los datos personales de una celda conservando su forma:
 * - correo → "ma***@dominio.com"
 * - texto → cada palabra con sus 2 primeras letras + "***" ("María José" → "Ma*** Jo***")
 * - teléfonos e IDs → separadores y 2 primeros y 2 últimos caracteres ("5555-1234" → "55##-##34")
 * - 13+ dígitos seguidos (posible tarjeta o DPI) → todo "#"
 * - fechas y montos cortos se dejan igual; celdas de fecha → AAAA-MM-DD.
 */
export function enmascarar(v: Celda): string {
  if (v === null) return "";
  if (v instanceof Date) return fechaISO(v);
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return "";
    const s = Number.isInteger(v) ? v.toFixed(0) : String(v);
    const digitos = s.replace(/\D/g, "").length;
    if (Number.isInteger(v) ? digitos <= 5 : digitos <= 7) return s;
    return enmascararTexto(s);
  }
  return enmascararTexto(String(v));
}

/** ¿Parece un dato personal? (correo, teléfono o ID de 7+ dígitos, tarjeta). Las fechas no cuentan. */
export function parecePersonal(v: Celda): boolean {
  if (v === null || v instanceof Date) return false;
  const s = String(v).trim();
  if (!s || esFecha(s)) return false;
  if (new RegExp(RE_CORREO.source).test(s)) return true;
  return (s.match(/\d(?:[ .-]?\d)*/g) ?? []).some((r) => r.replace(/\D/g, "").length >= 7);
}

function textoReal(v: Celda): string {
  if (v === null) return "";
  if (v instanceof Date) return fechaISO(v);
  return String(v).trim();
}

// ---------------------------------------------------------------- fila de encabezados

const PALABRAS_ENCABEZADO = new Set([
  "nombre", "nombres", "apellido", "apellidos", "cliente", "titular", "telefono", "telefonos", "tel", "celular", "cel",
  "movil", "whatsapp", "correo", "email", "mail", "plan", "producto", "vencimiento", "vence", "fecha", "estado",
  "tarjeta", "monto", "saldo", "mora", "deuda", "asesor", "id", "codigo", "contrato", "suscripcion", "no", "numero",
  "num", "dpi", "direccion", "cvv", "nit", "observaciones", "observacion", "sede", "pago", "metodo", "tipo", "total",
  "valor", "cuota", "afiliado", "poliza", "seguro", "fin", "inicio", "status",
]);
const ALIAS = new Set(CAMPOS_BASE.flatMap((c) => c.alias));

function pareceEncabezado(v: Celda): boolean {
  if (typeof v !== "string") return false;
  const s = v.trim();
  if (!s || s.length > 40 || parecePersonal(s) || esFecha(s) || esMonto(s)) return false;
  if (ALIAS.has(normalizar(s))) return true;
  return s.split(/[^\p{L}\p{N}]+/u).some((p) => PALABRAS_ENCABEZADO.has(normalizar(p)));
}

/** Fila de encabezados más probable entre las primeras 12, o null si ninguna lo parece. */
export function adivinarFilaEncabezados(filas: Celda[][]): number | null {
  let mejor: number | null = null;
  let puntos = 1; // al menos 2 celdas con pinta de encabezado
  filas.slice(0, MAX_FILAS_SUPERIORES).forEach((fila, i) => {
    const p = fila.filter(pareceEncabezado).length;
    if (p > puntos) {
      puntos = p;
      mejor = i;
    }
  });
  return mejor;
}

// ---------------------------------------------------------------- resumen para la IA

/** Encabezados de columnas con datos de personas: nunca se envían sus valores reales como categorías. */
const ENCABEZADO_PERSONAL =
  /(nombre|apellido|cliente|titular|beneficiario|asesor|agente|vendedor|direccion|domicilio|correo|email|mail|telefono|tel|celular|movil|whatsapp|dpi|nit|cedula|pasaporte|identificacion|contrasena|clave|password|usuario)/;

function tipoEstimado(valores: Celda[]): TipoEstimado {
  if (valores.length === 0) return "vacio";
  let fechas = 0;
  let numeros = 0;
  for (const v of valores) {
    if (v instanceof Date) fechas++;
    else if (typeof v === "number") numeros++;
    else if (v !== null && esFecha(v)) fechas++;
    else if (v !== null && (esMonto(v) || /^\d+$/.test(v.trim()))) numeros++;
  }
  if (fechas / valores.length >= 0.8) return "fecha";
  if (numeros / valores.length >= 0.8) return "numero";
  return "texto";
}

/** Arma lo que se envía a la IA. Nada de esto contiene datos personales legibles. */
export function prepararResumen(
  filas: Celda[][],
  campana: Pick<Campana, "id" | "campos_extra">,
  origen: { archivo: string; hoja: string },
): ResumenAsistente {
  const filaEnc = adivinarFilaEncabezados(filas);
  const ancho = Math.min(MAX_COLUMNAS, filas.reduce((m, f) => Math.max(m, f.length), 0));
  const datos = filas
    .slice(filaEnc === null ? 0 : filaEnc + 1)
    .filter((f) => f.some((c) => textoReal(c) !== ""));

  const celdaEncabezado = (v: Celda): string =>
    typeof v === "string" && !parecePersonal(v) ? recortar(v.trim()) : enmascarar(v);

  const filas_superiores = filas.slice(0, MAX_FILAS_SUPERIORES).map((fila, i) =>
    Array.from({ length: Math.min(ancho, fila.length) }, (_, c) =>
      i === filaEnc ? celdaEncabezado(fila[c] ?? null) : enmascarar(fila[c] ?? null)),
  );

  const columnas: ColumnaResumen[] = [];
  for (let c = 0; c < ancho; c++) {
    const valores = datos.map((f) => f[c] ?? null).filter((v) => textoReal(v) !== "");
    const distintos = new Map<string, Celda>();
    for (const v of valores) if (!distintos.has(textoReal(v))) distintos.set(textoReal(v), v);
    const unicos = [...distintos.values()];
    const columna: ColumnaResumen = {
      indice: c,
      encabezado_detectado: filaEnc === null ? "" : celdaEncabezado(filas[filaEnc]?.[c] ?? null),
      muestras: unicos.slice(0, MAX_MUESTRAS).map(enmascarar),
      distintos: distintos.size,
      vacios: datos.length - valores.length,
      tipo_estimado: tipoEstimado(valores),
    };
    // Categorías reales solo si hay encabezado y no es de una columna personal (una columna de
    // nombres con pocos valores repetidos también tendría <= 15 distintos).
    const encabezado = filaEnc === null ? "" : textoReal(filas[filaEnc]?.[c] ?? null);
    if (
      encabezado && !ENCABEZADO_PERSONAL.test(normalizar(encabezado))
      && distintos.size > 0 && distintos.size <= MAX_CATEGORIAS && datos.length >= MIN_FILAS_CATEGORIA
      && !unicos.some((v) => parecePersonal(v) || (typeof v === "string" && pareceTarjeta(v)))
    ) {
      columna.categorias = [...distintos.keys()].map(recortar).sort((a, b) => a.localeCompare(b, "es"));
    }
    columnas.push(columna);
  }

  return {
    campana_id: campana.id,
    archivo: recortar(origen.archivo),
    hoja: recortar(origen.hoja),
    filas_superiores,
    columnas,
    campos_destino: CAMPOS_BASE.map((c) => ({ campo: c.campo, etiqueta: c.etiqueta, descripcion: DESCRIPCIONES[c.campo] })),
    campos_extra: campana.campos_extra.map((x) => ({ clave: x.clave, etiqueta: x.etiqueta, tipo: x.tipo })),
  };
}

// ---------------------------------------------------------------- aplicar el plan

export interface SugerenciaIA {
  destino: DestinoIA;
  motivo: string;
}

export interface PlanAplicado {
  mapeo: Mapeo;
  opciones: OpcionesCarga;
  /** Por índice de columna: lo que sugirió la IA (null si no dijo nada de esa columna). */
  sugerencias: (SugerenciaIA | null)[];
  /** Columnas con datos sensibles: nunca se leen ni se pueden asignar. */
  sensibles: number[];
  advertencias: string[];
}

const ESTADOS: EstadoTarjeta[] = ["con_tarjeta", "vencida", "sin_tarjeta"];
const FORMATOS: FormatoFecha[] = ["dd/mm/aaaa", "mm/dd/aaaa", "aaaa-mm-dd"];

/**
 * Convierte el plan de la IA en un `Mapeo` + opciones para `validarBase`, revisándolo de nuevo:
 * índices que no existen, campos repetidos o desconocidos se descartan; las columnas `ignorar`
 * y `sensible_descartar` quedan sin destino (nunca se envían).
 */
export function aplicarPlan(filas: Celda[][], plan: PlanCarga, campana: Pick<Campana, "campos_extra">): PlanAplicado {
  const ultimaFila = Math.max(0, Math.min(MAX_FILAS_SUPERIORES, filas.length) - 1);
  const filaEncabezados = Number.isInteger(plan.fila_encabezados)
    ? Math.min(Math.max(0, plan.fila_encabezados), ultimaFila)
    : 0;
  const crudos = (filas[filaEncabezados] ?? []).map(textoReal);
  const ancho = Math.min(
    MAX_COLUMNAS,
    Math.max(crudos.length, ...filas.slice(filaEncabezados + 1, filaEncabezados + 201).map((f) => f.length)),
  );
  const encabezados = Array.from({ length: ancho }, (_, i) => crudos[i] ?? "");
  const columnas: Mapeo["columnas"] = Array.from({ length: ancho }, () => null);
  const sugerencias: (SugerenciaIA | null)[] = Array.from({ length: ancho }, () => null);
  const sensibles = new Set<number>();
  const extras = new Set(campana.campos_extra.map((x) => x.clave));
  const campos = new Set<string>(CAMPOS_BASE.map((c) => c.campo));
  const usados = new Set<string>();
  const valida = (i: unknown): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < ancho;

  for (const c of Array.isArray(plan.columnas) ? plan.columnas : []) {
    if (!c || !valida(c.indice) || sugerencias[c.indice]) continue;
    const destino = String(c.destino ?? "") as DestinoIA;
    const motivo = typeof c.motivo === "string" ? c.motivo.slice(0, 200) : "";
    sugerencias[c.indice] = { destino, motivo };
    if (destino === "sensible_descartar") {
      // Si el loop tiene un campo «DPI», la columna del documento va ahí (la decide el loop, no la IA).
      const dpi = campana.campos_extra.find((x) => esClaveDocumento(x.clave));
      if (dpi && esColumnaDocumento(normalizar(crudos[c.indice] ?? "")) && !usados.has(`extra:${dpi.clave}`)) {
        usados.add(`extra:${dpi.clave}`);
        columnas[c.indice] = `extra:${dpi.clave}`;
        continue;
      }
      sensibles.add(c.indice);
      continue;
    }
    const esCampo = campos.has(destino) || (destino.startsWith("extra:") && extras.has(destino.slice(6)));
    if (!esCampo || usados.has(destino)) continue;
    usados.add(destino);
    columnas[c.indice] = destino as CampoBase | `extra:${string}`;
  }

  // Reglas propias, aunque la IA no las marque: encabezados de tarjeta y columnas con números de tarjeta.
  for (let i = 0; i < ancho; i++) {
    // En el campo «DPI» un valor de 13 dígitos es un DPI, aunque pase la prueba de tarjeta.
    const destino = columnas[i];
    const enDpi = !!destino && destino.startsWith("extra:") && esClaveDocumento(destino.slice(6));
    const conTarjeta = PROHIBIDOS.test(normalizar(encabezados[i]))
      || filas.slice(filaEncabezados + 1, filaEncabezados + 51).some((f) => {
        const v = f[i] ?? null;
        if (typeof v !== "string" && typeof v !== "number") return false;
        const t = typeof v === "number" ? String(Math.round(v)) : textoReal(v);
        return pareceTarjeta(t) && !(enDpi && esDpi(t));
      });
    if (conTarjeta && !sensibles.has(i)) {
      sensibles.add(i);
      sugerencias[i] = { destino: "sensible_descartar", motivo: "Contiene datos de tarjeta." };
    }
  }
  for (const i of sensibles) columnas[i] = null;

  const opciones: OpcionesCarga = {};
  const asignar = (campo: CampoBase, i: number) => {
    const antes = columnas.indexOf(campo);
    if (antes >= 0 && antes !== i) columnas[antes] = null;
    columnas[i] = campo;
  };

  if (Array.isArray(plan.nombre_compuesto)) {
    const partes = [...new Set(plan.nombre_compuesto)].filter((i) => valida(i) && !sensibles.has(i));
    if (partes.length > 1) {
      asignar("nombre", partes[0]);
      for (const i of partes.slice(1)) columnas[i] = null;
      opciones.nombreCompuesto = partes;
    }
  }
  if (valida(plan.telefonos_en_una_celda) && !sensibles.has(plan.telefonos_en_una_celda)) {
    asignar("telefono", plan.telefonos_en_una_celda);
    opciones.telefonosEnUnaCelda = plan.telefonos_en_una_celda;
  }
  if (plan.formato_fecha && FORMATOS.includes(plan.formato_fecha)) opciones.formatoFecha = plan.formato_fecha;
  if (plan.separador_decimal === "." || plan.separador_decimal === ",") opciones.separadorDecimal = plan.separador_decimal;
  if (Array.isArray(plan.estado_tarjeta_valores)) {
    const tabla: Record<string, EstadoTarjeta> = {};
    for (const e of plan.estado_tarjeta_valores) {
      if (e && typeof e.valor === "string" && ESTADOS.includes(e.estado) && normalizar(e.valor)) tabla[normalizar(e.valor)] = e.estado;
    }
    if (Object.keys(tabla).length) opciones.estadosTarjeta = tabla;
  }

  const advertencias = (Array.isArray(plan.advertencias) ? plan.advertencias : [])
    .filter((a): a is string => typeof a === "string" && a.trim() !== "")
    .map((a) => a.trim().slice(0, 300))
    .slice(0, 10);

  return {
    mapeo: { filaEncabezados, encabezados, columnas },
    opciones,
    sugerencias,
    sensibles: [...sensibles].sort((a, b) => a - b),
    advertencias,
  };
}
