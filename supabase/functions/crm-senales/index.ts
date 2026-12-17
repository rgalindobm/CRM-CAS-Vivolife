// CRM CAS · Entrada de señales.
// Un sistema externo (un notebook de Fabric, Grok Bot…) envía aquí a quién hay que contactar.
// El CRM aplica las reglas y crea los casos en la cola del equipo que corresponda. Sirve para cargas
// diarias incrementales: lo que ya está en la campaña no se duplica.
//
//   POST /functions/v1/crm-senales
//   x-crm-llave: <llave de la fuente>          (se genera en el CRM: Señales → Fuentes)
//   Content-Type: application/json
//   {
//     "senales": [
//       {
//         "tipo": "cobro_rechazado",               obligatorio; minúsculas, números y _ (lo usa la regla)
//         "id_externo": "SUB-123456",              ID de suscripción; es lo primero que se usa para no duplicar
//         "nombre": "Nombre Apellido",             obligatorio para abrir caso
//         "telefono": "55551234",                  obligatorio; 8 dígitos o con 502
//         "telefono2": "…", "correo": "…",         opcionales
//         "dpi_hash": "<sha-256 hex>",             opcional; nunca el DPI
//         "segmento": "INSUFFICIENT_FUND",         opcional; una regla puede ser solo para un segmento
//         "monto": 249.00,                         opcional; monto pendiente en Q
//         "ocurrida_en": "2026-12-15",             opcional; arma la llave de un envío por día
//         "llave": "…",                            opcional; para reenviar sin duplicar
//         "datos": { "vivoid": "…", "codigo_rechazo": "51", "detalle_rechazo": "…", "procesador": "…",
//                    "banco_emisor": "…", "marca": "…", "tipo_tarjeta": "…", "ultimos_4": "1234",
//                    "fecha_intento": "…", "estado_suscripcion": "…" }   → campos extra del caso
//       }
//     ]
//   }
//
// Loop nuevo para un error que aún no tiene (Grok Bot lo pide cuando la respuesta trae «tipos_sin_regla»):
//   { "accion": "crear_loop",
//     "loop": { "nombre": "1era quincena diciembre Tarjeta rechazada 05", "senal_tipo": "cobro_rechazado_05",
//               "segmento": null, "guion": "…", "usa_refuerzo_whatsapp": false, "dias_reapertura": 14,
//               "equipo": [ { "email": "ejecutivo@mibluemedical.com", "cuota": 2 } ]   (o "equipo_de": "nombre de un loop") },
//     "senales": [ … ] }                         opcional: se procesan ya con el loop nuevo
//   Si el tipo ya tiene loop, no se duplica: devuelve el existente. Sin «equipo» ni «equipo_de», hereda el
//   equipo y las cuotas del último loop del producto con reparto automático.
//
// Respuesta: { fuente, recibidas, insertados, reabiertos, actualizados, cerrados, omitidos_duplicados,
//              omitidos_no_contactar, sin_regla, invalidas, errores, asignados_por_asesor: [{asesor, email, casos}],
//              tipos_sin_regla: [{tipo, senales}], resumen, resultados: [{ n, id_externo, estado, detalle? }] }
//   (con «crear_loop», además: loop: { creado, campana_id, campana, regla_id, equipo, … })
//
// Reglas:
// - No usa sesión de usuario: se despliega con --no-verify-jwt y se autentica con la llave de la fuente.
// - El DPI nunca viaja: solo su hash. Nombre y teléfono sí, porque se necesitan para llamar.
// - Nunca se mandan números de tarjeta (solo últimos 4): el CRM rechaza lo que lo parezca.
// - Toda la lógica (reglas, duplicados, «No contactar», reparto) vive en la base: crm_recibir_senales.
// - La llave service_role la pone Supabase en el entorno de la función; nunca sale de aquí.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const MAX_SENALES = 2000;
const MAX_CUERPO = 4_000_000; // bytes

const ENCABEZADOS = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const responder = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: ENCABEZADOS });

Deno.serve(async (req: Request) => {
  // Es de servidor a servidor: no se atiende a navegadores (sin CORS).
  if (req.method !== "POST") return responder({ error: "Método no permitido" }, 405);

  const llave = (req.headers.get("x-crm-llave") ?? "").trim();
  if (!/^crm_[0-9a-f]{64}$/.test(llave)) return responder({ error: "Falta la llave de la fuente o no es válida" }, 401);

  const largo = Number(req.headers.get("content-length") ?? "0");
  if (largo > MAX_CUERPO) return responder({ error: "Envío demasiado grande; divídalo en partes" }, 413);

  let senales: unknown;
  let accion: unknown;
  let loop: unknown;
  try {
    const texto = await req.text();
    if (texto.length > MAX_CUERPO) return responder({ error: "Envío demasiado grande; divídalo en partes" }, 413);
    const cuerpo = JSON.parse(texto);
    senales = Array.isArray(cuerpo) ? cuerpo : cuerpo?.senales;
    accion = Array.isArray(cuerpo) ? undefined : cuerpo?.accion;
    loop = Array.isArray(cuerpo) ? undefined : cuerpo?.loop;
  } catch {
    return responder({ error: "El cuerpo no es JSON válido" }, 400);
  }
  if (accion !== undefined && accion !== "crear_loop") return responder({ error: "Acción no reconocida" }, 400);
  if (accion === "crear_loop") {
    if (!loop || typeof loop !== "object" || Array.isArray(loop)) return responder({ error: "Se espera { \"loop\": { … } }" }, 400);
    if (senales === undefined) senales = [];
  }
  if (!Array.isArray(senales)) return responder({ error: "Se espera { \"senales\": [ … ] }" }, 400);
  if (senales.length > MAX_SENALES) {
    return responder({ error: `Máximo ${MAX_SENALES} señales por envío; divídalo en partes` }, 413);
  }

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let creado: unknown;
  if (accion === "crear_loop") {
    const { data, error } = await admin.rpc("crm_crear_loop_senal", { p_llave: llave, p: loop });
    if (error) {
      if (error.code === "28000") return responder({ error: error.message }, 401);
      console.error("crm_crear_loop_senal", error.code, error.message);
      return responder({ error: error.message }, 400);
    }
    creado = data;
  }

  if (senales.length === 0) {
    return responder({
      ...(creado ? { loop: creado } : {}),
      recibidas: 0, insertados: 0, reabiertos: 0, actualizados: 0, cerrados: 0, omitidos_duplicados: 0,
      omitidos_no_contactar: 0, sin_regla: 0, invalidas: 0, errores: 0, asignados_por_asesor: [], tipos_sin_regla: [],
      resumen: {}, resultados: [],
    });
  }
  const { data, error } = await admin.rpc("crm_recibir_senales", { p_llave: llave, p_senales: senales });
  if (error) {
    // 28000 = llave no válida o fuente desactivada. El resto son errores de formato del envío.
    if (error.code === "28000") return responder({ error: error.message }, 401);
    console.error("crm_recibir_senales", error.code, error.message);
    return responder({ error: error.message, ...(creado ? { loop: creado } : {}) }, 400);
  }
  return responder(creado ? { loop: creado, ...(data as Record<string, unknown>) } : data);
});
