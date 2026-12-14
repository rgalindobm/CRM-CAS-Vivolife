"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AvisoRestaurada, archivarCampana, mensajeRestaurada } from "@/components/admin/ArchivarCampana";
import { BarraLimpieza } from "@/components/admin/LimpiarLoops";
import type { CampanaArchivable } from "@/components/admin/tiposArchivado";
import { InterruptorArchivados, useVerArchivados } from "@/components/admin/verArchivados";
import { ordenarCampanas, rangoFechas } from "@/components/campanas/datos";
import { Aviso, Boton, Campo, Cargando, Casilla, Encabezado, Entrada, Insignia, Pestanas, Selector, Vacio, cx, useAvisar } from "@/components/ui";
import { idsDe, recargarMisCampanas, useMisCampanas } from "@/lib/campanas";
import type { MiCampana } from "@/lib/campanas";
import { PrioridadLoops } from "@/components/senales/PrioridadLoops";
import { useDatos } from "@/lib/datos";
import { ESTADOS_CAMPANA, TIPOS_CAMPANA, num, pct } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { supabase } from "@/lib/supabase/client";
import type { Dashboard, EstadoCampana } from "@/lib/tipos";

type Campana = CampanaArchivable;

type Vista = "mias" | "todas";
type FiltroEstado = "sin_cerradas" | "todas" | EstadoCampana;
const ESTADOS = Object.keys(ESTADOS_CAMPANA) as EstadoCampana[];

/** Texto en minúsculas y sin tildes, para buscar por nombre. */
function plano(t: string): string {
  return t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function Numero({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{etiqueta}</dt>
      <dd className="tabular mt-0.5 text-lg font-bold text-slate-900">{valor}</dd>
    </div>
  );
}

type Seleccion = { marcados: Set<string>; alternar: (id: string) => void };

function TarjetaCampana({ campana, esAsesor, mia, misCargando, alRestaurar, seleccion }: {
  campana: Campana; esAsesor: boolean; mia: MiCampana | undefined; misCargando: boolean; alRestaurar?: (c: Campana) => void;
  seleccion?: Seleccion;
}) {
  const { perfil, esAdmin } = usePerfil();
  const avisar = useAvisar();
  const [restaurando, setRestaurando] = useState(false);
  // Cada tarjeta pide sus números por separado para que la lista aparezca de inmediato.
  const { datos, cargando, error } = useDatos(async () => {
    const { data, error: e } = await supabase().rpc("crm_dashboard", {
      p_campana: campana.id, p_asesor: null, p_desde: null, p_hasta: null,
    });
    if (e) throw e;
    return data as Dashboard;
  }, [campana.id]);

  const estado = ESTADOS_CAMPANA[campana.estado];
  const pendiente = cargando && !datos ? "…" : "—";
  // El ejecutivo ve de un vistazo cuánto le falta; también quien tenga contactos asignados en el loop.
  const verPendientes = esAsesor || (mia?.asignados ?? 0) > 0;
  const misPendientes = mia ? num(mia.pendientes) : misCargando ? "…" : "0";

  async function restaurar() {
    setRestaurando(true);
    const e = await archivarCampana(campana.id, false);
    setRestaurando(false);
    if (e) return avisar(e, "error");
    avisar(`«${campana.nombre}»: ${mensajeRestaurada(campana.estado)}`, "exito");
    void recargarMisCampanas(perfil.id);
    alRestaurar?.(campana);
  }

  return (
    <div
      className={cx(
        "flex flex-col rounded-xl shadow-sm ring-1 ring-slate-200 transition hover:shadow-md hover:ring-blue-300",
        campana.archivada ? "bg-slate-50" : "bg-white",
        seleccion?.marcados.has(campana.id) && "ring-2 ring-red-400 hover:ring-red-400",
      )}
    >
      {seleccion && (
        <div className="border-b border-slate-200 px-5 py-1">
          <Casilla
            etiqueta={seleccion.marcados.has(campana.id) ? "Marcado" : "Marcar"}
            checked={seleccion.marcados.has(campana.id)}
            onChange={() => seleccion.alternar(campana.id)}
            aria-label={`Marcar «${campana.nombre}» para archivar o eliminar`}
          />
        </div>
      )}
      <Link
        href={`/campanas/${campana.id}`}
        className="flex flex-1 flex-col rounded-xl p-5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Insignia tono="azul">{TIPOS_CAMPANA[campana.tipo] ?? campana.tipo}</Insignia>
          <Insignia tono={estado?.tono}>{estado?.etiqueta ?? campana.estado}</Insignia>
          {campana.archivada && <Insignia tono="gris">Archivado</Insignia>}
          {mia?.en_equipo && !esAsesor && <Insignia tono="morado">En mi equipo</Insignia>}
        </div>
        <h2 className="mt-2 text-lg font-semibold leading-snug text-slate-900">{campana.nombre}</h2>
        <p className="mt-1 text-sm text-slate-600">{rangoFechas(campana.fecha_inicio, campana.fecha_fin)}</p>
        {verPendientes && (
          <p className="mt-3 inline-flex w-fit items-center gap-1.5 rounded-lg bg-blue-50 px-3 py-1.5 text-sm font-semibold text-blue-800 ring-1 ring-inset ring-blue-200">
            Mis pendientes: <span className="tabular">{misPendientes}</span>
          </p>
        )}
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-slate-100 pt-4">
          <Numero etiqueta={esAsesor ? "Mi base" : "Base"} valor={datos ? num(datos.foto.base) : pendiente} />
          <Numero etiqueta="Pendientes" valor={datos ? num(datos.foto.pendientes) : pendiente} />
          <Numero etiqueta="Gestionados" valor={datos ? pct(datos.foto.gestionados, datos.foto.base) : pendiente} />
          <Numero etiqueta="Recuperados" valor={datos ? num(datos.meta.recuperados) : pendiente} />
        </dl>
        {error && <p className="mt-3 text-xs font-medium text-red-600">No se pudieron cargar los números: {error}</p>}
      </Link>
      {campana.archivada && esAdmin && (
        <div className="border-t border-slate-200 px-5 py-3">
          <Boton variante="secundario" cargando={restaurando} onClick={() => void restaurar()}>Restaurar</Boton>
        </div>
      )}
    </div>
  );
}

function Rejilla({ campanas, esAsesor, mis, misCargando, alRestaurar, seleccion }: {
  campanas: Campana[]; esAsesor: boolean; mis: MiCampana[] | undefined; misCargando: boolean; alRestaurar?: (c: Campana) => void;
  seleccion?: Seleccion;
}) {
  const porId = new Map((mis ?? []).map((c) => [c.id, c]));
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {campanas.map((c) => (
        <TarjetaCampana key={c.id} campana={c} esAsesor={esAsesor} mia={porId.get(c.id)} misCargando={misCargando} alRestaurar={alRestaurar} seleccion={seleccion} />
      ))}
    </div>
  );
}

export default function PaginaCampanas() {
  const router = useRouter();
  const [ordenando, setOrdenando] = useState(false);
  const { esAdmin, esAsesor } = usePerfil();
  const mis = useMisCampanas();
  const { datos, cargando, error, recargar } = useDatos(async () => {
    const { data, error: e } = await supabase().from("crm_campanas").select("*");
    if (e) throw e;
    return ordenarCampanas(data as Campana[]);
  }, []);

  const avisoError = error && (
    <Aviso tipo="error" className="mb-4">
      {error} <button type="button" className="font-semibold underline" onClick={recargar}>Reintentar</button>
    </Aviso>
  );

  // Ejecutivo y supervisor: la base de datos ya devuelve solo sus loops.
  if (!esAdmin) {
    return (
      <>
        <Encabezado titulo="Mis loops" descripcion="Los loops en las que usted trabaja. Elija una para ver su avance, sus contactos y su guion." />
        {avisoError}
        {!datos && cargando && <Cargando texto="Cargando loops…" />}
        {datos && datos.length === 0 && (
          <Vacio titulo="Todavía no está asignado a ningún loop.">
            Pida al administrador que lo agregue al equipo del loop.
          </Vacio>
        )}
        {datos && datos.length > 0 && (
          <Rejilla campanas={datos} esAsesor={esAsesor} mis={mis.campanas} misCargando={mis.cargando} />
        )}
      </>
    );
  }

  return (
    <>
      <Encabezado titulo="Loops" descripcion="Elija un loop para ver su avance, sus contactos y su guion.">
        <Boton variante="secundario" onClick={() => setOrdenando(true)}>Ordenar prioridad</Boton>
        <Boton onClick={() => router.push("/campanas/nueva")}>Nuevo loop</Boton>
      </Encabezado>
      {ordenando && <PrioridadLoops onCerrar={() => setOrdenando(false)} onGuardado={() => setOrdenando(false)} />}
      {avisoError}
      {!datos && cargando && <Cargando texto="Cargando loops…" />}
      {datos && datos.length === 0 && (
        <>
          <Vacio titulo="Aún no hay loops">Cree la primera con el botón «Nuevo loop».</Vacio>
          <InterruptorArchivados className="mt-3" />
        </>
      )}
      {datos && datos.length > 0 && (
        <VistaAdmin campanas={datos} mis={mis.campanas} misCargando={mis.cargando} misError={mis.error} alRestaurar={recargar} />
      )}
    </>
  );
}

function VistaAdmin({ campanas, mis, misCargando, misError, alRestaurar }: {
  campanas: Campana[]; mis: MiCampana[] | undefined; misCargando: boolean; misError: string | null; alRestaurar: () => void;
}) {
  const verArchivados = useVerArchivados();
  const [elegida, setElegida] = useState<Vista | null>(null);
  const [texto, setTexto] = useState("");
  const [filtroEstado, setFiltroEstado] = useState<FiltroEstado>("sin_cerradas");
  const [restaurada, setRestaurada] = useState<Campana | null>(null);
  const { perfil } = usePerfil();
  const [limpiando, setLimpiando] = useState(false);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const alternar = (id: string) => setMarcados((m) => {
    const n = new Set(m);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const seleccion: Seleccion | undefined = limpiando ? { marcados, alternar } : undefined;
  function terminarLimpieza() {
    setLimpiando(false);
    setMarcados(new Set());
  }
  function trasLimpiar() {
    setMarcados(new Set());
    void recargarMisCampanas(perfil.id);
    alRestaurar();
  }

  function alRestaurarCampana(c: Campana) {
    setRestaurada(c);
    alRestaurar();
  }

  if (misCargando && !misError) return <Cargando texto="Cargando loops…" />;

  const mias = idsDe(mis);
  // Por defecto: "Mis loops" si está en algún equipo; si no, "Todas".
  const vista: Vista = elegida ?? (mias.size > 0 ? "mias" : "todas");
  const buscado = plano(texto);
  // Las archivadas solo llegan con «Mostrar archivados» y se muestran aparte, debajo de la lista
  // (casi todas quedan «cerradas» al archivarse: el filtro de estado las escondería). La búsqueda sí las filtra.
  const pasaBusqueda = (c: Campana) => !buscado || plano(c.nombre).includes(buscado);
  const pasaEstado = (c: Campana) =>
    filtroEstado === "todas" || (filtroEstado === "sin_cerradas" ? c.estado !== "cerrada" : c.estado === filtroEstado);
  const filtradas = campanas.filter((c) => !c.archivada && pasaEstado(c) && pasaBusqueda(c));
  const propias = filtradas.filter((c) => mias.has(c.id));
  const archivadas = campanas.filter((c) => c.archivada && pasaBusqueda(c));
  const lista = vista === "mias" ? propias : filtradas;
  const hayFiltros = buscado !== "" || filtroEstado !== "sin_cerradas";

  function limpiar() {
    setTexto("");
    setFiltroEstado("sin_cerradas");
  }

  return (
    <>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Pestanas<Vista>
          valor={vista}
          onCambio={setElegida}
          opciones={[
            { valor: "mias", etiqueta: "Mis loops", cuenta: propias.length },
            { valor: "todas", etiqueta: "Todas", cuenta: filtradas.length },
          ]}
        />
        <Campo etiqueta="Buscar" className="w-full sm:w-64">
          <Entrada type="search" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Nombre del loop" autoComplete="off" />
        </Campo>
        <Campo etiqueta="Estado" className="w-full sm:w-56">
          <Selector value={filtroEstado} onChange={(e) => setFiltroEstado(e.target.value as FiltroEstado)}>
            <option value="sin_cerradas">Todas menos cerradas</option>
            {ESTADOS.map((s) => <option key={s} value={s}>{ESTADOS_CAMPANA[s].etiqueta}</option>)}
            <option value="todas">Todas, incluso cerradas</option>
          </Selector>
        </Campo>
        {hayFiltros && <Boton variante="fantasma" tamano="sm" onClick={limpiar}>Quitar filtros</Boton>}
        <InterruptorArchivados className="sm:ml-auto" />
        {!limpiando && (
          <Boton variante="secundario" onClick={() => setLimpiando(true)}>Archivar o eliminar loops</Boton>
        )}
      </div>
      {limpiando && (
        <Aviso tipo="info" className="mb-4">
          <p>
            Marque los loops que quiere quitar. <strong>Archivar</strong> los oculta sin borrar nada (se pueden restaurar).
            {" "}<strong>Eliminar</strong> los borra para siempre: úselo para loops de prueba.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Boton variante="secundario" tamano="sm" onClick={() => setMarcados(new Set([...marcados, ...lista.map((c) => c.id)]))}>
              Marcar los {num(lista.length)} de la lista
            </Boton>
            {marcados.size > 0 && <Boton variante="fantasma" tamano="sm" onClick={() => setMarcados(new Set())}>Desmarcar todos</Boton>}
          </div>
        </Aviso>
      )}
      {verArchivados && (
        <Aviso tipo="alerta" className="mb-4">
          Los loops archivados ({archivadas.length}) se muestran aparte, al final de la página. Use «Restaurar» para devolverlos a la lista.
        </Aviso>
      )}
      {restaurada && <AvisoRestaurada campana={restaurada} onCerrar={() => setRestaurada(null)} />}

      {misError && vista === "mias" && <Aviso tipo="error" className="mb-4">No se pudieron cargar sus loops: {misError}</Aviso>}

      {lista.length === 0 ? (
        vista === "mias" && !hayFiltros && mias.size === 0 ? (
          <Vacio titulo="No está en el equipo de ningún loop">
            Como administrador ve todas en la pestaña «Todas». Agréguese al equipo de un loop si también va a trabajarla.
          </Vacio>
        ) : (
          <Vacio titulo="Ninguna loop coincide">
            {hayFiltros
              ? "Cambie la búsqueda o el filtro de estado."
              : "No hay loops abiertas. Elija «Todas, incluso cerradas» en Estado para ver las cerradas."}
          </Vacio>
        )
      ) : (
        <Rejilla campanas={lista} esAsesor={false} mis={mis} misCargando={misCargando} seleccion={seleccion} />
      )}

      {verArchivados && (
        <section className="mt-8" aria-labelledby="titulo-archivadas">
          <h2 id="titulo-archivadas" className="mb-3 text-base font-semibold text-slate-900">Archivadas ({archivadas.length})</h2>
          {archivadas.length === 0 ? (
            <p className="text-sm text-slate-600">{buscado ? "Ningún loop archivado coincide con la búsqueda." : "No hay loops archivados."}</p>
          ) : (
            <Rejilla campanas={archivadas} esAsesor={false} mis={mis} misCargando={misCargando} alRestaurar={alRestaurarCampana} seleccion={seleccion} />
          )}
        </section>
      )}

      {limpiando && (
        <BarraLimpieza
          elegidos={campanas.filter((c) => marcados.has(c.id))}
          onListo={trasLimpiar}
          onCancelar={terminarLimpieza}
        />
      )}
    </>
  );
}
