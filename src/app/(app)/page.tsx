"use client";

// Inicio: la cola del día del usuario y, para supervisor/admin, el resumen de campañas activas.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CampanasActivas } from "@/components/asesor/CampanasActivas";
import { EnlaceBoton } from "@/components/asesor/EnlaceBoton";
import { SelectorCampana } from "@/components/asesor/SelectorCampana";
import { datosDe, haceCuanto } from "@/components/asesor/util";
import {
  Aviso, Boton, Cargando, Encabezado, Indicador, Insignia, Paginacion, Pestanas, Tabla, Td, Th, Vacio, cx, useAvisar,
} from "@/components/ui";
import { guardarLocal, leerLocal, useMisCampanas } from "@/lib/campanas";
import { useDatos } from "@/lib/datos";
import { fecha, fechaHora, hoyGT, inicioDia, num, q, telefono } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Caso } from "@/lib/tipos";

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

/** Filtro de la cola: el asesor y, si eligió una, la campaña. */
interface Filtro {
  asesorId: string;
  campana: string | null;
}

/** Casos en cola del asesor para una pestaña. `ahora` es ISO y `hoy` es AAAA-MM-DD de Guatemala. */
function consultaCola(pestana: Pestana | "compromisos_vencidos", filtro: Filtro, ahora: string, hoy: string, soloConteo: boolean) {
  let base = supabase()
    .from("crm_v_casos")
    .select(soloConteo ? "id" : "*", { count: "exact", head: soloConteo })
    .eq("asesor_id", filtro.asesorId)
    .eq("campana_estado", "activa")
    .eq("no_contactar", false);
  if (filtro.campana) base = base.eq("campana_id", filtro.campana);
  switch (pestana) {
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

async function contar(pestana: Pestana | "compromisos_vencidos", filtro: Filtro, ahora: string, hoy: string): Promise<number> {
  const { count, error } = await consultaCola(pestana, filtro, ahora, hoy, true);
  if (error) throw error;
  return count ?? 0;
}

export default function Inicio() {
  const { perfil, esGestor } = usePerfil();
  const router = useRouter();
  const avisar = useAvisar();
  const [elegida, setElegida] = useState<Pestana | null>(null);
  const [pagina, setPagina] = useState(1);
  const [tomando, setTomando] = useState<string | null>(null);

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
    const filtro: Filtro = { asesorId: perfil.id, campana };
    let gestionesHoy = sb.from("crm_gestiones").select("id", { count: "exact", head: true })
      .eq("asesor_id", perfil.id).gte("fecha_hora", inicioDia(hoy));
    if (campana) gestionesHoy = gestionesHoy.eq("campana_id", campana);
    const [vencidos, compromisos, compromisosVencidos, nuevos, tarde, gestiones, cola] = await Promise.all([
      contar("vencidos", filtro, ahora, hoy),
      contar("compromisos", filtro, ahora, hoy),
      contar("compromisos_vencidos", filtro, ahora, hoy),
      contar("nuevos", filtro, ahora, hoy),
      contar("tarde", filtro, ahora, hoy),
      gestionesHoy,
      sb.rpc("crm_cola_disponibles"),
    ]);
    if (gestiones.error) throw gestiones.error;
    const disponibles = (datosDe<Disponible[] | null>(cola) ?? [])
      .map((d) => ({ ...d, disponibles: Number(d.disponibles) || 0 }))
      .filter((d) => !campana || d.campana_id === campana);
    return {
      cuentas: { vencidos, compromisos, nuevos, tarde } satisfies Record<Pestana, number>,
      compromisosVencidos,
      gestionesHoy: gestiones.count ?? 0,
      disponibles,
    };
  }, [perfil.id, campana]);

  // Mientras el usuario no elija, se abre la primera pestaña que tenga contactos.
  const cuentas = resumen.datos?.cuentas;
  const pestana: Pestana = elegida ?? (cuentas ? PESTANAS.find((p) => cuentas[p] > 0) : undefined) ?? "vencidos";
  const resumenListo = resumen.datos !== undefined || resumen.error !== null;

  const lista = useDatos(async () => {
    if (!resumenListo) return null;
    const ahora = new Date().toISOString();
    const hoy = hoyGT();
    const desde = (pagina - 1) * POR_PAGINA;
    const consulta = consultaCola(pestana, { asesorId: perfil.id, campana }, ahora, hoy, false);
    const ordenada =
      pestana === "compromisos" ? consulta.order("compromiso_fecha", { ascending: true, nullsFirst: false })
      : pestana === "nuevos" ? consulta.order("creado_en", { ascending: true })
      : consulta.order("proximo_contacto_en", { ascending: true, nullsFirst: true });
    const { data, count, error } = await ordenada.order("id").range(desde, desde + POR_PAGINA - 1);
    if (error) throw error;
    return { filas: (data ?? []) as unknown as Caso[], total: count ?? 0, ahora, hoy };
  }, [perfil.id, campana, pestana, pagina, resumenListo]);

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

  const disponibles = resumen.datos?.disponibles ?? [];
  const totalDisponibles = disponibles.reduce((s, d) => s + d.disponibles, 0);
  const filas = lista.datos?.filas ?? [];
  const esCompromisos = pestana === "compromisos";

  return (
    <>
      <Encabezado
        titulo={esGestor ? "Inicio" : "Mi cola de hoy"}
        descripcion={`Hola, ${perfil.nombre}. Estos son los contactos que le toca llamar.`}
      >
        <Boton variante="secundario" onClick={recargar} cargando={resumen.cargando || lista.cargando}>Actualizar</Boton>
      </Encabezado>

      {conSelector && <SelectorCampana campanas={activas} valor={campana} onCambio={elegirCampana} />}

      {resumen.error && <Aviso tipo="error" className="mb-4">{resumen.error}</Aviso>}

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
          <Boton
            tamano="lg" onClick={() => tomarSiguiente(campana)}
            disabled={totalDisponibles === 0 || tomando !== null} cargando={tomando === (campana ?? "todas")}
          >
            Tomar siguiente
          </Boton>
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
                  className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700 ring-1 ring-inset ring-slate-200 enabled:hover:bg-blue-50 enabled:hover:text-blue-700 enabled:hover:ring-blue-200 disabled:cursor-default disabled:opacity-60"
                >
                  {d.campana}: <span className="tabular font-semibold">{num(d.disponibles)}</span>
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      <Pestanas
        className="mt-5"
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
          <>
            <Tabla className={cx(lista.cargando && "opacity-60")}>
              <thead>
                <tr>
                  <Th>Contacto</Th>
                  <Th>Teléfono</Th>
                  <Th>Campaña</Th>
                  <Th>Intentos</Th>
                  <Th>Último resultado</Th>
                  <Th>{esCompromisos ? "Compromiso" : "Próximo contacto"}</Th>
                  <Th><span className="sr-only">Acción</span></Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filas.map((c) => {
                  const compromisoVencido = esCompromisos && !!c.compromiso_fecha && c.compromiso_fecha <= lista.datos!.hoy;
                  const atraso = pestana === "vencidos" ? haceCuanto(c.proximo_contacto_en, lista.datos!.ahora) : "";
                  return (
                    <tr key={c.id} className={cx(compromisoVencido ? "bg-amber-50" : "hover:bg-slate-50")}>
                      <Td>
                        <Link href={`/contactos/${c.id}`} className="font-semibold text-slate-900 hover:text-blue-700 hover:underline">
                          {c.nombre}
                        </Link>
                        {c.id_suscripcion && <p className="text-xs text-slate-500">ID {c.id_suscripcion}</p>}
                      </Td>
                      <Td className="tabular whitespace-nowrap font-medium">{telefono(c.telefono)}</Td>
                      <Td>{c.campana}</Td>
                      <Td className="tabular whitespace-nowrap">{c.intentos}/{c.max_intentos}</Td>
                      <Td>{c.ultimo_resultado ?? "—"}</Td>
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
                          <span className="text-slate-500">Sin llamar</span>
                        ) : (
                          <>
                            <span className="tabular">{c.proximo_contacto_en ? fechaHora(c.proximo_contacto_en) : "Ahora"}</span>
                            {atraso && <span className="ml-2 text-xs font-medium text-red-700">{atraso}</span>}
                          </>
                        )}
                      </Td>
                      <Td className="text-right">
                        <EnlaceBoton href={`/contactos/${c.id}`} tamano="lg" className="py-2.5">Gestionar</EnlaceBoton>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Tabla>
            <Paginacion pagina={pagina} porPagina={POR_PAGINA} total={lista.datos.total} onCambio={setPagina} />
          </>
        )}
      </div>

      {esGestor && <CampanasActivas />}
    </>
  );
}
