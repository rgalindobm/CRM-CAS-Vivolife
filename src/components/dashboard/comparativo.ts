// Comparativo entre periodos (día, semana, mes o rango) de un mismo loop: indicadores de actividad y su variación.
// Solo usa los números «del periodo» del tablero; la foto de la base (pendientes, agotados…) no depende de las fechas.
import type { FormatoExcel, HojaExcel } from "@/lib/excel";
import { diasEntre, type Periodo } from "@/lib/periodos";
import type { Dashboard } from "@/lib/tipos";
import { n, recuperacionesEfectivas } from "./calculos";

export interface PeriodoConDatos {
  periodo: Periodo;
  d: Dashboard;
}

export interface Indicador {
  clave: string;
  etiqueta: string;
  formato: "numero" | "moneda" | "porcentaje" | "decimal";
  valor: (d: Dashboard, p: Periodo) => number | null;
}

const tasa = (a: number, b: number) => (b > 0 ? a / b : null);

export function indicadoresComparativo(tipoCampana: string): Indicador[] {
  const lista: Indicador[] = [
    { clave: "gestiones", etiqueta: "Gestiones (llamadas registradas)", formato: "numero", valor: (d) => n(d.periodo.gestiones) },
    {
      clave: "por_dia", etiqueta: "Gestiones por día (promedio)", formato: "decimal",
      valor: (d, p) => Math.round((n(d.periodo.gestiones) / diasEntre(p.desde, p.hasta)) * 10) / 10,
    },
    { clave: "llamados", etiqueta: "Clientes llamados", formato: "numero", valor: (d) => n(d.periodo.casos_gestionados) },
    { clave: "contactados", etiqueta: "Clientes contactados", formato: "numero", valor: (d) => n(d.periodo.casos_contactados) },
    {
      clave: "tasa_contacto", etiqueta: "% contactados (de los llamados)", formato: "porcentaje",
      valor: (d) => tasa(n(d.periodo.casos_contactados), n(d.periodo.casos_gestionados)),
    },
    { clave: "compromisos", etiqueta: "Clientes con compromiso de pago", formato: "numero", valor: (d) => n(d.periodo.compromisos_generados) },
    { clave: "monto_comprometido", etiqueta: "Monto comprometido (Q)", formato: "moneda", valor: (d) => n(d.periodo.monto_comprometido) },
    { clave: "recuperaciones", etiqueta: "Recuperaciones efectivas (clientes)", formato: "numero", valor: (d) => recuperacionesEfectivas(d.periodo).cantidad },
    { clave: "monto_recuperado", etiqueta: "Monto recuperado (Q)", formato: "moneda", valor: (d) => recuperacionesEfectivas(d.periodo).monto },
    {
      clave: "conversion", etiqueta: "Recuperaciones / clientes contactados", formato: "porcentaje",
      valor: (d) => tasa(recuperacionesEfectivas(d.periodo).cantidad, n(d.periodo.casos_contactados)),
    },
  ];
  if (tipoCampana === "metodo_pago") {
    lista.push({ clave: "metodos", etiqueta: "Métodos de pago actualizados", formato: "numero", valor: (d) => n(d.periodo.metodos_actualizados) });
  }
  lista.push(
    { clave: "no_interesados", etiqueta: "No interesados", formato: "numero", valor: (d) => n(d.periodo.no_interesados) },
    { clave: "cancelados", etiqueta: "Cancelaciones", formato: "numero", valor: (d) => n(d.periodo.cancelados) },
  );
  return lista;
}

/** Contra qué se compara el periodo actual: el único comparado, o el promedio si hay varios. */
export function referencia(ind: Indicador, comparar: PeriodoConDatos[]): number | null {
  const valores = comparar.map((c) => ind.valor(c.d, c.periodo)).filter((v): v is number => v !== null);
  if (valores.length === 0) return null;
  return valores.reduce((s, v) => s + v, 0) / valores.length;
}

/** Cambio del actual contra la referencia: diferencia y variación relativa (null si no aplica). */
export function cambio(ind: Indicador, actual: number | null, ref: number | null): { diferencia: number | null; variacion: number | null } {
  if (actual === null || ref === null) return { diferencia: null, variacion: null };
  const diferencia = actual - ref;
  // En porcentajes la diferencia ya está en puntos; una variación relativa de un porcentaje confunde.
  if (ind.formato === "porcentaje") return { diferencia, variacion: null };
  return { diferencia, variacion: ref !== 0 ? diferencia / Math.abs(ref) : null };
}

const FORMATO_EXCEL: Record<Indicador["formato"], FormatoExcel | undefined> = {
  numero: "numero", moneda: "moneda", porcentaje: "porcentaje", decimal: undefined,
};

/** Hoja «Comparativo»: indicadores en filas y periodos en columnas, con el cambio contra el anterior o el promedio. */
export function hojaComparativo(tipoCampana: string, actual: PeriodoConDatos, comparar: PeriodoConDatos[]): HojaExcel {
  const inds = indicadoresComparativo(tipoCampana);
  const varios = comparar.length > 1;
  const columnas: HojaExcel["columnas"] = [
    { titulo: "Indicador", clave: "indicador", ancho: 40 },
    { titulo: actual.periodo.corta, clave: "p0", ancho: 18 },
    ...comparar.map((c, i) => ({ titulo: c.periodo.corta, clave: `p${i + 1}`, ancho: 18 })),
  ];
  if (varios) columnas.push({ titulo: "Promedio comparado", clave: "ref", ancho: 18 });
  columnas.push(
    { titulo: varios ? "Diferencia vs promedio" : `Diferencia vs ${comparar[0].periodo.corta}`, clave: "diferencia", ancho: 22 },
    { titulo: varios ? "Variación vs promedio" : `Variación vs ${comparar[0].periodo.corta}`, clave: "variacion", ancho: 22, formato: "porcentaje" },
  );

  const filas = inds.map((ind) => {
    const fila: Record<string, unknown> = { indicador: ind.etiqueta, _formato: FORMATO_EXCEL[ind.formato] };
    const va = ind.valor(actual.d, actual.periodo);
    fila.p0 = va;
    comparar.forEach((c, i) => { fila[`p${i + 1}`] = ind.valor(c.d, c.periodo); });
    const ref = referencia(ind, comparar);
    if (varios) fila.ref = ref;
    const ch = cambio(ind, va, ref);
    fila.diferencia = ch.diferencia;
    fila.variacion = ch.variacion;
    return fila;
  });

  // Fila de periodos completos al final, para que quede claro qué fechas cubre cada columna.
  const fechas: Record<string, unknown> = { indicador: "Fechas" };
  [actual, ...comparar].forEach((c, i) => { fechas[`p${i}`] = c.periodo.desde === c.periodo.hasta ? c.periodo.desde : `${c.periodo.desde} a ${c.periodo.hasta}`; });

  return {
    nombre: "Comparativo",
    columnas,
    filas: [...filas, {}, fechas],
    filtro: false,
    formatoCelda: (f, clave) => {
      if (clave === "indicador" || clave === "variacion") return undefined;
      if (f.indicador === "Fechas") return "texto";
      return f._formato as FormatoExcel | undefined;
    },
  };
}

/** Hoja «Por día» del periodo actual (semana, mes o rango). */
export function hojaPorDia(d: Dashboard): HojaExcel {
  return {
    nombre: "Por día",
    columnas: [
      { titulo: "Fecha", clave: "fecha", ancho: 14, formato: "fecha" },
      { titulo: "Gestiones", clave: "gestiones", ancho: 12, formato: "numero" },
      { titulo: "Clientes contactados", clave: "contactados", ancho: 20, formato: "numero" },
      { titulo: "Clientes con compromiso", clave: "compromisos", ancho: 22, formato: "numero" },
      { titulo: "Clientes recuperados", clave: "recuperados", ancho: 20, formato: "numero" },
      { titulo: "Monto recuperado", clave: "monto_recuperado", ancho: 18, formato: "moneda" },
    ],
    filas: (d.por_dia ?? []).map((x) => ({ ...x })),
  };
}
