# Notebook de Fabric · Enviar señales al CRM
# ---------------------------------------------------------------------------
# Qué hace: corre una consulta DAX por cada señal sobre un modelo semántico, y envía al CRM
# la lista de personas a contactar. El CRM aplica las reglas y crea los casos en la cola del equipo.
#
# Cómo usarlo:
#   1. Fabric → workspace del producto → Nuevo → Notebook. Pegue este archivo en una celda.
#   2. Guarde los dos secretos en un Azure Key Vault (o cámbielos por variables del notebook si no hay Key Vault):
#        crm-llave   la llave de la fuente (CRM → Señales → Fuentes y productos → Agregar fuente)
#        crm-sal     un texto largo y secreto para el hash del DPI. Debe ser EL MISMO en todos los
#                    notebooks de todos los productos; si cambia, el CRM deja de reconocer a la misma
#                    persona entre productos.
#   3. Ajuste MODELO, WORKSPACE y SENALES (una consulta por señal).
#   4. Pruebe con SOLO_PROBAR = True (no envía nada, solo cuenta). Luego programe el notebook (Schedule).
#
# Qué viaja al CRM: nombre, teléfonos, correo, el segmento y los datos que usted ponga en «datos».
# Qué NO viaja: el DPI. Aquí mismo se convierte en un hash (HMAC-SHA256 con la sal) y solo sale el hash.
#
# Estado: la entrada del CRM se probó con este mismo formato. La consulta de ejemplo se validó contra el
# modelo real el 2 dic 2026 contando filas (79 personas), sin extraer datos. El notebook completo
# todavía no se ha corrido en Fabric: la primera corrida debe ser con SOLO_PROBAR = True.
# ---------------------------------------------------------------------------
import hashlib
import hmac
import re
from datetime import date, datetime

import requests
import sempy.fabric as fabric
from notebookutils import mssparkutils

# ------------------------------------------------------------------ configuración
URL_CRM = "https://gcgxarlzzcemjpjqopyk.supabase.co/functions/v1/crm-senales"
KEY_VAULT = "https://<su-key-vault>.vault.azure.net/"
WORKSPACE = "WS-GT-BLUEMEDS"
MODELO = "Estado Suscripciones Bluemeds"
SOLO_PROBAR = True   # True = no envía; solo muestra cuántas señales saldrían
TAMANO_LOTE = 500    # el CRM acepta hasta 2000 por envío

# Una entrada por señal. La consulta debe devolver estas columnas (las que no aplique, omítalas):
#   nombre (obligatoria), telefono (obligatoria), telefono2, correo,
#   dpi          → se convierte en dpi_hash y se descarta
#   id_externo   → el ID de la persona o suscripción en el sistema del producto
#   segmento     → texto que verá el asesor como motivo del contacto (ej. «Mes 6 lípidos»)
#   ocurrida_en  → fecha del evento
#   monto        → lo que la persona factura al mes (Q). Es el «valor en juego» que muestra el tablero de Loops
#   cualquier otra columna viaja en «datos» y el asesor la ve en la ficha
#
# «tipo» es el nombre de la señal: minúsculas, números y guion bajo. Es lo que se usa en las reglas del CRM.
SENALES = [
    {
        "tipo": "cancelacion_reciente",
        "dax": """
DEFINE
    -- Personas con una cancelación «evitable» en los últimos 60 días (tabla bluemeds_cancelaciones, que sí está al día).
    VAR personas =
        CALCULATETABLE(
            VALUES(bluemeds_cancelaciones[vivo_id]),
            bluemeds_cancelaciones[fecha_cancelacion] >= TODAY() - 60,
            bluemeds_cancelaciones[tipo_cancelacion] = "Evitable por Bluemeds"
        )
    -- Los datos de contacto salen de bluemeds_suscripciones (Personal_ID = vivo_id).
    VAR senales =
        SELECTCOLUMNS(
            personas,
            "id_externo", bluemeds_cancelaciones[vivo_id],
            "nombre", VAR v = bluemeds_cancelaciones[vivo_id] RETURN CALCULATE(MAX(bluemeds_suscripciones[name]), FILTER(ALL(bluemeds_suscripciones), bluemeds_suscripciones[Personal_ID] = v)),
            "telefono", VAR v = bluemeds_cancelaciones[vivo_id] RETURN CALCULATE(MAX(bluemeds_suscripciones[contact_phone]), FILTER(ALL(bluemeds_suscripciones), bluemeds_suscripciones[Personal_ID] = v)),
            "telefono2", VAR v = bluemeds_cancelaciones[vivo_id] RETURN CALCULATE(MAX(bluemeds_suscripciones[contact_phone_2]), FILTER(ALL(bluemeds_suscripciones), bluemeds_suscripciones[Personal_ID] = v)),
            "correo", VAR v = bluemeds_cancelaciones[vivo_id] RETURN CALCULATE(MAX(bluemeds_suscripciones[email]), FILTER(ALL(bluemeds_suscripciones), bluemeds_suscripciones[Personal_ID] = v)),
            "dpi", VAR v = bluemeds_cancelaciones[vivo_id] RETURN CALCULATE(MAX(bluemeds_suscripciones[numero_identificacion]), FILTER(ALL(bluemeds_suscripciones), bluemeds_suscripciones[Personal_ID] = v)),
            "ocurrida_en", VAR v = bluemeds_cancelaciones[vivo_id] RETURN CALCULATE(MAX(bluemeds_cancelaciones[fecha_cancelacion]), FILTER(ALL(bluemeds_cancelaciones), bluemeds_cancelaciones[vivo_id] = v)),
            "segmento", "Canceló en los últimos 60 días (evitable)",
            "motivo_cancelacion", VAR v = bluemeds_cancelaciones[vivo_id] RETURN CALCULATE(MAX(bluemeds_cancelaciones[categoria_motivo]), FILTER(ALL(bluemeds_cancelaciones), bluemeds_cancelaciones[vivo_id] = v && bluemeds_cancelaciones[fecha_cancelacion] >= TODAY() - 60))
        )
EVALUATE
FILTER(senales, NOT ISBLANK([telefono]) && NOT ISBLANK([nombre]))
""",
    },
    # Agregue aquí las demás señales (una por regla de negocio): mes 6 lípidos, cobro fallido, etc.
]

# ------------------------------------------------------------------ utilidades
CAMPOS = {"nombre", "telefono", "telefono2", "correo", "id_externo", "segmento", "ocurrida_en", "monto"}


def secreto(nombre: str) -> str:
    return mssparkutils.credentials.getSecret(KEY_VAULT, nombre)


def hash_dpi(dpi, sal: str):
    """HMAC-SHA256 del DPI (solo dígitos). Con la sal secreta no se puede revertir por fuerza bruta."""
    digitos = re.sub(r"\D", "", str(dpi or ""))
    if len(digitos) < 8:
        return None
    return hmac.new(sal.encode("utf-8"), digitos.encode("utf-8"), hashlib.sha256).hexdigest()


def limpio(valor):
    """Convierte un valor de la consulta en algo que se puede enviar (o None si está vacío)."""
    if valor is None or valor != valor:  # None o NaN
        return None
    if isinstance(valor, (datetime, date)):
        return valor.isoformat()
    if hasattr(valor, "isoformat"):  # Timestamp de pandas
        return valor.isoformat()
    if isinstance(valor, (bool, int, float)):
        return valor
    texto = str(valor).strip()
    return texto or None


def columna(nombre: str) -> str:
    """'[telefono]' o 'tabla[telefono]' → 'telefono'."""
    m = re.search(r"\[([^\]]+)\]$", nombre)
    return (m.group(1) if m else nombre).strip()


def armar(tipo: str, fila: dict, sal: str) -> dict:
    senal = {"tipo": tipo, "datos": {}}
    for nombre, valor in fila.items():
        clave, v = columna(nombre), limpio(valor)
        if v is None:
            continue
        if clave == "dpi":
            h = hash_dpi(v, sal)
            if h:
                senal["dpi_hash"] = h
        elif clave in CAMPOS:
            senal[clave] = str(v)
        else:
            senal["datos"][clave] = v
    return senal


# ------------------------------------------------------------------ ejecución
llave = secreto("crm-llave")
sal = secreto("crm-sal")

for s in SENALES:
    tabla = fabric.evaluate_dax(dataset=MODELO, dax_string=s["dax"], workspace=WORKSPACE)
    senales = [armar(s["tipo"], fila, sal) for fila in tabla.to_dict(orient="records")]
    senales = [x for x in senales if x.get("nombre") and x.get("telefono")]
    print(f"{s['tipo']}: {len(senales)} señales (de {len(tabla)} filas)")
    if SOLO_PROBAR:
        continue

    total = {}
    for i in range(0, len(senales), TAMANO_LOTE):
        r = requests.post(
            URL_CRM,
            json={"senales": senales[i : i + TAMANO_LOTE]},
            headers={"x-crm-llave": llave},
            timeout=120,
        )
        if r.status_code != 200:
            # No se imprime el cuerpo enviado: trae datos personales.
            raise RuntimeError(f"El CRM rechazó el envío ({r.status_code}): {r.text[:300]}")
        for estado, n in r.json().get("resumen", {}).items():
            total[estado] = total.get(estado, 0) + n
    print(f"  resultado: {total}")
