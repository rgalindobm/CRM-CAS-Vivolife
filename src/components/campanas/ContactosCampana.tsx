"use client";

// Pestaña Contactos de un loop: lista paginada en el servidor con búsqueda, filtros, asignación y
// descarga para Markelo (gestor).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { POR_PAGINA, PENDIENTES, SIN_ASIGNAR, alClicFila, buscarCasos, usePagina } from "@/components/asesor/casos";
import { PanelDatosExtra, ThOrden, useDatosExtra, valorExtra } from "@/components/asesor/DatosExtra";
import { PiePagina, ResumenLista } from "@/components/asesor/PaginadorCasos";
import { TarjetaCaso } from "@/components/asesor/TarjetaCaso";
import { descargarMarkelo } from "@/components/campanas/exportarMarkelo";
import { Aviso, Boton, Casilla, Cargando, Entrada, Insignia, Modal, Selector, Tabla, Td, Th, Vacio, cx, useAvisar } from "@/components/ui";
import { useDatos, useRetraso } from "@/lib/datos";
import { ESTADOS_ACTIVOS, ESTADOS_CASO, ROLES, fecha, fechaHora, hoyGT, num, telefono } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Caso, EstadoCaso, Usuario } from "@/lib/tipos";

/** Qué mostrar en la columna de próximo contacto de un caso. */
function proximo(c: Caso) {
  if (c.estado === "compromiso" && c.compromiso_fecha) return <>Compromiso {fecha(c.compromiso_fecha)}</>;
  if (c.proximo_contacto_en && ESTADOS_ACTIVOS.includes(c.estado)) return <>{fechaHora(c.proximo_contacto_en)}</>;
  return null;
}

export function ContactosCampana({ campanaId, usuarios, equipo = [], alCambiar }: {
  campanaId: string;
  /** Todos los usuarios del CRM (activos e inactivos). */
  usuarios: Usuario[];
  /** Ids del equipo del loop: quien no es administrador solo puede asignar a ellos. */
  equipo?: string[];
  /** Se llama después de asignar, para refrescar el equipo del loop. */
  alCambiar: () => void;
}) {
  const { esGestor, esAdmin } = usePerfil();
  const router = useRouter();
  const avisar = useAvisar();
  const [busqueda, setBusqueda] = useState("");
  const texto = useRetraso(busqueda.trim(), 300);
  const [estado, setEstado] = useState("");
  const [asesor, setAsesor] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [codigo, setCodigo] = useState("");
  const [sinGestionar, setSinGestionar] = useState(false);
  const [incluirCerrados, setIncluirCerrados] = useState(false);
  const [descargando, setDescargando] = useState(false);
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  const [destino, setDestino] = useState("");
  const [asignando, setAsignando] = useState(false);
  const [errorAsignar, setErrorAsignar] = useState<string | null>(null);
  /** Confirmación pendiente: asignar a varios (asesor) o quitar la asignación (null). */
  const [confirmar, setConfirmar] = useState<{ asesor: string | null } | null>(null);
  const asesorFiltro = esGestor ? asesor : "";
  // Orden y filtros por los datos extra de la base (aseguradora, última canasta, fechas…).
  const extra = useDatosExtra(campanaId);

  // Al cambiar cualquier filtro la página vuelve a la 1.
  const [pagina, setPagina] = usePagina(`${campanaId}|${texto}|${estado}|${asesorFiltro}|${desde}|${hasta}|${codigo}|${sinGestionar}|${extra.clave}`);

  const { datos, cargando, error, recargar } = useDatos(
    () => buscarCasos({ campana: campanaId, estado, asesor: asesorFiltro, texto, pagina, desde, hasta, codigo, sinGestionar, extras: extra.filtros, orden: extra.orden }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `extra.clave` resume orden y filtros de datos
    [campanaId, texto, estado, asesorFiltro, pagina, desde, hasta, codigo, sinGestionar, extra.clave],
  );

  // Códigos de rechazo / segmentos que tiene el loop, para el filtro.
  const codigos = useDatos(async () => {
    const { data, error: e } = await supabase().rpc("crm_codigos_loop", { p_campana: campanaId });
    if (e) throw e;
    return (data ?? []) as { valor: string; casos: number }[];
  }, [campanaId]);

  const filas = datos?.filas ?? [];
  const total = datos?.total ?? 0;
  // El administrador puede asignar a cualquier usuario activo (y así lo agrega al equipo);
  // el supervisor, solo a quienes ya están en el equipo del loop.
  const enEquipo = new Set(equipo);
  const activos = usuarios.filter((u) => u.activo && (esAdmin || enEquipo.has(u.id)));
  const asesores = activos.filter((u) => u.rol === "asesor");
  const otros = activos.filter((u) => u.rol !== "asesor");
  const hayFiltros = busqueda.trim() !== "" || estado !== "" || asesor !== "" || desde !== "" || hasta !== "" || codigo !== "" || sinGestionar || extra.filtros.length > 0;
  const hoy = hoyGT();
  const soloHoy = desde === hoy && hasta === hoy && sinGestionar;

  /** Atajo: los que entraron hoy y nadie ha llamado. Otro clic lo quita. */
  function alternarHoy() {
    alFiltrar(() => {
      if (soloHoy) {
        setDesde("");
        setHasta("");
        setSinGestionar(false);
      } else {
        setDesde(hoy);
        setHasta(hoy);
        setSinGestionar(true);
      }
    });
  }

  function limpiarFiltros() {
    alFiltrar(() => {
      setBusqueda("");
      setEstado("");
      setAsesor("");
      setDesde("");
      setHasta("");
      setCodigo("");
      setSinGestionar(false);
      extra.limpiar();
    });
  }

  async function markelo() {
    if (descargando) return;
    setDescargando(true);
    try {
      const n = await descargarMarkelo({
        campana: campanaId, estado, asesor: asesorFiltro, texto, desde, hasta, codigo, sinGestionar, incluirCerrados,
      });
      avisar(n === 0 ? "No hay contactos con esos filtros: el archivo va vacío" : `Excel para Markelo con ${num(n)} ${n === 1 ? "contacto" : "contactos"}`, n === 0 ? "info" : "exito");
    } catch (e) {
      avisar(mensajeError(e), "error");
    } finally {
      setDescargando(false);
    }
  }
  const enPagina = filas.filter((f) => seleccion.has(f.id)).length;
  const todaLaPagina = filas.length > 0 && enPagina === filas.length;

  // Al cambiar un filtro se limpia la selección (la página vuelve sola a la 1).
  function alFiltrar(aplicar: () => void) {
    aplicar();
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

  /** «Quitar asignación» siempre se confirma; «Asignar», cuando hay más de un contacto marcado. */
  function pedirAsignar(asesorId: string | null) {
    if (seleccion.size === 0 || asignando) return;
    setErrorAsignar(null);
    if (asesorId === null || seleccion.size > 1) setConfirmar({ asesor: asesorId });
    else void asignar(asesorId);
  }

  async function asignar(asesorId: string | null) {
    if (seleccion.size === 0 || asignando) return;
    setAsignando(true);
    setErrorAsignar(null);
    const { data, error: e } = await supabase().rpc("crm_asignar", { p_casos: [...seleccion], p_asesor: asesorId });
    setAsignando(false);
    if (e) {
      // Con la confirmación abierta, el error se ve dentro de ella.
      setErrorAsignar(mensajeError(e));
      return;
    }
    setConfirmar(null);
    const n = (data as number | null) ?? 0;
    const nombre = usuarios.find((u) => u.id === asesorId)?.nombre;
    avisar(
      asesorId
        ? `${n} ${n === 1 ? "contacto asignado" : "contactos asignados"} a ${nombre ?? "el ejecutivo"}`
        : `Se quitó la asignación de ${n} ${n === 1 ? "contacto" : "contactos"}`,
      "exito",
    );
    setSeleccion(new Set());
    // Con el filtro por ejecutivo, los contactos reasignados salen de la lista: se vuelve al inicio.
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
            type="search" placeholder="Nombre, teléfono o ID de suscripción" value={busqueda} className="min-h-11"
            onChange={(e) => alFiltrar(() => setBusqueda(e.target.value))}
          />
        </label>
        <label className="w-full sm:w-52">
          <span className="mb-1 block text-sm font-medium text-slate-700">Estado</span>
          <Selector value={estado} className="min-h-11" onChange={(e) => alFiltrar(() => setEstado(e.target.value))}>
            <option value="">Todos</option>
            <option value={PENDIENTES}>Pendientes (en cola)</option>
            {(Object.keys(ESTADOS_CASO) as EstadoCaso[]).map((s) => <option key={s} value={s}>{ESTADOS_CASO[s].etiqueta}</option>)}
          </Selector>
        </label>
        {esGestor && (
          <label className="w-full sm:w-56">
            <span className="mb-1 block text-sm font-medium text-slate-700">Ejecutivo</span>
            <Selector value={asesor} className="min-h-11" onChange={(e) => alFiltrar(() => setAsesor(e.target.value))}>
              <option value="">Todos</option>
              <option value={SIN_ASIGNAR}>Sin asignar</option>
              {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nombre}{!u.activo ? " (inactivo)" : ""}</option>)}
            </Selector>
          </label>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="w-[calc(50%-0.375rem)] sm:w-40">
          <span className="mb-1 block text-sm font-medium text-slate-700">Ingresó desde</span>
          <Entrada type="date" value={desde} max={hasta || undefined} className="min-h-11" onChange={(e) => alFiltrar(() => setDesde(e.target.value))} />
        </label>
        <label className="w-[calc(50%-0.375rem)] sm:w-40">
          <span className="mb-1 block text-sm font-medium text-slate-700">Hasta</span>
          <Entrada type="date" value={hasta} min={desde || undefined} className="min-h-11" onChange={(e) => alFiltrar(() => setHasta(e.target.value))} />
        </label>
        <label className="w-full sm:w-56">
          <span className="mb-1 block text-sm font-medium text-slate-700">Código de rechazo o segmento</span>
          <Selector value={codigo} className="min-h-11" onChange={(e) => alFiltrar(() => setCodigo(e.target.value))}>
            <option value="">Todos</option>
            {(codigos.datos ?? []).map((c) => <option key={c.valor} value={c.valor}>{c.valor} ({num(c.casos)})</option>)}
          </Selector>
        </label>
        <Casilla
          etiqueta="Sin gestionar" checked={sinGestionar} className="min-h-11"
          onChange={(e) => alFiltrar(() => setSinGestionar(e.target.checked))}
        />
        <Boton variante={soloHoy ? "primario" : "secundario"} className="min-h-11" aria-pressed={soloHoy} onClick={alternarHoy}>
          Nuevos de hoy sin gestionar
        </Boton>
        {hayFiltros && <Boton variante="fantasma" className="min-h-11" onClick={limpiarFiltros}>Quitar filtros</Boton>}
      </div>

      <PanelDatosExtra extra={extra} alCambiar={() => setSeleccion(new Set())} />

      {esGestor && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-white px-4 py-3 shadow-sm ring-1 ring-slate-200">
          <div className="min-w-0 flex-1 text-sm text-slate-700">
            <p className="font-medium text-slate-800">Base para Markelo</p>
            <p className="text-xs text-slate-600">
              Usa los filtros de arriba. Nunca incluye «No contactar»
              {estado ? "." : incluirCerrados ? "; incluye cerrados y recuperados." : " ni casos cerrados o recuperados."}
            </p>
          </div>
          {!estado && (
            <Casilla
              etiqueta="Incluir cerrados y recuperados" checked={incluirCerrados} className="min-h-11"
              onChange={(e) => setIncluirCerrados(e.target.checked)}
            />
          )}
          <Boton variante="secundario" className="min-h-11" cargando={descargando} onClick={() => void markelo()}>
            Descargar Excel (Markelo)
          </Boton>
        </div>
      )}

      {esGestor && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-white px-4 py-3 shadow-sm ring-1 ring-slate-200">
          <p className="text-sm font-medium text-slate-800" aria-live="polite">
            {seleccion.size === 0
              ? "Marque contactos para asignarlos"
              : `${seleccion.size} ${seleccion.size === 1 ? "seleccionado" : "seleccionados"}`}
          </p>
          {filas.length > 0 && (
            <Casilla
              etiqueta="Seleccionar los de esta página" checked={todaLaPagina} onChange={alternarPagina}
              className="min-h-11 lg:hidden"
            />
          )}
          <div className="flex w-full flex-wrap items-center gap-2 md:ml-auto md:w-auto">
            <Selector
              aria-label="Asignar a" className="min-h-11 w-full sm:w-56" value={destino} disabled={seleccion.size === 0 || asignando}
              onChange={(e) => setDestino(e.target.value)}
            >
              <option value="">{activos.length === 0 ? "El equipo no tiene personas activas" : "Asignar a…"}</option>
              {asesores.length > 0 && (
                <optgroup label="Ejecutivos">
                  {asesores.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}
                </optgroup>
              )}
              {otros.length > 0 && (
                <optgroup label="Supervisores y administradores">
                  {otros.map((u) => <option key={u.id} value={u.id}>{u.nombre} · {ROLES[u.rol] ?? u.rol}</option>)}
                </optgroup>
              )}
            </Selector>
            <Boton className="min-h-11" disabled={seleccion.size === 0 || !destino} cargando={asignando && !confirmar} onClick={() => pedirAsignar(destino)}>
              Asignar
            </Boton>
            <Boton variante="secundario" className="min-h-11" disabled={seleccion.size === 0 || asignando} onClick={() => pedirAsignar(null)}>
              Quitar asignación
            </Boton>
            {seleccion.size > 0 && (
              <Boton variante="fantasma" className="min-h-11" disabled={asignando} onClick={() => setSeleccion(new Set())}>Limpiar</Boton>
            )}
          </div>
        </div>
      )}

      {errorAsignar && <Aviso tipo="error">{errorAsignar}</Aviso>}
      {error && <Aviso tipo="error">{error}</Aviso>}

      {!datos && cargando && <Cargando texto="Cargando contactos…" />}

      {datos && total === 0 && !cargando && (
        <Vacio titulo={hayFiltros ? "Ningún contacto coincide con la búsqueda" : "Este loop aún no tiene contactos"}>
          {hayFiltros
            ? "Pruebe con otro texto o quite los filtros."
            : esGestor ? "Suba la base con el botón «Cargar base»." : "Todavía no le han asignado contactos en este loop."}
        </Vacio>
      )}

      {datos && total > 0 && filas.length === 0 && !cargando && (
        <Vacio titulo="Esta página ya no tiene contactos">
          <Boton variante="secundario" className="mt-2 min-h-11" onClick={() => setPagina(1)}>Ir a la primera página</Boton>
        </Vacio>
      )}

      {filas.length > 0 && (
        <div aria-busy={cargando}>
          <ResumenLista total={total} pagina={pagina} porPagina={POR_PAGINA} cargando={cargando} />

          {/* Celular y tablet: tarjetas (toda la tarjeta abre el contacto); se ve el ejecutivo sin desplazar. */}
          <ul className={cx("space-y-3 transition-opacity md:grid md:grid-cols-2 md:gap-3 md:space-y-0 lg:hidden", cargando && "opacity-60")}>
            {filas.map((c) => {
              const p = proximo(c);
              return (
                <TarjetaCaso
                  key={c.id} caso={c} mostrarAsesor={esGestor}
                  datos={extra.columnas.map((k) => ({ etiqueta: k.etiqueta, valor: valorExtra(c, k) }))}
                  detalle={p ? <>Próximo: <span className="tabular">{p}</span></> : undefined}
                  seleccion={esGestor ? { marcado: seleccion.has(c.id), onCambio: () => alternar(c.id) } : undefined}
                />
              );
            })}
          </ul>

          {/* Computadora: tabla con toda la fila clicable */}
          <Tabla className={cx("hidden transition-opacity lg:block", cargando && "opacity-60")}>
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
                <ThOrden extra={extra} columna="nombre">Contacto</ThOrden>
                <Th>Teléfono</Th>
                {extra.columnas.map((k) => <ThOrden key={k.clave} extra={extra} campo={k}>{k.etiqueta}</ThOrden>)}
                <Th>Estado</Th>
                <ThOrden extra={extra} columna="intentos" tipo="numero">Intentos</ThOrden>
                <Th>Último resultado</Th>
                <ThOrden extra={extra} columna="proximo_contacto_en" tipo="fecha">Próximo contacto</ThOrden>
                {esGestor && <Th>Ejecutivo</Th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filas.map((c) => {
                const e = ESTADOS_CASO[c.estado];
                const marcado = seleccion.has(c.id);
                return (
                  <tr
                    key={c.id}
                    onClick={(ev) => alClicFila(ev, `/contactos/${c.id}`, (h) => router.push(h))}
                    className={cx(
                      "cursor-pointer transition-colors focus-within:bg-blue-50/70",
                      marcado ? "bg-blue-50 hover:bg-blue-100/60" : "hover:bg-blue-50/70",
                    )}
                  >
                    {esGestor && (
                      <Td>
                        {/* La etiqueta agranda el área de la casilla y evita abrir el contacto al marcarla. */}
                        <label className="-m-2.5 flex cursor-pointer p-2.5">
                          <input
                            type="checkbox" aria-label={`Seleccionar a ${c.nombre}`}
                            className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                            checked={marcado} onChange={() => alternar(c.id)}
                          />
                        </label>
                      </Td>
                    )}
                    <Td className="min-w-48">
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
                    {extra.columnas.map((k) => (
                      <Td key={k.clave} className={cx("max-w-56", k.tipo === "texto" ? "break-words" : "tabular whitespace-nowrap", k.tipo === "numero" && "font-semibold")}>{valorExtra(c, k)}</Td>
                    ))}
                    <Td><Insignia tono={e?.tono}>{e?.etiqueta ?? c.estado}</Insignia></Td>
                    <Td className="tabular whitespace-nowrap">{c.intentos} de {c.max_intentos}</Td>
                    <Td>
                      {c.ultimo_resultado ?? <span className="text-slate-500">Sin gestión</span>}
                      {c.ultima_gestion_en && <div className="text-xs text-slate-500">{fechaHora(c.ultima_gestion_en)}</div>}
                    </Td>
                    <Td className="whitespace-nowrap">{proximo(c) ?? <span className="text-slate-500">—</span>}</Td>
                    {esGestor && <Td>{c.asesor ?? <span className="text-amber-700">Sin asignar</span>}</Td>}
                  </tr>
                );
              })}
            </tbody>
          </Tabla>
          <PiePagina pagina={pagina} porPagina={POR_PAGINA} total={total} onCambio={setPagina} />
        </div>
      )}

      {confirmar && (
        <Modal
          abierto titulo={confirmar.asesor ? "Confirmar asignación" : "Quitar asignación"}
          onCerrar={() => { if (!asignando) setConfirmar(null); }}
          pie={
            <>
              <Boton variante="secundario" disabled={asignando} onClick={() => setConfirmar(null)}>Cancelar</Boton>
              <Boton
                variante={confirmar.asesor ? "primario" : "peligro"} cargando={asignando}
                onClick={() => void asignar(confirmar.asesor)}
              >
                {confirmar.asesor
                  ? `Sí, asignar ${seleccion.size}`
                  : `Sí, quitar a ${seleccion.size}`}
              </Boton>
            </>
          }
        >
          {confirmar.asesor ? (
            <p className="text-sm text-slate-800">
              ¿Asignar <strong>{seleccion.size} {seleccion.size === 1 ? "contacto" : "contactos"}</strong> a{" "}
              <strong>{usuarios.find((u) => u.id === confirmar.asesor)?.nombre ?? "la persona elegida"}</strong>? Si ya tenían ejecutivo,
              pasan a esta persona. El historial de llamadas no cambia.
            </p>
          ) : (
            <p className="text-sm text-slate-800">
              ¿Quitar el ejecutivo a <strong>{seleccion.size} {seleccion.size === 1 ? "contacto" : "contactos"}</strong>? Quedarán
              sin asignar hasta que los reparta de nuevo. El historial de llamadas no cambia.
            </p>
          )}
          {errorAsignar && <Aviso tipo="error" className="mt-3">{errorAsignar}</Aviso>}
        </Modal>
      )}
    </div>
  );
}
