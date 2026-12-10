// Periodos de reporte (día, semana, mes o rango) y los periodos con que se comparan.
// Todas las fechas son AAAA-MM-DD en hora de Guatemala; la semana va de lunes a domingo.
import { sumarDias } from "./formato";

export type TipoPeriodo = "dia" | "semana" | "mes" | "rango";

export interface Periodo {
  desde: string;
  hasta: string;
  /** Texto completo: «Semana del 7 al 13 de diciembre de 2026». */
  etiqueta: string;
  /** Texto corto para columnas: «dic 2026», «7–13 dic», «10/12/2026». */
  corta: string;
}

export type OpcionComparar =
  | "ninguno" | "anterior" | "anio" | "dias_7" | "mismo_dia_4" | "ultimas_4" | "ultimos_3" | "ultimos_6" | "ultimos_12"
  | "elegir";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MES_CORTO = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

const partes = (f: string) => f.split("-").map(Number) as [number, number, number];
const dosCifras = (x: number) => String(x).padStart(2, "0");
const diaSemana = (f: string) => new Date(`${f}T12:00:00Z`).getUTCDay();
const ultimoDiaMes = (a: number, m: number) => new Date(Date.UTC(a, m, 0)).getUTCDate();

/** Días entre dos fechas, contando ambas. */
export function diasEntre(desde: string, hasta: string): number {
  return Math.round((Date.parse(`${hasta}T12:00:00Z`) - Date.parse(`${desde}T12:00:00Z`)) / 86_400_000) + 1;
}

function textoDia(f: string): string {
  const [a, m, d] = partes(f);
  return `${d} de ${MESES[m - 1]} de ${a}`;
}
function cortaDia(f: string): string {
  const [a, m, d] = partes(f);
  return `${dosCifras(d)}/${dosCifras(m)}/${a}`;
}
function textoRango(desde: string, hasta: string): { etiqueta: string; corta: string } {
  if (desde === hasta) return { etiqueta: textoDia(desde), corta: cortaDia(desde) };
  const [a1, m1, d1] = partes(desde);
  const [a2, m2, d2] = partes(hasta);
  if (a1 === a2 && m1 === m2) {
    return { etiqueta: `del ${d1} al ${d2} de ${MESES[m1 - 1]} de ${a1}`, corta: `${d1}–${d2} ${MES_CORTO[m1 - 1]} ${a1}` };
  }
  if (a1 === a2) {
    return {
      etiqueta: `del ${d1} de ${MESES[m1 - 1]} al ${d2} de ${MESES[m2 - 1]} de ${a1}`,
      corta: `${d1} ${MES_CORTO[m1 - 1]}–${d2} ${MES_CORTO[m2 - 1]} ${a1}`,
    };
  }
  return { etiqueta: `del ${textoDia(desde)} al ${textoDia(hasta)}`, corta: `${cortaDia(desde)}–${cortaDia(hasta)}` };
}

export function periodoDia(f: string): Periodo {
  return { desde: f, hasta: f, etiqueta: `${DIAS[diaSemana(f)]} ${textoDia(f)}`, corta: cortaDia(f) };
}

/** Semana de lunes a domingo que contiene la fecha. */
export function periodoSemana(f: string): Periodo {
  const lunes = sumarDias(f, -((diaSemana(f) + 6) % 7));
  const domingo = sumarDias(lunes, 6);
  const t = textoRango(lunes, domingo);
  return { desde: lunes, hasta: domingo, etiqueta: `Semana ${t.etiqueta}`, corta: t.corta };
}

/** Mes «AAAA-MM» (o cualquier fecha de ese mes). */
export function periodoMes(mes: string): Periodo {
  const [a, m] = partes(mes.length === 7 ? `${mes}-01` : mes);
  const desde = `${a}-${dosCifras(m)}-01`;
  const hasta = `${a}-${dosCifras(m)}-${dosCifras(ultimoDiaMes(a, m))}`;
  const nombre = MESES[m - 1];
  return { desde, hasta, etiqueta: `${nombre[0].toUpperCase()}${nombre.slice(1)} de ${a}`, corta: `${MES_CORTO[m - 1]} ${a}` };
}

export function periodoRango(desde: string, hasta: string): Periodo {
  const t = textoRango(desde, hasta);
  return { desde, hasta, etiqueta: desde === hasta ? t.etiqueta : `Del ${t.etiqueta.slice(4)}`, corta: t.corta };
}

/** Mismo día del año anterior (29 de febrero → 28). */
function haceUnAnio(f: string): string {
  const [a, m, d] = partes(f);
  return `${a - 1}-${dosCifras(m)}-${dosCifras(Math.min(d, ultimoDiaMes(a - 1, m)))}`;
}

/** Mes «AAAA-MM» desplazado n meses. */
export function sumarMeses(mes: string, n: number): string {
  const [a, m] = partes(`${mes.slice(0, 7)}-01`);
  const total = a * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${dosCifras((total % 12) + 1)}`;
}

/** Los últimos `n` meses desde el de `hoy` (incluido), del más reciente al más antiguo. */
export function mesesRecientes(hoy: string, n: number): Periodo[] {
  return Array.from({ length: n }, (_, i) => periodoMes(sumarMeses(hoy.slice(0, 7), -i)));
}

/** Qué comparaciones tienen sentido para cada tipo de periodo. */
export function opcionesComparar(tipo: TipoPeriodo): { valor: OpcionComparar; etiqueta: string }[] {
  const base = { valor: "ninguno" as const, etiqueta: "Sin comparar" };
  switch (tipo) {
    case "dia":
      return [base,
        { valor: "anterior", etiqueta: "Día anterior" },
        { valor: "dias_7", etiqueta: "Los 7 días anteriores" },
        { valor: "mismo_dia_4", etiqueta: "Mismo día de las 4 semanas anteriores" },
      ];
    case "semana":
      return [base,
        { valor: "anterior", etiqueta: "Semana anterior" },
        { valor: "ultimas_4", etiqueta: "Las 4 semanas anteriores" },
        { valor: "anio", etiqueta: "Misma semana del año pasado" },
      ];
    case "mes":
      return [base,
        { valor: "anterior", etiqueta: "Mes anterior" },
        { valor: "ultimos_3", etiqueta: "Los 3 meses anteriores" },
        { valor: "ultimos_6", etiqueta: "Los 6 meses anteriores" },
        { valor: "ultimos_12", etiqueta: "Los 12 meses anteriores" },
        { valor: "anio", etiqueta: "Mismo mes del año pasado" },
        { valor: "elegir", etiqueta: "Elegir meses…" },
      ];
    default:
      return [base,
        { valor: "anterior", etiqueta: "Mismo número de días, justo antes" },
        { valor: "anio", etiqueta: "Mismas fechas del año pasado" },
      ];
  }
}

/** Periodos con que se compara `p` (del más reciente al más antiguo). `elegidos`: meses «AAAA-MM» para «Elegir meses». */
export function periodosComparar(tipo: TipoPeriodo, p: Periodo, opcion: OpcionComparar, elegidos: string[] = []): Periodo[] {
  const atras = (n: number, paso: (i: number) => Periodo) => Array.from({ length: n }, (_, i) => paso(i + 1));
  if (opcion === "ninguno") return [];
  if (tipo === "dia") {
    if (opcion === "anterior") return [periodoDia(sumarDias(p.desde, -1))];
    if (opcion === "dias_7") return atras(7, (i) => periodoDia(sumarDias(p.desde, -i)));
    if (opcion === "mismo_dia_4") return atras(4, (i) => periodoDia(sumarDias(p.desde, -7 * i)));
  }
  if (tipo === "semana") {
    if (opcion === "anterior") return [periodoSemana(sumarDias(p.desde, -7))];
    if (opcion === "ultimas_4") return atras(4, (i) => periodoSemana(sumarDias(p.desde, -7 * i)));
    if (opcion === "anio") return [periodoSemana(sumarDias(p.desde, -364))];
  }
  if (tipo === "mes") {
    const mes = p.desde.slice(0, 7);
    if (opcion === "anterior") return [periodoMes(sumarMeses(mes, -1))];
    if (opcion === "ultimos_3") return atras(3, (i) => periodoMes(sumarMeses(mes, -i)));
    if (opcion === "ultimos_6") return atras(6, (i) => periodoMes(sumarMeses(mes, -i)));
    if (opcion === "ultimos_12") return atras(12, (i) => periodoMes(sumarMeses(mes, -i)));
    if (opcion === "anio") return [periodoMes(sumarMeses(mes, -12))];
    if (opcion === "elegir") {
      return [...new Set(elegidos)].filter((m) => m !== mes).sort().reverse().map(periodoMes);
    }
  }
  if (tipo === "rango") {
    const dias = diasEntre(p.desde, p.hasta);
    if (opcion === "anterior") return [periodoRango(sumarDias(p.desde, -dias), sumarDias(p.desde, -1))];
    if (opcion === "anio") return [periodoRango(haceUnAnio(p.desde), haceUnAnio(p.hasta))];
  }
  return [];
}

/**
 * Periodo en curso (termina después de hoy): se corta en hoy. Con `mismosDias`, las comparaciones se cortan al mismo
 * número de días transcurridos, para no comparar 10 días contra un mes completo.
 */
export function ajustarAHoy(p: Periodo, comparar: Periodo[], hoy: string, mismosDias: boolean): {
  actual: Periodo; comparar: Periodo[]; enCurso: boolean; dias: number;
} {
  if (p.hasta <= hoy) return { actual: p, comparar, enCurso: false, dias: diasEntre(p.desde, p.hasta) };
  const dias = diasEntre(p.desde, hoy);
  const corta = (x: Periodo): Periodo => {
    if (!mismosDias) return x;
    const hasta = sumarDias(x.desde, dias - 1);
    if (hasta >= x.hasta) return x;
    return { ...x, hasta, etiqueta: `${x.etiqueta} (primeros ${dias} días)`, corta: `${x.corta} (${dias} d)` };
  };
  return {
    actual: { ...p, hasta: hoy, etiqueta: `${p.etiqueta} (hasta hoy)`, corta: `${p.corta} (${dias} d)` },
    comparar: comparar.map(corta),
    enCurso: true,
    dias,
  };
}
