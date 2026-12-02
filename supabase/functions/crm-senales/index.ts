// CRM CAS · Entrada de señales.
// Un sistema externo (por ejemplo un notebook programado en Fabric) envía aquí a quién hay que contactar.
// El CRM aplica las reglas y crea los casos en la cola del equipo que corresponda.
//
//   POST /functions/v1/crm-senales
//   x-crm-llave: <llave de la fuente>          (se genera en el CRM: Señales → Fuentes)
//   { "senales": [ { "tipo": "cancelacion_reciente", "nombre": "…", "telefono": "…",
//                    "dpi_hash": "<sha-256 hex>", "id_externo": "…", "segmento": "Mes 6 lípidos",
//                    "ocurrida_en": "2026-12-01", "llave": "…", "datos": { "medicamento": "…" } } ] }
//
// Reglas:
// - No usa sesión de usuario: se despliega con --no-verify-jwt y se autentica con la llave de la fuente.
// - El DPI nunca viaja: solo su hash. Nombre y teléfono sí, porque se necesitan para llamar.
// - Toda la lógica (reglas, duplicados, «No contactar») vive en la base: crm_recibir_senales.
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
  try {
    const texto = await req.text();
    if (texto.length > MAX_CUERPO) return responder({ error: "Envío demasiado grande; divídalo en partes" }, 413);
    const cuerpo = JSON.parse(texto);
    senales = Array.isArray(cuerpo) ? cuerpo : cuerpo?.senales;
  } catch {
    return responder({ error: "El cuerpo no es JSON válido" }, 400);
  }
  if (!Array.isArray(senales)) return responder({ error: "Se espera { \"senales\": [ … ] }" }, 400);
  if (senales.length === 0) return responder({ recibidas: 0, resumen: {}, resultados: [] });
  if (senales.length > MAX_SENALES) {
    return responder({ error: `Máximo ${MAX_SENALES} señales por envío; divídalo en partes` }, 413);
  }

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await admin.rpc("crm_recibir_senales", { p_llave: llave, p_senales: senales });
  if (error) {
    // 28000 = llave no válida o fuente desactivada. El resto son errores de formato del envío.
    if (error.code === "28000") return responder({ error: error.message }, 401);
    console.error("crm_recibir_senales", error.code, error.message);
    return responder({ error: error.message }, 400);
  }
  return responder(data);
});
