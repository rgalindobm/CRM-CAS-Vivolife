// Tipos compartidos. Reflejan las tablas crm_* y las funciones de Supabase
// (ver supabase/migrations). Las fechas llegan como texto ISO.

export type Rol = "asesor" | "supervisor" | "admin";

export interface Perfil {
  id: string;
  email: string;
  nombre: string;
  rol: Rol;
}

export interface Usuario extends Perfil {
  activo: boolean;
  /** Usuario de un canal agéntico (agente de voz, WhatsApp…): no inicia sesión. */
  es_sistema?: boolean;
  auth_user_id: string | null;
  creado_en: string;
}

export type TipoCampana = "renovacion" | "mora" | "metodo_pago" | "retencion" | "venta" | "otra";
export type EstadoCampana = "borrador" | "activa" | "pausada" | "cerrada";

export interface CampoExtra {
  clave: string;
  etiqueta: string;
  tipo: "texto" | "numero" | "fecha";
}

export interface Campana {
  id: string;
  producto_id: string;
  nombre: string;
  tipo: TipoCampana;
  descripcion: string | null;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  meta_diaria: number | null;
  meta_total: number | null;
  max_intentos: number;
  dias_entre_intentos: number;
  guion: string | null;
  estado: EstadoCampana;
  comparte_base: string | null;
  campos_extra: CampoExtra[];
  usa_cupones: boolean;
  usa_refuerzo_whatsapp: boolean;
  /** Nota de prioridad del loop: 1 se atiende primero. */
  prioridad: number;
  color: ColorLoop | null;
  creado_en: string;
}

export type Categoria =
  | "sin_contacto"
  | "contactado"
  | "seguimiento"
  | "compromiso"
  | "exito"
  | "actualizo_pago"
  | "no_interesado"
  | "cancelado"
  | "no_contactar";

export interface Resultado {
  id: string;
  nombre: string;
  categoria: Categoria;
  requiere_motivo: boolean;
  /** Si es true, el servidor exige fecha y hora del próximo contacto (salvo categorías finales). */
  requiere_fecha: boolean;
  activo: boolean;
  orden: number;
}

export interface Motivo {
  id: string;
  nombre: string;
  activo: boolean;
  orden: number;
  /** Al registrar este motivo el caso se escala solo. */
  escala_siempre?: boolean;
  escala_destino_id?: string | null;
}

export type EstadoTarjeta = "con_tarjeta" | "vencida" | "sin_tarjeta";

export interface Contacto {
  id: string;
  id_suscripcion: string | null;
  nombre: string;
  telefono: string | null;
  telefono2: string | null;
  correo: string | null;
  plan: string | null;
  vencimiento: string | null;
  estado_tarjeta: EstadoTarjeta | null;
  monto_pendiente: number | null;
  fuente: string | null;
  no_contactar: boolean;
  no_contactar_en: string | null;
}

export type EstadoCaso =
  | "nuevo"
  | "en_gestion"
  | "seguimiento"
  | "compromiso"
  | "recuperado"
  | "metodo_actualizado"
  | "no_interesado"
  | "cancelado"
  | "agotado"
  | "resuelto"
  | "no_contactar";

/** Fila de la vista crm_v_casos: un contacto dentro de un loop. */
export interface Caso {
  id: string;
  campana_id: string;
  campana: string;
  campana_tipo: TipoCampana;
  campana_estado: EstadoCampana;
  max_intentos: number;
  contacto_id: string;
  id_suscripcion: string | null;
  nombre: string;
  telefono: string | null;
  telefono2: string | null;
  correo: string | null;
  plan: string | null;
  vencimiento: string | null;
  estado_tarjeta: EstadoTarjeta | null;
  no_contactar: boolean;
  asesor_id: string | null;
  asesor: string | null;
  estado: EstadoCaso;
  intentos: number;
  contactado: boolean;
  ultima_gestion_en: string | null;
  ultimo_resultado_id: string | null;
  ultimo_resultado: string | null;
  proximo_contacto_en: string | null;
  compromiso_monto: number | null;
  compromiso_fecha: string | null;
  monto_pendiente: number | null;
  monto_recuperado: number;
  datos_extra: Record<string, string | number | boolean>;
  tomado_por: string | null;
  producto_id: string;
  producto: string;
  /** De dónde salió el caso: una base cargada o una señal recibida de una fuente. */
  origen: OrigenCaso;
  senal_tipo: string | null;
  segmento: string | null;
  prioridad: number;
  ultima_senal_en: string | null;
  escalado_en: string | null;
  escalado_motivo: string | null;
  /** El caso lo tiene un canal agéntico, no una persona. */
  asesor_es_canal: boolean;
  /** Loop (regla de señal) del que salió el caso. */
  regla_id: string | null;
  /** Lugar dentro del loop: menor se atiende antes. */
  orden_loop: number | null;
  /** Todos los loops en que está la persona, del más al menos prioritario. */
  loops: LoopCaso[] | null;
  /** Un canal ya habló con la persona y la calificó como exitosa. */
  calificado_en: string | null;
  calificado_resumen: string | null;
  /** Nombre del canal que la calificó. */
  calificado_por: string | null;
  tomado_hasta: string | null;
  creado_en: string;
}

export interface Gestion {
  id: string;
  campana_contacto_id: string;
  campana_id: string;
  contacto_id: string;
  asesor_id: string;
  fecha_hora: string;
  resultado_id: string;
  categoria: Categoria;
  motivo_id: string | null;
  comentario: string;
  proxima_accion: string | null;
  proxima_fecha: string | null;
  compromiso_monto: number | null;
  compromiso_fecha: string | null;
  monto_recuperado: number | null;
  intento_numero: number;
}

/** Lo que se envía al insertar en crm_gestiones. El servidor completa el resto. */
export interface NuevaGestion {
  campana_contacto_id: string;
  resultado_id: string;
  motivo_id?: string | null;
  comentario: string;
  proxima_accion?: string | null;
  proxima_fecha?: string | null;
  compromiso_monto?: number | null;
  compromiso_fecha?: string | null;
  monto_recuperado?: number | null;
}

export type EstadoCupon = "disponible" | "asignado" | "canjeado";

export interface Cupon {
  id: string;
  campana_id: string;
  codigo: string;
  numero: number;
  estado: EstadoCupon;
  contacto_id: string | null;
  campana_contacto_id: string | null;
  asignado_por: string | null;
  asignado_en: string | null;
  canjeado_en: string | null;
  canje_sede: string | null;
  canje_referencia: string | null;
}

export interface Refuerzo {
  id: string;
  campana_id: string;
  contacto_id: string;
  fecha_envio: string;
  origen: "manual" | "excel";
  nota: string | null;
  creado_en: string;
}

export interface Carga {
  id: string;
  campana_id: string;
  archivo: string | null;
  usuario_id: string | null;
  base_completa: boolean;
  estado: "en_proceso" | "completada" | "cancelada";
  total_filas: number;
  nuevos: number;
  actualizados: number;
  reactivados: number;
  duplicados: number;
  invalidos: number;
  resueltos: number;
  /** Contactos que están en un loop que quien cargó no administra (migración 15). */
  bloqueados?: number;
  iniciado_en: string;
  finalizado_en: string | null;
  /** Corrección de cargas (migración 37). */
  eliminada_en?: string | null;
  eliminada_por?: string | null;
  movida_desde?: string | null;
  movida_en?: string | null;
  movida_por?: string | null;
}

export interface ResumenCarga {
  filas: number;
  nuevos: number;
  actualizados: number;
  reactivados: number;
  duplicados: number;
  invalidos: number;
  resueltos?: number;
  /** Contactos que están en un loop que quien carga no administra: no se cargaron. */
  bloqueados?: number;
}

/** Respuesta de crm_carga_lote. */
export interface ResultadoLoteCarga {
  nuevos: number;
  actualizados: number;
  reactivados: number;
  duplicados: number;
  invalidos: number;
  bloqueados?: number;
  /** ID de suscripción (o teléfono) de los bloqueados de este lote; máximo 200. */
  bloqueados_ids?: string[];
}

/** Respuesta de crm_carga_previa: casos pendientes y cuántos se resolverían con una base completa. */
export interface PreviaCarga {
  pendientes: number;
  se_resolverian: number;
}

export interface Auditoria {
  id: number;
  fecha: string;
  usuario_id: string | null;
  usuario_email: string | null;
  accion: string;
  entidad: string;
  entidad_id: string | null;
  detalle: Record<string, unknown> | null;
  /** Huella digital (migración 35): desde dónde se hizo y sello encadenado. */
  ip?: string | null;
  dispositivo?: string | null;
  sesion_id?: string | null;
  hash?: string | null;
}

/** Fila que se manda a crm_carga_lote. */
export interface FilaBase {
  id_suscripcion?: string | null;
  nombre?: string | null;
  telefono?: string | null;
  telefono2?: string | null;
  correo?: string | null;
  plan?: string | null;
  vencimiento?: string | null; // AAAA-MM-DD
  estado_tarjeta?: EstadoTarjeta | null;
  monto_pendiente?: string | null; // número como texto, ej. "150.00"
  asesor_email?: string | null;
  extra?: Record<string, string | number>;
}

// ---------------------------------------------------------------- crm_dashboard
export interface DashboardFoto {
  base: number;
  sin_asignar: number;
  gestionados: number;
  contactados: number;
  sin_contacto: number;
  intentos_promedio: number;
  nuevos: number;
  en_gestion: number;
  seguimiento: number;
  compromiso: number;
  compromisos_vencidos: number;
  pendientes: number;
  agotados: number;
  recuperados: number;
  metodo_actualizado: number;
  resueltos: number;
  resueltos_con_gestion: number;
  no_interesados: number;
  cancelados: number;
  no_contactar: number;
  con_compromiso: number;
  compromisos_cumplidos: number;
  monto_base: number;
  monto_pendiente: number;
  monto_comprometido: number;
  monto_recuperado: number;
}

export interface DashboardPeriodo {
  gestiones: number;
  casos_gestionados: number;
  casos_contactados: number;
  gestiones_sin_contacto: number;
  /** Casos distintos con al menos una gestión «Compromiso» en el rango. */
  compromisos_generados: number;
  /** Número de gestiones «Compromiso» (puede ser mayor que los casos). */
  gestiones_compromiso?: number;
  monto_comprometido: number;
  /** Casos distintos con al menos una gestión «Pagó o renovó» en el rango. */
  recuperaciones: number;
  /** Número de gestiones «Pagó o renovó» (puede ser mayor que los casos). */
  gestiones_exito?: number;
  metodos_actualizados: number;
  monto_recuperado: number;
  no_interesados: number;
  cancelados: number;
  no_contactar: number;
  compromisos_cumplidos: number;
  resueltos_base: { total: number; con_gestion: number; monto_con_gestion: number };
}

export interface DashboardGrupoRefuerzo {
  casos: number;
  contactados: number;
  recuperados: number;
  monto_recuperado: number;
}

export interface Dashboard {
  campana: {
    id: string;
    nombre: string;
    tipo: TipoCampana;
    estado: EstadoCampana;
    fecha_inicio: string | null;
    fecha_fin: string | null;
    usa_cupones: boolean;
    usa_refuerzo_whatsapp: boolean;
  };
  filtros: { asesor_id: string | null; desde: string | null; hasta: string | null };
  /** Estado actual de la base (no depende de las fechas). */
  foto: DashboardFoto;
  /** Actividad dentro del rango de fechas. */
  periodo: DashboardPeriodo;
  embudo: { etapa: string; cantidad: number }[];
  meta: {
    meta_diaria: number | null;
    gestiones_hoy: number;
    meta_total: number | null;
    recuperados: number;
    dias_transcurridos: number | null;
    dias_totales: number | null;
    /** Proyección lineal: es una ESTIMACIÓN. */
    proyeccion_estimada: number | null;
  };
  por_dia: {
    fecha: string;
    gestiones: number;
    contactados: number;
    compromisos: number;
    recuperados: number;
    monto_recuperado: number;
  }[];
  por_asesor: {
    asesor_id: string;
    asesor: string;
    gestiones: number;
    casos: number;
    contactados: number;
    compromisos: number;
    recuperados: number;
    monto_recuperado: number;
  }[];
  por_resultado: { resultado: string; categoria: Categoria; cantidad: number }[];
  por_motivo: { motivo: string; cantidad: number }[];
  cupones: { total: number; disponibles: number; asignados: number; canjeados: number; usados: number } | null;
  mora: {
    monto_en_mora: number;
    monto_recuperado: number;
    con_refuerzo: DashboardGrupoRefuerzo;
    sin_refuerzo: DashboardGrupoRefuerzo;
  } | null;
  tarjetas: {
    vencida: { base: number; actualizadas: number };
    sin_tarjeta: { base: number; registraron: number };
    otros: { base: number; actualizadas: number };
    tarjetas_actualizadas: number;
    cobros_recuperados: number;
  } | null;
  generado_en: string;
}

export type TipoExportacion = "gestiones" | "casos" | "cupones" | "reporte_diario";

export interface Exportacion {
  tipo: TipoExportacion;
  campana: string | null;
  desde: string | null;
  hasta: string | null;
  filas: Record<string, unknown>[];
  resumen: Dashboard | null;
}

// ---------------------------------------------------------------- productos, fuentes, reglas y señales

/** preventivo: antes de que se caiga. reactivo: ya se cayó. segmento: grupo que retiene peor. operativo: se corrige sin llamar. */
export type FamiliaLoop = "preventivo" | "reactivo" | "segmento" | "operativo";

export type OrigenCaso = "carga" | "senal" | "escalamiento";

export interface Producto {
  id: string;
  clave: string;
  nombre: string;
  activo: boolean;
}

/** Sistema que envía señales al CRM (por ejemplo un notebook de Fabric). */
export interface Fuente {
  id: string;
  producto_id: string;
  nombre: string;
  tipo: "fabric" | "api" | "otro";
  activa: boolean;
  /** Últimos 4 caracteres de la llave vigente (la llave completa no se guarda). */
  llave_pista: string | null;
  llave_generada_en: string | null;
  ultimo_uso_en: string | null;
  creado_en: string;
}

export type AsignacionRegla = "cola" | "reparto" | "canal";
/** abrir: crea el caso. cerrar: la señal avisa que ya se resolvió (ej. «ya pagó») y cierra el caso abierto. */
export type OrdenLoop = "monto" | "mayor" | "menor" | "valores";
export type ColorLoop = "azul" | "celeste" | "verde" | "ambar" | "violeta" | "gris";

/** Loop en el que está la persona de un caso. El primero de la lista es el principal. */
export interface LoopCaso {
  id: string;
  nombre: string;
  color: ColorLoop | null;
  prioridad: number;
  familia: FamiliaLoop | null;
}

/** Lo que el usuario tiene pendiente (y lo que puede tomar) de un loop. */
export interface LoopBandeja {
  /** El loop es el loop. */
  campana_id: string;
  nombre: string;
  color: ColorLoop | null;
  prioridad: number;
  descripcion: string | null;
  mios: number;
  disponibles: number;
  valor: number;
}

export type AccionRegla = "abrir" | "cerrar";

/** «Señal X del producto → caso en el loop Z». */
export interface Regla {
  id: string;
  producto_id: string;
  nombre: string;
  senal_tipo: string;
  segmento: string | null;
  campana_id: string;
  prioridad: number;
  asignacion: AsignacionRegla;
  accion: AccionRegla;
  canal_id: string | null;
  familia: FamiliaLoop;
  descripcion: string | null;
  /** Con un canal: lo que el canal califica como exitoso pasa a la bandeja humana. */
  traspaso_a_humano: boolean;
  /** Lo que el canal agota sin contacto pasa a personas. */
  agotados_a_humano: boolean;
  /** De dónde salen las personas: modelo de Fabric y consulta que corre el CRM. */
  fabric_workspace: string | null;
  fabric_modelo: string | null;
  fabric_consulta: string | null;
  /** Loop por filtro: condiciones sobre los campos de la base del producto. */
  filtro: CondicionFiltro[] | null;
  /** Campo de la base que dice cuánto factura la persona. */
  campo_monto: string | null;
  /** Orden dentro del loop: por monto, por un campo numérico o por el orden de los valores de un campo. */
  orden_modo: OrdenLoop;
  orden_campo: string | null;
  orden_valores: string[] | null;
  color: ColorLoop | null;
  recalculado_en: string | null;
  recalculo_resumen: { personas?: number; salieron?: number; resumen?: Record<string, number>; error?: string } | null;
  busqueda_en: string | null;
  busqueda_resumen: { filas?: number; validas?: number; resumen?: Record<string, number>; error?: string } | null;
  dias_reapertura: number | null;
  activa: boolean;
  creado_en: string;
}

export type EstadoSenal =
  | "nueva"
  | "caso_creado"
  | "caso_actualizado"
  | "caso_reabierto"
  | "caso_cerrado"
  | "sin_regla"
  | "no_contactar"
  | "descartada"
  | "invalida";

export interface Senal {
  id: string;
  fuente_id: string;
  producto_id: string;
  tipo: string;
  nombre: string | null;
  telefono: string | null;
  segmento: string | null;
  datos: Record<string, string | number | boolean>;
  ocurrida_en: string | null;
  recibida_en: string;
  estado: EstadoSenal;
  detalle: string | null;
  regla_id: string | null;
  campana_id: string | null;
  caso_id: string | null;
}

/** Fila de `crm_senales_resumen()`. */
export interface ResumenSenal {
  producto_id: string;
  tipo: string;
  estado: EstadoSenal;
  total: number;
  ultima: string;
}

// ---------------------------------------------------------------- canales agénticos y escalamiento

export type TipoCanal = "voz_agente" | "whatsapp_agente" | "marcador" | "otro";

/** Un agente (voz, WhatsApp) o marcador que atiende casos como si fuera un ejecutivo. */
export interface Canal {
  id: string;
  nombre: string;
  tipo: TipoCanal;
  usuario_id: string;
  activo: boolean;
  hora_inicio: string;
  hora_fin: string;
  domingos: boolean;
  minutos_bloqueo: number;
  llave_pista: string | null;
  llave_generada_en: string | null;
  ultimo_uso_en: string | null;
}

export type TipoDestino = "campana" | "telefono" | "whatsapp" | "ticket";

/** A quién se escala un caso: otro equipo (loop), un teléfono, un WhatsApp o un ticket. */
export interface Destino {
  id: string;
  nombre: string;
  tipo: TipoDestino;
  campana_id: string | null;
  valor: string | null;
  activo: boolean;
}

export interface Escalamiento {
  id: string;
  caso_id: string;
  campana_id: string;
  contacto_id: string;
  destino_id: string | null;
  caso_destino_id: string | null;
  campana_destino_id: string | null;
  motivo: string;
  resumen: string | null;
  de_usuario_id: string | null;
  de_canal_id: string | null;
  estado: "pendiente" | "atendido";
  atendido_por: string | null;
  atendido_en: string | null;
  nota_atencion: string | null;
  creado_en: string;
}

// ---------------------------------------------------------------- roles por producto y tablero de loops

export interface RolProducto {
  producto_id: string;
  usuario_id: string;
  rol: "asesor" | "supervisor";
}

/** Fila de `crm_tablero_loops()`: un loop con su avance. */
export interface LoopTablero {
  regla_id: string;
  nombre: string;
  familia: FamiliaLoop;
  descripcion: string | null;
  senal_tipo: string;
  segmento: string | null;
  activa: boolean;
  producto_id: string;
  producto: string;
  campana_id: string;
  campana: string;
  canal: string | null;
  personas: number;
  valor_mensual: number;
  sin_gestionar: number;
  gestionados: number;
  contactados: number;
  en_seguimiento: number;
  denegados: number;
  recuperados: number;
  agotados: number;
  escalados: number;
  monto_recuperado: number;
  ultima_senal: string | null;
  prioridad: number;
  asignacion: AsignacionRegla;
  traspaso_a_humano: boolean;
  /** Casos abiertos que hoy tiene el canal. */
  con_canal: number;
  /** Casos que el canal calificó y pasó a personas. */
  calificados: number;
  color: ColorLoop | null;
  orden_modo: OrdenLoop;
  orden_campo: string | null;
  orden_valores: string[] | null;
  /** Personas que cumplen este loop pero se trabajan bajo otro de mayor prioridad. */
  en_otro_loop: number;
}

// ---------------------------------------------------------------- base flexible por producto

export type TipoCampo = "texto" | "numero" | "fecha" | "booleano";

/** Columna detectada en la base de un producto. */
export interface CampoBaseProducto {
  producto_id: string;
  clave: string;
  etiqueta: string;
  tipo: TipoCampo;
  /** Valores distintos (si son pocos), para elegirlos en el filtro. */
  valores: string[];
  con_valor: number;
  ultima_carga_id: string | null;
  visto_en: string;
}

export interface CargaBaseProducto {
  id: string;
  producto_id: string;
  archivo: string | null;
  completa: boolean;
  estado: "en_proceso" | "completada" | "cancelada";
  filas: number;
  nuevos: number;
  actualizados: number;
  invalidos: number;
  ausentes: number;
  iniciado_en: string;
  finalizado_en: string | null;
}

export type OperadorFiltro =
  | "igual" | "distinto" | "en" | "contiene" | "vacio" | "no_vacio" | "verdadero" | "falso"
  | "mayor" | "menor" | "mayor_igual" | "menor_igual"
  | "proximos_dias" | "ultimos_dias" | "hace_mas_de_dias" | "antes_de" | "despues_de";

export interface CondicionFiltro {
  campo: string;
  op: OperadorFiltro;
  valor?: string | string[];
}
