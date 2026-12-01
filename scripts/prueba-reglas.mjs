// Prueba las reglas del CRM contra Supabase real, entrando como usuarios de verdad (RLS incluida).
//
// Requiere tres usuarios TEMPORALES con contraseña (se crean y se borran por SQL, no desde la app):
//   prueba.e2e@mibluemedical.com (admin), prueba.a@… y prueba.b@… (asesores).
// Uso:
//   NODE_USE_ENV_PROXY=1 E2E_PASSWORD=… node --env-file=.env.local scripts/prueba-reglas.mjs
// Crea dos campañas "PRUEBA REGLAS …" con contactos ficticios; al final imprime sus ids para borrarlas.
import { createClient } from "@supabase/supabase-js";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const PW = process.env.E2E_PASSWORD;
const ADMIN = "prueba.e2e@mibluemedical.com";
const A = "prueba.a@mibluemedical.com";
const B = "prueba.b@mibluemedical.com";
const TS = Date.now().toString(36).toUpperCase();
const P = `T${TS}`; // prefijo de los IDs de suscripción ficticios

const resultados = [];
function ok(nombre, condicion, detalle = "") {
  resultados.push({ nombre, ok: !!condicion, detalle: condicion ? "" : String(detalle).slice(0, 300) });
  console.log(`${condicion ? "  ok  " : "FALLA "} ${nombre}${condicion ? "" : ` → ${String(detalle).slice(0, 300)}`}`);
}
const nuevoCliente = () => createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
async function entrar(email) {
  const c = nuevoCliente();
  const { error } = await c.auth.signInWithPassword({ email, password: PW });
  if (error) throw new Error(`No se pudo entrar como ${email}: ${error.message}`);
  return c;
}
const rpc = async (c, fn, args) => {
  const { data, error } = await c.rpc(fn, args);
  return { data, error: error?.message ?? null };
};

// ---------------------------------------------------------------- 0. sin sesión
const anon = nuevoCliente();
{
  const { data, error } = await anon.from("crm_campanas").select("id");
  ok("Sin sesión no se lee nada", !!error || (data ?? []).length === 0, JSON.stringify(data));
  const r = await rpc(anon, "crm_dashboard", { p_campana: "00000000-0000-0000-0000-000000000000", p_asesor: null, p_desde: null, p_hasta: null });
  ok("Sin sesión no se ejecutan funciones", !!r.error, JSON.stringify(r.data));
  const s = await anon.auth.signUp({ email: `prueba.${TS.toLowerCase()}@example.com`, password: PW });
  ok("Un correo de otro dominio no puede crear cuenta", !!s.error || !s.data?.user?.id || (s.data.user.identities ?? []).length === 0, JSON.stringify(s.data?.user?.email));
}

// ---------------------------------------------------------------- 1. sesiones
const admin = await entrar(ADMIN);
const a = await entrar(A);
const b = await entrar(B);
const perfil = async (c) => (await rpc(c, "crm_mi_perfil", {})).data;
const pAdmin = await perfil(admin);
const pA = await perfil(a);
const pB = await perfil(b);
ok("Perfiles: admin y dos asesores", pAdmin?.rol === "admin" && pA?.rol === "asesor" && pB?.rol === "asesor", JSON.stringify([pAdmin, pA, pB]));

const { data: cat } = await admin.from("crm_resultados").select("id,nombre,categoria").eq("activo", true);
const res = (categoria, nombre) => cat.find((r) => r.categoria === categoria && (!nombre || r.nombre === nombre))?.id;

// ---------------------------------------------------------------- 2. campañas (solo admin)
const base = { tipo: "renovacion", max_intentos: 2, dias_entre_intentos: 0, estado: "activa", equipo: [pA.id, pB.id], resultados: cat.map((r) => r.id) };
const c1 = await rpc(admin, "crm_guardar_campana", { p: { ...base, nombre: `PRUEBA REGLAS ${TS} 1`, usa_cupones: true, campos_extra: [{ clave: "segmento", etiqueta: "Segmento", tipo: "texto" }] } });
const c2 = await rpc(admin, "crm_guardar_campana", { p: { ...base, tipo: "mora", nombre: `PRUEBA REGLAS ${TS} 2` } });
ok("El admin crea campañas sin programar", !!c1.data && !!c2.data, c1.error ?? c2.error);
const T1 = c1.data;
const T2 = c2.data;
{
  const r = await rpc(a, "crm_guardar_campana", { p: { ...base, nombre: `PRUEBA REGLAS ${TS} X` } });
  ok("Un asesor no puede crear campañas", !!r.error, JSON.stringify(r.data));
  const u = await a.from("crm_usuarios").insert({ email: "prueba.z@mibluemedical.com", nombre: "Z", rol: "admin" });
  ok("Un asesor no puede crear usuarios", !!u.error);
  const g = await admin.from("crm_usuarios").insert({ email: "alguien@gmail.com", nombre: "Externo", rol: "asesor" });
  ok("No se registran usuarios de otro dominio", !!g.error);
}
const cup = await rpc(admin, "crm_crear_cupones", { p_campana: T1, p_prefijo: `PRUEBA${TS}-`, p_desde: 1, p_hasta: 3 });
ok("Se crean 3 cupones de prueba", cup.data === 3, cup.error ?? cup.data);

// ---------------------------------------------------------------- 3. carga de bases
async function cargar(campana, filas, completa = false) {
  const i = await rpc(admin, "crm_carga_iniciar", { p_campana: campana, p_archivo: `prueba-${TS}.xlsx`, p_base_completa: completa });
  if (i.error) throw new Error(i.error);
  const l = await rpc(admin, "crm_carga_lote", { p_carga: i.data, p_filas: filas });
  if (l.error) throw new Error(l.error);
  const f = await rpc(admin, "crm_carga_finalizar", { p_carga: i.data });
  if (f.error) throw new Error(f.error);
  return f.data;
}
const fila = (n, asesor, extra) => ({ id_suscripcion: `${P}-${n}`, nombre: `Contacto ${n} (prueba)`, telefono: `+502 5555-${String(1000 + n)}`, monto_pendiente: "150.00", asesor_email: asesor, ...(extra ? { extra } : {}) });
const filasT1 = [
  fila(1, A), fila(2, A), fila(3, B), fila(4, null),
  fila(1, A), // duplicada
  { id_suscripcion: `${P}-9`, nombre: "", telefono: "55559999" }, // sin nombre
  fila(7, B, { segmento: "por vencer", numero_tarjeta: "4111111111111111", nota: "4111 1111 1111 1111" }),
];
const r1 = await cargar(T1, filasT1);
ok("Carga: 5 nuevos, 1 duplicado, 1 inválido", r1.nuevos === 5 && r1.duplicados === 1 && r1.invalidos === 1, JSON.stringify(r1));
const r1b = await cargar(T1, filasT1);
ok("Cargar de nuevo no duplica (0 nuevos, 5 actualizados)", r1b.nuevos === 0 && r1b.actualizados === 5, JSON.stringify(r1b));
const r2 = await cargar(T2, [fila(1, A), fila(3, B)]);
ok("El mismo contacto entra a otra campaña sin duplicarse", r2.nuevos === 2, JSON.stringify(r2));
{
  const { data } = await admin.from("crm_contactos").select("id,telefono").like("id_suscripcion", `${P}-%`);
  ok("Hay 5 contactos (no 7 ni 10) y el teléfono queda en 8 dígitos", data.length === 5 && data.every((k) => /^\d{8}$/.test(k.telefono)), JSON.stringify(data));
  const { data: c7 } = await admin.from("crm_v_casos").select("datos_extra").eq("campana_id", T1).eq("id_suscripcion", `${P}-7`).single();
  ok("Los datos que parecen tarjeta no se guardan", c7.datos_extra.segmento === "por vencer" && !("numero_tarjeta" in c7.datos_extra) && !("nota" in c7.datos_extra), JSON.stringify(c7));
}
const casos = async (c, campana) => (await c.from("crm_v_casos").select("*").eq("campana_id", campana).like("id_suscripcion", `${P}-%`)).data ?? [];
const caso = async (campana, n) => (await casos(admin, campana)).find((x) => x.id_suscripcion === `${P}-${n}`);

// ---------------------------------------------------------------- 4. RLS del asesor
{
  const { data: misCasos } = await a.from("crm_v_casos").select("id,asesor_id,id_suscripcion");
  ok("El asesor A solo ve sus casos (3)", misCasos.length === 3 && misCasos.every((x) => x.asesor_id === pA.id), JSON.stringify(misCasos));
  const { data: misContactos } = await a.from("crm_contactos").select("id_suscripcion");
  ok("El asesor A solo ve sus 2 contactos", misContactos.length === 2, JSON.stringify(misContactos));
  const ajeno = await caso(T1, 3);
  const { data: v } = await a.from("crm_campana_contactos").select("id").eq("id", ajeno.id);
  ok("El asesor A no ve un caso del asesor B", v.length === 0);
  const e = await rpc(a, "crm_exportar", { p_campana: T1, p_tipo: "gestiones", p_desde: null, p_hasta: null, p_asesor: null });
  ok("El asesor no puede exportar", !!e.error, JSON.stringify(e.data).slice(0, 80));
  const { data: aud } = await a.from("crm_auditoria").select("id").limit(1);
  const { data: car } = await a.from("crm_cargas").select("id").limit(1);
  ok("El asesor no ve historial ni cargas", (aud ?? []).length === 0 && (car ?? []).length === 0);
  const up = await a.from("crm_campana_contactos").update({ asesor_id: pA.id }).eq("id", ajeno.id).select("id");
  ok("El asesor no puede reasignarse casos", !!up.error || (up.data ?? []).length === 0);
}

// ---------------------------------------------------------------- 5. gestiones
const noContesta = res("sin_contacto", "No contesta");
const k1 = await caso(T1, 1);
{
  const g0 = await a.from("crm_gestiones").insert({ campana_contacto_id: k1.id, resultado_id: noContesta, comentario: "  " });
  ok("Gestión sin comentario se rechaza", !!g0.error);
  const g00 = await a.from("crm_gestiones").insert({ campana_contacto_id: k1.id, comentario: "Sin resultado" });
  ok("Gestión sin resultado se rechaza", !!g00.error);
  const gt = await a.from("crm_gestiones").insert({ campana_contacto_id: k1.id, resultado_id: noContesta, comentario: "Dio la tarjeta 4111 1111 1111 1111" });
  ok("Comentario con número de tarjeta se rechaza", !!gt.error);
  const gm = await a.from("crm_gestiones").insert({ campana_contacto_id: k1.id, resultado_id: res("no_interesado"), comentario: "No le interesa" });
  ok('"No interesado" exige motivo', !!gm.error);
  const gc = await a.from("crm_gestiones").insert({ campana_contacto_id: k1.id, resultado_id: res("compromiso"), comentario: "Promete pagar" });
  ok("Compromiso exige fecha", !!gc.error);
  const gs = await a.from("crm_gestiones").insert({ campana_contacto_id: k1.id, resultado_id: res("seguimiento"), comentario: "Llamar luego" });
  ok("Seguimiento exige próxima fecha", !!gs.error);

  const g1 = await a.from("crm_gestiones").insert({ campana_contacto_id: k1.id, resultado_id: noContesta, comentario: "No contesta, primer intento", asesor_id: pB.id, fecha_hora: "2020-01-01T00:00:00Z" }).select("*").single();
  ok("Gestión válida se guarda; el servidor fija asesor, fecha e intento", !g1.error && g1.data.asesor_id === pA.id && g1.data.intento_numero === 1 && g1.data.fecha_hora > "2026", g1.error?.message ?? JSON.stringify(g1.data));
  let k = await caso(T1, 1);
  ok("El contador de intentos sube solo (1) y el caso queda en gestión", k.intentos === 1 && k.estado === "en_gestion", JSON.stringify([k.intentos, k.estado]));
  await a.from("crm_gestiones").insert({ campana_contacto_id: k1.id, resultado_id: noContesta, comentario: "No contesta, segundo intento" });
  k = await caso(T1, 1);
  ok('Al llegar al tope (2) pasa a "agotado" sin borrarse', k.intentos === 2 && k.estado === "agotado", JSON.stringify([k.intentos, k.estado]));

  const ed = await a.from("crm_gestiones").update({ comentario: "editado" }).eq("id", g1.data.id).select("id");
  const de = await a.from("crm_gestiones").delete().eq("id", g1.data.id).select("id");
  const edA = await admin.from("crm_gestiones").update({ comentario: "editado" }).eq("id", g1.data.id).select("id");
  const deA = await admin.from("crm_gestiones").delete().eq("id", g1.data.id).select("id");
  const { data: sigue } = await admin.from("crm_gestiones").select("comentario").eq("id", g1.data.id).single();
  ok("Las gestiones no se editan ni se borran (ni el admin)", sigue?.comentario === "No contesta, primer intento" && [ed, de, edA, deA].every((x) => !!x.error || (x.data ?? []).length === 0));

  const ajeno = await caso(T1, 3);
  const gx = await a.from("crm_gestiones").insert({ campana_contacto_id: ajeno.id, resultado_id: noContesta, comentario: "Intento en caso ajeno" });
  ok("El asesor A no puede gestionar un caso del asesor B", !!gx.error);
}

// ---------------------------------------------------------------- 6. métricas separadas y compromiso → pago
{
  const k3t2 = await caso(T2, 3);
  const manana = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const gc = await b.from("crm_gestiones").insert({ campana_contacto_id: k3t2.id, resultado_id: res("compromiso"), comentario: "Pagará mañana", compromiso_fecha: manana, compromiso_monto: 150 });
  let k = await caso(T2, 3);
  ok("Compromiso registrado con monto y fecha", !gc.error && k.estado === "compromiso" && Number(k.compromiso_monto) === 150, gc.error?.message ?? JSON.stringify(k));
  const k3t1 = await caso(T1, 3);
  ok("La otra campaña del mismo contacto no cambia (métricas separadas)", k3t1.intentos === 0 && k3t1.estado === "nuevo", JSON.stringify([k3t1.intentos, k3t1.estado]));
  const gp = await b.from("crm_gestiones").insert({ campana_contacto_id: k3t2.id, resultado_id: res("exito"), comentario: "Pagó en agencia", monto_recuperado: 150 });
  k = await caso(T2, 3);
  ok("Pago registrado: caso recuperado con Q 150", !gp.error && k.estado === "recuperado" && Number(k.monto_recuperado) === 150, gp.error?.message ?? JSON.stringify(k));
  const d = (await rpc(admin, "crm_dashboard", { p_campana: T2, p_asesor: null, p_desde: null, p_hasta: null })).data;
  ok("Dashboard campaña 2: 1 compromiso generado y cumplido, Q 150 recuperados", d?.periodo.compromisos_generados === 1 && d.periodo.compromisos_cumplidos === 1 && Number(d.periodo.monto_recuperado) === 150 && d.foto.base === 2, JSON.stringify(d?.periodo));
}

// ---------------------------------------------------------------- 7. cupones
{
  const k2 = await caso(T1, 2);
  const k3 = await caso(T1, 3);
  const k7 = await caso(T1, 7);
  const [x1, x2, x3, x4] = await Promise.all([
    rpc(a, "crm_asignar_cupon", { p_caso: k2.id }),
    rpc(a, "crm_asignar_cupon", { p_caso: k2.id }),
    rpc(b, "crm_asignar_cupon", { p_caso: k3.id }),
    rpc(b, "crm_asignar_cupon", { p_caso: k7.id }),
  ]);
  const codigos = [x1, x2, x3, x4].map((x) => x.data?.codigo);
  ok("Cupones en paralelo: un contacto recibe un solo cupón y ningún código se repite", codigos[0] && codigos[0] === codigos[1] && new Set([codigos[0], codigos[2], codigos[3]]).size === 3 && !codigos.includes(undefined), JSON.stringify([x1, x2, x3, x4]));
  const { data: asignados } = await admin.from("crm_cupones").select("codigo,campana_contacto_id").eq("campana_id", T1).eq("estado", "asignado");
  ok("En la base hay exactamente 3 cupones asignados a 3 casos distintos", asignados.length === 3 && new Set(asignados.map((q) => q.campana_contacto_id)).size === 3, JSON.stringify(asignados));
  const k4 = await caso(T1, 4);
  const x5 = await rpc(admin, "crm_asignar_cupon", { p_caso: k4.id });
  ok("Sin cupones disponibles no se asigna ninguno", !!x5.error, JSON.stringify(x5.data));
  const ajeno = await rpc(a, "crm_asignar_cupon", { p_caso: k3.id });
  ok("El asesor A no puede asignar cupón a un caso ajeno", !!ajeno.error);
  const imp = await rpc(admin, "crm_importar_canjes", { p_filas: [{ codigo: codigos[0].toUpperCase(), estado: "Canjeado", fecha: "2026-11-05 10:37:59", sede: "Clínica Frutal", referencia: "S818747" }, { codigo: codigos[2], estado: "Sin canjear" }, { codigo: "044a-03c4-4fc9", estado: "Canjeado" }], p_campana: T1 });
  ok("Importar canjes (formato Vivolife): 1 canjeado, 1 sin canjear, 1 no encontrado", imp.data?.canjeados === 1 && imp.data.sin_canjear === 1 && imp.data.no_encontrados.length === 1, imp.error ?? JSON.stringify(imp.data));
  const d = (await rpc(admin, "crm_dashboard", { p_campana: T1, p_asesor: null, p_desde: null, p_hasta: null })).data;
  ok("Dashboard campaña 1: cupones 3 usados de 3, 1 canjeado", d?.cupones?.usados === 3 && d.cupones.canjeados === 1 && d.cupones.disponibles === 0, JSON.stringify(d?.cupones));
}

// ---------------------------------------------------------------- 8. un contacto no lo toman dos asesores
{
  const [s1, s2] = await Promise.all([rpc(a, "crm_tomar_siguiente", { p_campana: T1 }), rpc(b, "crm_tomar_siguiente", { p_campana: T1 })]);
  ok("Tomar siguiente en paralelo: solo uno recibe el único contacto libre", [s1.data, s2.data].filter(Boolean).length === 1 && !s1.error && !s2.error, JSON.stringify([s1, s2]));
  const k7 = await caso(T1, 7); // es del asesor B
  const t1 = await rpc(admin, "crm_tomar_contacto", { p_caso: k7.id });
  const t2 = await rpc(b, "crm_tomar_contacto", { p_caso: k7.id });
  ok("Bloqueo: si otro lo tiene abierto, se avisa quién", t1.data?.ok === true && t2.data?.ok === false && !!t2.data.tomado_por, JSON.stringify([t1, t2]));
  const g = await b.from("crm_gestiones").insert({ campana_contacto_id: k7.id, resultado_id: noContesta, comentario: "Intento con bloqueo ajeno" });
  ok("Con el contacto bloqueado por otro no se guarda la gestión", !!g.error);
  await rpc(admin, "crm_soltar_contacto", { p_caso: k7.id });
  const t3 = await rpc(b, "crm_tomar_contacto", { p_caso: k7.id });
  ok("Al soltarlo, el asesor ya puede tomarlo", t3.data?.ok === true, JSON.stringify(t3));
  await rpc(b, "crm_soltar_contacto", { p_caso: k7.id });
}

// ---------------------------------------------------------------- 9. no contactar
{
  const k1t2 = await caso(T2, 1);
  const g = await a.from("crm_gestiones").insert({ campana_contacto_id: k1t2.id, resultado_id: res("no_contactar"), comentario: "Pide que no lo llamen" });
  const en1 = await caso(T1, 1);
  const en2 = await caso(T2, 1);
  ok('"No contactar" lo saca de todas las campañas', !g.error && en1.estado === "no_contactar" && en2.estado === "no_contactar" && en1.no_contactar === true, g.error?.message ?? JSON.stringify([en1.estado, en2.estado]));
  const g2 = await a.from("crm_gestiones").insert({ campana_contacto_id: en1.id, resultado_id: noContesta, comentario: "Intento tras no contactar" });
  ok("Ya no se pueden registrar llamadas a ese contacto", !!g2.error);
  const { data: cola } = await a.from("crm_v_casos").select("id").eq("no_contactar", false).in("estado", ["nuevo", "en_gestion", "seguimiento", "compromiso"]).like("id_suscripcion", `${P}-1`);
  ok("No aparece en ninguna cola", cola.length === 0);
}

// ---------------------------------------------------------------- 10. base completa → resuelto
{
  const completa = await cargar(T1, [fila(2, A), fila(3, B), fila(7, B)], true);
  const k4 = await caso(T1, 4);
  ok("Base completa: el caso que ya no viene queda resuelto", completa.resueltos === 1 && k4.estado === "resuelto", JSON.stringify([completa, k4.estado]));
  const { count } = await admin.from("crm_gestiones").select("id", { count: "exact", head: true }).eq("campana_id", T1);
  ok("Cargar no borra historial (siguen las 2 gestiones)", count === 2, count);
  const otra = await cargar(T1, [fila(2, A), fila(3, B), fila(4, null), fila(7, B)], true);
  const k4b = await caso(T1, 4);
  ok("Si vuelve a aparecer pendiente, se reabre", otra.reactivados === 1 && ["nuevo", "en_gestion"].includes(k4b.estado), JSON.stringify([otra, k4b.estado]));
}

// ---------------------------------------------------------------- 11. dashboard y exportación
{
  const d = (await rpc(admin, "crm_dashboard", { p_campana: T1, p_asesor: null, p_desde: null, p_hasta: null })).data;
  ok("Dashboard campaña 1: base 5, 2 gestiones, 1 agotado→no contactar", d?.foto.base === 5 && d.periodo.gestiones === 2 && d.foto.no_contactar === 1, JSON.stringify(d?.foto));
  const dA = (await rpc(a, "crm_dashboard", { p_campana: T1, p_asesor: pB.id, p_desde: null, p_hasta: null })).data;
  ok("El asesor solo obtiene su propio avance aunque pida el de otro", dA?.filtros.asesor_id === pA.id, JSON.stringify(dA?.filtros));
  const e = await rpc(admin, "crm_exportar", { p_campana: T1, p_tipo: "gestiones", p_desde: null, p_hasta: null, p_asesor: null });
  ok("El admin exporta las gestiones (2 filas)", e.data?.filas?.length === 2, e.error ?? JSON.stringify(e.data).slice(0, 200));
  const rd = await rpc(admin, "crm_exportar", { p_campana: T2, p_tipo: "reporte_diario", p_desde: null, p_hasta: null, p_asesor: null });
  ok("Reporte diario: trae resumen y detalle del día", !!rd.data?.resumen?.foto && rd.data.filas.length >= 2, rd.error ?? "");
  const { data: aud } = await admin.from("crm_auditoria").select("accion,usuario_email,detalle").eq("accion", "exportar").eq("entidad_id", T1).order("id", { ascending: false }).limit(1);
  ok("La exportación queda registrada con quién y cuántas filas", aud?.[0]?.usuario_email === ADMIN && aud[0].detalle.filas === 2, JSON.stringify(aud));
  const { data: car } = await admin.from("crm_auditoria").select("accion").eq("accion", "cargar_base").eq("entidad_id", T1);
  ok("Las cargas quedan en el historial", (car ?? []).length >= 4, car?.length);
}

const fallas = resultados.filter((r) => !r.ok);
console.log(`\n${resultados.length - fallas.length} de ${resultados.length} pruebas pasaron.`);
console.log(JSON.stringify({ prefijo: P, campanas: [T1, T2] }));
process.exit(fallas.length ? 1 : 0);
