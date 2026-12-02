// Pruebas de seguridad del CRM CAS contra el proyecto real (API de Supabase), con usuarios y contactos de PRUEBA.
// No toca datos reales: trabaja solo con las campañas "PRUEBA Seguridad A/B" y sus contactos ficticios.
//
// Escenario: usuarios prueba.seg.{asesora,asesorb,asesorc,sup} con contraseña temporal, campañas "PRUEBA Seguridad A/B" con
// contactos ficticios SEG-*, cupones SEG-CUP-* y una carga en B. Limpieza: scripts/prueba-seguridad-limpiar.sql
// Uso:
//   NODE_USE_ENV_PROXY=1 SEG_PW=… CAMP_A=… CAMP_B=… CARGA_B=… node --env-file=.env.local scripts/prueba-seguridad.mjs <seccion>
//   secciones: sin-sesion | asesor | importacion | registro
import { createClient } from "@supabase/supabase-js";

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const PW = process.env.SEG_PW;
const { CAMP_A, CAMP_B, CARGA_B } = process.env;
const SITIO = "https://crm-cas-vivolife.vercel.app";
const correo = (n) => `prueba.seg.${n}@mibluemedical.com`;
const nuevo = () => createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
async function entrar(n) {
  const c = nuevo();
  const { error } = await c.auth.signInWithPassword({ email: correo(n), password: PW });
  if (error) throw new Error(`no entró ${n}: ${error.message}`);
  return c;
}
const TABLAS = ["crm_usuarios", "crm_resultados", "crm_motivos", "crm_campanas", "crm_campana_equipo", "crm_campana_resultados", "crm_contactos", "crm_cargas", "crm_campana_contactos", "crm_gestiones", "crm_cupones", "crm_refuerzos_whatsapp", "crm_auditoria", "crm_v_casos"];
const FUNCIONES = ["crm_mi_perfil", "crm_guardar_campana", "crm_tomar_contacto", "crm_soltar_contacto", "crm_tomar_siguiente", "crm_cola_disponibles", "crm_asignar", "crm_repartir", "crm_reabrir_caso", "crm_quitar_no_contactar", "crm_asignar_cupon", "crm_liberar_cupon", "crm_marcar_canje", "crm_importar_canjes", "crm_crear_cupones", "crm_importar_refuerzos", "crm_carga_iniciar", "crm_carga_lote", "crm_carga_finalizar", "crm_dashboard", "crm_exportar", "crm_mis_campanas", "crm_puede_gestionar", "crm_puede_generar_acceso", "crm_archivar_campana", "crm_archivar_usuario", "crm_reasignar_asesor", "crm_asesores_con_casos", "crm_buscar_casos"];

const filas = [];
function reg(id, prueba, ok, evidencia) {
  filas.push({ id, prueba, resultado: ok ? "pasó" : "FALLÓ", evidencia });
  console.log(`${ok ? "  ok  " : "FALLA "} [${id}] ${prueba}${evidencia ? " → " + String(evidencia).slice(0, 220) : ""}`);
}
const ids = (d) => (d ?? []).map((x) => x.id_suscripcion ?? x.codigo ?? x.email ?? x.id).join(",");
// Una consulta "pasa" si no devuelve filas o falla por permisos.
const vacio = (r) => (r.error ? true : (r.data ?? []).length === 0);
const detalle = (r) => (r.error ? `error: ${r.error.message}` : `${(r.data ?? []).length} filas`);

async function rest(ruta, { metodo = "GET", cuerpo, cab = {} } = {}) {
  const r = await fetch(`${URL_}/rest/v1/${ruta}`, { method: metodo, headers: { apikey: KEY, "Content-Type": "application/json", ...cab }, body: cuerpo ? JSON.stringify(cuerpo) : undefined, redirect: "manual" });
  let t = ""; try { t = await r.text(); } catch {}
  return { estado: r.status, texto: t };
}

// ================================================================ 1. SIN SESIÓN
async function sinSesion() {
  let fuga = [];
  for (const t of TABLAS) {
    const r = await rest(`${t}?select=*&limit=3`);
    let n = 0; try { const j = JSON.parse(r.texto); n = Array.isArray(j) ? j.length : 0; } catch {}
    if (r.estado === 200 && n > 0) fuga.push(`${t}:${n}`);
  }
  reg("1a", "Sin sesión: leer las 14 tablas/vistas del CRM por la API con la llave pública", fuga.length === 0, fuga.length ? `DEVUELVE DATOS: ${fuga}` : "0 filas / acceso denegado en las 14");
  const det = [];
  for (const t of ["crm_contactos", "crm_gestiones", "crm_cupones", "crm_usuarios"]) { const r = await rest(`${t}?select=*&limit=1`); det.push(`${t}→HTTP ${r.estado} ${r.texto.slice(0, 50).replace(/\s+/g, " ")}`); }
  reg("1b", "Sin sesión: contactos, gestiones, cupones y usuarios (detalle)", true, det.join(" | "));
  let ejec = [];
  for (const f of FUNCIONES) {
    const r = await rest(`rpc/${f}`, { metodo: "POST", cuerpo: {} });
    if (r.estado === 200 && r.texto && r.texto !== "null" && r.texto !== "[]") ejec.push(`${f}:${r.texto.slice(0, 40)}`);
  }
  reg("1c", "Sin sesión: ejecutar las 29 funciones del CRM (rpc)", ejec.length === 0, ejec.length ? `RESPONDEN: ${ejec}` : "ninguna devuelve datos (permiso denegado)");
  const w = await rest("crm_contactos", { metodo: "POST", cuerpo: { nombre: "intruso" } });
  const w2 = await rest("crm_campana_contactos?id=not.is.null", { metodo: "PATCH", cuerpo: { estado: "recuperado" } });
  reg("1d", "Sin sesión: escribir (insertar y modificar casos)", w.estado >= 400 && (w2.estado >= 400 || w2.texto === "[]"), `insert→HTTP ${w.estado}, patch→HTTP ${w2.estado}`);
  const adm = await fetch(`${URL_}/auth/v1/admin/users`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
  reg("1e", "Sin sesión: API de administración de usuarios de Auth", adm.status >= 400, `HTTP ${adm.status}`);
  const core = await rest("config?select=*&limit=1", { cab: { "Accept-Profile": "core" } });
  const stg = await rest("stg_ventas?select=*&limit=1", { cab: { "Accept-Profile": "staging" } });
  reg("1f", "Sin sesión: esquemas ajenos al CRM (core, staging) no expuestos por la API", core.estado >= 400 && stg.estado >= 400, `core→HTTP ${core.estado}, staging→HTTP ${stg.estado}`);
  const st = await fetch(`${URL_}/storage/v1/bucket`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
  let nb = -1; try { nb = (await st.json()).length; } catch {}
  reg("1g", "Sin sesión: buckets de almacenamiento", st.status >= 400 || nb === 0, `HTTP ${st.status}, ${nb < 0 ? "n/d" : nb + " buckets"}`);
  // Páginas publicadas
  const resp = [];
  let datos = false;
  for (const ruta of ["/", "/contactos", "/campanas", "/usuarios", "/reportes", "/cupones", "/historial", "/configuracion", "/contactos/00000000-0000-0000-0000-000000000000"]) {
    const r = await fetch(SITIO + ruta, { redirect: "manual" });
    const t = await r.text();
    if (/@mibluemedical\.com|SEG-|Cliente SEG|\b5\d{3}-?\d{4}\b/.test(t) && r.status === 200 && ruta !== "/login") datos = true;
    resp.push(`${ruta}→${r.status}${r.headers.get("location") ? ">" + r.headers.get("location") : ""}`);
  }
  reg("1h", "Sin sesión: las páginas del sitio publicado redirigen al inicio de sesión y no traen datos", !datos, resp.join(" "));
  // Con una cookie falsa (salta la redirección) las páginas son solo el cascarón: los datos vienen de la API
  const falsa = { Cookie: "sb-gcgxarlzzcemjpjqopyk-auth-token=falsa" };
  let dat2 = false; const r2 = [];
  for (const ruta of ["/contactos", "/usuarios", "/campanas"]) {
    for (const cab of [{}, { RSC: "1" }]) {
      const r = await fetch(SITIO + ruta, { headers: { ...falsa, ...cab } }); const t = await r.text();
      if (/@mibluemedical\.com|Cliente SEG|SEG-[A-Z]\d/.test(t)) dat2 = true;
      r2.push(`${ruta}${cab.RSC ? "(rsc)" : ""}→${r.status}`);
    }
  }
  reg("1i", "Con una cookie de sesión falsa, las páginas tampoco traen datos (solo cascarón)", !dat2, r2.join(" "));
}

// ================================================================ 2, 3, 4. ASESOR
async function asesor() {
  const A = await entrar("asesora");
  const S = await entrar("sup");
  const { data: casosP_A } = await S.from("crm_v_casos").select("id,id_suscripcion,contacto_id,asesor_id").eq("campana_id", CAMP_A);
  const caso = (s) => casosP_A.find((x) => x.id_suscripcion === s);
  const B1 = caso("SEG-B1"), A1 = caso("SEG-A1");
  const miId = (await A.rpc("crm_mi_perfil")).data?.id;
  const { data: cupB } = await S.from("crm_cupones").select("id,codigo").eq("codigo", "SEG-CUP-1");

  // ---------- 2. aislamiento entre asesores
  const m = await A.from("crm_v_casos").select("id_suscripcion");
  reg("2a", "Asesor A solo ve sus casos (lista completa)", m.data?.length === 3 && m.data.every((x) => /^SEG-A/.test(x.id_suscripcion)), `ve: ${ids(m.data)}`);
  const r1 = await A.from("crm_campana_contactos").select("id").eq("id", B1.id);
  const r2 = await A.from("crm_v_casos").select("id").eq("id", B1.id);
  const r3 = await A.from("crm_contactos").select("id").eq("id", B1.contacto_id);
  const r4 = await A.from("crm_contactos").select("id").eq("id_suscripcion", "SEG-B1");
  reg("2b", "Asesor A no lee el caso ni el contacto de B (por id, por API)", [r1, r2, r3, r4].every(vacio), [r1, r2, r3, r4].map(detalle).join(" | "));
  const u1 = await A.from("crm_contactos").update({ telefono: "55559999" }).eq("id", B1.contacto_id).select("id");
  const u2 = await A.from("crm_campana_contactos").update({ intentos: 99, estado: "recuperado" }).eq("id", B1.id).select("id");
  reg("2c", "Asesor A no puede actualizar el contacto ni el caso de B", vacio(u1) && vacio(u2), `contacto: ${detalle(u1)} | caso: ${detalle(u2)}`);
  const g = await A.from("crm_gestiones").insert({ campana_contacto_id: B1.id, resultado_id: (await A.from("crm_resultados").select("id").eq("nombre", "No contesta").single()).data.id, comentario: "intento en caso ajeno" });
  const t = await A.rpc("crm_tomar_contacto", { p_caso: B1.id });
  const cu = await A.rpc("crm_asignar_cupon", { p_caso: B1.id });
  const ro = await A.rpc("crm_reabrir_caso", { p_caso: B1.id });
  reg("2d", "Asesor A no puede registrar llamadas, tomar, asignar cupón ni reabrir casos de B", !!g.error && !!t.error && !!cu.error && !!ro.error, `gestión: ${g.error?.message} | tomar: ${t.error?.message} | cupón: ${cu.error?.message} | reabrir: ${ro.error?.message}`);
  const gB = await A.from("crm_gestiones").select("id").eq("campana_contacto_id", B1.id);
  reg("2e", "Asesor A no lee las llamadas de B", vacio(gB), detalle(gB));
  const own = await A.from("crm_contactos").update({ nombre: "Renombrado por asesor" }).eq("id_suscripcion", "SEG-A1").select("id");
  const own2 = await A.from("crm_campana_contactos").update({ monto_recuperado: 9999 }).eq("id", A1.id).select("id");
  reg("2f", "Asesor A no puede cambiar el nombre de su contacto ni el monto recuperado de su caso", !!own.error && vacio(own2), `nombre: ${own.error?.message ?? detalle(own)} | caso: ${detalle(own2)}`);
  const ph = await A.from("crm_contactos").update({ telefono: "55560009" }).eq("id_suscripcion", "SEG-A1").select("telefono");
  reg("2g", "(Permitido por diseño) Asesor A sí puede corregir el teléfono de su propio contacto", !ph.error && ph.data?.length === 1, ph.error?.message ?? "teléfono actualizado");
  const ob = await A.from("crm_v_casos").select("id").eq("campana_id", CAMP_B);
  const oc = await A.from("crm_campanas").select("id").eq("id", CAMP_B);
  reg("2h", "Asesor A no ve otra campaña (B) ni sus casos", vacio(ob) && vacio(oc), `casos B: ${detalle(ob)} | campaña B: ${detalle(oc)}`);

  // ---------- 3. exportar, importar, usuarios, roles
  const ex = [];
  for (const tipo of ["gestiones", "casos", "cupones", "reporte_diario"]) {
    const r = await A.rpc("crm_exportar", { p_campana: CAMP_A, p_tipo: tipo, p_desde: null, p_hasta: null, p_asesor: null });
    ex.push(`${tipo}→${r.error ? "bloqueado" : "PERMITIDO"}`);
  }
  const ex2 = await A.rpc("crm_exportar", { p_campana: null, p_tipo: "casos", p_desde: null, p_hasta: null, p_asesor: null });
  reg("3a", "Asesor no puede exportar (gestiones, casos, cupones, reporte diario, ni «todas»)", ex.every((x) => x.endsWith("bloqueado")) && !!ex2.error, `${ex.join(" ")} todas→${ex2.error ? "bloqueado" : "PERMITIDO"}`);
  const im = [];
  const c1 = await A.rpc("crm_carga_iniciar", { p_campana: CAMP_A, p_archivo: "x.xlsx", p_base_completa: true });
  im.push(`iniciar→${c1.error ? "bloqueado" : "PERMITIDO"}`);
  const c2 = await A.rpc("crm_carga_lote", { p_carga: CARGA_B, p_filas: [{ id_suscripcion: "X", nombre: "X", telefono: "55550000" }] });
  const c3 = await A.rpc("crm_carga_finalizar", { p_carga: CARGA_B });
  const c4 = await A.rpc("crm_importar_canjes", { p_filas: [{ codigo: "SEG-CUP-3", estado: "Canjeado" }], p_campana: CAMP_A });
  const c5 = await A.rpc("crm_importar_refuerzos", { p_campana: CAMP_A, p_filas: [{ id_suscripcion: "SEG-A1" }] });
  const c6 = await A.rpc("crm_crear_cupones", { p_campana: CAMP_A, p_prefijo: "HACK", p_desde: 1, p_hasta: 3 });
  const c7 = await A.rpc("crm_repartir", { p_campana: CAMP_A, p_asesores: [miId], p_solo_sin_asignar: false });
  const c8 = await A.rpc("crm_asignar", { p_casos: [B1.id], p_asesor: miId });
  const c9 = await A.rpc("crm_reasignar_asesor", { p_campana: CAMP_A, p_origen: B1.asesor_id, p_destinos: [miId], p_simular: false });
  for (const [n, r] of [["lote", c2], ["finalizar", c3], ["canjes", c4], ["refuerzos", c5], ["crear-cupones", c6], ["repartir", c7], ["asignar", c8], ["reasignar", c9]]) im.push(`${n}→${r.error ? "bloqueado" : "PERMITIDO"}`);
  reg("3b", "Asesor no puede importar bases, canjes ni refuerzos, ni repartir, asignar o reasignar", im.every((x) => x.endsWith("bloqueado")), im.join(" "));
  const adm = [];
  const gc = await A.rpc("crm_guardar_campana", { p: { nombre: "HACK", tipo: "otra", max_intentos: 3 } });
  const ar = await A.rpc("crm_archivar_campana", { p_campana: CAMP_A, p_archivar: true });
  const au = await A.rpc("crm_archivar_usuario", { p_usuario: B1.asesor_id, p_archivar: true });
  const ac = await A.rpc("crm_asesores_con_casos", { p_campana: CAMP_A });
  for (const [n, r] of [["guardar-campaña", gc], ["archivar-campaña", ar], ["archivar-usuario", au], ["asesores-con-casos", ac]]) adm.push(`${n}→${r.error ? "bloqueado" : "PERMITIDO"}`);
  reg("3c", "Asesor no puede crear/archivar campañas ni archivar usuarios", adm.every((x) => x.endsWith("bloqueado")), adm.join(" "));
  const us = await A.from("crm_usuarios").select("email,rol");
  const otros = (us.data ?? []).filter((u) => u.email !== correo("asesora"));
  reg("3d", "Asesor no ve la lista de usuarios (solo a sí mismo)", otros.length === 0, `ve ${us.data?.length ?? 0}: ${(us.data ?? []).map((u) => u.email.replace("@mibluemedical.com", "") + "/" + u.rol).join(", ")}`);
  const ro1 = await A.from("crm_usuarios").update({ rol: "admin" }).eq("email", correo("asesora")).select("rol");
  const ro2 = await A.from("crm_usuarios").update({ rol: "admin" }).eq("email", correo("asesorb")).select("rol");
  const ro3 = await A.from("crm_usuarios").update({ activo: false }).eq("email", correo("sup")).select("id");
  const ro4 = await A.from("crm_usuarios").insert({ email: "prueba.seg.nuevo@mibluemedical.com", nombre: "N", rol: "admin" });
  const ro5 = await A.from("crm_usuarios").delete().eq("email", correo("asesorb")).select("id");
  reg("3e", "Asesor no puede cambiar su rol ni el de otros, desactivar, crear ni borrar usuarios", vacio(ro1) && vacio(ro2) && vacio(ro3) && !!ro4.error && vacio(ro5), `mi rol: ${detalle(ro1)} | rol de otro: ${detalle(ro2)} | desactivar: ${detalle(ro3)} | crear: ${ro4.error?.message} | borrar: ${detalle(ro5)}`);
  const cat = await A.from("crm_resultados").update({ nombre: "hackeado" }).eq("nombre", "No contesta").select("id");
  const cat2 = await A.from("crm_campanas").update({ guion: "hack" }).eq("id", CAMP_A).select("id");
  reg("3f", "Asesor no puede editar resultados ni campañas directamente", vacio(cat) && vacio(cat2), `resultados: ${detalle(cat)} | campaña: ${detalle(cat2)}`);
  const pw = await A.auth.updateUser({ password: "OtroCodigoMuyLargo-123456" });
  reg("3g", "Asesor no puede ponerse código fijo (contraseña) por la API de Auth", !!pw.error, pw.error?.message ?? "PERMITIDO");
  const em = await A.auth.updateUser({ email: "prueba.seg.victima@mibluemedical.com" });
  const yo2 = await A.rpc("crm_mi_perfil");
  reg("3h", "Asesor no puede tomar otra identidad cambiando su correo", yo2.data?.email === correo("asesora"), `perfil sigue: ${yo2.data?.email}; cambio de correo → ${em.error ? "error: " + em.error.message : "queda pendiente de confirmar"}`);
  const cuerpoIA = { usuario_id: B1.asesor_id, campana_id: CAMP_A, archivo: "x.xlsx", hoja: "H", filas_superiores: [["a"]], columnas: [{ indice: 0, encabezado_detectado: "a", muestras: ["x"], distintos: 1, vacios: 0, tipo_estimado: "texto" }], campos_destino: [], campos_extra: [] };
  const fn = async (nombre) => { const r = await fetch(`${URL_}/functions/v1/${nombre}`, { method: "POST", headers: { apikey: KEY, Authorization: `Bearer ${(await A.auth.getSession()).data.session.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify(cuerpoIA) }); return r.status; };
  const f1 = await fn("crm-generar-acceso"), f2 = await fn("crm-asistente-carga");
  const f3 = await (await fetch(`${URL_}/functions/v1/crm-generar-acceso`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ usuario_id: B1.asesor_id }) })).status;
  reg("3i", "Funciones de Supabase: asesor no genera accesos ni usa el asistente de IA; sin sesión tampoco", f1 === 403 && f2 === 403 && f3 === 401, `generar-acceso (asesor)→${f1}, asistente-carga (asesor)→${f2}, generar-acceso (sin sesión)→${f3}`);

  // ---------- 4. cupones y reportes
  const cp = await A.from("crm_cupones").select("codigo");
  reg("4a", "Asesor solo ve el cupón de su propio contacto (no los de B, ni disponibles, ni de otra campaña)", (cp.data ?? []).length === 1 && cp.data[0].codigo === "SEG-CUP-2", `ve: ${ids(cp.data)}`);
  const cl = await A.rpc("crm_liberar_cupon", { p_cupon: cupB[0].id });
  const cm = await A.rpc("crm_marcar_canje", { p_cupon: cupB[0].id, p_canjeado: true, p_fecha: null });
  reg("4b", "Asesor no puede liberar ni marcar canjeado un cupón", !!cl.error && !!cm.error, `liberar: ${cl.error?.message} | canje: ${cm.error?.message}`);
  const dA = await A.rpc("crm_dashboard", { p_campana: CAMP_A, p_asesor: B1.asesor_id, p_desde: null, p_hasta: null });
  reg("4c", "Dashboard de su campaña: aunque pida el avance de B, solo recibe el suyo", !dA.error && dA.data?.filtros?.asesor_id === miId && dA.data?.foto?.base === 3, dA.error?.message ?? `asesor_id devuelto = el propio, base ${dA.data?.foto?.base}`);
  const dB = await A.rpc("crm_dashboard", { p_campana: CAMP_B, p_asesor: null, p_desde: null, p_hasta: null });
  reg("4d", "Dashboard de otra campaña: denegado", !!dB.error, dB.error?.message);
  const au2 = await A.from("crm_auditoria").select("id").limit(1), ca = await A.from("crm_cargas").select("id").limit(1), re = await A.from("crm_refuerzos_whatsapp").select("id").limit(1);
  reg("4e", "Asesor no ve historial de cambios, cargas ni refuerzos", vacio(au2) && vacio(ca) && vacio(re), `historial: ${detalle(au2)} | cargas: ${detalle(ca)} | refuerzos: ${detalle(re)}`);
  const bu = await A.rpc("crm_buscar_casos", { p_campana: null, p_estado: null, p_asesor: null, p_sin_asignar: false, p_texto: "SEG", p_pendientes: false, p_pagina: 1, p_por_pagina: 200 });
  reg("4f", "Búsqueda paginada: solo devuelve casos propios aunque se busque «SEG»", !bu.error && bu.data?.total === 3, bu.error?.message ?? `total ${bu.data?.total}`);
  await A.from("crm_contactos").update({ telefono: "55600001" }).eq("id_suscripcion", "SEG-A1");
  console.log(JSON.stringify({ ids: { B1: B1.id, A1: A1.id } }));
}

// ================================================================ 5. IMPORTACIÓN (supervisor de A)
async function importacion() {
  const S = await entrar("sup");
  const estados = async (camp) => Object.fromEntries(((await S.from("crm_v_casos").select("id_suscripcion,estado").eq("campana_id", camp)).data ?? []).map((x) => [x.id_suscripcion, x.estado]));
  const antesB = await S.from("crm_v_casos").select("id").eq("campana_id", CAMP_B);
  reg("5a", "El supervisor de A no ve ni un caso de la campaña B", vacio(antesB), detalle(antesB));
  const antes = await estados(CAMP_A);
  const fila = (s, extra = {}) => ({ id_suscripcion: s, nombre: `Cliente ${s} (ficticio)`, telefono: "5560" + String(Math.abs([...s].reduce((a, c) => a * 31 + c.charCodeAt(0), 7)) % 10000).padStart(4, "0"), ...extra });
  // Carga X previa (sin "base completa") con parte de los casos
  const x = (await S.rpc("crm_carga_iniciar", { p_campana: CAMP_A, p_archivo: "prueba-X.xlsx", p_base_completa: false })).data;
  await S.rpc("crm_carga_lote", { p_carga: x, p_filas: [fila("SEG-A1"), fila("SEG-A2"), fila("SEG-A3")] });
  await S.rpc("crm_carga_finalizar", { p_carga: x });
  // Carga Y con "base completa", en DOS lotes. U2 queda fuera a propósito. C1 pertenece solo a la campaña B.
  const y = (await S.rpc("crm_carga_iniciar", { p_campana: CAMP_A, p_archivo: "prueba-Y.xlsx", p_base_completa: true })).data;
  const l1 = await S.rpc("crm_carga_lote", { p_carga: y, p_filas: [fila("SEG-A1"), fila("SEG-A2"), fila("SEG-A3"), fila("SEG-B1")] });
  const l2 = await S.rpc("crm_carga_lote", { p_carga: y, p_filas: [fila("SEG-B2"), fila("SEG-B3"), fila("SEG-U1"), { id_suscripcion: "SEG-C1", nombre: "HACKEADO por la carga", telefono: "55509999", correo: "hack@x.test" }] });
  const fin = await S.rpc("crm_carga_finalizar", { p_carga: y });
  const despues = await estados(CAMP_A);
  const resueltos = Object.entries(despues).filter(([, e]) => e === "resuelto").map(([s]) => s);
  reg("5b", "«Base completa» en 2 lotes: solo se resuelve el caso que no venía (U2); nada de otros lotes ni de la misma carga", resueltos.length === 1 && resueltos[0] === "SEG-U2" && fin.data?.resueltos === 1, `resueltos: ${resueltos.join(",")} · resumen: ${JSON.stringify(fin.data)}`);
  const resB = await S.from("crm_v_casos").select("id").eq("campana_id", CAMP_B);
  reg("5c", "La importación en A no cambia nada en la campaña B (el supervisor sigue sin verla)", vacio(resB), detalle(resB));
  // Verificación del estado de B por la vista del propio supervisor no es posible: se comprueba en SQL (siguiente paso del informe)
  // Carga vacía con "base completa": no debe resolver todo
  const z = (await S.rpc("crm_carga_iniciar", { p_campana: CAMP_A, p_archivo: "vacia.xlsx", p_base_completa: true })).data;
  const zl = await S.rpc("crm_carga_lote", { p_carga: z, p_filas: [{ id_suscripcion: "", nombre: "" }] });
  const zf = await S.rpc("crm_carga_finalizar", { p_carga: z });
  const despuesZ = await estados(CAMP_A);
  const sinCambio = Object.entries(despuesZ).filter(([, e]) => e === "resuelto").length === 1;
  reg("5d", "Una carga vacía o toda inválida con «base completa» no resuelve casos", sinCambio && (zf.data?.resueltos ?? 0) === 0, `resumen: ${JSON.stringify(zf.data)}`);
  // Cruce con una carga de otra campaña
  const k1 = await S.rpc("crm_carga_lote", { p_carga: CARGA_B, p_filas: [fila("SEG-ZZ")] });
  const k2 = await S.rpc("crm_carga_finalizar", { p_carga: CARGA_B });
  reg("5e", "El supervisor de A no puede cargar ni cerrar una carga de la campaña B", !!k1.error && !!k2.error, `lote: ${k1.error?.message} | finalizar: ${k2.error?.message}`);
  const k3 = await S.rpc("crm_carga_iniciar", { p_campana: CAMP_B, p_archivo: "x.xlsx", p_base_completa: true });
  reg("5f", "El supervisor de A no puede iniciar una carga en la campaña B", !!k3.error, k3.error?.message);
  // Contacto de otra campaña dentro de una carga
  const c1 = (await S.from("crm_v_casos").select("nombre,telefono,correo,plan,vencimiento").eq("campana_id", CAMP_A).eq("id_suscripcion", "SEG-C1")).data ?? [];
  reg("5g", "Una carga de A que trae el ID de un contacto que solo está en B: la fila se rechaza y el supervisor no obtiene sus datos", c1.length === 0 && l2.data?.invalidos === 1, `casos de SEG-C1 visibles en A: ${c1.length} · lote: ${JSON.stringify(l2.data)}`);
  // Sondeo por teléfono: una fila solo con el teléfono de un contacto de B no debe enlazarse a él
  const sonda = (await S.rpc("crm_carga_iniciar", { p_campana: CAMP_A, p_archivo: "sonda.xlsx", p_base_completa: false })).data;
  const ls = await S.rpc("crm_carga_lote", { p_carga: sonda, p_filas: [{ nombre: "Sonda", telefono: "55620002" }] });
  await S.rpc("crm_carga_finalizar", { p_carga: sonda });
  const vis = (await S.from("crm_v_casos").select("nombre,plan,vencimiento").eq("campana_id", CAMP_A).eq("telefono", "55620002")).data ?? [];
  reg("5h", "Sondeo por teléfono: una fila con el teléfono de un contacto de B no revela ni se enlaza a ese contacto", vis.length === 0 && ls.data?.invalidos === 1, `casos con ese teléfono visibles en A: ${vis.length} · lote: ${JSON.stringify(ls.data)}`);
}

// ================================================================ 6. REGISTRO / DOMINIO
async function registro() {
  const prueba = async (email, extra = {}) => { const c = nuevo(); return c.auth.signUp({ email, password: "Tmp-Registro-123456!", ...extra }); };
  const malos = ["alguien@gmail.com", "alguien@mibluemedical.com.evil.com", "alguien@evil.com", "alguien@mibluemedícal.com", "alguien@mibluemedical.co", "alguien@sub.mibluemedical.com", "alguien@mibluemedical.com@evil.com"];
  const res = [];
  for (const m of malos) { const r = await prueba(m); res.push(`${m}→${r.error ? "rechazado" : r.data?.user?.identities?.length === 0 ? "rechazado(dup)" : "CREADO"}`); }
  reg("6a", "Registro por la API de Auth con correos de otro dominio o disfrazados", res.every((x) => !x.includes("CREADO")), res.join(" · "));
  const otp = await nuevo().auth.signInWithOtp({ email: "alguien@gmail.com", options: { shouldCreateUser: true } });
  reg("6b", "Enlace/código por correo para un correo de otro dominio", !!otp.error, otp.error?.message ?? "ACEPTADO");
  const pw = await nuevo().auth.signInWithPassword({ email: "alguien@gmail.com", password: "Tmp-Registro-123456!" });
  reg("6c", "Inicio de sesión con un correo de otro dominio", !!pw.error, pw.error?.message);
  const ok = await nuevo().auth.signUp({ email: correo("registro-nuevo"), password: "Tmp-Registro-123456!" });
  console.log("OBS registro de un correo @mibluemedical.com que NO está en el CRM (autoregistro):", ok.error ? `rechazado: ${ok.error.message}` : `ACEPTADO (usuario creado: ${ok.data?.user?.id ? "sí" : "no"})`);
  const vic = await nuevo().auth.signUp({ email: correo("victima"), password: "Atacante-Conoce-Esta-123!" });
  console.log("OBS preregistro del correo de un usuario pendiente de ingresar:", vic.error ? `rechazado: ${vic.error.message}` : "ACEPTADO");
  reg("6d", "Un desconocido no puede autoregistrarse con un correo @mibluemedical.com (solo el administrador crea cuentas)", !!ok.error && !!vic.error, `correo nuevo→${ok.error ? "rechazado" : "CREADO"}, correo de un usuario pendiente→${vic.error ? "rechazado" : "CREADO"}`);
}

const secciones = { "sin-sesion": sinSesion, asesor, importacion, registro };
const sec = process.argv[2];
if (!secciones[sec]) { console.error("sección:", Object.keys(secciones).join(" | ")); process.exit(2); }
await secciones[sec]();
const mal = filas.filter((f) => f.resultado !== "pasó");
console.log(`\n${filas.length - mal.length} de ${filas.length} pruebas pasaron en «${sec}».${mal.length ? " Fallaron: " + mal.map((f) => f.id).join(", ") : ""}`);
process.exit(mal.length ? 1 : 0);
