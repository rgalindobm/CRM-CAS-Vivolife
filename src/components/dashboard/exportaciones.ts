// Exportaciones a Excel: llamada a crm_exportar y columnas con títulos en español.
// OJO: cada llamada a crm_exportar queda registrada en el historial; llámela solo cuando el usuario pide descargar.
import type { HojaExcel } from "@/lib/excel";
import { ESTADOS_CASO, ESTADOS_CUPON, ESTADOS_TARJETA, fecha, pct } from "@/lib/formato";
import { supabase } from "@/lib/supabase/client";
import type { EstadoCaso, EstadoCupon, EstadoTarjeta, Exportacion, TipoExportacion } from "@/lib/tipos";
import { n, recuperacionesEfectivas } from "./calculos";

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
  { titulo: "Fecha y hora", clave: "fecha_hora", ancho: 18 },
  { titulo: "Campaña", clave: "campana", ancho: 28 },
  { titulo: "ID de suscripción", clave: "id_suscripcion", ancho: 20, formato: "texto" },
  { titulo: "Contacto", clave: "contacto", ancho: 32 },
  { titulo: "Teléfono", clave: "telefono", ancho: 14, formato: "texto" },
  { titulo: "Asesor", clave: "asesor", ancho: 24 },
  { titulo: "Resultado", clave: "resultado", ancho: 28 },
  { titulo: "Motivo", clave: "motivo", ancho: 24 },
  { titulo: "Comentario", clave: "comentario", ancho: 50 },
  { titulo: "Próxima acción", clave: "proxima_accion", ancho: 28 },
  { titulo: "Próxima fecha", clave: "proxima_fecha", ancho: 18 },
  { titulo: "Monto comprometido", clave: "compromiso_monto", ancho: 20, formato: "moneda" },
  { titulo: "Fecha de compromiso", clave: "compromiso_fecha", ancho: 20 },
  { titulo: "Monto recuperado", clave: "monto_recuperado", ancho: 18, formato: "moneda" },
  { titulo: "Intento", clave: "intento", ancho: 10 },
];

export function hojaGestiones(filas: Fila[], nombre = "Gestiones"): HojaExcel {
  return { nombre, columnas: COLUMNAS_GESTIONES, filas };
}

// ---------------------------------------------------------------- contactos de campaña (casos)
const COLUMNAS_CASOS: Columna[] = [
  { titulo: "Campaña", clave: "campana", ancho: 28 },
  { titulo: "ID de suscripción", clave: "id_suscripcion", ancho: 20, formato: "texto" },
  { titulo: "Contacto", clave: "contacto", ancho: 32 },
  { titulo: "Teléfono", clave: "telefono", ancho: 14, formato: "texto" },
  { titulo: "Teléfono 2", clave: "telefono2", ancho: 14, formato: "texto" },
  { titulo: "Correo", clave: "correo", ancho: 30 },
  { titulo: "Plan", clave: "plan", ancho: 22 },
  { titulo: "Vencimiento", clave: "vencimiento", ancho: 14 },
  { titulo: "Estado de tarjeta", clave: "estado_tarjeta", ancho: 18 },
  { titulo: "Asesor", clave: "asesor", ancho: 24 },
  { titulo: "Estado", clave: "estado", ancho: 20 },
  { titulo: "Intentos", clave: "intentos", ancho: 10 },
  { titulo: "Última gestión", clave: "ultima_gestion", ancho: 18 },
  { titulo: "Último resultado", clave: "ultimo_resultado", ancho: 28 },
  { titulo: "Próximo contacto", clave: "proximo_contacto", ancho: 18 },
  { titulo: "Monto comprometido", clave: "compromiso_monto", ancho: 20, formato: "moneda" },
  { titulo: "Fecha de compromiso", clave: "compromiso_fecha", ancho: 20 },
  { titulo: "Monto pendiente", clave: "monto_pendiente", ancho: 18, formato: "moneda" },
  { titulo: "Monto recuperado", clave: "monto_recuperado", ancho: 18, formato: "moneda" },
  { titulo: "Cupón", clave: "cupon", ancho: 32 },
  { titulo: "Estado del cupón", clave: "cupon_estado", ancho: 16 },
];

function etiquetaCupon(v: unknown): unknown {
  return typeof v === "string" && v in ESTADOS_CUPON ? ESTADOS_CUPON[v as EstadoCupon].etiqueta : v;
}

/**
 * Hoja de contactos de campaña. `datos_extra` se expande en una columna por cada clave encontrada.
 * `etiquetas` permite titular esas columnas con el nombre definido en la campaña.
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
  { titulo: "Número", clave: "numero", ancho: 10 },
  { titulo: "Código", clave: "codigo", ancho: 36, formato: "texto" },
  { titulo: "Estado", clave: "estado", ancho: 14 },
  { titulo: "Campaña", clave: "campana", ancho: 28 },
  { titulo: "ID de suscripción", clave: "id_suscripcion", ancho: 20, formato: "texto" },
  { titulo: "Contacto", clave: "contacto", ancho: 32 },
  { titulo: "Teléfono", clave: "telefono", ancho: 14, formato: "texto" },
  { titulo: "Asignado por", clave: "asignado_por", ancho: 24 },
  { titulo: "Asignado el", clave: "asignado_en", ancho: 18 },
  { titulo: "Canjeado el", clave: "canjeado_en", ancho: 18 },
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

// ---------------------------------------------------------------- reporte diario para Vivolife
/** Hojas del reporte diario: Resumen, Gestiones del día y Por asesor. */
export function hojasReporteDiario(exp: Exportacion, dia: string): HojaExcel[] {
  const d = exp.resumen;
  const resumen: { indicador: string; valor: string | number }[] = [];
  const fila = (indicador: string, valor: string | number) => resumen.push({ indicador, valor });
  const monto = (v: number | string | null | undefined) => Math.round(n(v) * 100) / 100;

  fila("Campaña", exp.campana ?? d?.campana.nombre ?? "");
  fila("Fecha", fecha(dia));
  if (d) {
    const rec = recuperacionesEfectivas(d.periodo);
    fila("Base (contactos en la campaña)", n(d.foto.base));
    fila("Gestiones del día", n(d.periodo.gestiones));
    fila("Clientes contactados en el día", n(d.periodo.casos_contactados));
    fila("Compromisos de pago del día", n(d.periodo.compromisos_generados));
    fila("Compromisos de pago del día (Q)", monto(d.periodo.monto_comprometido));
    fila("Recuperaciones efectivas del día", rec.cantidad);
    fila("Recuperaciones efectivas del día (Q)", monto(rec.monto));
    fila("  Registradas en gestión", rec.porGestion);
    fila("  Confirmadas por la base", rec.porBase);
    if (d.campana.tipo === "metodo_pago") {
      fila("Métodos de pago actualizados en el día", n(d.periodo.metodos_actualizados));
    }
    fila("Casos pendientes", n(d.foto.pendientes));
    fila("Casos sin contacto (gestionados que no contestan)", n(d.foto.sin_contacto));
    fila("Casos agotados (sin más intentos)", n(d.foto.agotados));
    fila("Acumulado: contactos gestionados", n(d.foto.gestionados));
    fila("Acumulado: contactos contactados", n(d.foto.contactados));
    fila("Acumulado: recuperados", n(d.meta.recuperados));
    fila("Acumulado: monto recuperado (Q)", monto(d.foto.monto_recuperado));
    fila("Monto pendiente (Q)", monto(d.foto.monto_pendiente));

    if (d.cupones) {
      const c = d.cupones;
      fila("Cupones usados", `${n(c.usados)} de ${n(c.total)}`);
      fila("Cupones disponibles", n(c.disponibles));
      fila("Cupones asignados (sin canjear)", n(c.asignados));
      fila("Cupones canjeados", n(c.canjeados));
      fila("Tasa de canje (canjeados / usados)", pct(c.canjeados, c.usados));
    }
    if (d.mora) {
      const m = d.mora;
      fila("Monto en mora (Q)", monto(m.monto_en_mora));
      fila("Monto recuperado de la mora (Q)", monto(m.monto_recuperado));
      fila("Porcentaje recuperado de la mora", pct(n(m.monto_recuperado), n(m.monto_en_mora)));
      for (const [nombre, g] of [
        ["Con refuerzo de WhatsApp", m.con_refuerzo],
        ["Sin refuerzo", m.sin_refuerzo],
      ] as const) {
        fila(`${nombre}: casos`, n(g.casos));
        fila(`${nombre}: contactados`, `${n(g.contactados)} (${pct(g.contactados, g.casos)})`);
        fila(`${nombre}: recuperados`, `${n(g.recuperados)} (${pct(g.recuperados, g.casos)})`);
        fila(`${nombre}: recuperado (Q)`, monto(g.monto_recuperado));
      }
    }
    if (d.tarjetas) {
      const t = d.tarjetas;
      fila("Tarjetas vencidas en la base", n(t.vencida.base));
      fila("Tarjetas vencidas actualizadas", n(t.vencida.actualizadas));
      fila("Clientes sin tarjeta en la base", n(t.sin_tarjeta.base));
      fila("Clientes sin tarjeta que registraron una", n(t.sin_tarjeta.registraron));
      fila("Total de tarjetas actualizadas", n(t.tarjetas_actualizadas));
      fila("Cobros recuperados (Q)", monto(t.cobros_recuperados));
    }
  }

  return [
    {
      nombre: "Resumen",
      columnas: [
        { titulo: "Indicador", clave: "indicador", ancho: 48 },
        { titulo: "Valor", clave: "valor", ancho: 32 },
      ],
      filas: resumen,
    },
    hojaGestiones(exp.filas, "Gestiones del día"),
    {
      nombre: "Por asesor",
      columnas: [
        { titulo: "Asesor", clave: "asesor", ancho: 28 },
        { titulo: "Gestiones", clave: "gestiones", ancho: 12 },
        { titulo: "Casos", clave: "casos", ancho: 12 },
        { titulo: "Contactados", clave: "contactados", ancho: 14 },
        { titulo: "Compromisos", clave: "compromisos", ancho: 14 },
        { titulo: "Recuperados", clave: "recuperados", ancho: 14 },
        { titulo: "Monto recuperado", clave: "monto_recuperado", ancho: 18, formato: "moneda" },
      ],
      filas: (d?.por_asesor ?? []).map((a) => ({ ...a })),
    },
  ];
}
