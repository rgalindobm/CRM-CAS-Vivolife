// CRM CAS · Buscar señales en Fabric.
// Corre la consulta guardada en cada loop contra su modelo semántico de Fabric (Power BI) y entrega
// las personas al CRM, que aplica las reglas y crea los casos. Nadie descarga ni sube archivos.
//
//   POST /functions/v1/crm-fabric      (con la sesión de un administrador)
//   { "regla_id": "…" }                  busca las personas de ese loop
//   { }                                  busca las de todos los loops activos que tienen consulta
//   { "regla_id": "…", "probar": true }  solo cuenta cuántas personas devolvería (no crea nada)
//
// Reglas:
// - Solo un administrador del CRM puede llamarla (o la tarea diaria, con el secreto CRON_SECRETO).
// - Se conecta a Fabric con una cuenta de servicio de solo lectura. Sus credenciales viven en los
//   secretos de la función: FABRIC_TENANT_ID, FABRIC_CLIENT_ID, FABRIC_CLIENT_SECRET.
// - El DPI nunca se guarda: si la consulta trae una columna «dpi», aquí se convierte en un hash
//   (HMAC-SHA256 con el secreto CRM_SAL_DPI) y se descarta. Sin CRM_SAL_DPI, la columna se ignora.
// - Nunca devuelve datos personales al navegador: solo conteos.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const ORIGENES = ["https://crm-cas-vivolife.vercel.app", "http://localhost:3000", "http://localhost:3100"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CAMPOS = new Set(["nombre", "telefono", "telefono2", "correo", "id_externo", "segmento", "ocurrida_en", "llave"]);
const LOTE = 1000;
const MAX_FILAS = 50_000;

function cors(origen: string | null) {
  const permitido = origen && (ORIGENES.includes(origen) || /^https:\/\/(crm-cas-vivolife|my-project)-[a-z0-9-]+\.vercel\.app$/.test(origen));
  return {
    "Access-Control-Allow-Origin": permitido ? origen! : ORIGENES[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

interface Regla {
  id: string; nombre: string; fabric_workspace: string | null; fabric_modelo: string | null; fabric_consulta: string | null;
}
type Fila = Record<string, unknown>;

async function tokenFabric(tenant: string, cliente: string, secreto: string): Promise<string> {
  const r = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials", client_id: cliente, client_secret: secreto,
      scope: "https://analysis.windows.net/powerbi/api/.default",
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error("Fabric rechazó las credenciales de la cuenta de servicio");
  return j.access_token as string;
}

async function consultar(token: string, regla: Regla): Promise<Fila[]> {
  const r = await fetch(
    `https://api.powerbi.com/v1.0/myorg/groups/${regla.fabric_workspace}/datasets/${regla.fabric_modelo}/executeQueries`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ queries: [{ query: regla.fabric_consulta }], serializerSettings: { includeNulls: false } }),
    },
  );
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const detalle = j?.error?.pbi?.error?.details?.[0]?.detail?.value ?? j?.error?.message ?? j?.error?.code ?? `HTTP ${r.status}`;
    throw new Error(r.status === 401 || r.status === 403
      ? "La cuenta de servicio no tiene permiso sobre ese modelo de Fabric"
      : `Fabric no pudo correr la consulta: ${String(detalle).slice(0, 200)}`);
  }
  return (j?.results?.[0]?.tables?.[0]?.rows ?? []) as Fila[];
}

async function hashDpi(valor: unknown, sal: string): Promise<string | null> {
  const digitos = String(valor ?? "").replace(/\D/g, "");
  if (digitos.length < 8) return null;
  const llave = await crypto.subtle.importKey("raw", new TextEncoder().encode(sal), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const firma = await crypto.subtle.sign("HMAC", llave, new TextEncoder().encode(digitos));
  return [...new Uint8Array(firma)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** «tabla[telefono]» o «[telefono]» → «telefono». */
const columna = (nombre: string) => (nombre.match(/\[([^\]]+)\]$/)?.[1] ?? nombre).trim().toLowerCase();

async function armar(fila: Fila, sal: string | undefined): Promise<Fila> {
  const senal: Fila = {};
  const datos: Fila = {};
  for (const [nombre, valor] of Object.entries(fila)) {
    if (valor === null || valor === undefined || valor === "") continue;
    const clave = columna(nombre);
    if (clave === "dpi") {
      const h = sal ? await hashDpi(valor, sal) : null;
      if (h) senal.dpi_hash = h;
    } else if (clave === "monto") {
      const n = Number(valor);
      if (Number.isFinite(n) && n >= 0) senal.monto = n;
    } else if (CAMPOS.has(clave)) {
      senal[clave] = String(valor);
    } else if (["string", "number", "boolean"].includes(typeof valor)) {
      datos[clave] = valor;
    }
  }
  senal.datos = datos;
  return senal;
}

Deno.serve(async (req: Request) => {
  const origen = req.headers.get("Origin");
  const encabezados = { ...cors(origen), "Content-Type": "application/json" };
  const responder = (cuerpo: unknown, estado = 200) => new Response(JSON.stringify(cuerpo), { status: estado, headers: encabezados });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origen) });
  if (req.method !== "POST") return responder({ error: "Método no permitido" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });

  // 1. Quién llama: la tarea diaria (con su secreto) o un administrador con su sesión.
  const cron = Deno.env.get("CRON_SECRETO");
  const esCron = !!cron && req.headers.get("x-crm-cron") === cron;
  if (!esCron) {
    const autorizacion = req.headers.get("Authorization") ?? "";
    const comoUsuario = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: autorizacion } }, auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: yo } = await comoUsuario.rpc("crm_mi_perfil");
    if (!yo || yo.rol !== "admin") return responder({ error: "Solo un administrador puede buscar señales en Fabric" }, 403);
  }

  let cuerpo: { regla_id?: string; probar?: boolean } = {};
  try { cuerpo = (await req.json()) ?? {}; } catch { /* sin cuerpo = todos los loops */ }
  if (cuerpo.regla_id !== undefined && !(typeof cuerpo.regla_id === "string" && UUID.test(cuerpo.regla_id))) {
    return responder({ error: "regla_id no es válido" }, 400);
  }

  // 2. ¿Está conectado Fabric?
  const tenant = Deno.env.get("FABRIC_TENANT_ID"), cliente = Deno.env.get("FABRIC_CLIENT_ID"), secreto = Deno.env.get("FABRIC_CLIENT_SECRET");
  const sal = Deno.env.get("CRM_SAL_DPI");
  if (!tenant || !cliente || !secreto) return responder({ configurado: false });

  // 3. Qué loops.
  let consulta = admin.from("crm_reglas")
    .select("id, nombre, fabric_workspace, fabric_modelo, fabric_consulta")
    .eq("accion", "abrir").not("fabric_consulta", "is", null);
  consulta = cuerpo.regla_id ? consulta.eq("id", cuerpo.regla_id) : consulta.eq("activa", true);
  const { data: reglas, error: errorReglas } = await consulta;
  if (errorReglas) return responder({ error: "No se pudieron leer los loops" }, 500);
  if (!reglas || reglas.length === 0) {
    return responder({ configurado: true, loops: [], aviso: cuerpo.regla_id ? "Este loop no tiene consulta de Fabric" : "Ningún loop activo tiene consulta de Fabric" });
  }

  let token: string;
  try {
    token = await tokenFabric(tenant, cliente, secreto);
  } catch (e) {
    return responder({ configurado: true, error: (e as Error).message }, 502);
  }

  // 4. Un loop a la vez: un loop con error no detiene a los demás.
  const loops: unknown[] = [];
  for (const regla of reglas as Regla[]) {
    try {
      const filas = await consultar(token, regla);
      if (filas.length > MAX_FILAS) throw new Error(`La consulta devuelve ${filas.length} filas; el máximo es ${MAX_FILAS}. Acótela.`);
      const senales = [];
      for (const f of filas) senales.push(await armar(f, sal));
      const validas = senales.filter((s) => s.nombre && s.telefono);
      if (cuerpo.probar) {
        loops.push({
          regla_id: regla.id, nombre: regla.nombre, filas: filas.length, con_nombre_y_telefono: validas.length,
          con_monto: validas.filter((s) => s.monto !== undefined).length,
          con_identificador: validas.filter((s) => s.dpi_hash || s.id_externo).length,
          columnas: filas[0] ? Object.keys(filas[0]).map(columna) : [],
        });
        continue;
      }
      const resumen: Record<string, number> = {};
      for (let i = 0; i < validas.length || i === 0; i += LOTE) {
        const ultimo = i + LOTE >= validas.length;
        const { data, error } = await admin.rpc("crm_senales_de_fabric", { p_regla: regla.id, p_filas: validas.slice(i, i + LOTE), p_cerrar: false });
        if (error) throw new Error(error.message);
        for (const [k, n] of Object.entries((data?.resumen ?? {}) as Record<string, number>)) resumen[k] = (resumen[k] ?? 0) + n;
        if (ultimo) break;
      }
      await admin.from("crm_reglas").update({
        busqueda_en: new Date().toISOString(),
        busqueda_resumen: { filas: filas.length, validas: validas.length, resumen },
      }).eq("id", regla.id);
      loops.push({ regla_id: regla.id, nombre: regla.nombre, filas: filas.length, validas: validas.length, resumen });
    } catch (e) {
      const mensaje = (e as Error).message;
      if (!cuerpo.probar) await admin.rpc("crm_busqueda_fallida", { p_regla: regla.id, p_error: mensaje });
      loops.push({ regla_id: regla.id, nombre: regla.nombre, error: mensaje });
    }
  }
  return responder({ configurado: true, loops });
});
