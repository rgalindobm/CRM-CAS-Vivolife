// Barrido de permisos por rol contra Supabase real (RLS + funciones).
//
// Escenario (lo crea scripts/prueba-permisos-preparar.sql y lo borra scripts/prueba-permisos-limpiar.sql):
//   Campaña P1: supervisor S1, asesor X.   Campaña P2: supervisor S2, asesor Y.
//   Un contacto "compartido" está en P1 (asignado a X) y en P2 (asignado a Y).
//   Admin A no está en ningún equipo.
// Uso:
//   NODE_USE_ENV_PROXY=1 E2E_PASSWORD=… node --env-file=.env.local scripts/prueba-permisos.mjs
import { createClient } from "@supabase/supabase-js";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const PW = process.env.E2E_PASSWORD;
const correo = (n) => `prueba.perm.${n}@mibluemedical.com`;

const resultados = [];
function ok(nombre, condicion, detalle = "") {
  resultados.push(!!condicion);
  console.log(`${condicion ? "  ok  " : "FALLA "} ${nombre}${condicion ? "" : ` → ${String(detalle).slice(0, 300)}`}`);
}
async function entrar(n) {
  const c = createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email: correo(n), password: PW });
  if (error) throw new Error(`No entró ${n}: ${error.message}`);
  return c;
}
const rpc = async (c, fn, args = {}) => {
  const { data, error } = await c.rpc(fn, args);
  return { data, error: error?.message ?? null };
};
const filas = async (c, tabla, columnas = "*") => {
  const { data, error } = await c.from(tabla).select(columnas);
  if (error) throw new Error(`${tabla}: ${error.message}`);
  return data;
};

const A = await entrar("admin");
const S1 = await entrar("sup1");
const S2 = await entrar("sup2");
const X = await entrar("asesorx");
const Y = await entrar("asesory");

const todas = await filas(A, "crm_campanas", "id,nombre");
const P1 = todas.find((c) => c.nombre === "PRUEBA PERMISOS P1").id;
const P2 = todas.find((c) => c.nombre === "PRUEBA PERMISOS P2").id;
const reales = todas.filter((c) => !c.nombre.startsWith("PRUEBA")).map((c) => c.id);
const casosA = await filas(A, "crm_v_casos", "id,campana_id,id_suscripcion,asesor_id,contacto_id");
const caso = (camp, idSus) => casosA.find((k) => k.campana_id === camp && k.id_suscripcion === idSus);
const usuarios = await filas(A, "crm_usuarios", "id,email");
const uid = (n) => usuarios.find((u) => u.email === correo(n)).id;
const noContesta = (await filas(A, "crm_resultados", "id,nombre")).find((r) => r.nombre === "No contesta").id;

// Llamadas de prueba: Y llama al contacto compartido en P2, X lo llama en P1.
const gY = await Y.from("crm_gestiones").insert({ campana_contacto_id: caso(P2, "PERM-COMP").id, resultado_id: noContesta, comentario: "Llamada de Y en P2 (prueba)" });
const gX = await X.from("crm_gestiones").insert({ campana_contacto_id: caso(P1, "PERM-COMP").id, resultado_id: noContesta, comentario: "Llamada de X en P1 (prueba)" });
ok("Preparación: cada asesor registra una llamada en su caso", !gY.error && !gX.error, gY.error?.message ?? gX.error?.message);

// ---------------------------------------------------------------- Administrador
{
  const camp = await filas(A, "crm_campanas", "id");
  ok("Admin ve todas las campañas (reales y de prueba)", camp.length === todas.length && reales.length > 0);
  const d = await rpc(A, "crm_dashboard", { p_campana: P2, p_asesor: null, p_desde: null, p_hasta: null });
  ok("Admin ve el dashboard completo de cualquier campaña", d.data?.foto?.base === 2, d.error);
}

// ---------------------------------------------------------------- Asesor X (P1)
{
  const camp = (await filas(X, "crm_campanas", "id")).map((c) => c.id);
  ok("Asesor ve solo las campañas de su equipo", camp.length === 1 && camp[0] === P1, JSON.stringify(camp));
  const casos = await filas(X, "crm_v_casos", "id,asesor_id,campana_id");
  ok("Asesor ve solo sus casos asignados", casos.length === 2 && casos.every((k) => k.asesor_id === uid("asesorx")), JSON.stringify(casos));
  const cont = await filas(X, "crm_contactos", "id_suscripcion");
  ok("Asesor ve solo sus contactos", cont.length === 2 && cont.every((k) => ["PERM-COMP", "PERM-X1"].includes(k.id_suscripcion)), JSON.stringify(cont));
  const gest = await filas(X, "crm_gestiones", "comentario,campana_id");
  ok("Asesor NO ve llamadas de otra campaña aunque sea el mismo cliente", gest.length === 1 && gest[0].campana_id === P1, JSON.stringify(gest));
  const usu = (await filas(X, "crm_usuarios", "email")).map((u) => u.email);
  ok("Asesor ve solo a su equipo (no a usuarios de otras campañas)", usu.includes(correo("sup1")) && !usu.includes(correo("asesory")) && !usu.includes(correo("sup2")), JSON.stringify(usu));
  ok("Asesor no ve historial, cargas ni refuerzos ajenos", (await filas(X, "crm_auditoria", "id")).length === 0 && (await filas(X, "crm_cargas", "id")).length === 0);
  const d2 = await rpc(X, "crm_dashboard", { p_campana: P2, p_asesor: null, p_desde: null, p_hasta: null });
  ok("Asesor no puede ver el dashboard de otra campaña", !!d2.error);
  const d1 = await rpc(X, "crm_dashboard", { p_campana: P1, p_asesor: uid("asesorx"), p_desde: null, p_hasta: null });
  ok("En su campaña, el asesor solo ve sus propios números", d1.data?.foto?.base === 2 && d1.data.filtros.asesor_id === uid("asesorx"), JSON.stringify(d1.data?.foto?.base));
  ok("Asesor no puede exportar", !!(await rpc(X, "crm_exportar", { p_campana: P1, p_tipo: "gestiones", p_desde: null, p_hasta: null, p_asesor: null })).error);
  const t = await rpc(X, "crm_tomar_contacto", { p_caso: caso(P2, "PERM-Y1").id });
  ok("Asesor no puede abrir un caso de otra campaña", !!t.error, JSON.stringify(t.data));
  const g = await X.from("crm_gestiones").insert({ campana_contacto_id: caso(P2, "PERM-Y1").id, resultado_id: noContesta, comentario: "Intento ajeno" });
  ok("Asesor no puede registrar llamadas en casos ajenos", !!g.error);
  const up = await X.from("crm_campana_contactos").update({ intentos: 0 }).eq("id", caso(P1, "PERM-X1").id).select("id");
  ok("Nadie puede editar un caso directamente (ni su intento ni su estado)", !!up.error || (up.data ?? []).length === 0);
  ok("Asesor no ve las campañas reales", (await filas(X, "crm_campanas", "id")).every((c) => !reales.includes(c.id)));
}

// ---------------------------------------------------------------- Supervisor S1 (P1)
{
  const camp = (await filas(S1, "crm_campanas", "id")).map((c) => c.id);
  ok("Supervisor ve solo las campañas de su equipo", camp.length === 1 && camp[0] === P1, JSON.stringify(camp));
  ok("Supervisor NO ve las campañas reales donde no está", !camp.some((c) => reales.includes(c)));
  const casos = await filas(S1, "crm_v_casos", "campana_id");
  ok("Supervisor ve todos los casos de su campaña y ninguno de otras", casos.length === 3 && casos.every((k) => k.campana_id === P1), casos.length);
  const cont = (await filas(S1, "crm_contactos", "id_suscripcion")).map((k) => k.id_suscripcion);
  ok("Supervisor ve los contactos de su campaña y no los de otras", cont.length === 3 && !cont.includes("PERM-Y1"), JSON.stringify(cont));
  const gest = await filas(S1, "crm_gestiones", "campana_id");
  ok("Supervisor ve solo las llamadas de su campaña", gest.length === 1 && gest[0].campana_id === P1, JSON.stringify(gest));
  ok("Supervisor no ve el dashboard de otra campaña", !!(await rpc(S1, "crm_dashboard", { p_campana: P2, p_asesor: null, p_desde: null, p_hasta: null })).error);
  ok("Supervisor no exporta otra campaña", !!(await rpc(S1, "crm_exportar", { p_campana: P2, p_tipo: "gestiones", p_desde: null, p_hasta: null, p_asesor: null })).error);
  const e = await rpc(S1, "crm_exportar", { p_campana: null, p_tipo: "casos", p_desde: null, p_hasta: null, p_asesor: null });
  ok('Exportar "todas" le trae solo sus campañas', !e.error && e.data.filas.length === 3 && e.data.filas.every((f) => f.campana === "PRUEBA PERMISOS P1"), e.error ?? e.data?.filas?.length);
  ok("Supervisor no reparte en otra campaña", !!(await rpc(S1, "crm_repartir", { p_campana: P2, p_asesores: [uid("asesorx")], p_solo_sin_asignar: true })).error);
  ok("Supervisor no asigna casos de otra campaña", !!(await rpc(S1, "crm_asignar", { p_casos: [caso(P2, "PERM-Y1").id], p_asesor: uid("asesorx") })).error);
  ok("Supervisor no carga bases en otra campaña", !!(await rpc(S1, "crm_carga_iniciar", { p_campana: P2, p_archivo: "x.xlsx", p_base_completa: false })).error);
  ok("Supervisor no importa canjes sin elegir campaña", !!(await rpc(S1, "crm_importar_canjes", { p_filas: [], p_campana: null })).error);
  const cup = await filas(S1, "crm_cupones", "campana_id");
  ok("Supervisor ve solo cupones de su campaña", cup.length === 2 && cup.every((q) => q.campana_id === P1), cup.length);
  const cupP2 = (await filas(A, "crm_cupones", "id,campana_id")).find((q) => q.campana_id === P2);
  ok("Supervisor no marca canjes de otra campaña", !!(await rpc(S1, "crm_marcar_canje", { p_cupon: cupP2.id, p_canjeado: true, p_fecha: null })).error);
  const r = await S1.from("crm_refuerzos_whatsapp").insert({ campana_id: P2, contacto_id: caso(P2, "PERM-Y1").contacto_id, fecha_envio: "2026-12-01" });
  ok("Supervisor no registra refuerzos en otra campaña", !!r.error);
  const rep = await rpc(S1, "crm_repartir", { p_campana: P1, p_asesores: [uid("asesorx")], p_solo_sin_asignar: true });
  ok("Supervisor sí reparte en su campaña", !rep.error && rep.data === 1, rep.error);
  ok("Supervisor puede generar acceso para su asesor", (await rpc(S1, "crm_puede_generar_acceso", { p_usuario: uid("asesorx") })).data === true);
  ok("Supervisor NO puede generar acceso para un asesor de otra campaña", (await rpc(S1, "crm_puede_generar_acceso", { p_usuario: uid("asesory") })).data === false);
  ok("Supervisor NO puede generar acceso para otro supervisor o admin", (await rpc(S1, "crm_puede_generar_acceso", { p_usuario: uid("sup2") })).data === false && (await rpc(S1, "crm_puede_generar_acceso", { p_usuario: uid("admin") })).data === false);
  const aud = await filas(S1, "crm_auditoria", "usuario_email,entidad,entidad_id");
  ok("En el historial, el supervisor ve lo suyo y lo de su campaña, nada de otras", aud.length > 0 && aud.every((h) => h.usuario_email === correo("sup1") || h.entidad_id === P1), JSON.stringify(aud.slice(0, 3)));
  const cambio = await S1.from("crm_usuarios").update({ rol: "admin" }).eq("id", uid("sup1")).select("id");
  ok("Supervisor no puede subirse de rol", !!cambio.error || (cambio.data ?? []).length === 0);
  const mis = (await rpc(S1, "crm_mis_campanas")).data ?? [];
  ok('"Mis campañas" del supervisor devuelve solo P1', mis.length === 1 && mis[0].id === P1, JSON.stringify(mis));
}

// ---------------------------------------------------------------- Supervisor S2 no ve P1
{
  const camp = (await filas(S2, "crm_campanas", "id")).map((c) => c.id);
  ok("El otro supervisor tampoco ve P1", camp.length === 1 && camp[0] === P2, JSON.stringify(camp));
}

console.log(`\n${resultados.filter(Boolean).length} de ${resultados.length} pruebas pasaron.`);
process.exit(resultados.every(Boolean) ? 0 : 1);
