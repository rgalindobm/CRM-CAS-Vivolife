# Variables disponibles por producto

Inventario de las columnas que existen hoy en los modelos de Fabric de Blue Medical, consultado el 4 de diciembre de 2026 (solo nombres de tablas y columnas; ningún dato). Son las variables que se pueden exportar a Excel y cargar en **Base de clientes** para armar loops.

El CRM reconoce estos nombres al cargar (identificador, nombre, teléfono y etiquetas legibles). Una columna que no esté aquí se carga igual.

## Vivolife

### Modelo «raw data vivolife» · tabla de suscripciones (la más útil para loops)

Una fila por cliente con su estado de cobro. **Trae lo que faltaba para mora y tarjetas.**

| Para qué | Columnas |
|---|---|
| Identificar | `vivo_id`, `subscriptionsID`, `peopleID`, `clientID` |
| Contactar | `nombre`, `apellido`, `telefono`, `correo` |
| Plan y precio | `nombrePlanBase`, `nombrePlanComplemento`, `precioBase`, `precioComplemento`, `precioTotal`, `interval` (frecuencia), `tipoCliente`, `rol` |
| Estado | `estadoSuscripcion`, `estadoCliente`, `fechaSuscripcion`, `fechaInicioContrato`, `expiration_date` |
| **Mora** | **`diasMora`**, **`montoPendienteCobro`**, `ultimoIntentoCobroEfetivo`, `ultimoCobroVivo1` |
| **Tarjeta** | **`FVTarjetaActiva`** (vencimiento), `tarjetaActiva`, `FVTarjetaAdiconal`, `TarjetaAdiconal`, `MetodoPago` |
| Empresa y venta | `commercial_name`, `legal_name`, `empresa`, `canal`, `area`, `empleado`, `codigo`, `puesto` |
| Persona | `edad`, `sexo` |

Otras tablas del mismo modelo: ventas (`tipoVenta`, `plataforma`, `metodoPago`, `tiempoAfiliadoMes`), cancelaciones (`reason`, `cancellation_reason`, `canal_cancelacion`, `fecha_cancelacion`, `cant_recurrencias_pagadas`, `suma_recurrencias_pagadas`, `motivo_primer_rechazo`, `num_intentos_cobro_after_ultpago_recurrente`), preventa y transacciones (`payment_status`, `response_desc`, `fechaCobro`, `banco`, `marca`).

### Modelo «Vivolife 360»

| Tabla | Columnas útiles |
|---|---|
| Estado general de clientes | `vivo_id`, `subscription_id`, `nombre_cliente`, `first_phone`, `second_phone`, `email`, `estado_actual` (ACTIVO, REACTIVADO, MORA, CANCELADO, PREVENTA, INACTIVO), `tipo_cliente`, `tipo_registro`, `plan_name`, `valor_suscripcion`, `frecuencia_pago`, `fecha_creacion_suscripcion`, `fecha_expiracion`, `tiene_medio_pago`, `medio_pago_expirado`, `fecha_expiracion_medio_pago`, `recurrencias_consecutivas`, `total_recurrencias`, `categoria_cliente`, `empresa`, `sucursal`, `empleado`, `ciudad_ubicacion`, `estado_ubicacion`, `genero` |
| Cancelaciones | `fecha_cancelacion`, `razon_cancelacion`, `tipo_cancelacion` (mora u otras), `canal_cancelacion`, `plan_name`, `valor_suscripcion`, `frecuencia_pago`, `fecha_activacion`, `fecha_vencimiento` |
| Cohortes (por suscripción y mes) | `mes_n`, `pago_mes`, `monto_cobrado_mes`, `canal_pago_mes`, `intento_recurrente`, `intentos_recurrentes`, `estado_mes`, `tiene_adicionales`, `tiene_complementos` |
| Intentos de cobro (últimos 2 meses) | `fecha_cobro`, `estado_cobro`, `descripcion_respuesta`, `monto`, `banco_emisor`, `marca_tarjeta`, `fecha_vencimiento`, `procesadores_tokenizados` |
| Cobros manuales | `amount`, `status`, `tipo_cobro`, `cuotas_saldo_pendiente`, `asesor_cobro` |
| **Uso en clínicas** (boletas y facturación de afiliados) | `fecha_cita`, `clinica`, `diagnosticos`, `estado_servicio`, `fecha_fel`, `price_subtotal`, `tipificacion`, `producto_facturado` |

### Modelo «Ventas Vivolife»
Ventas con `canalVenta`, `tipoVenta`, `tipoSuscripcion`, `fechaPrimeraCita`, **`CantBoletas`** (cuántas veces ha usado clínicas), `FechaPrimerCompra`, `tiempoAfiliadoMes`, `comision`, y metas por asesor.

## Bluemeds

| Modelo | Columnas útiles |
|---|---|
| Estado Suscripciones Bluemeds | `Personal_ID`, `name`, `contact_phone`, `contact_phone_2`, `email`, `city`, `state`, `estado_suscripcion` (COMPLETO, INCOMPLETO, CANCELADO), `estatus_suscripcion`, `completed_at`, `created_at`, `canceled_at`, `descripcion_cancelacion`, `tiene_vivolife`; cancelaciones: `fecha_cancelacion`, `reason`, `categoria_motivo`, `tipo_cancelacion` (evitable, ajena, operativa), `productos_relacionados` |
| Reporte Bluemeds Ventas | `personal_id`, `fecha_suscripcion`, `fecha_entrega`, `fecha_ultimo_cobro`, `fecha_cobro`, `subtotal`, `tipo_venta`, `validacion_reactivacion`, `dias_entre_cobros`, `metodo_entrega`, `tiene_seguro`, `documento_seguro_cargado`, `doctor_referral_code` |
| Cohortes Bluemeds | `PERSON_ID`, `fecha_inicio_suscripcion`, `fecha_cobro`, `MesIndice` (mes de vida), `amount`, `sub_total`, `estado_cliente` |
| Órdenes por estado | `orderId`, `vivo_id`, `estado`, `fechaCreacionEstado`, `cantidad`, `precioFinal`, `Pdescuento` |

No encontré en estos modelos la clasificación de medicamento crónico ni la aseguradora por paciente; el modelo «Reporte Suscripciones» no se pudo leer con esta consulta.

## Clínicas (Blue Medical)

| Modelo | Columnas útiles |
|---|---|
| **Facturación** (tabla de ingresos, dentro de «raw data vivolife») | `nombrePaciente`, `no_afiliacion`, `Email`, `FechaFactura`, `TotalFacturado`, `subtotal`, `especialidad`, `clinica`, `tipo_visita`, `tipoConsumo`, `Tipologia`, `tipoSeguro`, `cobertura_aseguradora`, `medico`, `estado` |
| SCGT · Recetado | `paciente`, `No_Afiliacion`, `fecha_receta`, `especialidad`, `subespecialidad`, `Doctor`, `clinica`, `canal`, `product_name`, `tipo_producto`, `diagnosticos`, `dosis_dias`, `dosis_meses`, **`Comprado`**, `precio_venta`, `estado_examen` |
| SCGT · Conversión | por boleta: `conversion_status`, `rx_typification`, `rx_specialty_id`, `inv_total`, `inv_payer_types`; productos: `therapeutic_group_name`, `active_ingredient`, `needs_prescription` |
| SCGT · Efectividad | agendas por médico: `espacios_disponibles`, `espacios_agendados`, `citas_efectivas` (no es por paciente) |

## Antigüedad del cliente

Se puede filtrar de dos formas, y ambas funcionan hoy:

- **Por fecha de alta**, con las condiciones de fecha del filtro («fue hace más de 180 días», «fue en los últimos 90 días»). Columnas: Vivolife `fecha_creacion_suscripcion`, `fechaSuscripcion` o `fechaInicioContrato`; Bluemeds `fecha_suscripcion`, `completed_at` o `fecha_inicio_suscripcion`. Se calcula al día en que se actualiza el loop, así que no envejece entre cargas.
- **Por una columna ya calculada**, como número: Vivolife `tiempoAfiliadoMes`, `tiempoAfiliadoDias` o `total_recurrencias` (cobros exitosos); Bluemeds `MesIndice` (mes de vida). Queda fija hasta la siguiente carga.

Para un rango (por ejemplo, entre 6 y 12 meses) se usan dos condiciones sobre la misma fecha: «fue hace más de 180 días» y «fue en los últimos 365 días».

En clínicas no hay una columna de antigüedad del paciente; se puede derivar de la fecha de su primera factura si el reporte la trae.

## Loops que cruzan productos

Ejemplo: **«facturó en clínicas en los últimos 3 meses y tiene Vivolife activo»**.

Hoy el CRM filtra dentro de la base de un producto. Para un cruce así hay dos caminos:

1. **Que el Excel de Vivolife traiga la columna ya calculada** (por ejemplo `ultima_factura` o `facturado_3_meses`). El modelo «Vivolife 360» ya une a cada afiliado con sus boletas de clínica, y «Ventas Vivolife» trae `CantBoletas`, así que el reporte se puede armar en Power BI. Con esa columna, el loop es un filtro normal: «Estado es ACTIVO» y «Última factura fue en los últimos 90 días». **Funciona hoy.**
2. **Que el CRM cruce dos bases** (la de clínicas y la de Vivolife) por el número de afiliación. No está construido; tiene sentido cuando haya varios loops de este tipo.

## Qué falta por columna

| Loop | Columna necesaria | ¿Existe? |
|---|---|---|
| Mora 30 / 60 / 90 | `diasMora` | Sí, en «raw data vivolife» |
| Tarjeta por vencer en 30 días | `FVTarjetaActiva` | Sí, en «raw data vivolife» (validar el formato de la fecha) |
| Renovación de anuales | `interval` + `expiration_date` | Sí |
| Recuperación de anuales | estado cancelado + `interval` + `fecha_cancelacion` | Sí |
| Vivolife activo que usó clínicas | `CantBoletas` o fecha de última factura | Sí, hay que agregarla al reporte |
| Bluemeds: baja con crónico | clasificación de crónico por paciente | No la encontré |
| Bluemeds: receta o seguro por vencer | fecha de vencimiento de receta o autorización | No la encontré |
