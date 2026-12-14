// CRM CAS · Genera un acceso de un solo uso (enlace + código) para un usuario del CRM.
// Reemplaza el envío de correo: el administrador o supervisor lo comparte por Teams o WhatsApp.
//
// Reglas:
// - Solo puede llamarla un usuario del CRM activo con rol admin o supervisor.
// - El supervisor solo genera accesos para asesores de sus campañas; el admin, para cualquiera.
// - El usuario destino debe estar activo y registrado en el CRM (cualquier dominio).
// - Queda registrado en el historial (quién, para quién). El token nunca se guarda.
// - La llave service_role la pone Supabase en el entorno de la función; nunca sale de aquí.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const ORIGENES = ["https://crm-cas-vivolife.vercel.app", "http://localhost:3000", "http://localhost:3100"];
const ORIGEN_POR_DEFECTO = ORIGENES[0];
const DOMINIO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function cors(origen: string | null) {
  const permitido = origen && (ORIGENES.includes(origen) || /^https:\/\/crm-cas-vivolife-[a-z0-9-]+\.vercel\.app$/.test(origen));
  return {
    "Access-Control-Allow-Origin": permitido ? origen! : ORIGEN_POR_DEFECTO,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

Deno.serve(async (req: Request) => {
  const origen = req.headers.get("Origin");
  const encabezados = { ...cors(origen), "Content-Type": "application/json" };
  const responder = (cuerpo: unknown, estado = 200) => new Response(JSON.stringify(cuerpo), { status: estado, headers: encabezados });

  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origen) });
  if (req.method !== "POST") return responder({ error: "Método no permitido" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const servicio = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const autorizacion = req.headers.get("Authorization") ?? "";
  if (!autorizacion.startsWith("Bearer ")) return responder({ error: "Inicie sesión de nuevo" }, 401);

  // 1. Quién llama (con su propia sesión: aplica RLS y la función crm_mi_perfil).
  const comoUsuario = createClient(url, anon, {
    global: { headers: { Authorization: autorizacion } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: yo, error: errorYo } = await comoUsuario.rpc("crm_mi_perfil");
  if (errorYo || !yo) return responder({ error: "Sin acceso al CRM" }, 403);
  if (yo.rol !== "admin" && yo.rol !== "supervisor") {
    return responder({ error: "Solo administradores y supervisores pueden generar accesos" }, 403);
  }

  // 2. Para quién.
  let cuerpo: { usuario_id?: string; origen?: string };
  try {
    cuerpo = await req.json();
  } catch {
    return responder({ error: "Solicitud no válida" }, 400);
  }
  if (!cuerpo.usuario_id) return responder({ error: "Falta el usuario" }, 400);

  const admin = createClient(url, servicio, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: destino, error: errorDestino } = await admin
    .from("crm_usuarios")
    .select("id, email, nombre, rol, activo")
    .eq("id", cuerpo.usuario_id)
    .maybeSingle();
  if (errorDestino || !destino) return responder({ error: "Usuario no encontrado" }, 404);
  if (!destino.activo) return responder({ error: "El usuario está inactivo. Actívelo primero." }, 400);
  if (!DOMINIO.test(destino.email)) return responder({ error: "El correo del usuario no es válido" }, 400);
  if (yo.rol === "supervisor" && destino.rol !== "asesor") {
    return responder({ error: "Un supervisor solo puede generar accesos para asesores" }, 403);
  }
  // Un supervisor solo da acceso a asesores de sus campañas (si no, entrando como ese
  // asesor vería campañas que no le corresponden). Lo decide la base de datos.
  const { data: permitido, error: errorPermiso } = await comoUsuario.rpc("crm_puede_generar_acceso", { p_usuario: destino.id });
  if (errorPermiso || permitido !== true) {
    return responder({ error: "Ese asesor trabaja en campañas que usted no supervisa. Pida el acceso al administrador." }, 403);
  }

  // 3. Asegura la cuenta de acceso y genera el enlace de un solo uso.
  // Si ya hay una cuenta SIN confirmar con ese correo (alguien pudo registrarla de antemano con su propia
  // contraseña), se borra y se crea limpia: solo vale una cuenta creada por el administrador.
  const existente = await admin.rpc("crm_cuenta_sin_confirmar", { p_email: destino.email });
  if (existente.data) {
    const borrada = await admin.auth.admin.deleteUser(existente.data as string);
    if (borrada.error) return responder({ error: "No se pudo preparar la cuenta de acceso" }, 500);
  }
  const creado = await admin.auth.admin.createUser({ email: destino.email, email_confirm: true });
  if (creado.error && !/already|registered|exists/i.test(creado.error.message)) {
    return responder({ error: "No se pudo preparar la cuenta de acceso" }, 500);
  }
  const { data: enlace, error: errorEnlace } = await admin.auth.admin.generateLink({ type: "magiclink", email: destino.email });
  if (errorEnlace || !enlace?.properties?.hashed_token) {
    return responder({ error: "No se pudo generar el acceso" }, 500);
  }

  const base = cuerpo.origen && (ORIGENES.includes(cuerpo.origen) || /^https:\/\/crm-cas-vivolife-[a-z0-9-]+\.vercel\.app$/.test(cuerpo.origen))
    ? cuerpo.origen
    : ORIGEN_POR_DEFECTO;
  const acceso = `${base}/auth/confirm?token_hash=${encodeURIComponent(enlace.properties.hashed_token)}&type=magiclink`;

  // 4. Historial (sin el token).
  await admin.from("crm_auditoria").insert({
    usuario_id: yo.id,
    usuario_email: yo.email,
    accion: "generar_acceso",
    entidad: "crm_usuarios",
    entidad_id: destino.id,
    detalle: { para: destino.email, nombre: destino.nombre, rol: destino.rol },
  });

  return responder({
    enlace: acceso,
    codigo: enlace.properties.email_otp ?? null,
    email: destino.email,
    nombre: destino.nombre,
    vence_minutos: 60,
  });
});
