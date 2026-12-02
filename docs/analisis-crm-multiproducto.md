# Análisis y propuesta: de CRM CAS Vivolife a CRM multiproducto agéntico

Fecha: 2 de diciembre de 2026 · Rama: `claude/crm-multiproducto`

Insumos: el código de este repositorio (estado al commit `fb4e0ce`) y el documento *Loops de retención Bluemeds* (deep dive de retención con el flujo agéntico de la señal al canal).

---

## 1. Qué existe hoy

Es una herramienta de **contact center manual** para campañas de Vivolife, y está bien construida. Funciona así:

| Área | Qué hay | Dónde |
|---|---|---|
| Stack | Next.js 16 (App Router, todo con componentes de cliente), Tailwind 4 y Supabase (Postgres, Auth, RLS, Edge Functions). Se despliega en Vercel. | `src/`, `supabase/` |
| Seguridad | Toda vive en la base de datos: RLS en las 13 tablas, funciones `security definer` en `crm_privado`, solo dominio `@mibluemedical.com`, la sesión revocada corta el acceso, gestiones inmutables, rechazo de números de tarjeta y auditoría de todo. | `crm_02`, `crm_09`, `crm_12`, `crm_15`, `crm_16` |
| Roles | Asesor, supervisor y admin. El alcance va por **equipo de campaña**. | `crm_09_alcance_por_campana` |
| Modelo | `crm_contactos` (la persona) → `crm_campana_contactos` (el **caso**: contacto dentro de una campaña) → `crm_gestiones` (una fila por llamada, inmutable). | `crm_01_tablas` |
| Cola de trabajo | Cola del día, `crm_tomar_siguiente` con `FOR UPDATE SKIP LOCKED`, bloqueo de 5 minutos, máximo de intentos que deja el caso en "agotado", próximo contacto y "no contactar" global. | `crm_03`, `crm_04` |
| Carga de bases | Excel o CSV por campaña. Claude interpreta las columnas viendo solo una muestra enmascarada. No duplica (dedup por ID de suscripción y luego por teléfono). La opción "base completa" resuelve los casos que ya no vienen. | `crm-asistente-carga`, `src/lib/carga.ts` |
| Extras | Cupones (asignación sin duplicar, canjes), refuerzos de WhatsApp (solo se registra que se enviaron), dashboard, exportación auditada, reasignar y archivar. | `cupones/`, `refuerzos/`, `crm_05` |
| Pruebas | Scripts contra Supabase real: reglas (57), permisos (39), seguridad y QA de servidor (17). | `scripts/` |

**Lo que se puede reutilizar tal cual:** el modelo de seguridad (RLS, auditoría, sesión), la mecánica de cola, bloqueo e intentos, el asistente de carga con IA y su enmascarado, el patrón de "solo se escribe por funciones" y la batería de pruebas.

## 2. Qué lo amarra a un solo producto y a un solo canal

| # | Amarre | Impacto |
|---|---|---|
| 1 | No existe el concepto **producto**. La campaña es la raíz de todo. | No se puede separar Vivolife de Bluemeds ni dar acceso por producto. |
| 2 | `crm_contactos.id_suscripcion` es **único global**. | Un ID de Bluemeds puede chocar con uno de Vivolife. La persona y la cuenta del producto están mezcladas en una sola fila. |
| 3 | Campos propios de Vivolife en el núcleo: `plan`, `vencimiento`, `estado_tarjeta`, `monto_pendiente`, `compromiso_*`, cupones. | Bluemeds necesita otros: ticket OD/S/SD, seguro, clase de valor, crónico, medicamento, próxima entrega. |
| 4 | `crm_campanas.tipo` está fijo en `renovacion / mora / metodo_pago / otra`. | No hay tipos de retención por loop. |
| 5 | `crm_gestiones.asesor_id` es **obligatorio** y todo gira en torno a "llamada". | Un agente de WhatsApp o de voz no tiene dónde registrar lo que hace. No hay canal, dirección (entrante o saliente) ni transcripción. |
| 6 | La única fuente de leads es **el Excel**. | No hay ingesta de señales, webhooks ni conectores a back office. |
| 7 | Los resultados (`categoria`) son de cobranza o renovación. | Faltan los desenlaces del documento de loops: *cobra, pausa con fecha, lead de rescate, baja con motivo*. |
| 8 | Las reglas son 100 % determinísticas y fijas en triggers. | No hay espacio para una decisión por objetivo. |
| 9 | Nombre, CORS de las funciones (`crm-cas-vivolife.vercel.app`), README y repositorio dicen Vivolife. | Es cosmético, pero hay que generalizarlo. |
| 10 | No hay procesos en segundo plano (colas ni cron). | Sin eso no hay "si no responde en 48 h, llamar". |
| 11 | El proyecto Supabase se **comparte** con un tablero (esquemas `core` y `staging`). | Cuida bien el aislamiento con el prefijo `crm_`. Con conectores e ingesta de PII de otros productos, conviene decidir si se sigue compartiendo. |

## 3. Qué pide el documento de loops (requisitos de la herramienta)

Del flujo agéntico de Bluemeds sale lo que la herramienta tiene que poder hacer, sin importar qué loops se definan después:

1. **Señal → oportunidad.** Cada señal de riesgo abre un lead o caso. Ejemplos de señales: cobro fallido tras 2 intentos, 2 o más entregas omitidas, cancelación, aviso D-8 seguido de cancelación, renovación de receta, falta de existencia y segmento de riesgo (seguro, lípidos, clase A+).
2. **Decisión por paciente.** Un agente decide con estos insumos: la señal, la prioridad del loop, si el paciente es crónico, su clase de valor, si tiene seguro y por qué canal respondió antes.
3. **Dos niveles.**
   - Automatizado (~80 %): agente de WhatsApp (motivo, pausar o saltar, link de pago, agenda), agente de voz (sin respuesta en 48 h o para dejar una cita) y ajuste sin contacto (reprogramar la orden).
   - Escalado (~20 %): back office (aseguradora, receta, inventario), **médico siempre ante efectos secundarios** y asesor de salud (alto valor o crónico que pide la baja, y lo que los agentes no resolvieron).
4. **Toda salida deja estado.** Las salidas posibles son: cobra, pausa con fecha, lead de rescate o baja con motivo. Nunca hay un cierre sin registro.
5. **El resultado vuelve al CRM y afina la siguiente decisión.** Hay que medir cada loop como experimento (tasa de recuperación, canal ganador).

Y tu pedido general: multiproducto, Excel por producto, conexión a back offices, varios canales agénticos y de salida, escalado a humano (cola interna, número, WhatsApp o ticket) y orquestación agéntica por objetivos. Los loops concretos se configuran con negocio más adelante.

## 4. Propuesta de arquitectura

```
 Back offices (Bluemeds BO, Vivolife, Odoo, Fabric)       Excel / CSV
        │  webhook firmado · consulta programada               │
        ▼                                                      ▼
  ┌──────────────┐   reglas de entrada   ┌────────────────────────────┐
  │  SEÑALES     │ ────────────────────▶ │  LEADS / CASOS (por loop)  │
  │ (idempotente)│   (qué loop la toma)  │  persona + cuenta producto │
  └──────────────┘                       └─────────────┬──────────────┘
                                                       │ evento
                                                       ▼
                         ┌──────────────────────────────────────────────┐
                         │ ORQUESTADOR AGÉNTICO (Claude + herramientas) │
                         │ objetivo del loop + contexto + historial     │
                         │ ── guardrails determinísticos antes y después│
                         └───┬──────────┬───────────┬──────────┬────────┘
                             ▼          ▼           ▼          ▼
                     Agente WA    Agente voz   Ajuste sin   Escalar a humano
                     (proveedor)  (proveedor)  contacto(BO) cola CRM · número ·
                             │          │           │       WhatsApp · ticket
                             └──────────┴─────┬─────┴──────────┘
                                              ▼
                                   INTERACCIONES + DESENLACE
                         (cobra · pausa · rescate · baja con motivo)
                                              │
                                 señal de cobro del back office
                                              ▼
                                  MEDICIÓN DEL LOOP (experimento)
```

### 4.1 Modelo de datos (evolución, no reescritura)

| Nueva o cambiada | Para qué |
|---|---|
| `crm_productos` | Vivolife, Bluemeds y los que vengan. Cada uno tiene su configuración y los campos propios de sus cuentas. |
| `crm_producto_equipo` | Acceso por producto (quién puede cargar, ver y administrar). La campaña sigue acotando el trabajo diario. |
| `crm_cuentas` (persona × producto) | ID externo **único por producto**, estado y datos del producto en `jsonb` validado contra el esquema del producto. Lo específico de Vivolife (`plan`, `estado_tarjeta`…) migra aquí. `crm_contactos` queda como la persona (DPI, teléfonos, correo, no contactar). |
| `crm_campanas` + `producto_id`, `tipo` → catálogo | La campaña pertenece a un producto. Un **loop** es una campaña de tipo "loop" con señales, objetivo y canales (ver abajo). |
| `crm_loops` | Objetivo en lenguaje natural y métrica de éxito, señales que lo disparan, prioridad, canales permitidos, reglas duras de escalado, límites de contacto, modo (`sombra` / `aprobación` / `autónomo`) y variante de experimento. |
| `crm_conectores` | Conexión a cada back office: tipo (webhook entrante, API, consulta a Fabric o Postgres), producto y referencia al secreto (el secreto **no** va en la tabla). |
| `crm_senales` | Bitácora de eventos que llegan: producto, tipo, ID externo, **llave de idempotencia**, payload, estado (`nueva / procesada / ignorada / error`) y caso creado. |
| `crm_canales` | Catálogo de canales: `whatsapp_agente`, `voz_agente`, `ajuste_backoffice`, `cola_humana`, `whatsapp_humano`, `telefono`, `ticket`, `correo`. Cada uno con proveedor, configuración, horario y si es agéntico o de salida. |
| `crm_gestiones` → `crm_interacciones` | Se generaliza: actor (`humano / agente / sistema`), canal, dirección, resumen, enlace a la transcripción y desenlace. `asesor_id` pasa a ser opcional cuando el actor no es humano. Las gestiones actuales se migran sin perder la inmutabilidad. |
| `crm_decisiones` | Cada decisión del orquestador: entradas, acción elegida, razonamiento breve, modelo, guardrails que aplicaron y si un humano la aprobó. Es lo que hace auditable y medible la parte no determinística. |
| `crm_escalamientos` | A quién se escaló (cola, número, WhatsApp, ticket externo con su ID), motivo, SLA y cierre. |
| `crm_resultados.categoria` | Se agregan `pausa`, `rescate`, `baja` y `ajuste_sin_contacto`. El motivo de baja es obligatorio. |

### 4.2 Integraciones

- **Entrada de señales:** una Edge Function `crm-senales` recibe webhooks **firmados (HMAC) por conector**, valida, deduplica por llave de idempotencia y encola. Para back offices que no emiten eventos: consultas programadas (`pg_cron`) que comparan contra el estado anterior.
- **Canales:** una interfaz común de adaptador (`enviar`, `iniciar_llamada`, `recibir_evento`, `estado`) por proveedor. Los agentes de WhatsApp y de voz pueden ser externos (por ejemplo, un proveedor de WhatsApp Business API o de voz con IA) o propios. El CRM no depende de cuál se elija. Los resultados de los agentes vuelven por webhook a `crm_interacciones`.
- **Cola de trabajo:** `pgmq` o una tabla de trabajos con `pg_cron` para los pasos diferidos ("esperar 48 h", "reintentar en horario hábil").

### 4.3 Orquestación agéntica con límites

El orquestador es una Edge Function que llama a Claude con *tool use*. Recibe el objetivo del loop, el contexto del paciente (cuenta, señales, historial de interacciones y canal que respondió antes) y un conjunto de herramientas: `contactar_whatsapp_agente`, `llamar_agente_voz`, `ajuste_sin_contacto`, `escalar(destino, motivo)`, `esperar(hasta)` y `cerrar(desenlace, motivo)`.

Lo que **no** se deja a criterio del modelo y se valida en la base de datos antes de ejecutar:

- "No contactar", consentimiento, horario permitido y máximo de contactos por semana y por canal.
- Escalado obligatorio (por ejemplo, efectos secundarios → médico, siempre).
- Nunca cerrar sin desenlace. Nada de datos de tarjeta en mensajes ni en el contexto que se envía al modelo.
- Presupuesto por loop (costo de voz) y canales permitidos por loop.

Se despliega en tres modos por loop: **sombra** (propone y no ejecuta, para comparar contra lo que hace el equipo), **aprobación** (un humano aprueba cada acción) y **autónomo**. Así cada loop arranca con negocio sin riesgo y sube de nivel cuando hay evidencia.

### 4.4 Medición

Cada loop tiene un grupo de control (porcentaje aleatorio de casos sin intervención) y variantes. El desenlace real se confirma con la señal de cobro del back office, no con lo que dice el agente. El dashboard actual se extiende por producto, loop, canal y variante.

## 5. Plan por fases

| Fase | Entregable | Notas |
|---|---|---|
| **1 · Base multiproducto** | `crm_productos`, `crm_cuentas`, acceso por producto, campaña → producto, carga de Excel eligiendo producto (el asistente de IA usa los campos del producto), migración de Vivolife como primer producto sin perder datos, RLS y pruebas actualizadas. | No cambia la operación actual del CAS. |
| **2 · Señales y loops** | `crm_conectores`, `crm_senales`, `crm_loops`, función `crm-senales` con HMAC e idempotencia, reglas de entrada (señal → loop → caso) y pantalla de bitácora de señales. Primer conector: Bluemeds BO o Fabric. | Los leads entran solos a la cola humana existente. |
| **3 · Canales y escalado** | `crm_canales`, `crm_interacciones`, `crm_escalamientos`, interfaz de adaptadores, bandeja unificada de interacciones en la ficha y escalado a cola, número, WhatsApp o ticket. | Hay que elegir proveedores. |
| **4 · Orquestador agéntico** | `crm_decisiones`, función orquestadora con guardrails, modos sombra, aprobación y autónomo, y pantalla para revisar o aprobar decisiones. | |
| **5 · Experimentos** | Grupos de control, variantes y dashboard por loop y canal con desenlace confirmado por back office. | |

## 6. Decisiones pendientes (para definir contigo y con negocio)

1. **Proveedores** de agente de WhatsApp y de agente de voz (¿ya hay alguno contratado o en piloto?) y del sistema de **tickets** para escalar.
2. **Back office de Bluemeds:** ¿puede emitir webhooks o hay que leer de Fabric o de su base? ¿Y el de Vivolife?
3. **Identidad de la persona entre productos:** ¿DPI como llave común? Hoy el CRM deduplica por ID de suscripción y teléfono.
4. **Supabase:** ¿se sigue compartiendo el proyecto con el tablero o se separa ahora que entra PII de varios productos?
5. **Nombre y despliegue:** ¿se renombra (repositorio, dominio de Vercel, CORS) a algo como "CRM Blue Medical"?
6. **Roles:** ¿hacen falta roles nuevos (por ejemplo, *líder de loop* de negocio que configura loops sin ser admin, o *médico* como destino de escalado con acceso a la ficha)?
