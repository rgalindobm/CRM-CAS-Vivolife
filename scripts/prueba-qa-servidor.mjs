// Prueba las reglas de la ronda de QA (migraciones 15 y 16) con las cuentas qa.asesor / qa.supervisor / qa.admin
// y solo datos de las campañas "PRUEBA QA – …". Los ID de abajo son de esas campañas y cuentas de prueba.
// Uso: NODE_USE_ENV_PROXY=1 QA_PASSWORD=… node --env-file=.env.local scripts/prueba-qa-servidor.mjs
// Deja una carga de prueba en "PRUEBA QA – Mora" y cierra todas las sesiones de qa.asesor.
import { createClient } from "@supabase/supabase-js";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const PW = process.env.QA_PASSWORD;
if (!PW) throw new Error("Falta QA_PASSWORD");
const REN = "3515883d-5d95-45cd-9440-f59e5760d870";
const MORA = "ce9c5fff-9b37-4b28-847e-e74ec901bb1e";
const ADMIN_ID = "3385f9a7-9c72-4872-8378-334e4a28b9ab";
const ASESOR_ID = "5fad9ad4-e993-48ab-af60-a8643316ec79";
const CASO_NUEVO = "32cb38d4-c108-44f8-8724-89e8e8d13077"; // QA-008 nuevo

const res = [];
const ok = (n, c, d = "") => { res.push([n, !!c]); console.log(`${c ? "  ok  " : "FALLA "} ${n}${c ? "" : " → " + String(d).slice(0, 250)}`); };
const cli = () => createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
async function entrar(email) {
  const c = cli();
  const { error } = await c.auth.signInWithPassword({ email, password: PW });
  if (error) throw new Error(`${email}: ${error.message}`);
  return c;
}

const asesor = await entrar("qa.asesor@mibluemedical.com");
const sup = await entrar("qa.supervisor@mibluemedical.com");
const admin = await entrar("qa.admin@mibluemedical.com");

// A-01 cupón sin pago
{
  const { error } = await asesor.rpc("crm_asignar_cupon", { p_caso: CASO_NUEVO });
  ok("A-01 cupón rechazado en caso nuevo", error && /Pagó o renovó/.test(error.message), error?.message ?? "se asignó");
}
// A-02 compromiso sin monto
{
  const { data: r } = await asesor.from("crm_resultados").select("id,categoria").eq("categoria", "compromiso").limit(1).single();
  const { error } = await asesor.from("crm_gestiones").insert({
    campana_contacto_id: CASO_NUEVO, resultado_id: r.id, comentario: "Prueba QA sin monto",
    compromiso_fecha: "2026-12-10", compromiso_monto: null,
  });
  ok("A-02 compromiso sin monto rechazado", error && /monto del compromiso/.test(error.message), error?.message ?? "se guardó");
}
// A-07 búsqueda sin tildes
{
  const a = await asesor.rpc("crm_buscar_casos", { p_campana: REN, p_texto: "hernandez" });
  const b = await asesor.rpc("crm_buscar_casos", { p_campana: REN, p_texto: "Hernández" });
  ok("A-07 'hernandez' encuentra lo mismo que 'Hernández'", a.data?.total > 0 && a.data?.total === b.data?.total, JSON.stringify([a.data?.total, b.data?.total, a.error?.message]));
}
// S-04 supervisor no asigna fuera del equipo
{
  const { error } = await sup.rpc("crm_asignar", { p_casos: [CASO_NUEVO], p_asesor: ADMIN_ID });
  ok("S-04 supervisor no asigna a alguien fuera del equipo", error && /equipo/.test(error.message), error?.message ?? "asignó");
  const r2 = await sup.rpc("crm_repartir", { p_campana: REN, p_asesores: [ADMIN_ID], p_solo_sin_asignar: true });
  ok("S-04 supervisor no reparte fuera del equipo", r2.error && /equipo/.test(r2.error.message), r2.error?.message ?? "repartió");
  const r3 = await sup.rpc("crm_reasignar_asesor", { p_campana: REN, p_origen: ASESOR_ID, p_destinos: [ADMIN_ID], p_simular: true });
  ok("S-04 supervisor no reasigna fuera del equipo", r3.error && /equipo/.test(r3.error.message), r3.error?.message ?? "permitió");
}
// S-20 supervisor ve solo su equipo
{
  const { data } = await sup.from("crm_usuarios").select("email");
  const ajenos = (data ?? []).filter((u) => !u.email.startsWith("qa."));
  ok("S-20 supervisor no ve usuarios ajenos a sus campañas", ajenos.length === 0, `${ajenos.length} ajenos`);
}
// D-02 admin no se quita su propio rol
{
  const { data, error } = await admin.from("crm_usuarios").update({ rol: "supervisor" }).eq("id", ADMIN_ID).select("rol");
  ok("D-02 admin no cambia su propio rol", !!error && /propio rol/.test(error.message), error?.message ?? JSON.stringify(data));
}
// A-03 / S-02 dashboard por casos
{
  const { data, error } = await sup.rpc("crm_dashboard", { p_campana: REN });
  const p = data?.periodo ?? {};
  ok("S-02 recuperaciones = casos (no gestiones)", !error && p.recuperaciones <= p.gestiones_exito && p.recuperaciones === data.foto.recuperados + 0 || p.recuperaciones === data.foto.recuperados,
    JSON.stringify({ rec: p.recuperaciones, gest: p.gestiones_exito, foto: data?.foto?.recuperados, err: error?.message }));
  ok("S-02 compromisos = casos", p.compromisos_generados <= p.gestiones_compromiso, JSON.stringify({ c: p.compromisos_generados, g: p.gestiones_compromiso }));
  console.log("    dashboard:", JSON.stringify({ base: data?.foto?.base, pendientes: data?.foto?.pendientes, recuperaciones: p.recuperaciones, gestiones_exito: p.gestiones_exito, compromisos: p.compromisos_generados, gestiones_compromiso: p.gestiones_compromiso, sin_asignar: data?.foto?.sin_asignar, monto_recuperado: p.monto_recuperado }));
}
// S-03 / D-01 carga con contacto bloqueado y descartes del navegador
{
  const { data: carga, error: e1 } = await sup.rpc("crm_carga_iniciar", { p_campana: MORA, p_archivo: "qa-prueba-bloqueados.xlsx", p_base_completa: false, p_invalidos_previos: 1, p_duplicados_previos: 2 });
  ok("D-01 carga iniciada con descartes previos", !e1 && carga, e1?.message);
  if (carga) {
    const { data: lote, error: e2 } = await sup.rpc("crm_carga_lote", { p_carga: carga, p_filas: [{ id_suscripcion: "EJ-00001", nombre: "Ficticio bloqueado", telefono: "55550001" }] });
    ok("S-03 contacto de otra campaña cuenta como bloqueado (no inválido)", !e2 && lote.bloqueados === 1 && lote.invalidos === 0 && lote.bloqueados_ids?.[0] === "EJ-00001", e2?.message ?? JSON.stringify(lote));
    const { data: fin, error: e3 } = await sup.rpc("crm_carga_finalizar", { p_carga: carga });
    ok("D-01 resumen final suma descartes (inválidos 1, duplicados 2, bloqueados 1)", !e3 && fin.invalidos === 1 && fin.duplicados === 2 && fin.bloqueados === 1 && fin.filas === 4, e3?.message ?? JSON.stringify(fin));
  }
}
// D-08 vista previa de base completa
{
  const { data, error } = await sup.rpc("crm_carga_previa", { p_campana: MORA, p_claves: [{ id_suscripcion: "QA-M01" }, { id_suscripcion: "QA-M02" }] });
  ok("D-08 carga_previa calcula cuántos se resolverían", !error && data.pendientes >= data.se_resolverian && data.se_resolverian >= 0, error?.message ?? JSON.stringify(data));
  console.log("    previa:", JSON.stringify(data));
}
// S-19 nombres
{
  const { data, error } = await sup.rpc("crm_nombres", { p_usuarios: [ASESOR_ID], p_contactos: [CASO_NUEVO] });
  ok("S-19 crm_nombres devuelve nombres", !error && data.usuarios[ASESOR_ID] && data.contactos[CASO_NUEVO], error?.message ?? JSON.stringify(data));
  const r = await asesor.rpc("crm_nombres", { p_usuarios: [ADMIN_ID] });
  ok("S-19 asesor no puede usar crm_nombres", !!r.error, JSON.stringify(r.data));
}
// A-06 / D-35 cerrar sesión en todos los dispositivos corta el acceso al instante
{
  const otro = await entrar("qa.asesor@mibluemedical.com");
  const antes = await otro.from("crm_campanas").select("id");
  await asesor.auth.signOut({ scope: "global" });
  const despues = await otro.from("crm_campanas").select("id");
  ok("D-35 tras cerrar sesión global, otra sesión ya no lee datos", (antes.data ?? []).length > 0 && (despues.data ?? []).length === 0,
    JSON.stringify({ antes: antes.data?.length, despues: despues.data?.length, err: despues.error?.message }));
}

console.log(`\n${res.filter((r) => r[1]).length} de ${res.length} pasaron`);
