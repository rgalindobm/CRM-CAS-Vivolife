// Campos que ya existen en los modelos de Fabric de Blue Medical (Vivolife 360, Estado Suscripciones
// Bluemeds, Recetado y Efectividad de clínicas). Sirven de contexto: al subir una base, el CRM reconoce
// estas columnas por su nombre, les pone una etiqueta legible y sabe cuál identifica a la persona.
// Una columna que no esté aquí se carga igual: el CRM detecta su tipo por los valores.

export type PapelColumna = "id_externo" | "nombre" | "telefono" | "telefono2" | "correo";

/** Nombres de columna (normalizados) que cumplen cada papel, en orden de preferencia. */
export const PAPELES: Record<PapelColumna, string[]> = {
  id_externo: [
    "vivo_id", "personal_id", "person_id", "id_externo", "id_cliente", "subscription_id", "subscriptionsid", "suscripcion_id",
    "id_suscripcion", "contratoid", "no_afiliacion", "poliza", "codigo_cliente", "id",
  ],
  nombre: ["nombre_cliente", "nombre", "name", "nombrepaciente", "nombres_cliente", "paciente", "cliente", "nombre_completo", "customer_name"],
  telefono: ["first_phone", "telefono", "contact_phone", "celular", "numero_contacto_cuenta", "telefono_1", "telefono1", "movil"],
  telefono2: ["second_phone", "telefono2", "telefono_2", "contact_phone_2", "numero_contacto_cuenta_2"],
  correo: ["email", "correo", "correo_electronico"],
};

/** Columnas que nunca se cargan: documentos de identidad y datos de tarjeta. */
export const SENSIBLES = /(dpi|cui|identificacion|id_document|pasaporte|^nit$|numero_?tarjeta|card|cvv|cvc|^bin$|fecha_?nacimiento|auth_?number|token)/;

/** Etiquetas legibles de los campos conocidos. */
export const ETIQUETAS: Record<string, string> = {
  // Promoción del cliente: se muestra destacada en la ficha y en la bandeja (src/lib/promocion.ts).
  promocion: "Promoción", promo: "Promoción", codigo_promocion: "Código de promoción", cupon: "Cupón",
  vigencia_promocion: "Vigencia de la promoción",
  // Vivolife 360 · estado_general_clientes
  estado_actual: "Estado", tipo_cliente: "Titular o adicional", fecha_creacion_suscripcion: "Fecha de alta",
  plan_name: "Plan", valor_suscripcion: "Valor de la suscripción", frecuencia_pago: "Frecuencia de pago",
  recurrencias_consecutivas: "Cobros seguidos sin fallo", total_recurrencias: "Cobros exitosos", empresa: "Empresa",
  categoria_cliente: "Individual o empresarial", tipo_registro: "Plan o complemento", fecha_expiracion: "Fecha de vencimiento",
  tiene_medio_pago: "Tiene medio de pago", medio_pago_expirado: "Medio de pago vencido",
  fecha_expiracion_medio_pago: "Vencimiento del medio de pago", sucursal: "Sucursal", empleado: "Vendedor",
  ciudad_ubicacion: "Ciudad", estado_ubicacion: "Departamento", genero: "Género",
  // Vivolife 360 · cancelaciones y cobros
  fecha_cancelacion: "Fecha de cancelación", razon_cancelacion: "Razón de cancelación", canal_cancelacion: "Canal de cancelación",
  tipo_cancelacion: "Tipo de cancelación", dias_mora: "Días en mora", cuotas_saldo_pendiente: "Cuotas pendientes",
  estado_cobro: "Estado del último cobro", descripcion_respuesta: "Respuesta del cobro", fecha_cobro: "Fecha del último cobro",
  // Bluemeds · estado de suscripciones
  estado_suscripcion: "Estado de la suscripción", estatus_suscripcion: "Suscripción completa o incompleta",
  descripcion_cancelacion: "Motivo de cancelación", categoria_motivo: "Categoría del motivo", canceled_at: "Fecha de cancelación",
  completed_at: "Fecha en que quedó completa", tiene_vivolife: "Tiene Vivolife", tiene_seguro: "Tiene seguro",
  metodo_entrega: "Método de entrega", fecha_ultimo_cobro: "Último cobro", fecha_entrega: "Próxima entrega",
  subtotal: "Monto mensual", productos_relacionados: "Medicamentos", city: "Ciudad", state: "Departamento",
  // Vivolife · «raw data vivolife» (tabla de suscripciones): los nombres vienen pegados, sin guion bajo
  diasmora: "Días en mora", montopendientecobro: "Monto pendiente de cobro", fvtarjetaactiva: "Vencimiento de la tarjeta activa",
  tarjetaactiva: "Tarjeta activa", metodopago: "Método de pago", expiration_date: "Vencimiento de la suscripción",
  preciototal: "Precio total", preciobase: "Precio del plan", nombreplanbase: "Plan", nombreplancomplemento: "Complemento",
  estadosuscripcion: "Estado de la suscripción", estadocliente: "Estado del cliente", tipocliente: "Tipo de cliente",
  interval: "Frecuencia de pago", fechasuscripcion: "Fecha de suscripción", fechainiciocontrato: "Inicio del contrato",
  ultimointentocobroefetivo: "Último cobro efectivo", nombreplan: "Plan", precio: "Precio", monto: "Monto",
  cant_recurrencias_pagadas: "Cobros pagados", suma_recurrencias_pagadas: "Total pagado", motivo_primer_rechazo: "Motivo del primer rechazo",
  tiempoafiliadomes: "Meses afiliado", tiempoafiliadodias: "Días afiliado",
  cancellation_reason: "Razón de cancelación", fechacancelacion: "Fecha de cancelación", edad: "Edad", sexo: "Sexo",
  // Bluemeds · ventas, cohortes y órdenes
  tipo_venta: "Venta nueva o reactivación", dias_entre_cobros: "Días entre cobros", estado_cliente: "Estado del cliente",
  fecha_inicio_suscripcion: "Inicio de la suscripción", fecha_suscripcion: "Fecha de suscripción", estado: "Estado",
  documento_seguro_cargado: "Documento del seguro cargado", preciofinal: "Precio final", fechacreacionestado: "Fecha del estado",
  // Clínicas · facturación (ingresos)
  fechafactura: "Fecha de la factura", totalfacturado: "Total facturado", tiposeguro: "Tipo de seguro", tipo_visita: "Tipo de visita",
  tipologia: "Tipología", medico: "Médico", ultima_factura: "Última factura en clínica", facturado_3_meses: "Facturado en los últimos 3 meses",
  // Clínicas · recetado y efectividad
  especialidad: "Especialidad", subespecialidad: "Subespecialidad", clinica: "Clínica", doctor: "Médico",
  fecha_receta: "Fecha de la receta", producto: "Producto recetado", tipo_producto: "Tipo de producto",
  comprado: "Compró lo recetado", precio_venta: "Precio de venta", diagnosticos: "Diagnósticos", canal: "Canal",
  fecha_inicio_cita: "Fecha de la cita", estado_examen: "Estado del examen",
};

/** «Fecha Expiración (medio)» → «fecha_expiracion_medio». Así se guarda la columna. */
export function claveColumna(encabezado: string): string {
  return encabezado
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
}

export function etiquetaCampo(clave: string, encabezado?: string): string {
  return ETIQUETAS[clave] ?? (encabezado?.trim() || clave.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()));
}
