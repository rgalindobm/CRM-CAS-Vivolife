"use client";

// Lista de contactos (casos): búsqueda y filtros. El asesor solo ve los suyos (lo decide la base de datos).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { datosDe, filtroBusqueda } from "@/components/asesor/util";
import { OpcionesCampana } from "@/components/navegacion/OpcionesCampana";
import {
  Aviso, Boton, Campo, Cargando, Encabezado, Entrada, Insignia, Paginacion, Selector, Tabla, Td, Th, Vacio, cx,
} from "@/components/ui";
import { idsDe, unicaCampana, useMisCampanas } from "@/lib/campanas";
import { useDatos, useRetraso } from "@/lib/datos";
import { ESTADOS_CASO, fechaHora, telefono } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { supabase } from "@/lib/supabase/client";
import type { Caso, EstadoCaso } from "@/lib/tipos";

const POR_PAGINA = 50;
const SIN_ASIGNAR = "sin_asignar";
const ESTADOS = Object.keys(ESTADOS_CASO) as EstadoCaso[];

interface Opcion {
  id: string;
  nombre: string;
}

export default function PaginaContactos() {
  const { esGestor, esAdmin } = usePerfil();
  const router = useRouter();
  const [texto, setTexto] = useState("");
  // null = el usuario aún no eligió: si solo ve una campaña, queda preseleccionada.
  const [campanaElegida, setCampana] = useState<string | null>(null);
  const [estado, setEstado] = useState("");
  const [asesor, setAsesor] = useState("");
  const [pagina, setPagina] = useState(1);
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
  // La lista espera a saber cuántas campañas hay, para no buscar dos veces.
  const filtrosListos = filtros.datos !== undefined || filtros.error !== null;

  const lista = useDatos(async () => {
    if (!filtrosListos) return null;
    const desde = (pagina - 1) * POR_PAGINA;
    let consulta = supabase().from("crm_v_casos").select("*", { count: "exact" });
    const filtro = filtroBusqueda(busqueda);
    if (filtro) consulta = consulta.or(filtro);
    if (campana) consulta = consulta.eq("campana_id", campana);
    if (estado) consulta = consulta.eq("estado", estado);
    if (esGestor && asesor === SIN_ASIGNAR) consulta = consulta.is("asesor_id", null);
    else if (esGestor && asesor) consulta = consulta.eq("asesor_id", asesor);
    const { data, count, error } = await consulta.order("nombre").order("id").range(desde, desde + POR_PAGINA - 1);
    if (error) throw error;
    return { filas: (data ?? []) as Caso[], total: count ?? 0 };
  }, [busqueda, campana, estado, asesor, pagina, esGestor, filtrosListos]);

  /** Cambia un filtro y vuelve a la primera página. */
  function filtrar(cambiar: (v: string) => void) {
    return (v: string) => {
      cambiar(v);
      setPagina(1);
    };
  }

  function limpiar() {
    setTexto("");
    setCampana("");
    setEstado("");
    setAsesor("");
    setPagina(1);
  }

  // La campaña preseleccionada (única visible) no cuenta como filtro puesto por el usuario.
  const hayFiltros = !!(texto || campanaElegida || estado || asesor);
  const filas = lista.datos?.filas ?? [];
  const columnas = esGestor ? 9 : 8;

  return (
    <>
      <Encabezado
        titulo="Contactos"
        descripcion={
          esAdmin ? "Todos los contactos de todas las campañas."
          : esGestor ? "Los contactos de las campañas donde usted está en el equipo."
          : "Los contactos que tiene asignados."
        }
      />

      <div className="mb-4 grid gap-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200 sm:grid-cols-2 lg:grid-cols-12">
        <Campo etiqueta="Buscar" className={esGestor ? "sm:col-span-2 lg:col-span-4" : "sm:col-span-2 lg:col-span-6"}>
          <Entrada
            type="search" value={texto} onChange={(e) => filtrar(setTexto)(e.target.value)}
            placeholder="Nombre, teléfono o ID de suscripción" autoComplete="off"
          />
        </Campo>
        <Campo etiqueta="Campaña" className="lg:col-span-3">
          <Selector value={campana} onChange={(e) => filtrar(setCampana)(e.target.value)}>
            <option value="">Todas</option>
            {filtros.datos && <OpcionesCampana campanas={filtros.datos.campanas} mias={mias} />}
          </Selector>
        </Campo>
        <Campo etiqueta="Estado" className={esGestor ? "lg:col-span-2" : "lg:col-span-3"}>
          <Selector value={estado} onChange={(e) => filtrar(setEstado)(e.target.value)}>
            <option value="">Todos</option>
            {ESTADOS.map((e) => <option key={e} value={e}>{ESTADOS_CASO[e].etiqueta}</option>)}
          </Selector>
        </Campo>
        {esGestor && (
          <Campo etiqueta="Asesor" className="lg:col-span-3">
            <Selector value={asesor} onChange={(e) => filtrar(setAsesor)(e.target.value)}>
              <option value="">Todos</option>
              <option value={SIN_ASIGNAR}>Sin asignar</option>
              {filtros.datos?.asesores.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}
            </Selector>
          </Campo>
        )}
        {hayFiltros && (
          <div className="sm:col-span-2 lg:col-span-12">
            <Boton variante="fantasma" tamano="sm" onClick={limpiar}>Quitar filtros</Boton>
          </div>
        )}
      </div>

      {filtros.error && <Aviso tipo="error" className="mb-3">{filtros.error}</Aviso>}
      {lista.error && <Aviso tipo="error" className="mb-3">{lista.error}</Aviso>}
      {!lista.datos && !lista.error && <Cargando />}
      {lista.datos && filas.length === 0 && !lista.cargando && (
        <Vacio titulo={hayFiltros ? "Ningún contacto coincide" : "Sin contactos"}>
          {hayFiltros
            ? "Revise el texto de búsqueda o quite algún filtro."
            : esGestor ? "Cargue una base en una campaña para empezar." : "Todavía no tiene contactos asignados."}
        </Vacio>
      )}
      {lista.datos && (filas.length > 0 || lista.cargando) && (
        <>
          <Tabla className={cx(lista.cargando && "opacity-60")}>
            <thead>
              <tr>
                <Th>Nombre</Th>
                <Th>ID suscripción</Th>
                <Th>Teléfono</Th>
                <Th>Campaña</Th>
                <Th>Estado</Th>
                <Th>Intentos</Th>
                <Th>Último resultado</Th>
                <Th>Próximo contacto</Th>
                {esGestor && <Th>Asesor</Th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filas.length === 0 && (
                <tr><Td colSpan={columnas} className="py-8 text-center text-slate-500">Buscando…</Td></tr>
              )}
              {filas.map((c) => (
                <tr
                  key={c.id}
                  onClick={() => router.push(`/contactos/${c.id}`)}
                  className="cursor-pointer hover:bg-blue-50/60"
                >
                  <Td>
                    <Link
                      href={`/contactos/${c.id}`} onClick={(e) => e.stopPropagation()}
                      className="font-semibold text-slate-900 hover:text-blue-700 hover:underline"
                    >
                      {c.nombre}
                    </Link>
                    {c.no_contactar && c.estado !== "no_contactar" && <Insignia tono="rojo" className="ml-2">No contactar</Insignia>}
                  </Td>
                  <Td className="tabular whitespace-nowrap">{c.id_suscripcion ?? "—"}</Td>
                  <Td className="tabular whitespace-nowrap">
                    {telefono(c.telefono)}
                    {c.telefono2 && <span className="block text-xs text-slate-500">{telefono(c.telefono2)}</span>}
                  </Td>
                  <Td>{c.campana}</Td>
                  <Td><Insignia tono={ESTADOS_CASO[c.estado].tono}>{ESTADOS_CASO[c.estado].etiqueta}</Insignia></Td>
                  <Td className="tabular whitespace-nowrap">{c.intentos}/{c.max_intentos}</Td>
                  <Td>{c.ultimo_resultado ?? "—"}</Td>
                  <Td className="tabular whitespace-nowrap">{fechaHora(c.proximo_contacto_en)}</Td>
                  {esGestor && <Td>{c.asesor ?? <span className="text-slate-400">Sin asignar</span>}</Td>}
                </tr>
              ))}
            </tbody>
          </Tabla>
          <Paginacion pagina={pagina} porPagina={POR_PAGINA} total={lista.datos.total} onCambio={setPagina} />
        </>
      )}
    </>
  );
}
