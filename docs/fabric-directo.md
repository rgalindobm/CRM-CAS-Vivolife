# Buscar señales en Fabric desde el CRM

Cada loop guarda **de dónde salen sus personas**: el modelo de Fabric y una consulta. El CRM corre esa consulta con un botón (y, cuando se active, todos los días) y crea los casos. Nadie descarga ni sube archivos.

```
CRM · Señales → Reglas → «Buscar ahora»        Fabric (modelo semántico)
        │                                            ▲
        ▼                                            │ consulta del loop
  función crm-fabric ── cuenta de servicio ──────────┘
        │  filas (nombre, teléfono, monto…)   DPI → hash aquí mismo
        ▼
  reglas del CRM → casos en la cola del equipo o del canal
```

## Agregar un loop nuevo (todo desde el CRM)

1. Señales → Reglas → **Agregar regla**: nombre, descripción (obligatoria), familia, campaña que lo atiende, prioridad y ruta.
2. En la fila del loop, **Origen**: workspace, modelo y la consulta.
3. **Guardar y probar**: dice cuántas personas devolvería, sin crear nada.
4. **Buscar ahora**: trae a las personas. El botón **Buscar señales en Fabric** hace lo mismo para todos los loops activos.

Volver a buscar no duplica: quien ya tiene un caso abierto solo se actualiza, y quien está en «No contactar» no entra.

### Qué debe devolver la consulta

| Columna | Obligatoria | Para qué |
|---|---|---|
| `nombre`, `telefono` | Sí | Sin ellas la fila se descarta. |
| `id_externo` | Recomendada | El identificador de la persona en el producto. Permite reconocerla en la siguiente búsqueda y cerrar su caso cuando paga. |
| `dpi` | Opcional | Se convierte en un hash dentro de la función y se descarta. Reconoce a la misma persona entre productos. |
| `monto` | Recomendada | Lo que factura al mes: la «facturación en juego» del tablero. |
| `telefono2`, `correo`, `ocurrida_en` | Opcional | |
| Cualquier otra | Opcional | El asesor (o el agente) la ve en la ficha: plan, días de mora, etc. |

### Consultas de ejemplo (Vivolife, modelo «Vivolife 360»)

Workspace `48105e10-31f7-4086-8d67-646496c8c9aa` · modelo `364225be-0d28-40fa-95ed-7f28ef19615f`.

**Recuperación de anuales** (cancelados con plan anual):

```dax
EVALUATE
SELECTCOLUMNS(
    FILTER(
        estado_general_clientes,
        estado_general_clientes[tipo_registro] = "PLAN"
            && estado_general_clientes[tipo_cliente] = "TITULAR"
            && estado_general_clientes[estado_actual] = "CANCELADO"
            && estado_general_clientes[frecuencia_pago] = "ANUAL"
            && NOT ISBLANK(estado_general_clientes[first_phone])
    ),
    "id_externo", estado_general_clientes[vivo_id],
    "nombre", estado_general_clientes[nombre_cliente],
    "telefono", estado_general_clientes[first_phone],
    "telefono2", estado_general_clientes[second_phone],
    "correo", estado_general_clientes[email],
    "dpi", estado_general_clientes[numero_identificacion],
    "monto", estado_general_clientes[valor_suscripcion],
    "plan", estado_general_clientes[plan_name],
    "vencio", estado_general_clientes[fecha_expiracion]
)
```

**Tarjeta vencida** (activos con el medio de pago expirado):

```dax
EVALUATE
SELECTCOLUMNS(
    FILTER(
        estado_general_clientes,
        estado_general_clientes[tipo_registro] = "PLAN"
            && estado_general_clientes[tipo_cliente] = "TITULAR"
            && estado_general_clientes[estado_actual] IN { "ACTIVO", "REACTIVADO" }
            && estado_general_clientes[medio_pago_expirado] = TRUE()
            && NOT ISBLANK(estado_general_clientes[first_phone])
    ),
    "id_externo", estado_general_clientes[vivo_id],
    "nombre", estado_general_clientes[nombre_cliente],
    "telefono", estado_general_clientes[first_phone],
    "monto", estado_general_clientes[valor_suscripcion],
    "plan", estado_general_clientes[plan_name],
    "frecuencia", estado_general_clientes[frecuencia_pago]
)
```

Para la recuperación de anuales conviene acotar por fecha (por ejemplo, cancelados en los últimos 12 meses) antes de activarla: sin acotar son miles de personas.

## Lo único que no se hace desde el CRM: conectar Fabric (una vez)

Fabric no deja entrar a nadie sin identificarse, así que el CRM necesita una **cuenta de servicio** de solo lectura. La crea quien administra Microsoft 365 / Fabric:

1. Registrar una aplicación en Microsoft Entra ID y crearle un secreto.
2. En el portal de administración de Fabric, permitir que las cuentas de servicio usen las API (y la API de «ejecutar consultas» sobre modelos semánticos).
3. Agregar esa aplicación como **miembro con permiso de lectura y compilación** en los workspaces `WS-GT-VIVOLIFE` y `WS-GT-BLUEMEDS`.
4. Guardar en Supabase → Edge Functions → Secrets:

| Secreto | Valor |
|---|---|
| `FABRIC_TENANT_ID` | Identificador del inquilino de Microsoft |
| `FABRIC_CLIENT_ID` | Identificador de la aplicación |
| `FABRIC_CLIENT_SECRET` | El secreto de la aplicación |
| `CRM_SAL_DPI` | Un texto largo al azar. Con él se calcula el hash del DPI; **no debe cambiar nunca**. |
| `CRON_SECRETO` | Opcional: un texto al azar para la búsqueda diaria automática |

Mientras falten, el botón responde «Fabric todavía no está conectado» y no pasa nada más.

## Búsqueda diaria automática

Con `CRON_SECRETO` guardado, una tarea programada llama a la función cada mañana:

```
POST https://<proyecto>.supabase.co/functions/v1/crm-fabric
x-crm-cron: <CRON_SECRETO>
```

Se programa en Supabase (Integrations → Cron) cuando Fabric ya esté conectado.

## Estado

La entrada de filas al CRM se probó en base local. La función no se ha probado contra Fabric real porque todavía no existe la cuenta de servicio. Las dos consultas de ejemplo se validaron contra el modelo contando filas.
