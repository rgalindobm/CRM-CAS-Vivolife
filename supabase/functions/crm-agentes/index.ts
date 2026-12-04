// CRM CAS · API de agentes.
// Un canal agéntico (agente de voz, agente de WhatsApp, marcador automático) trabaja los casos que el
// CRM le asignó, igual que un asesor: pide el siguiente, registra lo que pasó y, si no puede, escala.
//
//   POST /functions/v1/crm-agentes
//   x-crm-llave: <llave del canal>            (se genera en el CRM: Señales → Canales y escalamiento)
//
//   { "accion": "siguiente", "campana_id": "…opcional…" }
//       → { "caso": { caso_id, persona{nombre, telefono}, motivo_contacto, datos, guion, historial,
//                     resultados[], motivos[], destinos_escalamiento[] } }
//       → { "caso": null, "motivo": "sin_casos" | "fuera_de_horario" }
//
//   { "accion": "resultado", "caso_id": "…", "resultado": "Nombre del resultado" | "categoria": "contactado",
//     "comentario": "…", "motivo": "…", "proxima_fecha": "2026-12-05T15:00:00-06:00",
//     "detalle": { "duracion_seg": 95, "grabacion": "https://…" },
//     "escalar": true, "escalar_motivo": "…", "escalar_a": "Nombre del destino (vacío = cola del equipo)" }
//       → { "gestion_id": "…", "estado": "en_gestion", "escalado": false }
//
//   { "accion": "lote", "loop_id": "…opcional…", "campana_id": "…opcional…", "max": 200 }
//       Para proveedores que trabajan por campañas (suben una audiencia y llaman en su horario).
//       → { "casos": [ { caso_id, nombre, telefono, producto, loop, segmento, monto_mensual, datos } ],
//           "reservado_hasta": "…", "horario": { desde, hasta, domingos, zona } }
//       Cada resultado se devuelve después con "accion": "resultado" y el mismo caso_id.
//       "detalle": { "exitoso": true } pasa el caso a la bandeja humana si el loop así lo define.
//
//   { "accion": "soltar", "caso_id": "…" }     (falló por un problema técnico: vuelve a la fila)
//       → { "soltado": true }
//
// Reglas:
// - No usa sesión de usuario: se despliega con --no-verify-jwt y se autentica con la llave del canal.
// - El canal solo ve y toca los casos que tiene asignados, dentro de su horario.
// - Toda la lógica vive en la base: crm_agente_siguiente, crm_agente_resultado, crm_agente_soltar.
// - La llave service_role la pone Supabase en el entorno de la función; nunca sale de aquí.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const MAX_CUERPO = 200_000; // bytes
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ENCABEZADOS = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const responder = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: ENCABEZADOS });

Deno.serve(async (req: Request) => {
  // Es de servidor a servidor: no se atiende a navegadores (sin CORS).
  if (req.method !== "POST") return responder({ error: "Método no permitido" }, 405);

  const llave = (req.headers.get("x-crm-llave") ?? "").trim();
  if (!/^crmc_[0-9a-f]{64}$/.test(llave)) return responder({ error: "Falta la llave del canal o no es válida" }, 401);

  let cuerpo: Record<string, unknown>;
  try {
    const texto = await req.text();
    if (texto.length > MAX_CUERPO) return responder({ error: "Solicitud demasiado grande" }, 413);
    cuerpo = JSON.parse(texto);
  } catch {
    return responder({ error: "El cuerpo no es JSON válido" }, 400);
  }
  if (!cuerpo || typeof cuerpo !== "object" || Array.isArray(cuerpo)) return responder({ error: "Solicitud no válida" }, 400);

  const { accion, caso_id: caso, campana_id: campana, loop_id: loop, max, ...resto } = cuerpo;
  if (loop !== undefined && loop !== null && !(typeof loop === "string" && UUID.test(loop))) {
    return responder({ error: "loop_id no es válido" }, 400);
  }
  if (campana !== undefined && campana !== null && !(typeof campana === "string" && UUID.test(campana))) {
    return responder({ error: "campana_id no es válido" }, 400);
  }
  if (accion !== "siguiente" && accion !== "lote" && !(typeof caso === "string" && UUID.test(caso))) {
    return responder({ error: accion === "resultado" || accion === "soltar" ? "Falta caso_id" : "Acción no reconocida" }, 400);
  }

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const consulta =
    accion === "siguiente"
      ? admin.rpc("crm_agente_siguiente", { p_llave: llave, p_campana: campana ?? null })
      : accion === "lote"
        ? admin.rpc("crm_agente_lote", {
            p_llave: llave, p_campana: campana ?? null, p_regla: loop ?? null,
            p_max: typeof max === "number" && Number.isInteger(max) ? max : 200,
          })
      : accion === "resultado"
        ? admin.rpc("crm_agente_resultado", { p_llave: llave, p_caso: caso, p: resto })
        : accion === "soltar"
          ? admin.rpc("crm_agente_soltar", { p_llave: llave, p_caso: caso })
          : null;
  if (!consulta) return responder({ error: "Acción no reconocida (siguiente, lote, resultado o soltar)" }, 400);

  const { data, error } = await consulta;
  if (error) {
    // 28000 = llave no válida o canal desactivado. 42501 = el caso no es de este canal.
    if (error.code === "28000") return responder({ error: error.message }, 401);
    if (error.code === "42501") return responder({ error: error.message }, 403);
    // El resto son reglas de negocio (falta comentario, resultado no disponible, etc.): el agente debe corregir.
    return responder({ error: error.message }, 422);
  }
  return responder(accion === "soltar" ? { soltado: data === true } : data);
});
