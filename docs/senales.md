# Señales: de Fabric a la cola del equipo

Cómo llega al CRM la lista de personas a contactar, sin subir un Excel.

```
Fabric (notebook programado)                    CRM (Supabase)
  consulta DAX por señal                          función crm-senales
  DPI → hash (aquí, con sal secreta)  ── POST ──▶   valida la llave de la fuente
  nombre + teléfono + segmento                      crm_recibir_senales (base de datos)
                                                      ├─ ¿ya llegó esta señal? → repetida
                                                      ├─ ¿hay regla para el producto + señal (+ segmento)?
                                                      ├─ busca a la persona: hash DPI → ID → teléfono
                                                      ├─ ¿«No contactar»? → no entra
                                                      └─ crea / actualiza / reabre el caso en la campaña
                                                           ↓
                                                    cola del equipo de esa campaña
```

## Conceptos

| Concepto | Qué es | Quién lo define |
|---|---|---|
| **Producto** | Vivolife, Bluemeds, Servicios clínicos… Cada campaña es de un producto. | Administrador |
| **Fuente** | Un sistema que envía señales (un notebook de Fabric). Tiene su llave y es de un producto. | Administrador |
| **Señal** | «A esta persona hay que contactarla por esto». Trae un `tipo` (ej. `cancelacion_reciente`) y un `segmento` (ej. «Mes 6 lípidos»). | Negocio, en la consulta de Fabric |
| **Regla** | «Señal X del producto Y → caso en la campaña Z». | Administrador, en CRM → Señales → Reglas |
| **Campaña** | La cola de un equipo. Sigue funcionando igual que antes. | Administrador |

## Puesta en marcha (una vez)

1. **Base de datos:** aplicar la migración `crm_17_productos_senales`.
2. **Función:** desplegar `crm-senales` **sin verificación de JWT** (se autentica con la llave de la fuente):
   ```bash
   supabase functions deploy crm-senales --no-verify-jwt
   ```
3. **CRM:** Campañas → crear la campaña del producto con su equipo y dejarla activa.
4. **CRM:** Señales → Fuentes y productos → *Agregar fuente*. Copiar la llave (se muestra una sola vez).
5. **CRM:** Señales → Reglas → *Agregar regla* (señal → campaña).
6. **Fabric:** crear el notebook con `docs/fabric/notebook_senales.py`, guardar la llave y la sal como secretos, probar con `SOLO_PROBAR = True` y luego programarlo.

Si una señal llega antes de que exista su regla, no se pierde: queda como **«Sin regla»** y el botón *Reprocesar* la pasa por las reglas cuando ya existan.

## Formato del envío

```http
POST https://<proyecto>.supabase.co/functions/v1/crm-senales
x-crm-llave: crm_…
Content-Type: application/json

{ "senales": [ {
    "tipo": "cancelacion_reciente",
    "nombre": "Nombre Apellido",
    "telefono": "55551234",
    "telefono2": "…", "correo": "…",
    "dpi_hash": "<64 caracteres hexadecimales>",
    "id_externo": "ID en el sistema del producto",
    "segmento": "Canceló hace 2 meses",
    "ocurrida_en": "2026-12-01",
    "llave": "opcional: identificador único de esta señal",
    "datos": { "medicamento": "…", "tiene_seguro": true }
} ] }
```

- Obligatorios: `tipo`, `nombre` y `telefono`. Máximo 2 000 señales por envío.
- **No se procesa dos veces la misma señal.** Si no se manda `llave`, el CRM la arma con tipo + persona + día: reenviar la misma lista el mismo día no duplica nada; al día siguiente cuenta como señal nueva (y si el caso sigue abierto, solo se actualiza).
- La respuesta trae el resumen (`caso_creado`, `caso_actualizado`, `caso_reabierto`, `sin_regla`, `no_contactar`, `descartada`, `repetida`, `error`) y el resultado de cada señal por posición.

## Datos personales

- **El DPI no entra al CRM.** El notebook lo convierte en un HMAC-SHA256 con una sal secreta que solo vive en Fabric. El CRM rechaza un `dpi_hash` que no tenga forma de hash, y descarta de `datos` cualquier campo que se llame como un documento (`dpi`, `cui`, `identificacion`, `nit`…).
- El hash sirve para reconocer a la misma persona entre productos. Por eso **la sal debe ser la misma en todos los notebooks**.
- Como siempre: nada que parezca número de tarjeta se guarda.
- La llave de cada fuente se guarda solo como huella (SHA-256); se puede cambiar o desactivar la fuente desde el CRM.
- Recibir señales solo es posible desde el servidor (`service_role`); un usuario con sesión no puede inyectar señales.

## Qué ve cada quien

| | Administrador | Supervisor | Asesor |
|---|---|---|---|
| Señales recibidas | Todas | Las que cayeron en sus campañas | No |
| Reglas | Crea y edita | Ve las de sus campañas | No |
| Fuentes, llaves, productos | Sí | No | No |
| Casos creados por señales | Todos | Los de sus campañas | Los suyos o los que toma de la cola |

En la ficha del contacto, el asesor ve arriba el **motivo del contacto** (segmento y señal) y los `datos` adicionales.

## Pruebas

`scripts/prueba-senales-local.sql` prueba en una base Postgres local (con el esquema `auth` simulado) que: un usuario con sesión no puede enviar señales; una llave mala se rechaza; se crean casos con la regla correcta; el segmento específico gana; no se duplica; «No contactar» no entra; un caso cerrado se reabre según la regla; las señales sin regla se reprocesan; y que DPI y tarjeta no se guardan.

## Señales que cierran casos

Una regla puede **cerrar** en vez de abrir: si Fabric envía, por ejemplo, `cobro_exitoso` con el mismo `id_externo` o `dpi_hash`, el caso abierto de esa persona en la campaña pasa a «recuperado» (con `datos.monto` si viene). Así el caso sale solo de la cola cuando la persona paga, y la señal queda marcada con si ya se le había contactado o no.

## Canales agénticos y escalamiento

Una regla también puede asignar el caso a un canal agéntico en vez de a la cola humana. Ver [agentes.md](agentes.md).
