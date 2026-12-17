"use client";

// Lista de contactos (casos): búsqueda y filtros paginados en el servidor. El ejecutivo solo ve los suyos (lo decide la base de datos).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { POR_PAGINA, PENDIENTES, SIN_ASIGNAR, alClicFila, buscarCasos, usePagina } from "@/components/asesor/casos";
import { PanelDatosExtra, ThOrden, useDatosExtra, valorExtra } from "@/components/asesor/DatosExtra";
import { PiePagina, ResumenLista } from "@/components/asesor/PaginadorCasos";
import { TarjetaCaso } from "@/components/asesor/TarjetaCaso";
import { datosDe } from "@/components/asesor/util";
import { OpcionesCampana } from "@/components/navegacion/OpcionesCampana";
import {
  Aviso, Boton, Campo, Cargando, Encabezado, Entrada, Insignia, Selector, Tabla, Td, Th, Vacio, cx,
} from "@/components/ui";
import { idsDe, unicaCampana, useMisCampanas } from "@/lib/campanas";
import { useDatos, useRetraso } from "@/lib/datos";
import { ESTADOS_CASO, fechaHora, telefono } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { supabase } from "@/lib/supabase/client";
import type { EstadoCaso } from "@/lib/tipos";

const ESTADOS = Object.keys(ESTADOS_CASO) as EstadoCaso[];

interface Opcion {
  id: string;
  nombre: string;
}

export default function PaginaContactos() {
  const { esGestor, esAdmin } = usePerfil();
  const router = useRouter();
  const [texto, setTexto] = useState("");
  // null = el usuario aún no eligió: si solo ve un loop, queda preseleccionada.
  const [campanaElegida, setCampana] = useState<string | null>(null);
  const [estado, setEstado] = useState("");
  const [asesor, setAsesor] = useState("");
  const busqueda = useRetraso(texto.trim(), 350);

  const filtros = useDatos(async () => {
    const sb = supabase();
    const [campanas, asesores] = await Promise.all([
      sb.from("crm_campanas").select("id, nombre").order("nombre"),
      esGestor
        ? sb.from("crm_usuarios").select("id, nombre").eq("activo", true).order("nombre")
        : Promise.resolve({ data: [], error: null }),
    ]);
    return { campanas: datosDe<Opcion[]>(campanas), asesores: datosDe<Opcion[]>(asesores) };
  }, [esGestor]);
  const mias = idsDe(useMisCampanas().campanas);
  const campana = campanaElegida ?? unicaCampana(filtros.datos?.campanas);
  // La lista espera a saber cuántas loops hay, para no buscar dos veces.
  const filtrosListos = filtros.datos !== undefined || filtros.error !== null;
  const asesorFiltro = esGestor ? asesor : "";
  // Orden y filtros por los datos extra de la base; se ofrecen al elegir un loop (cada loop tiene los suyos).
  const extra = useDatosExtra(campana);

  // Al cambiar cualquier filtro la página vuelve a la 1.
  const [pagina, setPagina] = usePagina(`${busqueda}|${campana}|${estado}|${asesorFiltro}|${extra.clave}`);

  const lista = useDatos(async () => {
    if (!filtrosListos) return null;
    return buscarCasos({ campana, estado, asesor: asesorFiltro, texto: busqueda, pagina, extras: extra.filtros, orden: extra.orden });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `extra.clave` resume orden y filtros de datos
  }, [busqueda, campana, estado, asesorFiltro, pagina, filtrosListos, extra.clave]);

  function limpiar() {
    setTexto("");
    setCampana("");
    setEstado("");
    setAsesor("");
    extra.limpiar();
  }

  // El loop preseleccionada (única visible) no cuenta como filtro puesto por el usuario.
  const hayFiltros = !!(texto || campanaElegida || estado || asesor) || extra.filtros.length > 0;
  const filas = lista.datos?.filas ?? [];
  const total = lista.datos?.total ?? 0;

  return (
    <>
      <Encabezado
        titulo="Contactos"
        descripcion={
          esAdmin ? "Todos los contactos de todas los loops."
          : esGestor ? "Los contactos de los loops donde usted está en el equipo."
          : "Los contactos que tiene asignados."
        }
      />

      <div className="mb-4 grid gap-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200 sm:grid-cols-2 lg:grid-cols-12">
        <Campo etiqueta="Buscar" className={esGestor ? "sm:col-span-2 lg:col-span-4" : "sm:col-span-2 lg:col-span-6"}>
          <Entrada
            type="search" value={texto} onChange={(e) => setTexto(e.target.value)} className="min-h-11"
            placeholder="Nombre, teléfono o ID de suscripción" autoComplete="off"
          />
        </Campo>
        <Campo etiqueta="Loop" className="lg:col-span-3">
          <Selector value={campana} onChange={(e) => setCampana(e.target.value)} className="min-h-11">
            <option value="">Todas</option>
            {filtros.datos && <OpcionesCampana campanas={filtros.datos.campanas} mias={mias} />}
          </Selector>
        </Campo>
        <Campo etiqueta="Estado" className={esGestor ? "lg:col-span-2" : "lg:col-span-3"}>
          <Selector value={estado} onChange={(e) => setEstado(e.target.value)} className="min-h-11">
            <option value="">Todos</option>
            <option value={PENDIENTES}>Pendientes (en cola)</option>
            {ESTADOS.map((e) => <option key={e} value={e}>{ESTADOS_CASO[e].etiqueta}</option>)}
          </Selector>
        </Campo>
        {esGestor && (
          <Campo etiqueta="Ejecutivo" className="lg:col-span-3">
            <Selector value={asesor} onChange={(e) => setAsesor(e.target.value)} className="min-h-11">
              <option value="">Todos</option>
              <option value={SIN_ASIGNAR}>Sin asignar</option>
              {filtros.datos?.asesores.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}
            </Selector>
          </Campo>
        )}
        {hayFiltros && (
          <div className="sm:col-span-2 lg:col-span-12">
            <Boton variante="fantasma" className="min-h-11" onClick={limpiar}>Quitar filtros</Boton>
          </div>
        )}
      </div>

      {campana ? <div className="mb-4"><PanelDatosExtra extra={extra} /></div> : (
        <p className="mb-4 text-sm text-slate-600">Elija un loop para ordenar y filtrar por los datos de su base (aseguradora, montos, fechas…).</p>
      )}

      {filtros.error && <Aviso tipo="error" className="mb-3">{filtros.error}</Aviso>}
      {lista.error && <Aviso tipo="error" className="mb-3">{lista.error}</Aviso>}
      {!lista.datos && !lista.error && <Cargando />}
      {lista.datos && filas.length === 0 && !lista.cargando && (
        <Vacio titulo={hayFiltros ? "Ningún contacto coincide" : "Sin contactos"}>
          {hayFiltros
            ? "Revise el texto de búsqueda o quite algún filtro."
            : esGestor ? "Cargue una base en un loop para empezar." : "Todavía no tiene contactos asignados."}
        </Vacio>
      )}
      {lista.datos && filas.length === 0 && lista.cargando && <Cargando texto="Buscando…" />}
      {lista.datos && filas.length > 0 && (
        <div aria-busy={lista.cargando}>
          <ResumenLista total={total} pagina={pagina} porPagina={POR_PAGINA} cargando={lista.cargando} />

          {/* Celular, tablet y laptops angostas (con el menú lateral): tarjetas; así no se ocultan columnas */}
          <ul className={cx("grid gap-3 transition-opacity md:grid-cols-2 xl:hidden", lista.cargando && "opacity-60")}>
            {filas.map((c) => (
              <TarjetaCaso
                key={c.id} caso={c} mostrarAsesor={esGestor}
                datos={extra.columnas.map((k) => ({ etiqueta: k.etiqueta, valor: valorExtra(c, k) }))}
                detalle={c.proximo_contacto_en ? <>Próximo contacto: <span className="tabular">{fechaHora(c.proximo_contacto_en)}</span></> : undefined}
              />
            ))}
          </ul>

          {/* Pantallas anchas: tabla con toda la fila clicable */}
          <Tabla className={cx("hidden transition-opacity xl:block", lista.cargando && "opacity-60")}>
            <thead>
              <tr>
                <ThOrden extra={extra} columna="nombre">Nombre</ThOrden>
                <Th>Teléfono</Th>
                {extra.columnas.map((k) => <ThOrden key={k.clave} extra={extra} campo={k}>{k.etiqueta}</ThOrden>)}
                {!campana && <Th>Loop</Th>}
                <Th>Estado</Th>
                <Th>Intentos</Th>
                <Th>Último resultado</Th>
                <Th>Próximo contacto</Th>
                {esGestor && <Th>Ejecutivo</Th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filas.map((c) => (
                <tr
                  key={c.id}
                  onClick={(e) => alClicFila(e, `/contactos/${c.id}`, (h) => router.push(h))}
                  className="cursor-pointer transition-colors hover:bg-blue-50/70 focus-within:bg-blue-50/70"
                >
                  <Td className="min-w-48">
                    <Link href={`/contactos/${c.id}`} className="font-semibold text-slate-900 hover:text-blue-700 hover:underline">
                      {c.nombre}
                    </Link>
                    {c.no_contactar && c.estado !== "no_contactar" && <Insignia tono="rojo" className="ml-2">No contactar</Insignia>}
                    {c.id_suscripcion && <div className="tabular text-xs text-slate-500">ID {c.id_suscripcion}</div>}
                  </Td>
                  <Td className="tabular whitespace-nowrap">
                    {telefono(c.telefono)}
                    {c.telefono2 && <span className="block text-xs text-slate-600">{telefono(c.telefono2)}</span>}
                  </Td>
                  {extra.columnas.map((k) => (
                    <Td key={k.clave} className={cx("max-w-56", k.tipo === "texto" ? "break-words" : "tabular whitespace-nowrap", k.tipo === "numero" && "font-semibold")}>{valorExtra(c, k)}</Td>
                  ))}
                  {!campana && <Td>{c.campana}</Td>}
                  <Td><Insignia tono={ESTADOS_CASO[c.estado]?.tono}>{ESTADOS_CASO[c.estado]?.etiqueta ?? c.estado}</Insignia></Td>
                  <Td className="tabular whitespace-nowrap">{c.intentos}/{c.max_intentos}</Td>
                  <Td>{c.ultimo_resultado ?? "—"}</Td>
                  <Td className="tabular whitespace-nowrap">{fechaHora(c.proximo_contacto_en)}</Td>
                  {esGestor && <Td>{c.asesor ?? <span className="font-medium text-amber-700">Sin asignar</span>}</Td>}
                </tr>
              ))}
            </tbody>
          </Tabla>
          <PiePagina pagina={pagina} porPagina={POR_PAGINA} total={total} onCambio={setPagina} />
        </div>
      )}
    </>
  );
}
