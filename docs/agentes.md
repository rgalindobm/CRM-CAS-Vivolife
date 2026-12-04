# Canales agénticos y escalamiento

Cómo un agente de voz, un agente de WhatsApp o un marcador automático trabaja casos del CRM, y cómo un caso llega a una persona cuando el agente no puede resolver.

```
Señal (Fabric) ──regla──▶ caso asignado al canal
                              │
        agente pide «siguiente» ──▶ llama / escribe ──▶ registra «resultado»
                              │                               │
                              │                 ┌─────────────┴──────────────┐
                              │           resuelto / reintento         no puede resolver
                              │                                        o motivo que escala siempre
                              ▼                                               ▼
                       señal «ya pagó»                              ESCALAMIENTO
                       cierra el caso                  cola del equipo · otro equipo (médico, back office)
                                                       teléfono · WhatsApp · ticket (bandeja)
```

## Idea central

Un **canal es un asesor más**. Al crearlo, el CRM crea un «usuario de sistema» que no puede iniciar sesión. Por eso todo lo que ya existe funciona igual para personas y agentes: asignar y reasignar contactos, intentos y tope, próximo contacto, historial, dashboard por asesor (se compara el agente contra las personas) y exportaciones.

- Los casos **asignados al canal** los trabaja el agente. La cola humana no los toma.
- **Escalar** = quitarle el caso al canal y ponerlo de primero en la cola humana (o pasarlo a otro equipo).
- Un supervisor puede reasignar en bloque del canal a personas (Campañas → Asignación) si el agente falla.

## Puesta en marcha

1. Aplicar la migración `crm_18_canales_escalamiento` y desplegar la función:
   ```bash
   supabase functions deploy crm-agentes --no-verify-jwt
   ```
2. CRM → Señales → **Canales y escalamiento** → *Agregar canal* (nombre, tipo, horario). Copiar la llave.
3. (Opcional) Agregar destinos de escalamiento y marcar los motivos que escalan siempre.
4. CRM → Señales → **Reglas** → en «Quién lo atiende» elegir *Un canal agéntico*.
5. Configurar el proveedor del agente para que llame a la API con la llave.

## API de agentes

```http
POST https://<proyecto>.supabase.co/functions/v1/crm-agentes
x-crm-llave: crmc_…
Content-Type: application/json
```

### Pedir el siguiente caso

```json
{ "accion": "siguiente" }
```

Respuesta con caso (queda reservado para el canal durante los minutos configurados):

```json
{ "caso": {
    "caso_id": "…", "reservado_hasta": "…",
    "campana": { "id": "…", "nombre": "…", "guion": "texto del guion" },
    "producto": "Bluemeds",
    "persona": { "nombre": "…", "telefono": "55551234", "telefono2": null },
    "motivo_contacto": { "senal": "cancelacion_reciente", "segmento": "Canceló hace 2 meses" },
    "datos": { "motivo_cancelacion": "Precio" },
    "intentos": 0, "max_intentos": 5, "estado": "nuevo",
    "historial": [ { "fecha": "…", "resultado": "…", "comentario": "…", "por": "…" } ],
    "resultados": [ { "nombre": "No contesta", "categoria": "sin_contacto", "requiere_motivo": false, "requiere_fecha": false } ],
    "motivos": [ { "nombre": "Efectos secundarios", "escala_siempre": true } ],
    "destinos_escalamiento": [ { "nombre": "Médico de guardia", "tipo": "campana" } ]
} }
```

Sin caso: `{ "caso": null, "motivo": "sin_casos" }` o `{ "caso": null, "motivo": "fuera_de_horario" }`.

### Registrar el resultado

```json
{ "accion": "resultado", "caso_id": "…",
  "resultado": "No contesta",
  "comentario": "Buzón de voz",
  "motivo": "Precio",
  "proxima_fecha": "2026-12-05T15:00:00-06:00",
  "detalle": { "duracion_seg": 95, "id_llamada": "…" },
  "escalar": true, "escalar_motivo": "Pide hablar con una persona", "escalar_a": "Médico de guardia" }
```

- `resultado` es el nombre de uno de los `resultados` del caso; también se puede mandar solo `categoria`.
- `comentario` es obligatorio (el resumen de la conversación). No debe traer números de tarjeta: se rechaza.
- Aplican **las mismas reglas que a un asesor**: resultado disponible en la campaña, motivo cuando el resultado lo exige, fecha cuando el resultado la exige, tope de intentos, «No contactar».
- `escalar_a` vacío = a la cola del equipo de la campaña.
- Respuesta: `{ "gestion_id": "…", "estado": "en_gestion", "escalado": false }`.

### Pedir un lote (proveedores por campañas, como Markalo)

```json
{ "accion": "lote", "loop_id": "…opcional…", "campana_id": "…opcional…", "max": 200 }
```

Devuelve hasta `max` casos (tope 1,000) del canal y los reserva durante los minutos configurados en el canal (hasta 3 días):

```json
{ "casos": [ { "caso_id": "…", "nombre": "…", "telefono": "55551234", "producto": "Vivolife", "loop": "Mora 30 días",
               "familia": "reactivo", "segmento": "…", "monto_mensual": 150, "intentos": 0, "max_intentos": 5, "datos": {} } ],
  "reservado_hasta": "…", "horario": { "desde": "08:00:00", "hasta": "18:00:00", "domingos": false, "zona": "America/Guatemala" } }
```

El proveedor carga esos contactos como audiencia y devuelve cada llamada con `"accion": "resultado"` y el mismo `caso_id`. Un caso ya entregado no vuelve a salir en otro lote mientras esté reservado.

### Ruta «canal primero, personas después»

Si el loop lo define, un resultado **exitoso** pasa el caso a la bandeja humana, de primero, con el comentario como resumen. Cuenta como exitoso un resultado de categoría contactado, seguimiento o compromiso, o cualquier resultado con `"detalle": { "exitoso": true }`.

### Soltar el caso

```json
{ "accion": "soltar", "caso_id": "…" }
```

Para fallas técnicas (no se pudo marcar): el caso vuelve a la fila sin gastar un intento.

### Errores

| Código | Significado |
|---|---|
| 401 | Llave no válida o canal desactivado |
| 403 | El caso no está asignado a este canal (por ejemplo, ya se escaló) |
| 422 | Regla de negocio: falta comentario, resultado no disponible, falta fecha… El mensaje dice cuál |

## Límites que no decide el agente

Se hacen cumplir en la base de datos, sin importar qué haga el proveedor del agente:

- **Horario** del canal (hora de Guatemala) y domingos: fuera de él no recibe casos.
- **«No contactar»**: esos casos nunca se entregan y no se pueden registrar ni escalar.
- **Tope de intentos** y días entre intentos de la campaña.
- **Motivos que escalan siempre** (ej. efectos secundarios → médico): escalan aunque el agente no lo pida.
- El canal **solo toca sus casos**; después de escalar ya no puede registrar en ese caso.
- La API solo se puede usar desde el servidor con la llave del canal; nunca con una sesión de usuario.

## Escalamiento

| Destino | Qué pasa |
|---|---|
| *(ninguno)* Cola del equipo | El caso vuelve a la cola humana de su campaña, de primero. |
| Otro equipo (campaña) | Se crea el caso en la cola de ese equipo, de primero. En la campaña original queda resuelto (trasladado). |
| Teléfono / WhatsApp / Ticket | Queda en la bandeja **Escalamientos** con el dato para llamar, escribir o abrir el ticket. El envío automático llegará al conectar el proveedor. |

Un asesor también puede escalar desde la ficha (botón **Escalar**). Cuando una persona registra una llamada en un caso escalado, el escalamiento se marca atendido solo.

## Pruebas

`scripts/prueba-agentes-local.sql` (28 comprobaciones, base Postgres local): el canal no puede iniciar sesión ni volverse administrador; la API no se puede usar con sesión de usuario; la cola humana no toma casos del agente; dos pedidos no entregan el mismo caso; la gestión queda a nombre del canal; una persona no puede hacerse pasar por un canal; escalamiento a cola, a otro equipo y a WhatsApp; motivo que escala siempre; cierre por señal; horario y canal desactivado.
