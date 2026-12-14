// Exportaciones a Excel: llamada a crm_exportar y columnas con títulos en español.
// OJO: cada llamada a crm_exportar queda registrada en el historial; llámela solo cuando el usuario pide descargar.
import type { FormatoExcel, HojaExcel } from "@/lib/excel";
import { ESTADOS_CASO, ESTADOS_CUPON, ESTADOS_TARJETA } from "@/lib/formato";
import { supabase } from "@/lib/supabase/client";
import type { EstadoCaso, EstadoCupon, EstadoTarjeta, Exportacion, TipoExportacion } from "@/lib/tipos";
import { baseVigente, n, recuperacionesEfectivas } from "./calculos";

export type Columna = HojaExcel["columnas"][number];
type Fila = Record<string, unknown>;

export async function pedirExportacion(p: {
  campana: string | null;
  tipo: TipoExportacion;
  desde?: string | null;
  hasta?: string | null;
  asesor?: string | null;
}): Promise<Exportacion> {
  const { data, error } = await supabase().rpc("crm_exportar", {
    p_campana: p.campana,
    p_tipo: p.tipo,
    p_desde: p.desde || null,
    p_hasta: p.hasta || null,
    p_asesor: p.asesor || null,
  });
  if (error) throw error;
  const exp = data as Exportacion;
  return { ...exp, filas: exp.filas ?? [] };
}

/** Texto seguro para nombre de archivo: sin tildes, espacios ni símbolos. */
export function paraArchivo(texto: string | null | undefined): string {
  const limpio = String(texto ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return limpio || "CRM";
}

// ---------------------------------------------------------------- gestiones
export const COLUMNAS_GESTIONES: Columna[] = [
  { titulo: "Fecha y hora", clave: "fecha_hora", ancho: 18, formato: "fechaHora" },
  { titulo: "Loop", clave: "campana", ancho: 28 },
  { titulo: "ID de suscripción", clave: "id_suscripcion", ancho: 20, formato: "texto" },
  { titulo: "Contacto", clave: "contacto", ancho: 32 },
  { titulo: "Teléfono", clave: "telefono", ancho: 14, formato: "texto" },
  { titulo: "Ejecutivo", clave: "asesor", ancho: 24 },
  { titulo: "Resultado", clave: "resultado", ancho: 28 },
  { titulo: "Motivo", clave: "motivo", ancho: 24 },
  { titulo: "Comentario", clave: "comentario", ancho: 50 },
  { titulo: "Próxima acción", clave: "proxima_accion", ancho: 28 },
  { titulo: "Próxima fecha", clave: "proxima_fecha", ancho: 18, formato: "fechaHora" },
  { titulo: "Monto comprometido", clave: "compromiso_monto", ancho: 20, formato: "moneda" },
  { titulo: "Fecha de compromiso", clave: "compromiso_fecha", ancho: 20, formato: "fecha" },
  { titulo: "Monto recuperado", clave: "monto_recuperado", ancho: 18, formato: "moneda" },
  { titulo: "Intento", clave: "intento", ancho: 10, formato: "numero" },
];

export function hojaGestiones(filas: Fila[], nombre = "Gestiones"): HojaExcel {
  return { nombre, columnas: COLUMNAS_GESTIONES, filas };
}

// ---------------------------------------------------------------- contactos de loop (casos)
const COLUMNAS_CASOS: Columna[] = [
  { titulo: "Loop", clave: "campana", ancho: 28 },
  { titulo: "ID de suscripción", clave: "id_suscripcion", ancho: 20, formato: "texto" },
  { titulo: "Contacto", clave: "contacto", ancho: 32 },
  { titulo: "Teléfono", clave: "telefono", ancho: 14, formato: "texto" },
  { titulo: "Teléfono 2", clave: "telefono2", ancho: 14, formato: "texto" },
  { titulo: "Correo", clave: "correo", ancho: 30 },
  { titulo: "Plan", clave: "plan", ancho: 22 },
  { titulo: "Vencimiento", clave: "vencimiento", ancho: 14, formato: "fecha" },
  { titulo: "Estado de tarjeta", clave: "estado_tarjeta", ancho: 18 },
  { titulo: "Ejecutivo", clave: "asesor", ancho: 24 },
  { titulo: "Estado", clave: "estado", ancho: 20 },
  { titulo: "Intentos", clave: "intentos", ancho: 10, formato: "numero" },
  { titulo: "Última gestión", clave: "ultima_gestion", ancho: 18, formato: "fechaHora" },
  { titulo: "Último resultado", clave: "ultimo_resultado", ancho: 28 },
  { titulo: "Próximo contacto", clave: "proximo_contacto", ancho: 18, formato: "fechaHora" },
  { titulo: "Monto comprometido", clave: "compromiso_monto", ancho: 20, formato: "moneda" },
  { titulo: "Fecha de compromiso", clave: "compromiso_fecha", ancho: 20, formato: "fecha" },
  { titulo: "Monto pendiente", clave: "monto_pendiente", ancho: 18, formato: "moneda" },
  { titulo: "Monto recuperado", clave: "monto_recuperado", ancho: 18, formato: "moneda" },
  { titulo: "Cupón", clave: "cupon", ancho: 32 },
  { titulo: "Estado del cupón", clave: "cupon_estado", ancho: 16 },
];

function etiquetaCupon(v: unknown): unknown {
  return typeof v === "string" && v in ESTADOS_CUPON ? ESTADOS_CUPON[v as EstadoCupon].etiqueta : v;
}

/**
 * Hoja de contactos de loop. `datos_extra` se expande en una columna por cada clave encontrada.
 * `etiquetas` permite titular esas columnas con el nombre definido en el loop.
 */
export function hojaCasos(filas: Fila[], etiquetas: Record<string, string> = {}): HojaExcel {
  const claves: string[] = [];
  const vistas = new Set<string>();
  for (const f of filas) {
    const extra = f.datos_extra;
    if (extra && typeof extra === "object" && !Array.isArray(extra)) {
      for (const k of Object.keys(extra)) {
        if (!vistas.has(k)) {
          vistas.add(k);
          claves.push(k);
        }
      }
    }
  }
  const salida = filas.map((f) => {
    const fila: Fila = { ...f };
    delete fila.datos_extra;
    if (typeof f.estado === "string" && f.estado in ESTADOS_CASO) {
      fila.estado = ESTADOS_CASO[f.estado as EstadoCaso].etiqueta;
    }
    if (typeof f.estado_tarjeta === "string" && f.estado_tarjeta in ESTADOS_TARJETA) {
      fila.estado_tarjeta = ESTADOS_TARJETA[f.estado_tarjeta as EstadoTarjeta];
    }
    fila.cupon_estado = etiquetaCupon(f.cupon_estado);
    const extra = f.datos_extra;
    if (extra && typeof extra === "object" && !Array.isArray(extra)) {
      for (const [k, v] of Object.entries(extra as Record<string, unknown>)) fila[`extra:${k}`] = v;
    }
    return fila;
  });
  return {
    nombre: "Contactos",
    columnas: [
      ...COLUMNAS_CASOS,
      ...claves.map((k): Columna => ({ titulo: etiquetas[k] ?? k, clave: `extra:${k}`, ancho: 20 })),
    ],
    filas: salida,
  };
}

// ---------------------------------------------------------------- cupones
const COLUMNAS_CUPONES: Columna[] = [
  { titulo: "Número", clave: "numero", ancho: 10, formato: "numero" },
  { titulo: "Código", clave: "codigo", ancho: 36, formato: "texto" },
  { titulo: "Estado", clave: "estado", ancho: 14 },
  { titulo: "Loop", clave: "campana", ancho: 28 },
  { titulo: "ID de suscripción", clave: "id_suscripcion", ancho: 20, formato: "texto" },
  { titulo: "Contacto", clave: "contacto", ancho: 32 },
  { titulo: "Teléfono", clave: "telefono", ancho: 14, formato: "texto" },
  { titulo: "Asignado por", clave: "asignado_por", ancho: 24 },
  { titulo: "Asignado el", clave: "asignado_en", ancho: 18, formato: "fechaHora" },
  { titulo: "Canjeado el", clave: "canjeado_en", ancho: 18, formato: "fechaHora" },
  { titulo: "Sede", clave: "sede", ancho: 22 },
  { titulo: "Referencia (pedido)", clave: "referencia", ancho: 22, formato: "texto" },
];

export function hojaCupones(filas: Fila[]): HojaExcel {
  return {
    nombre: "Cupones",
    columnas: COLUMNAS_CUPONES,
    filas: filas.map((f) => ({ ...f, estado: etiquetaCupon(f.estado) })),
  };
}

// ---------------------------------------------------------------- reporte por periodo para Vivolife
type FilaResumen = { indicador: string; valor: string | number | null; formato?: FormatoExcel };

/**
 * Reporte de un periodo (día, semana, mes o rango): Resumen, Gestiones y Por ejecutivo.
 * El Resumen usa los mismos números y nombres que la pantalla de Reportes: las recuperaciones y los
 * compromisos cuentan clientes (casos) distintos; el número de gestiones va aparte.
 * `sufijo` completa los textos: «del día», «de la semana», «del mes», «del periodo».
 */
export function hojasReporte(exp: Exportacion, periodo: { desde: string; hasta: string; etiqueta: string }, sufijo = "del día"): HojaExcel[] {
  const d = exp.resumen;
  const dia = sufijo === "del día";
  const resumen: FilaResumen[] = [];
  const fila = (indicador: string, valor: string | number | null, formato?: FormatoExcel) =>
    resumen.push({ indicador, valor, formato });
  const monto = (indicador: string, v: number | string | null | undefined) =>
    fila(indicador, Math.round(n(v) * 100) / 100, "moneda");
  const tasa = (indicador: string, a: number, b: number) => fila(indicador, b > 0 ? a / b : null, "porcentaje");

  fila("Loop", exp.campana ?? d?.campana.nombre ?? "");
  if (dia) fila("Fecha", periodo.desde, "fecha");
  else {
    fila("Periodo", periodo.etiqueta);
    fila("Desde", periodo.desde, "fecha");
    fila("Hasta", periodo.hasta, "fecha");
  }
  if (d) {
    const rec = recuperacionesEfectivas(d.periodo);
    const bv = baseVigente(d.foto);
    const gestCompromiso = Math.max(n(d.periodo.gestiones_compromiso), n(d.periodo.compromisos_generados));
    fila("Base (contactos cargados en el loop)", bv.cargados);
    if (bv.resueltos > 0) {
      fila("Resueltos por la base (ya no vienen en el archivo)", bv.resueltos);
      fila("Base vigente (cargados − resueltos sin gestión)", bv.vigente);
    }
    fila(`Gestiones ${sufijo} (llamadas registradas)`, n(d.periodo.gestiones));
    fila(`Clientes llamados ${dia ? "en el día" : sufijo}`, n(d.periodo.casos_gestionados));
    fila(`Clientes contactados ${dia ? "en el día" : sufijo}`, n(d.periodo.casos_contactados));
    fila(`Clientes con compromiso de pago nuevo ${dia ? "en el día" : sufijo}`, n(d.periodo.compromisos_generados));
    if (gestCompromiso > n(d.periodo.compromisos_generados)) fila(`  Gestiones de compromiso ${sufijo}`, gestCompromiso);
    monto(`Compromisos de pago ${sufijo} (Q)`, d.periodo.monto_comprometido);
    fila(`Recuperaciones efectivas ${sufijo} (clientes)`, rec.cantidad);
    fila("  Clientes que pagaron o renovaron (registrado en gestión)", rec.porGestion);
    if (rec.gestionesExito > rec.porGestion) fila(`  Gestiones de pago ${sufijo}`, rec.gestionesExito);
    fila("  Confirmadas por la base", rec.porBase);
    monto(`Recuperaciones efectivas ${sufijo} (Q)`, rec.monto);
    tasa(`Conversión ${sufijo} (recuperaciones / base vigente)`, rec.cantidad, bv.vigente);
    if (d.campana.tipo === "metodo_pago") {
      fila(`Métodos de pago actualizados ${dia ? "en el día" : sufijo}`, n(d.periodo.metodos_actualizados));
    }
    fila("Casos pendientes (al descargar)", n(d.foto.pendientes));
    fila("Casos sin contacto (gestionados que no contestan)", n(d.foto.sin_contacto));
    fila("Casos agotados (sin más intentos)", n(d.foto.agotados));
    fila("Acumulado: clientes gestionados", n(d.foto.gestionados));
    fila("Acumulado: clientes contactados", n(d.foto.contactados));
    fila("Acumulado: clientes recuperados", n(d.meta.recuperados));
    monto("Acumulado: monto recuperado (Q)", d.foto.monto_recuperado);
    monto("Monto pendiente (Q)", d.foto.monto_pendiente);

    if (d.cupones) {
      const c = d.cupones;
      fila("Cupones en total", n(c.total));
      fila("Cupones usados (asignados o canjeados)", n(c.usados));
      fila("Cupones disponibles", n(c.disponibles));
      fila("Cupones asignados (sin canjear)", n(c.asignados));
      fila("Cupones canjeados", n(c.canjeados));
      tasa("Tasa de canje (canjeados / usados)", n(c.canjeados), n(c.usados));
    }
    if (d.mora) {
      const m = d.mora;
      monto("Monto en mora (Q)", m.monto_en_mora);
      monto("Monto recuperado de la mora (Q)", m.monto_recuperado);
      tasa("Porcentaje recuperado de la mora", n(m.monto_recuperado), n(m.monto_en_mora));
      for (const [nombre, g] of [
        ["Con refuerzo de WhatsApp", m.con_refuerzo],
        ["Sin refuerzo", m.sin_refuerzo],
      ] as const) {
        fila(`${nombre}: casos`, n(g.casos));
        fila(`${nombre}: contactados`, n(g.contactados));
        tasa(`${nombre}: % contactados`, n(g.contactados), n(g.casos));
        fila(`${nombre}: recuperados`, n(g.recuperados));
        tasa(`${nombre}: % recuperados`, n(g.recuperados), n(g.casos));
        monto(`${nombre}: recuperado (Q)`, g.monto_recuperado);
      }
    }
    if (d.tarjetas) {
      const t = d.tarjetas;
      fila("Tarjetas vencidas en la base", n(t.vencida.base));
      fila("Tarjetas vencidas actualizadas", n(t.vencida.actualizadas));
      fila("Clientes sin tarjeta en la base", n(t.sin_tarjeta.base));
      fila("Clientes sin tarjeta que registraron una", n(t.sin_tarjeta.registraron));
      fila("Total de tarjetas actualizadas", n(t.tarjetas_actualizadas));
      monto("Cobros recuperados (Q)", t.cobros_recuperados);
    }
  }

  return [
    {
      nombre: "Resumen",
      columnas: [
        { titulo: "Indicador", clave: "indicador", ancho: 56 },
        { titulo: "Valor", clave: "valor", ancho: 24 },
      ],
      filas: resumen,
      formatoCelda: (f, clave) => (clave === "valor" ? (f.formato as FormatoExcel | undefined) : undefined),
      filtro: false,
    },
    hojaGestiones(exp.filas, `Gestiones ${sufijo}`),
    {
      nombre: "Por ejecutivo",
      columnas: [
        { titulo: "Ejecutivo", clave: "asesor", ancho: 28 },
        { titulo: "Gestiones", clave: "gestiones", ancho: 12, formato: "numero" },
        { titulo: "Clientes llamados", clave: "casos", ancho: 16, formato: "numero" },
        { titulo: "Clientes contactados", clave: "contactados", ancho: 18, formato: "numero" },
        { titulo: "Clientes con compromiso", clave: "compromisos", ancho: 20, formato: "numero" },
        { titulo: "Clientes recuperados", clave: "recuperados", ancho: 18, formato: "numero" },
        { titulo: "Monto recuperado", clave: "monto_recuperado", ancho: 18, formato: "moneda" },
      ],
      filas: (d?.por_asesor ?? []).map((a) => ({ ...a })),
    },
  ];
}
