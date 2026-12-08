"use client";

// Inicio: la cola del día del usuario y, para supervisor/admin, el resumen de campañas activas.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CampanasActivas } from "@/components/asesor/CampanasActivas";
import { EnlaceBoton } from "@/components/asesor/EnlaceBoton";
import { LoopsDeCaso, NotaPrioridad } from "@/components/asesor/EtiquetaLoop";
import { SelectorCampana } from "@/components/asesor/SelectorCampana";
import { TarjetaCaso } from "@/components/asesor/TarjetaCaso";
import { alClicFila } from "@/components/asesor/casos";
import { PiePagina } from "@/components/asesor/PaginadorCasos";
import { datosDe, haceCuanto } from "@/components/asesor/util";
import {
  Aviso, Boton, Cargando, Encabezado, Indicador, Insignia, Pestanas, Tabla, Td, Th, Vacio, cx, useAvisar,
} from "@/components/ui";
import { guardarLocal, leerLocal, useMisCampanas } from "@/lib/campanas";
import { useDatos } from "@/lib/datos";
import { fecha, fechaHora, hoyGT, inicioDia, num, q, telefono } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import { colorDeLoop } from "@/lib/loops";
import { promocionDe } from "@/lib/promocion";
import { EtiquetaPromocion } from "@/components/asesor/PromocionCaso";
import type { Caso, LoopBandeja } from "@/lib/tipos";

type Pestana = "vencidos" | "compromisos" | "nuevos" | "tarde";
const PESTANAS: Pestana[] = ["vencidos", "compromisos", "nuevos", "tarde"];
const POR_PAGINA = 50;

interface Disponible {
  campana_id: string;
  campana: string;
  disponibles: number;
}

const VACIOS: Record<Pestana, { titulo: string; texto: string }> = {
  vencidos: { titulo: "Sin contactos vencidos", texto: "No tiene llamadas atrasadas." },
  compromisos: { titulo: "Sin compromisos", texto: "Aquí verá los compromisos de pago o renovación que registre." },
  nuevos: { titulo: "Sin contactos nuevos", texto: "No tiene contactos sin gestionar." },
  tarde: { titulo: "Nada para más tarde", texto: "Aquí verá los contactos con llamada programada a futuro." },
};

/** Filtro de la cola: el ejecutivo y, si eligió una, la campaña. */
interface Filtro {
  asesorId: string;
  campana: string | null;
  /** Loop elegido en la bandeja; "sin" = los casos que no vienen de un loop. */
  loop: string | null;
}

type Grupo = Pestana | "compromisos_vencidos";
/** conteo: solo cuenta · filas: todas las columnas y el total · primero: columnas mínimas, sin conteo. */
type Modo = "conteo" | "filas" | "primero";

/** Casos en cola del ejecutivo para una pestaña. `ahora` es ISO y `hoy` es AAAA-MM-DD de Guatemala. */
function consultaCola(grupo: Grupo, filtro: Filtro, ahora: string, hoy: string, modo: Modo) {
  const columnas = modo === "conteo" ? "id" : modo === "filas" ? "*" : "id, nombre, campana, proximo_contacto_en, compromiso_fecha, prioridad, loops";
  let base = supabase()
    .from("crm_v_casos")
    .select(columnas, modo === "primero" ? undefined : { count: "exact", head: modo === "conteo" })
    .eq("asesor_id", filtro.asesorId)
    .eq("campana_estado", "activa")
    .eq("no_contactar", false);
  if (filtro.campana) base = base.eq("campana_id", filtro.campana);
  if (filtro.loop === "sin") base = base.is("regla_id", null);
  else if (filtro.loop) base = base.eq("regla_id", filtro.loop);
  switch (grupo) {
    case "vencidos":
      return base
        .in("estado", ["en_gestion", "seguimiento"])
        .or(`proximo_contacto_en.is.null,proximo_contacto_en.lte.${ahora}`);
    case "compromisos":
      return base.eq("estado", "compromiso");
    case "compromisos_vencidos":
      return base.eq("estado", "compromiso").lte("compromiso_fecha", hoy);
    case "nuevos":
      return base.eq("estado", "nuevo");
    case "tarde":
      return base.in("estado", ["en_gestion", "seguimiento"]).gt("proximo_contacto_en", ahora);
  }
}

async function contar(grupo: Grupo, filtro: Filtro, ahora: string, hoy: string): Promise<number> {
  const { count, error } = await consultaCola(grupo, filtro, ahora, hoy, "conteo");
  if (error) throw error;
  return count ?? 0;
}

/** Primer contacto de la cola y por qué le toca. */
interface Siguiente {
  id: string;
  nombre: string;
  campana: string;
  motivo: string;
  prioridad: number;
  loops: Caso["loops"];
}

type FilaSiguiente = Pick<Caso, "id" | "nombre" | "campana" | "proximo_contacto_en" | "compromiso_fecha" | "prioridad" | "loops">;

/**
 * Orden de la cola, igual que el servidor (`crm_tomar_siguiente`): primero la prioridad del loop, luego el orden
 * dentro del loop (monto, tipo de tarjeta…), luego próximo contacto, vencimiento e ID de suscripción.
 * `vencimiento` e `id_suscripcion` son columnas de la vista `crm_v_casos`, así que PostgREST ordena en el servidor
 * y la paginación respeta el orden.
 */
function ordenCola<T extends { order: (columna: string, o?: { ascending?: boolean; nullsFirst?: boolean }) => T }>(
  consulta: T, primero: "proximo_contacto_en" | "compromiso_fecha",
): T {
  return consulta
    .order("prioridad", { ascending: true })
    .order("orden_loop", { ascending: true, nullsFirst: false })
    .order(primero, { ascending: true, nullsFirst: primero === "proximo_contacto_en" })
    .order("vencimiento", { ascending: true, nullsFirst: false })
    .order("id_suscripcion", { ascending: true, nullsFirst: false })
    .order("id");
}

/**
 * El primero de la cola: el de mayor prioridad entre el vencido más urgente, el compromiso vencido o de hoy y el
 * nuevo. Con la misma prioridad, gana en ese orden. Son tres consultas de una sola fila, en paralelo.
 */
async function primeroDeCola(filtro: Filtro, ahora: string, hoy: string): Promise<Siguiente | null> {
  const [vencido, compromiso, nuevo] = await Promise.all([
    ordenCola(consultaCola("vencidos", filtro, ahora, hoy, "primero"), "proximo_contacto_en").limit(1),
    ordenCola(consultaCola("compromisos_vencidos", filtro, ahora, hoy, "primero"), "compromiso_fecha").limit(1),
    ordenCola(consultaCola("nuevos", filtro, ahora, hoy, "primero"), "proximo_contacto_en").limit(1),
  ]);
  for (const r of [vencido, compromiso, nuevo]) if (r.error) throw r.error;
  const candidatos: Siguiente[] = [];
  const v = (vencido.data as FilaSiguiente[] | null)?.[0];
  if (v) {
    const atraso = haceCuanto(v.proximo_contacto_en, ahora);
    candidatos.push({ ...v, motivo: atraso ? `Vencido ${atraso}` : "Vencido" });
  }
  const c = (compromiso.data as FilaSiguiente[] | null)?.[0];
  if (c) candidatos.push({ ...c, motivo: c.compromiso_fecha === hoy ? "Compromiso para hoy" : "Compromiso vencido" });
  const n = (nuevo.data as FilaSiguiente[] | null)?.[0];
  if (n) candidatos.push({ ...n, motivo: "Contacto nuevo" });
  // `reduce` conserva al primero cuando empatan: vencido, compromiso, nuevo.
  return candidatos.length ? candidatos.reduce((a, b) => (b.prioridad < a.prioridad ? b : a)) : null;
}

export default function Inicio() {
  const { perfil, esGestor } = usePerfil();
  const router = useRouter();
  const avisar = useAvisar();
  const [elegida, setElegida] = useState<Pestana | null>(null);
  const [pagina, setPagina] = useState(1);
  const [tomando, setTomando] = useState<string | null>(null);
  // Loop elegido en la bandeja (null = todos).
  const [loop, setLoop] = useState<string | null>(null);

  // Campaña elegida para trabajar (se recuerda en este navegador). null = todas mis campañas.
  const claveLocal = `crm.inicio.campana.${perfil.id}`;
  const [guardada, setGuardada] = useState<string | null>(() => leerLocal(claveLocal));
  const mis = useMisCampanas();
  // Solo las activas tienen cola.
  const activas = (mis.campanas ?? []).filter((c) => c.estado === "activa");
  const conSelector = activas.length > 1;
  // Mientras llega la lista se usa la elección guardada; luego se descarta si ya no aplica.
  const campana: string | null = !mis.campanas
    ? guardada
    : conSelector && activas.some((c) => c.id === guardada) ? guardada : null;

  function elegirCampana(id: string | null) {
    setGuardada(id);
    guardarLocal(claveLocal, id);
    setPagina(1);
  }

  const resumen = useDatos(async () => {
    const sb = supabase();
    const ahora = new Date().toISOString();
    const hoy = hoyGT();
    const filtro: Filtro = { asesorId: perfil.id, campana, loop };
    let gestionesHoy = sb.from("crm_gestiones").select("id", { count: "exact", head: true })
      .eq("asesor_id", perfil.id).gte("fecha_hora", inicioDia(hoy));
    if (campana) gestionesHoy = gestionesHoy.eq("campana_id", campana);
    const [vencidos, compromisos, compromisosVencidos, nuevos, tarde, gestiones, cola, siguiente, bandeja] = await Promise.all([
      contar("vencidos", filtro, ahora, hoy),
      contar("compromisos", filtro, ahora, hoy),
      contar("compromisos_vencidos", filtro, ahora, hoy),
      contar("nuevos", filtro, ahora, hoy),
      contar("tarde", filtro, ahora, hoy),
      gestionesHoy,
      sb.rpc("crm_cola_disponibles"),
      primeroDeCola(filtro, ahora, hoy),
      sb.rpc("crm_mi_bandeja_loops"),
    ]);
    if (bandeja.error) throw bandeja.error;
    const loops = ((bandeja.data ?? []) as LoopBandeja[]).map((l) => ({
      ...l, mios: Number(l.mios) || 0, disponibles: Number(l.disponibles) || 0, valor: Number(l.valor) || 0,
    }));
    if (gestiones.error) throw gestiones.error;
    const disponibles = (datosDe<Disponible[] | null>(cola) ?? [])
      .map((d) => ({ ...d, disponibles: Number(d.disponibles) || 0 }))
      .filter((d) => !campana || d.campana_id === campana);
    return {
      cuentas: { vencidos, compromisos, nuevos, tarde } satisfies Record<Pestana, number>,
      compromisosVencidos,
      gestionesHoy: gestiones.count ?? 0,
      disponibles,
      siguiente,
      loops,
    };
  }, [perfil.id, campana, loop]);

  // Mientras el usuario no elija, se abre la primera pestaña que tenga contactos.
  const cuentas = resumen.datos?.cuentas;
  const pestana: Pestana = elegida ?? (cuentas ? PESTANAS.find((p) => cuentas[p] > 0) : undefined) ?? "vencidos";
  const resumenListo = resumen.datos !== undefined || resumen.error !== null;

  const lista = useDatos(async () => {
    if (!resumenListo) return null;
    const ahora = new Date().toISOString();
    const hoy = hoyGT();
    const desde = (pagina - 1) * POR_PAGINA;
    const consulta = consultaCola(pestana, { asesorId: perfil.id, campana, loop }, ahora, hoy, "filas");
    const ordenada = ordenCola(consulta, pestana === "compromisos" ? "compromiso_fecha" : "proximo_contacto_en");
    const { data, count, error } = await ordenada.range(desde, desde + POR_PAGINA - 1);
    if (error) throw error;
    return { filas: (data ?? []) as unknown as Caso[], total: count ?? 0, ahora, hoy };
  }, [perfil.id, campana, loop, pestana, pagina, resumenListo]);

  function recargar() {
    setPagina(1);
    resumen.recargar();
    lista.recargar();
    void mis.recargar();
  }

  function cambiarPestana(p: Pestana) {
    setElegida(p);
    setPagina(1);
  }

  async function tomarSiguiente(campanaId: string | null) {
    setTomando(campanaId ?? "todas");
    const { data, error } = await supabase().rpc("crm_tomar_siguiente", { p_campana: campanaId });
    if (error) {
      setTomando(null);
      avisar(mensajeError(error), "error");
      return;
    }
    if (data) {
      router.push(`/contactos/${data as string}`);
      return;
    }
    setTomando(null);
    avisar("No hay contactos disponibles", "info");
    recargar();
  }

  const loopsBandeja = resumen.datos?.loops ?? [];
  // Lugar de cada loop en el barrido (1.º, 2.º…): da el tono de su nota de prioridad.
  const lugares = new Map(loopsBandeja.filter((l) => l.regla_id).map((l, i) => [l.regla_id as string, i + 1]));
  const disponibles = resumen.datos?.disponibles ?? [];
  const totalDisponibles = disponibles.reduce((s, d) => s + d.disponibles, 0);
  const filas = lista.datos?.filas ?? [];
  const esCompromisos = pestana === "compromisos";
  const siguiente = resumen.datos?.siguiente ?? null;
  const colaVacia = resumen.datos !== undefined && !siguiente;
  // Con la cola vacía, "Tomar siguiente" pasa a ser el botón principal de arriba.
  const principalEsTomar = colaVacia && totalDisponibles > 0;

  /** Línea extra de la tarjeta (celular) según la pestaña. */
  function detalleDe(c: Caso, hoyDia: string, ahora: string) {
    if (esCompromisos) {
      const vencido = !!c.compromiso_fecha && c.compromiso_fecha <= hoyDia;
      return (
        <>
          Compromiso <span className="tabular font-medium">{fecha(c.compromiso_fecha)}</span>
          {c.compromiso_monto !== null && <span className="tabular"> · {q(c.compromiso_monto)}</span>}
          {vencido && <Insignia tono="ambar" className="ml-2">{c.compromiso_fecha === hoyDia ? "Hoy" : "Vencido"}</Insignia>}
        </>
      );
    }
    if (pestana === "nuevos") return <span className="text-slate-600">Sin llamar</span>;
    const atraso = pestana === "vencidos" ? haceCuanto(c.proximo_contacto_en, ahora) : "";
    return (
      <>
        Próximo contacto: <span className="tabular">{c.proximo_contacto_en ? fechaHora(c.proximo_contacto_en) : "Ahora"}</span>
        {atraso && <span className="ml-2 text-xs font-medium text-red-700">{atraso}</span>}
      </>
    );
  }

  return (
    <>
      <Encabezado
        titulo={esGestor ? "Inicio" : "Mi bandeja"}
        descripcion={`Hola, ${perfil.nombre}. Estos son los contactos que le toca llamar.`}
      >
        <Boton variante="secundario" className="min-h-11" onClick={recargar} cargando={resumen.cargando || lista.cargando}>Actualizar</Boton>
      </Encabezado>

      {/* Acción principal: abrir el primero de la cola */}
      <section aria-label="Siguiente contacto" className="mb-5">
        {siguiente ? (
          <>
            <EnlaceBoton href={`/contactos/${siguiente.id}`} tamano="lg" className="min-h-16 w-full text-xl! sm:w-auto sm:min-w-80 sm:px-10">
              Siguiente contacto →
            </EnlaceBoton>
            <p className="mt-2 text-sm text-slate-600">
              Le toca: <strong className="text-slate-900">{siguiente.nombre}</strong>
              {" · "}{siguiente.campana}{" · "}<span className="font-medium">{siguiente.motivo}</span>
            </p>
            {siguiente.loops && siguiente.loops.length > 0 && (
              <div className="mt-2"><LoopsDeCaso loops={siguiente.loops} lugares={lugares} /></div>
            )}
          </>
        ) : principalEsTomar ? (
          <>
            <Boton
              tamano="lg" className="min-h-16 w-full text-xl! sm:w-auto sm:min-w-80 sm:px-10"
              onClick={() => tomarSiguiente(campana)} disabled={tomando !== null} cargando={tomando === (campana ?? "todas")}
            >
              Tomar siguiente
            </Boton>
            <p className="mt-2 text-sm text-slate-600">
              No tiene contactos pendientes. Hay {num(totalDisponibles)} {totalDisponibles === 1 ? "contacto disponible" : "contactos disponibles"} sin asignar.
            </p>
          </>
        ) : colaVacia ? (
          <div className="rounded-xl bg-white px-5 py-6 text-center shadow-sm ring-1 ring-slate-200">
            <p className="text-lg font-semibold text-slate-900">No tiene contactos pendientes</p>
            <p className="mt-1 text-sm text-slate-600">Cuando le asignen contactos o llegue una llamada programada, aparecerán aquí.</p>
          </div>
        ) : (
          <Boton tamano="lg" className="min-h-16 w-full text-xl! sm:w-auto sm:min-w-80 sm:px-10" disabled cargando={!resumen.error}>
            Siguiente contacto
          </Boton>
        )}
      </section>

      {conSelector && <SelectorCampana campanas={activas} valor={campana} onCambio={elegirCampana} />}

      {resumen.error && <Aviso tipo="error" className="mb-4">{resumen.error}</Aviso>}

      {loopsBandeja.length > 0 && (
        <section aria-label="Mi bandeja por loop" className="mb-4">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-xs font-black uppercase tracking-wider text-blue-600">Mi bandeja, en orden de prioridad</h2>
            {loop && <button type="button" onClick={() => { setLoop(null); setPagina(1); }} className="min-h-11 text-sm font-bold text-sky-700 underline lg:pointer-fine:min-h-0">Ver todos los loops</button>}
          </div>
          <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {loopsBandeja.map((l, i) => {
              const clave = l.regla_id ?? "sin";
              const color = colorDeLoop({ id: l.regla_id, color: l.color });
              const elegido = loop === clave;
              return (
                <li key={clave}>
                  <button
                    type="button" aria-pressed={elegido}
                    onClick={() => { setLoop(elegido ? null : clave); setPagina(1); }}
                    className={cx("flex h-full w-full items-start gap-3 rounded-xl border-l-8 bg-white p-3 text-left shadow-sm ring-1 ring-inset transition-shadow hover:shadow-md",
                      color.borde, elegido ? "ring-2 ring-blue-600" : "ring-slate-200", loop && !elegido && "opacity-60")}
                  >
                    <NotaPrioridad prioridad={l.prioridad} lugar={l.regla_id ? i + 1 : 99} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-slate-900">{l.nombre}</span>
                      <span className="tabular block text-xs text-slate-600">
                        <strong className="text-base font-black text-slate-900">{num(l.mios)}</strong> en mi bandeja
                        {l.disponibles > 0 && <> · {num(l.disponibles)} por tomar</>}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Indicador etiqueta="Gestiones hoy" valor={num(resumen.datos?.gestionesHoy)} />
        <Indicador
          etiqueta="Vencidos" valor={num(cuentas?.vencidos)} tono={cuentas?.vencidos ? "rojo" : undefined}
          detalle="Llamadas atrasadas"
        />
        <Indicador
          etiqueta="Compromisos" valor={num(cuentas?.compromisos)}
          tono={resumen.datos?.compromisosVencidos ? "ambar" : undefined}
          detalle={resumen.datos ? `${num(resumen.datos.compromisosVencidos)} para hoy o vencidos` : undefined}
        />
        <Indicador etiqueta="Nuevos" valor={num(cuentas?.nuevos)} detalle="Sin gestionar" />
      </div>

      {disponibles.length > 0 && (
        <section
          aria-label="Contactos disponibles sin asignar"
          className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200"
        >
          {!principalEsTomar && (
            <Boton
              variante="secundario" tamano="lg" className="min-h-14 w-full sm:w-auto" onClick={() => tomarSiguiente(campana)}
              disabled={totalDisponibles === 0 || tomando !== null} cargando={tomando === (campana ?? "todas")}
            >
              Tomar siguiente
            </Boton>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-slate-900">
              {totalDisponibles === 0
                ? "No hay contactos disponibles sin asignar"
                : `${num(totalDisponibles)} ${totalDisponibles === 1 ? "contacto disponible" : "contactos disponibles"} sin asignar`}
            </p>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {disponibles.map((d) => (
                <button
                  key={d.campana_id} type="button"
                  onClick={() => tomarSiguiente(d.campana_id)}
                  disabled={d.disponibles === 0 || tomando !== null}
                  title={d.disponibles > 0 ? `Tomar el siguiente de ${d.campana}` : undefined}
                  className="min-h-11 rounded-full bg-slate-100 px-3.5 py-1 text-xs font-medium text-slate-700 ring-1 ring-inset ring-slate-200 enabled:hover:bg-blue-50 enabled:hover:text-blue-700 enabled:hover:ring-blue-200 disabled:cursor-default disabled:opacity-60"
                >
                  {d.campana}: <span className="tabular font-semibold">{num(d.disponibles)}</span>
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      <Pestanas
        className="mt-5 [&_button]:min-h-11 [&_button]:flex-1 sm:[&_button]:flex-none"
        valor={pestana}
        onCambio={cambiarPestana}
        opciones={[
          { valor: "vencidos", etiqueta: "Vencidos", cuenta: cuentas?.vencidos },
          { valor: "compromisos", etiqueta: "Compromisos", cuenta: cuentas?.compromisos },
          { valor: "nuevos", etiqueta: "Nuevos", cuenta: cuentas?.nuevos },
          { valor: "tarde", etiqueta: "Más tarde", cuenta: cuentas?.tarde },
        ]}
      />

      <div className="mt-3">
        {lista.error && <Aviso tipo="error" className="mb-3">{lista.error}</Aviso>}
        {!lista.datos && !lista.error && <Cargando />}
        {lista.datos && filas.length === 0 && !lista.cargando && (
          <Vacio titulo={VACIOS[pestana].titulo}>
            {VACIOS[pestana].texto}
            {totalDisponibles > 0 && " Use «Tomar siguiente» para recibir un contacto nuevo."}
          </Vacio>
        )}
        {lista.datos && filas.length > 0 && (
          <div aria-busy={lista.cargando}>
            {/* Celular y tablet (y laptops angostas, con el menú lateral): tarjetas con «Gestionar» a la vista */}
            <ul className={cx("grid gap-3 transition-opacity md:grid-cols-2 xl:hidden", lista.cargando && "opacity-60")}>
              {filas.map((c) => (
                <TarjetaCaso
                  key={c.id} caso={c} lugares={lugares}
                  resaltar={esCompromisos && !!c.compromiso_fecha && c.compromiso_fecha <= lista.datos!.hoy}
                  detalle={detalleDe(c, lista.datos!.hoy, lista.datos!.ahora)}
                />
              ))}
            </ul>

            {/* Pantallas anchas: tabla */}
            <Tabla className={cx("hidden transition-opacity xl:block", lista.cargando && "opacity-60")}>
              <thead>
                <tr>
                  <Th>Loop</Th>
                  <Th>Contacto</Th>
                  <Th>Teléfono</Th>
                  <Th>Valor</Th>
                  <Th>Intentos</Th>
                  <Th className="hidden 2xl:table-cell">Último resultado</Th>
                  <Th>{esCompromisos ? "Compromiso" : "Próximo contacto"}</Th>
                  <Th className="sticky right-0"><span className="sr-only">Acción</span></Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filas.map((c) => {
                  const compromisoVencido = esCompromisos && !!c.compromiso_fecha && c.compromiso_fecha <= lista.datos!.hoy;
                  const atraso = pestana === "vencidos" ? haceCuanto(c.proximo_contacto_en, lista.datos!.ahora) : "";
                  return (
                    <tr
                      key={c.id}
                      onClick={(e) => alClicFila(e, `/contactos/${c.id}`, (h) => router.push(h))}
                      className={cx("cursor-pointer", compromisoVencido ? "bg-amber-50 hover:bg-amber-100/70" : "hover:bg-blue-50/70")}
                    >
                      <Td className={cx("border-l-8", colorDeLoop(c.loops?.[0]).borde)}>
                        <LoopsDeCaso loops={c.loops} lugares={lugares} compacto />
                      </Td>
                      <Td>
                        <Link href={`/contactos/${c.id}`} className="font-semibold text-slate-900 hover:text-blue-700 hover:underline">
                          {c.nombre}
                        </Link>
                        {c.id_suscripcion && <p className="text-xs text-slate-600">ID {c.id_suscripcion}</p>}
                        {promocionDe(c.datos_extra) && <EtiquetaPromocion promocion={promocionDe(c.datos_extra)!} className="mt-1 max-w-56" />}
                      </Td>
                      <Td className="tabular whitespace-nowrap font-medium">{telefono(c.telefono)}</Td>
                      <Td className="tabular whitespace-nowrap font-bold">{c.monto_pendiente !== null ? q(c.monto_pendiente) : "—"}</Td>
                      <Td className="tabular whitespace-nowrap">{c.intentos}/{c.max_intentos}</Td>
                      <Td className="hidden 2xl:table-cell">{c.ultimo_resultado ?? "—"}</Td>
                      <Td className="whitespace-nowrap">
                        {esCompromisos ? (
                          <>
                            <span className="tabular font-medium">{fecha(c.compromiso_fecha)}</span>
                            {c.compromiso_monto !== null && <span className="tabular"> · {q(c.compromiso_monto)}</span>}
                            {compromisoVencido && (
                              <Insignia tono="ambar" className="ml-2">
                                {c.compromiso_fecha === lista.datos!.hoy ? "Hoy" : "Vencido"}
                              </Insignia>
                            )}
                          </>
                        ) : pestana === "nuevos" ? (
                          <span className="text-slate-600">Sin llamar</span>
                        ) : (
                          <>
                            <span className="tabular">{c.proximo_contacto_en ? fechaHora(c.proximo_contacto_en) : "Ahora"}</span>
                            {atraso && <span className="ml-2 text-xs font-medium text-red-700">{atraso}</span>}
                          </>
                        )}
                      </Td>
                      {/* Fija a la derecha: el botón se ve aunque la tabla sea más ancha que la pantalla. */}
                      <Td className={cx("sticky right-0 text-right", compromisoVencido ? "bg-amber-50" : "bg-white")}>
                        <EnlaceBoton href={`/contactos/${c.id}`} tamano="lg" className="py-2.5">Gestionar</EnlaceBoton>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Tabla>
            <PiePagina pagina={pagina} porPagina={POR_PAGINA} total={lista.datos.total} onCambio={setPagina} />
          </div>
        )}
      </div>

      {esGestor && <CampanasActivas />}
    </>
  );
}
