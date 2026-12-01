"use client";

// Pestaña Contactos de una campaña: lista con búsqueda, filtros y asignación (gestor).
import Link from "next/link";
import { useState } from "react";
import { Aviso, Boton, Cargando, Entrada, Insignia, Paginacion, Selector, Tabla, Td, Th, Vacio, useAvisar } from "@/components/ui";
import { useDatos, useRetraso } from "@/lib/datos";
import { ESTADOS_ACTIVOS, ESTADOS_CASO, ROLES, fecha, fechaHora, telefono } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Caso, EstadoCaso, Usuario } from "@/lib/tipos";

const POR_PAGINA = 50;
const SIN_ASIGNAR = "sin_asignar";
const PENDIENTES = "pendientes";

/**
 * Filtro `or` de PostgREST para buscar por nombre, teléfono o ID de suscripción (igual que en Contactos).
 * El valor va entre comillas, así las comas, puntos y paréntesis del texto no rompen el filtro;
 * los caracteres con significado especial (% * " \) se cambian por "_" (un carácter cualquiera).
 */
function filtroBusqueda(texto: string): string | null {
  const t = texto.trim().replace(/\s+/g, " ");
  if (!t) return null;
  const patron = (valor: string) => `"%${valor.replace(/[%*"\\]/g, "_")}%"`;
  // "5555-1234" o "+502 5555 1234" se buscan como dígitos, que es como se guardan los teléfonos.
  let digitos = /^[\d\s()+-]+$/.test(t) ? t.replace(/\D/g, "") : "";
  if (digitos.length === 11 && digitos.startsWith("502")) digitos = digitos.slice(3);
  const todo = patron(t);
  const tel = patron(digitos || t);
  return `nombre.ilike.${todo},telefono.ilike.${tel},telefono2.ilike.${tel},id_suscripcion.ilike.${todo}`;
}

export function ContactosCampana({ campanaId, usuarios, alCambiar }: {
  campanaId: string;
  /** Todos los usuarios del CRM (activos e inactivos). */
  usuarios: Usuario[];
  /** Se llama después de asignar, para refrescar el equipo de la campaña. */
  alCambiar: () => void;
}) {
  const { esGestor } = usePerfil();
  const avisar = useAvisar();
  const [busqueda, setBusqueda] = useState("");
  const texto = useRetraso(busqueda.trim(), 300);
  const [estado, setEstado] = useState("");
  const [asesor, setAsesor] = useState("");
  const [pagina, setPagina] = useState(1);
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  const [destino, setDestino] = useState("");
  const [asignando, setAsignando] = useState(false);
  const [errorAsignar, setErrorAsignar] = useState<string | null>(null);

  const { datos, cargando, error, recargar } = useDatos(async () => {
    let consulta = supabase().from("crm_v_casos").select("*", { count: "exact" }).eq("campana_id", campanaId);
    const filtro = filtroBusqueda(texto);
    if (filtro) consulta = consulta.or(filtro);
    if (estado === PENDIENTES) consulta = consulta.in("estado", ESTADOS_ACTIVOS);
    else if (estado) consulta = consulta.eq("estado", estado);
    if (esGestor && asesor === SIN_ASIGNAR) consulta = consulta.is("asesor_id", null);
    else if (esGestor && asesor) consulta = consulta.eq("asesor_id", asesor);
    const desde = (pagina - 1) * POR_PAGINA;
    const { data, count, error: e } = await consulta
      .order("nombre")
      .order("id")
      .range(desde, desde + POR_PAGINA - 1);
    if (e) throw e;
    return { filas: data as Caso[], total: count ?? 0 };
  }, [campanaId, texto, estado, asesor, pagina, esGestor]);

  const filas = datos?.filas ?? [];
  const total = datos?.total ?? 0;
  const activos = usuarios.filter((u) => u.activo);
  const asesores = activos.filter((u) => u.rol === "asesor");
  const otros = activos.filter((u) => u.rol !== "asesor");
  const hayFiltros = busqueda.trim() !== "" || estado !== "" || asesor !== "";
  const enPagina = filas.filter((f) => seleccion.has(f.id)).length;
  const todaLaPagina = filas.length > 0 && enPagina === filas.length;

  // Al cambiar un filtro se vuelve a la primera página y se limpia la selección.
  function alFiltrar(aplicar: () => void) {
    aplicar();
    setPagina(1);
    setSeleccion(new Set());
    setErrorAsignar(null);
  }

  function alternar(id: string) {
    setSeleccion((p) => {
      const s = new Set(p);
      if (s.has(id)) s.delete(id);
      else s.add(id);
      return s;
    });
  }

  function alternarPagina() {
    setSeleccion((p) => {
      const s = new Set(p);
      for (const f of filas) {
        if (todaLaPagina) s.delete(f.id);
        else s.add(f.id);
      }
      return s;
    });
  }

  async function asignar(asesorId: string | null) {
    if (seleccion.size === 0 || asignando) return;
    setAsignando(true);
    setErrorAsignar(null);
    const { data, error: e } = await supabase().rpc("crm_asignar", { p_casos: [...seleccion], p_asesor: asesorId });
    setAsignando(false);
    if (e) {
      setErrorAsignar(mensajeError(e));
      return;
    }
    const n = (data as number | null) ?? 0;
    const nombre = usuarios.find((u) => u.id === asesorId)?.nombre;
    avisar(
      asesorId
        ? `${n} ${n === 1 ? "contacto asignado" : "contactos asignados"} a ${nombre ?? "el asesor"}`
        : `Se quitó la asignación de ${n} ${n === 1 ? "contacto" : "contactos"}`,
      "exito",
    );
    setSeleccion(new Set());
    // Con el filtro por asesor, los contactos reasignados salen de la lista: se vuelve al inicio.
    if (asesor && pagina !== 1) setPagina(1);
    else recargar();
    alCambiar();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-56 flex-1">
          <span className="mb-1 block text-sm font-medium text-slate-700">Buscar</span>
          <Entrada
            type="search" placeholder="Nombre, teléfono o ID de suscripción" value={busqueda}
            onChange={(e) => alFiltrar(() => setBusqueda(e.target.value))}
          />
        </label>
        <label className="w-full sm:w-52">
          <span className="mb-1 block text-sm font-medium text-slate-700">Estado</span>
          <Selector value={estado} onChange={(e) => alFiltrar(() => setEstado(e.target.value))}>
            <option value="">Todos</option>
            <option value={PENDIENTES}>Pendientes (en cola)</option>
            {(Object.keys(ESTADOS_CASO) as EstadoCaso[]).map((s) => <option key={s} value={s}>{ESTADOS_CASO[s].etiqueta}</option>)}
          </Selector>
        </label>
        {esGestor && (
          <label className="w-full sm:w-56">
            <span className="mb-1 block text-sm font-medium text-slate-700">Asesor</span>
            <Selector value={asesor} onChange={(e) => alFiltrar(() => setAsesor(e.target.value))}>
              <option value="">Todos</option>
              <option value={SIN_ASIGNAR}>Sin asignar</option>
              {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nombre}{!u.activo ? " (inactivo)" : ""}</option>)}
            </Selector>
          </label>
        )}
      </div>

      {esGestor && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-white px-4 py-3 shadow-sm ring-1 ring-slate-200">
          <p className="text-sm font-medium text-slate-800" aria-live="polite">
            {seleccion.size === 0
              ? "Marque contactos para asignarlos"
              : `${seleccion.size} ${seleccion.size === 1 ? "seleccionado" : "seleccionados"}`}
          </p>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Selector
              aria-label="Asignar a" className="w-56" value={destino} disabled={seleccion.size === 0 || asignando}
              onChange={(e) => setDestino(e.target.value)}
            >
              <option value="">Asignar a…</option>
              <optgroup label="Asesores">
                {asesores.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}
              </optgroup>
              {otros.length > 0 && (
                <optgroup label="Supervisores y administradores">
                  {otros.map((u) => <option key={u.id} value={u.id}>{u.nombre} · {ROLES[u.rol] ?? u.rol}</option>)}
                </optgroup>
              )}
            </Selector>
            <Boton disabled={seleccion.size === 0 || !destino} cargando={asignando} onClick={() => void asignar(destino)}>
              Asignar
            </Boton>
            <Boton variante="secundario" disabled={seleccion.size === 0 || asignando} onClick={() => void asignar(null)}>
              Quitar asignación
            </Boton>
            {seleccion.size > 0 && (
              <Boton variante="fantasma" disabled={asignando} onClick={() => setSeleccion(new Set())}>Limpiar</Boton>
            )}
          </div>
        </div>
      )}

      {errorAsignar && <Aviso tipo="error">{errorAsignar}</Aviso>}
      {error && <Aviso tipo="error">{error}</Aviso>}

      {!datos && cargando && <Cargando texto="Cargando contactos…" />}

      {datos && total === 0 && (
        <Vacio titulo={hayFiltros ? "Ningún contacto coincide con la búsqueda" : "Esta campaña aún no tiene contactos"}>
          {hayFiltros
            ? "Pruebe con otro texto o quite los filtros."
            : esGestor ? "Suba la base con el botón «Cargar base»." : "Todavía no le han asignado contactos en esta campaña."}
        </Vacio>
      )}

      {datos && total > 0 && filas.length === 0 && (
        <Vacio titulo="Esta página ya no tiene contactos">
          <Boton variante="secundario" tamano="sm" className="mt-2" onClick={() => setPagina(1)}>Ir a la primera página</Boton>
        </Vacio>
      )}

      {filas.length > 0 && (
        <div className={cargando ? "opacity-60 transition-opacity" : "transition-opacity"}>
          <Tabla>
            <thead>
              <tr>
                {esGestor && (
                  <Th className="w-10">
                    <input
                      type="checkbox" aria-label="Seleccionar los de esta página"
                      className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                      checked={todaLaPagina} onChange={alternarPagina}
                      ref={(el) => { if (el) el.indeterminate = enPagina > 0 && !todaLaPagina; }}
                    />
                  </Th>
                )}
                <Th>Contacto</Th>
                <Th>Teléfono</Th>
                <Th>Estado</Th>
                <Th>Intentos</Th>
                <Th>Último resultado</Th>
                <Th>Próximo contacto</Th>
                {esGestor && <Th>Asesor</Th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filas.map((c) => {
                const e = ESTADOS_CASO[c.estado];
                return (
                  <tr key={c.id} className={seleccion.has(c.id) ? "bg-blue-50/60" : "hover:bg-slate-50"}>
                    {esGestor && (
                      <Td>
                        <input
                          type="checkbox" aria-label={`Seleccionar a ${c.nombre}`}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                          checked={seleccion.has(c.id)} onChange={() => alternar(c.id)}
                        />
                      </Td>
                    )}
                    <Td>
                      <Link href={`/contactos/${c.id}`} className="font-semibold text-blue-700 hover:underline">{c.nombre}</Link>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        {c.id_suscripcion && <span>ID {c.id_suscripcion}</span>}
                        {c.no_contactar && <Insignia tono="rojo">No contactar</Insignia>}
                      </div>
                    </Td>
                    <Td className="tabular whitespace-nowrap">
                      {telefono(c.telefono)}
                      {c.telefono2 && <div className="text-xs text-slate-500">{telefono(c.telefono2)}</div>}
                    </Td>
                    <Td><Insignia tono={e?.tono}>{e?.etiqueta ?? c.estado}</Insignia></Td>
                    <Td className="tabular whitespace-nowrap">{c.intentos} de {c.max_intentos}</Td>
                    <Td>
                      {c.ultimo_resultado ?? <span className="text-slate-400">Sin gestión</span>}
                      {c.ultima_gestion_en && <div className="text-xs text-slate-500">{fechaHora(c.ultima_gestion_en)}</div>}
                    </Td>
                    <Td className="whitespace-nowrap">
                      {c.estado === "compromiso" && c.compromiso_fecha
                        ? <>Compromiso {fecha(c.compromiso_fecha)}</>
                        : c.proximo_contacto_en && ESTADOS_ACTIVOS.includes(c.estado)
                          ? fechaHora(c.proximo_contacto_en)
                          : <span className="text-slate-400">—</span>}
                    </Td>
                    {esGestor && <Td>{c.asesor ?? <span className="text-amber-700">Sin asignar</span>}</Td>}
                  </tr>
                );
              })}
            </tbody>
          </Tabla>
          <Paginacion pagina={pagina} porPagina={POR_PAGINA} total={total} onCambio={setPagina} />
        </div>
      )}
    </div>
  );
}
