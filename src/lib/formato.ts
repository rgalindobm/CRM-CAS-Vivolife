// Formatos y etiquetas en español. Moneda Q, zona horaria America/Guatemala (UTC-6, sin horario de verano).
import type {
  Categoria, EstadoCampana, FamiliaLoop, EstadoCaso, EstadoCupon, EstadoSenal, EstadoTarjeta, Rol, TipoCampana, TipoCanal, TipoDestino,
} from "./tipos";

export const ZONA = "America/Guatemala";
const DESFASE = "-06:00";

const fmtQ = new Intl.NumberFormat("es-GT", { style: "currency", currency: "GTQ", minimumFractionDigits: 2 });
const fmtNum = new Intl.NumberFormat("es-GT");
const fmtFecha = new Intl.DateTimeFormat("es-GT", { timeZone: ZONA, day: "2-digit", month: "2-digit", year: "numeric" });
const fmtFechaHora = new Intl.DateTimeFormat("es-GT", {
  timeZone: ZONA, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});
const fmtPartes = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
});

/** Q 1,234.50 */
export function q(n: number | string | null | undefined): string {
  if (n === null || n === undefined || n === "") return "—";
  const v = typeof n === "string" ? Number(n) : n;
  return Number.isFinite(v) ? fmtQ.format(v) : "—";
}

export function num(n: number | null | undefined): string {
  return n === null || n === undefined ? "—" : fmtNum.format(n);
}

/** Porcentaje a/b con un decimal. */
export function pct(a: number | null | undefined, b: number | null | undefined): string {
  if (!b) return "0%";
  return `${((100 * (a ?? 0)) / b).toFixed(1).replace(/\.0$/, "")}%`;
}

function aDate(v: string | Date): Date {
  if (v instanceof Date) return v;
  // Una fecha sola (AAAA-MM-DD) se interpreta como día de Guatemala, no UTC.
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00${DESFASE}`) : new Date(v);
}

/** dd/mm/aaaa (hora de Guatemala) */
export function fecha(v: string | Date | null | undefined): string {
  if (!v) return "—";
  const d = aDate(v);
  return Number.isNaN(d.getTime()) ? "—" : fmtFecha.format(d);
}

/** dd/mm/aaaa hh:mm (hora de Guatemala) */
export function fechaHora(v: string | Date | null | undefined): string {
  if (!v) return "—";
  const d = aDate(v);
  return Number.isNaN(d.getTime()) ? "—" : fmtFechaHora.format(d).replace(",", "");
}

function partes(d: Date): Record<string, string> {
  const o: Record<string, string> = {};
  for (const p of fmtPartes.formatToParts(d)) o[p.type] = p.value;
  if (o.hour === "24") o.hour = "00";
  return o;
}

/** Hoy en Guatemala como AAAA-MM-DD. */
export function hoyGT(): string {
  const p = partes(new Date());
  return `${p.year}-${p.month}-${p.day}`;
}

/** Suma días a una fecha AAAA-MM-DD. */
export function sumarDias(fechaISO: string, dias: number): string {
  const d = new Date(`${fechaISO}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** ISO → valor para <input type="datetime-local"> en hora de Guatemala. */
export function aInputFechaHora(v: string | Date | null | undefined): string {
  if (!v) return "";
  const p = partes(aDate(v));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Valor de <input type="datetime-local"> (hora de Guatemala) → ISO con zona. */
export function deInputFechaHora(v: string): string | null {
  return v ? `${v.length === 16 ? `${v}:00` : v}${DESFASE}` : null;
}

/** Inicio del día de Guatemala (AAAA-MM-DD) como ISO con zona. */
export function inicioDia(fechaISO: string): string {
  return `${fechaISO}T00:00:00${DESFASE}`;
}

export function finDia(fechaISO: string): string {
  return `${fechaISO}T23:59:59${DESFASE}`;
}

export function telefono(t: string | null | undefined): string {
  if (!t) return "—";
  return t.length === 8 ? `${t.slice(0, 4)}-${t.slice(4)}` : t;
}

// ---------------------------------------------------------------- etiquetas
type Tono = "gris" | "azul" | "verde" | "ambar" | "rojo" | "morado";

export const ESTADOS_CASO: Record<EstadoCaso, { etiqueta: string; tono: Tono }> = {
  nuevo: { etiqueta: "Nuevo", tono: "azul" },
  en_gestion: { etiqueta: "En gestión", tono: "gris" },
  seguimiento: { etiqueta: "Seguimiento", tono: "morado" },
  compromiso: { etiqueta: "Compromiso", tono: "ambar" },
  recuperado: { etiqueta: "Pagó / renovó", tono: "verde" },
  metodo_actualizado: { etiqueta: "Método actualizado", tono: "verde" },
  no_interesado: { etiqueta: "No interesado", tono: "rojo" },
  cancelado: { etiqueta: "Cancelado", tono: "rojo" },
  agotado: { etiqueta: "Agotado", tono: "gris" },
  resuelto: { etiqueta: "Resuelto (base)", tono: "verde" },
  no_contactar: { etiqueta: "No contactar", tono: "rojo" },
};

/** Estados que siguen en cola. */
export const ESTADOS_ACTIVOS: EstadoCaso[] = ["nuevo", "en_gestion", "seguimiento", "compromiso"];

export const CATEGORIAS: Record<Categoria, { etiqueta: string; tono: Tono }> = {
  sin_contacto: { etiqueta: "Sin contacto", tono: "gris" },
  contactado: { etiqueta: "Contactado", tono: "azul" },
  seguimiento: { etiqueta: "Seguimiento agendado", tono: "morado" },
  compromiso: { etiqueta: "Compromiso", tono: "ambar" },
  exito: { etiqueta: "Pagó o renovó", tono: "verde" },
  actualizo_pago: { etiqueta: "Actualizó método de pago", tono: "verde" },
  no_interesado: { etiqueta: "No interesado", tono: "rojo" },
  cancelado: { etiqueta: "Cancelado", tono: "rojo" },
  no_contactar: { etiqueta: "No contactar", tono: "rojo" },
};

export const TIPOS_CAMPANA: Record<TipoCampana, string> = {
  renovacion: "Renovación",
  mora: "Mora",
  metodo_pago: "Método de pago",
  retencion: "Retención",
  venta: "Venta",
  otra: "Otra",
};

export const ESTADOS_CAMPANA: Record<EstadoCampana, { etiqueta: string; tono: Tono }> = {
  borrador: { etiqueta: "Borrador", tono: "gris" },
  activa: { etiqueta: "Activo", tono: "verde" },
  pausada: { etiqueta: "Pausado", tono: "ambar" },
  cerrada: { etiqueta: "Cerrado", tono: "rojo" },
};

export const ROLES: Record<Rol, string> = {
  asesor: "Ejecutivo",
  supervisor: "Supervisor",
  admin: "Administrador",
};

export const ESTADOS_TARJETA: Record<EstadoTarjeta, string> = {
  con_tarjeta: "Con tarjeta",
  vencida: "Tarjeta vencida",
  sin_tarjeta: "Sin tarjeta",
};

export const ESTADOS_CUPON: Record<EstadoCupon, { etiqueta: string; tono: Tono }> = {
  disponible: { etiqueta: "Disponible", tono: "gris" },
  asignado: { etiqueta: "Asignado", tono: "azul" },
  canjeado: { etiqueta: "Canjeado", tono: "verde" },
};

/** Nombres legibles de las acciones del historial. */
export const ACCIONES: Record<string, string> = {
  crear: "Creó",
  editar: "Editó",
  eliminar: "Eliminó",
  exportar: "Exportó",
  cargar_base: "Cargó base",
  asignar: "Asignó contactos",
  repartir: "Repartió contactos",
  guardar_campana: "Guardó loop",
  reabrir_caso: "Reabrió caso",
  no_contactar: "Marcó no contactar",
  importar_canjes: "Importó canjes de cupones",
  importar_refuerzos: "Importó refuerzos de WhatsApp",
  crear_cupones: "Creó cupones",
  generar_acceso: "Generó acceso",
  codigo_fijo: "Cambió su código fijo",
  reasignar_asesor: "Reasignó contactos",
  archivar_campana: "Archivó loop",
  desarchivar_campana: "Restauró loop",
  eliminar_campanas: "Eliminó loops",
  eliminar_carga: "Eliminó una carga",
  mover_carga: "Movió una carga",
  inicio_sesion: "Inició sesión",
  atender_escalamiento: "Atendió escalamiento",
  archivar_usuario: "Archivó usuario",
  desarchivar_usuario: "Restauró usuario",
  generar_llave: "Generó llave",
  escalar: "Escaló caso",
  roles_producto: "Cambió roles por producto",
  origen_fabric: "Cambió la consulta de Fabric de un loop",
  filtro_loop: "Cambió el filtro de un loop",
  recalcular_loops: "Actualizó los loops",
  cargar_base_producto: "Cargó la base de un producto",
  recibir_senales: "Recibió señales",
  reprocesar_senales: "Reprocesó señales",
  guardar_cuotas: "Cambió las cuotas de reparto",
  crear_loop_senal: "Creó un loop desde señales",
};

export const ENTIDADES: Record<string, string> = {
  crm_usuarios: "Usuario",
  crm_campanas: "Loop",
  crm_resultados: "Resultado",
  crm_motivos: "Motivo",
  crm_contactos: "Contacto",
  crm_campana_contactos: "Contacto en loop",
  crm_cupones: "Cupón",
  crm_refuerzos_whatsapp: "Refuerzo de WhatsApp",
  crm_productos: "Producto",
  crm_fuentes: "Fuente de señales",
  crm_reglas: "Regla de señales",
  crm_senales: "Señal",
  crm_canales: "Canal",
  crm_destinos: "Destino de escalamiento",
};

export const ESTADOS_SENAL: Record<EstadoSenal, { etiqueta: string; tono: Tono; ayuda: string }> = {
  nueva: { etiqueta: "Recibida", tono: "gris", ayuda: "Recibida, todavía sin procesar." },
  caso_creado: { etiqueta: "Caso creado", tono: "verde", ayuda: "Se creó un caso nuevo en la cola del loop." },
  caso_actualizado: { etiqueta: "Caso ya abierto", tono: "azul", ayuda: "La persona ya tenía un caso abierto; se actualizó con la señal." },
  caso_reabierto: { etiqueta: "Caso reabierto", tono: "verde", ayuda: "El caso anterior estaba cerrado y volvió a la cola." },
  caso_cerrado: { etiqueta: "Caso cerrado", tono: "verde", ayuda: "La señal avisó que ya se resolvió (por ejemplo, pagó) y el caso se cerró solo." },
  sin_regla: { etiqueta: "Sin regla", tono: "ambar", ayuda: "No hay una regla activa para esta señal. Cree la regla y pulse «Reprocesar»." },
  no_contactar: { etiqueta: "No contactar", tono: "rojo", ayuda: "La persona pidió que no la contacten. No se creó caso." },
  descartada: { etiqueta: "Descartada", tono: "gris", ayuda: "La persona ya tuvo un caso en el loop y la regla no lo reabre todavía." },
  invalida: { etiqueta: "Inválida", tono: "rojo", ayuda: "Faltaba el nombre o un teléfono válido." },
};

export const TIPOS_CANAL: Record<TipoCanal, string> = {
  voz_agente: "Agente de voz",
  whatsapp_agente: "Agente de WhatsApp",
  marcador: "Marcador automático",
  otro: "Otro",
};

export const TIPOS_DESTINO: Record<TipoDestino, string> = {
  campana: "Otro equipo (loop)",
  telefono: "Teléfono",
  whatsapp: "WhatsApp",
  ticket: "Ticket",
};

export const FAMILIAS_LOOP: Record<FamiliaLoop, { etiqueta: string; tono: Tono; ayuda: string }> = {
  preventivo: { etiqueta: "Preventivos", tono: "azul", ayuda: "Antes de que se caiga: se llama con anticipación (vence en 30 días, receta o seguro por vencer)." },
  reactivo: { etiqueta: "Reactivos", tono: "ambar", ayuda: "Ya se cayó: baja, cobro fallido o cancelación que se busca recuperar." },
  segmento: { etiqueta: "Por segmento", tono: "morado", ayuda: "Grupos que retienen peor que el promedio (lípidos, con seguro, clase A+…)." },
  operativo: { etiqueta: "Operativos", tono: "gris", ayuda: "Se corrigen sin llamar al paciente (despacho bimestral, error de alta)." },
};
