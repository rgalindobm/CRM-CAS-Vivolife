# Plan: loops de Vivolife y canal de voz (Markalo)

Fecha: 4 de diciembre de 2026.

## Loops de Vivolife propuestos

Cifras de titulares con plan principal en el modelo «Vivolife 360» de Fabric, consultadas el 4 dic 2026 (solo conteos). El orden es la prioridad sugerida: 1 se atiende primero.

| Prioridad | Loop | Familia | Señal en Fabric | Personas hoy | Valor | Ruta sugerida | Dato en Fabric |
|---|---|---|---|---|---|---|---|
| 10 | Mora 30 días | Reactivo | `estado_actual = MORA`, 1 cuota atrasada | parte de 1,671 en mora | Q212,311 al mes (mensuales) | Canal primero, personas después | **Falta** la antigüedad de la mora |
| 20 | Mora 60 días | Reactivo | MORA, 2 cuotas | ídem | ídem | Canal primero, personas después | **Falta** |
| 30 | Mora 90 días | Reactivo | MORA, 3 o más cuotas | ídem | ídem | Solo personas (última oportunidad antes de cancelar) | **Falta** |
| 40 | Tarjeta vencida o por vencer en 30 días | Preventivo | Activo con `medio_pago_expirado` o que expira en 30 días | 818 ya expirados; 2,307 sin medio de pago | — | Canal primero, personas después | Expirados: listo. «Por vencer en 30 días»: validar el formato de `fecha_expiracion_medio_pago` |
| 50 | Renovación de anuales | Preventivo | Activo, `frecuencia_pago = ANUAL`, vence en 30 a 60 días | parte de 3,670 anuales activos | Q5.87 millones al año (todos los anuales) | Solo personas, o canal para agendar | Validar que `fecha_expiracion` sea el fin del año pagado |
| 60 | Recuperación de anuales | Reactivo | Cancelado, anual | 3,967 | Q4.73 millones al año | Canal primero, personas después | Listo; conviene acotar por fecha de cancelación |

Mora total hoy: 1,336 suscripciones mensuales y 335 anuales. Los tres loops de mora necesitan un dato que el modelo no trae a la vista: **cuántos días o cuotas lleva la mora**. Hay que agregarlo al modelo (días desde el primer cobro fallido, o cuotas pendientes) o calcularlo en el notebook con `Intentos_cobros_vivolife`.

Loop de cierre común a todos: señal `cobro_exitoso` (o `renovo`) con la regla en «Cierra el caso», para que quien paga salga solo de la fila y el tablero mida lo recuperado.

## Rutas de atención (ya en el producto)

Cada loop elige su ruta en Señales → Reglas → «Ruta de atención»:

| Ruta | Configuración | Qué hace |
|---|---|---|
| Solo personas | Cola del equipo o reparto | Como hoy. |
| Solo canal | Un canal, sin marcar traspasos | El canal atiende todo. A personas solo llega lo que el canal escala. |
| Canal primero, personas después | Un canal + «los exitosos pasan a personas» | El canal contacta. Lo exitoso entra de primero a la bandeja humana con el resumen de la conversación. Opcional: lo que el canal agota también pasa a personas. |

Un canal puede ser Markalo (voz), un agente de WhatsApp u otro. Los administradores asignan cada loop a su canal y definen la prioridad; el tablero de Loops muestra cuántos casos tiene el canal y cuántos calificó.

## Qué está hecho y qué falta para conectar Markalo

| # | Pieza | Estado |
|---|---|---|
| 1 | Loops con familia, prioridad y ruta | Hecho (`crm_19`, `crm_21`) |
| 2 | API del CRM para un proveedor por campañas: `lote`, `resultado`, `soltar` | Hecho (`crm-agentes`) |
| 3 | Traspaso de exitosos a la bandeja humana, con resumen | Hecho |
| 4 | Horario, tope de intentos y «No contactar» forzados por el CRM | Hecho |
| 5 | Documento de requerimientos para Markalo | Hecho (documento aparte) |
| 6 | Notebook de Fabric con las consultas de Vivolife | Pendiente: depende del dato de antigüedad de mora |
| 7 | **Conector CRM ↔ Markalo**: una función que cada cierto tiempo pide el `lote` y lo carga a la audiencia de Markalo, y recibe el webhook de Markalo y lo convierte en `resultado` | Pendiente: necesita la documentación de la API de Markalo |
| 8 | Guardar en cada loop el identificador de su campaña en Markalo | Pendiente: va con el conector |
| 9 | Retirar de Markalo a quien paga | Pendiente: va con el conector |
| 10 | Mientras no haya API: descargar la audiencia de un loop en Excel e importar los resultados | Pendiente, opcional: permite operar con Markalo a mano |

## Diseño de la marca

El CRM usa los tokens del design system de Blue Medical: azul institucional y celeste, neutros fríos, Lato, botones en píldora y sombras azuladas. Pendiente:

- **Logo oficial.** Hoy se muestra la marca en texto («Blue **Medical**»). Falta el archivo del logo (SVG) para ponerlo en `src/components/marca/Marca.tsx`.
- **Tratamiento de «tú».** La marca habla de tú; el CRM es una herramienta interna y hoy habla de usted. Cambiarlo es una decisión de estilo que toca todos los textos.
- **Iconos Phosphor.** El CRM casi no usa iconos; se agregan cuando se rediseñen pantallas.
