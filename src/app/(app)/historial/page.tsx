"use client";

import { Fragment, useState } from "react";
import { SoloRol } from "@/components/SoloRol";
import { DetalleCompleto, ResumenDetalle, dispositivoLegible, uuidsEn } from "@/components/admin/detalleAuditoria";
import type { Nombres } from "@/components/admin/detalleAuditoria";
import { OpcionesCampana } from "@/components/navegacion/OpcionesCampana";
import {
  Aviso, Boton, Campo, Cargando, Encabezado, Entrada, Insignia, Paginacion, Selector, Tabla, Tarjeta, Td, Th, Vacio, cx,
} from "@/components/ui";
import { idsDe, miasPrimero, unicaCampana, useMisCampanas } from "@/lib/campanas";
import { useDatos, useRetraso } from "@/lib/datos";
import { ACCIONES, ENTIDADES, ESTADOS_CAMPANA, fechaHora, finDia, hoyGT, inicioDia } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Auditoria, Campana } from "@/lib/tipos";

type CampanaFiltro = Pick<Campana, "id" | "nombre" | "estado">;

const POR_PAGINA = 50;
const COLUMNAS = 6;
const SIN_NOMBRES: Nombres = {};

type Tono = "gris" | "azul" | "verde" | "ambar" | "rojo" | "morado";
const TONO_ACCION: Record<string, Tono> = {
  crear: "verde",
  editar: "azul",
  eliminar: "rojo",
  exportar: "ambar",
  cargar_base: "morado",
  reasignar_asesor: "azul",
  archivar_campana: "ambar",
  desarchivar_campana: "verde",
  archivar_usuario: "ambar",
  desarchivar_usuario: "verde",
  eliminar_campanas: "rojo",
  eliminar_carga: "rojo",
  mover_carga: "ambar",
  inicio_sesion: "gris",
  atender_escalamiento: "verde",
  guardar_cuotas: "azul",
  crear_loop_senal: "verde",
};

/** Una fila del historial; «Guardó loop» se une a «Creó/Editó loop» del mismo momento. */
interface Grupo {
  principal: Auditoria;
  /** «Guardó loop» (equipo y resultados) que acompaña a la fila principal. */
  extra: Auditoria | null;
}

const minuto = (f: string) => Math.floor(Date.parse(f) / 60000);

/** ¿Son «Creó/Editó loop» + «Guardó loop» de la misma persona, loop y minuto? */
function seAgrupan(a: Auditoria, b: Auditoria): boolean {
  const acciones = new Set([a.accion, b.accion]);
  return (
    a.entidad === "crm_campanas" && b.entidad === "crm_campanas" &&
    Boolean(a.entidad_id) && a.entidad_id === b.entidad_id && a.usuario_id === b.usuario_id &&
    acciones.has("guardar_campana") && (acciones.has("crear") || acciones.has("editar")) &&
    minuto(a.fecha) === minuto(b.fecha)
  );
}

function agrupar(filas: Auditoria[]): Grupo[] {
  const grupos: Grupo[] = [];
  for (let i = 0; i < filas.length; i++) {
    const a = filas[i];
    const b = filas[i + 1];
    if (b && seAgrupan(a, b)) {
      grupos.push(a.accion === "guardar_campana" ? { principal: b, extra: a } : { principal: a, extra: b });
      i++;
    } else {
      grupos.push({ principal: a, extra: null });
    }
  }
  return grupos;
}

/** Nombres que devuelve crm_nombres: usuarios «Nombre (correo)» y contactos «Nombre (ID)». */
interface NombresServidor {
  usuarios: Record<string, string>;
  contactos: Record<string, string>;
}
const SIN_NOMBRES_SERVIDOR: NombresServidor = { usuarios: {}, contactos: {} };

/** Texto libre → patrón seguro para `ilike` (sin comodines del usuario). */
function patronContiene(t: string): string {
  return `%${t.replace(/[\\*]/g, "").replace(/[%_]/g, "\\$&")}%`;
}

export default function PaginaHistorial() {
  return (
    <SoloRol roles={["admin"]}>
      <Historial />
    </SoloRol>
  );
}

type Verificacion = { ok: boolean; registros: number; problema?: string; orden?: number; fecha?: string };

function Historial() {
  const { esAdmin } = usePerfil();
  const [verificacion, setVerificacion] = useState<Verificacion | null>(null);
  const [verificando, setVerificando] = useState(false);
  const [errorVerificar, setErrorVerificar] = useState<string | null>(null);
  async function verificar() {
    setVerificando(true);
    setErrorVerificar(null);
    const { data, error: e } = await supabase().rpc("crm_verificar_historial");
    setVerificando(false);
    if (e) return setErrorVerificar(mensajeError(e));
    setVerificacion(data as Verificacion);
  }
  const [accion, setAccion] = useState("");
  const [usuario, setUsuario] = useState("");
  const [entidad, setEntidad] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  // null = el usuario aún no eligió: si solo ve un loop, queda preseleccionada.
  const [campanaElegida, setCampana] = useState<string | null>(null);
  const [pagina, setPagina] = useState(1);
  const [abierta, setAbierta] = useState<number | null>(null);
  const usuarioBuscado = useRetraso(usuario.trim(), 350);

  /** Cambia un filtro y vuelve a la primera página. */
  function filtrar(aplicar: () => void) {
    aplicar();
    setPagina(1);
    setAbierta(null);
  }

  function limpiar() {
    filtrar(() => {
      setAccion("");
      setUsuario("");
      setEntidad("");
      setDesde("");
      setHasta("");
      setCampana("");
    });
  }

  const opcionesCampana = useDatos(async () => {
    const { data, error } = await supabase().from("crm_campanas").select("id, nombre, estado").order("nombre");
    if (error) throw error;
    return (data ?? []) as CampanaFiltro[];
  }, []);
  const mias = idsDe(useMisCampanas().campanas);
  const campanas = miasPrimero(opcionesCampana.datos ?? [], mias);
  const campana = campanaElegida ?? unicaCampana(opcionesCampana.datos);
  // El historial espera a saber cuántas loops hay, para no consultar dos veces.
  const campanasListas = opcionesCampana.datos !== undefined || opcionesCampana.error !== null;

  const { datos, cargando, error, recargar } = useDatos(async () => {
    if (!campanasListas) return null;
    let consulta = supabase()
      .from("crm_auditoria")
      .select("id, fecha, usuario_id, usuario_email, accion, entidad, entidad_id, detalle, ip, dispositivo, sesion_id, hash", { count: "exact" });
    if (accion) consulta = consulta.eq("accion", accion);
    if (entidad) consulta = consulta.eq("entidad", entidad);
    // Cambios del loop, sus cargas, repartos, exportaciones, cupones y refuerzos.
    if (campana) consulta = consulta.eq("entidad_id", campana);
    if (usuarioBuscado) consulta = consulta.ilike("usuario_email", patronContiene(usuarioBuscado));
    if (desde) consulta = consulta.gte("fecha", inicioDia(desde));
    if (hasta) consulta = consulta.lte("fecha", finDia(hasta));
    const inicio = (pagina - 1) * POR_PAGINA;
    const { data, count, error } = await consulta
      .order("fecha", { ascending: false })
      .order("id", { ascending: false })
      .range(inicio, inicio + POR_PAGINA - 1);
    if (error) throw error;
    return { filas: data as Auditoria[], total: count ?? 0 };
  }, [accion, entidad, campana, usuarioBuscado, desde, hasta, pagina, campanasListas]);

  // Nombres de personas, loops, resultados y motivos, para no mostrar identificadores.
  // Si esta consulta falla, el historial se muestra igual (con los identificadores).
  const { datos: nombres } = useDatos(async () => {
    const tablas = ["crm_usuarios", "crm_campanas", "crm_resultados", "crm_motivos"];
    const respuestas = await Promise.all(tablas.map((t) => supabase().from(t).select("id, nombre")));
    const mapa: Nombres = {};
    for (const r of respuestas) {
      for (const f of (r.data ?? []) as { id: string; nombre: string }[]) mapa[f.id] = f.nombre;
    }
    return mapa;
  }, []);
  // Personas y contactos de la página actual (incluye archivados para el administrador): una sola llamada por página.
  const idsPagina = datos
    ? Array.from(new Set(datos.filas.flatMap((f) => [f.usuario_id, f.entidad_id, ...uuidsEn(f.detalle)])))
        .filter((x): x is string => Boolean(x) && uuidsEn(x).length === 1)
        .sort()
        .join(",")
    : "";
  const { datos: nombresPagina } = useDatos(async (): Promise<NombresServidor> => {
    if (!idsPagina) return SIN_NOMBRES_SERVIDOR;
    const ids = idsPagina.split(",");
    const { data, error } = await supabase().rpc("crm_nombres", { p_usuarios: ids, p_contactos: ids });
    // Si falla, se muestran los nombres que ya se tienen (o los identificadores).
    if (error || !data) return SIN_NOMBRES_SERVIDOR;
    const r = data as Partial<NombresServidor>;
    return { usuarios: r.usuarios ?? {}, contactos: r.contactos ?? {} };
  }, [idsPagina]);
  const servidor = nombresPagina ?? SIN_NOMBRES_SERVIDOR;
  const mapaNombres: Nombres = { ...(nombres ?? SIN_NOMBRES), ...servidor.usuarios, ...servidor.contactos };
  const grupos = datos ? agrupar(datos.filas) : [];

  /** Quién hizo la acción: su nombre (y el correo aparte), o solo el correo si no se tiene el nombre. */
  function actor(f: Auditoria): { nombre: string | null; correo: string | null } {
    const correo = f.usuario_email;
    if (!f.usuario_id) return { nombre: null, correo };
    const completo = servidor.usuarios[f.usuario_id];
    if (completo) {
      const sufijo = correo ? ` (${correo})` : "";
      return { nombre: sufijo && completo.endsWith(sufijo) ? completo.slice(0, -sufijo.length) : completo, correo };
    }
    return { nombre: nombres?.[f.usuario_id] ?? null, correo };
  }

  const hayFiltros = Boolean(accion || usuario || entidad || desde || hasta || campanaElegida);
  const soloExportaciones = accion === "exportar";
  const rangoInvertido = Boolean(desde && hasta && desde > hasta);
  const hoy = hoyGT();

  return (
    <>
      <Encabezado
        titulo="Historial de cambios"
        descripcion="Quién hizo qué, cuándo y desde dónde: inicios de sesión, usuarios, loops, cargas de base, asignaciones, escalamientos y exportaciones."
      >
        {esAdmin && <Boton variante="secundario" onClick={() => void verificar()} cargando={verificando}>Verificar integridad</Boton>}
        <Boton variante="secundario" onClick={recargar} cargando={cargando && Boolean(datos)}>Actualizar</Boton>
      </Encabezado>

      {errorVerificar && <Aviso tipo="error" className="mb-4">{errorVerificar}</Aviso>}
      {verificacion && (
        <Aviso tipo={verificacion.ok ? "exito" : "error"} className="mb-4">
          {verificacion.ok
            ? `Historial íntegro: los ${verificacion.registros.toLocaleString("es-GT")} registros tienen su sello correcto y ninguno fue alterado ni borrado.`
            : `Alerta: ${verificacion.problema === "falta un registro" ? "falta un registro" : "un registro fue alterado"} cerca del ${verificacion.fecha ? fechaHora(verificacion.fecha) : "registro"} (registro n.º ${verificacion.orden}). Los ${verificacion.registros.toLocaleString("es-GT")} anteriores están correctos. Avise al equipo técnico.`}
        </Aviso>
      )}
      <Aviso className="mb-4">
        Cada registro guarda la IP, el dispositivo y un sello encadenado con el anterior: nadie puede modificarlo ni
        borrarlo. Las gestiones (llamadas) no aparecen aquí: son su propio registro y tampoco se pueden editar ni borrar.
      </Aviso>

      <Tarjeta className="mb-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <Campo etiqueta="Acción">
            <Selector value={accion} onChange={(e) => filtrar(() => setAccion(e.target.value))}>
              <option value="">Todas</option>
              {Object.entries(ACCIONES).map(([clave, etiqueta]) => <option key={clave} value={clave}>{etiqueta}</option>)}
            </Selector>
          </Campo>
          <Campo etiqueta="Loop">
            <Selector value={campana} onChange={(e) => filtrar(() => setCampana(e.target.value))}>
              <option value="">Todas</option>
              <OpcionesCampana
                campanas={campanas} mias={mias}
                etiqueta={(c) => (c.estado === "activa" ? c.nombre : `${c.nombre} (${ESTADOS_CAMPANA[c.estado].etiqueta.toLowerCase()})`)}
              />
            </Selector>
          </Campo>
          <Campo etiqueta="Sobre qué">
            <Selector value={entidad} onChange={(e) => filtrar(() => setEntidad(e.target.value))}>
              <option value="">Todo</option>
              {Object.entries(ENTIDADES).map(([clave, etiqueta]) => <option key={clave} value={clave}>{etiqueta}</option>)}
            </Selector>
          </Campo>
          <Campo etiqueta="Usuario">
            <Entrada
              type="search" value={usuario} onChange={(e) => filtrar(() => setUsuario(e.target.value))}
              placeholder="Correo o parte del correo" autoComplete="off" spellCheck={false}
            />
          </Campo>
          <Campo etiqueta="Desde">
            <Entrada type="date" value={desde} max={hasta || hoy} onChange={(e) => filtrar(() => setDesde(e.target.value))} />
          </Campo>
          <Campo etiqueta="Hasta">
            <Entrada type="date" value={hasta} min={desde || undefined} max={hoy} onChange={(e) => filtrar(() => setHasta(e.target.value))} />
          </Campo>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Boton
            variante={soloExportaciones ? "primario" : "secundario"} tamano="sm" aria-pressed={soloExportaciones}
            onClick={() => filtrar(() => setAccion(soloExportaciones ? "" : "exportar"))}
          >
            Solo exportaciones
          </Boton>
          {hayFiltros && <Boton variante="fantasma" tamano="sm" onClick={limpiar}>Limpiar filtros</Boton>}
        </div>
        {rangoInvertido && (
          <Aviso tipo="alerta" className="mt-3">La fecha «desde» es posterior a la fecha «hasta».</Aviso>
        )}
      </Tarjeta>

      {error && <Aviso tipo="error" className="mb-3">{error}</Aviso>}
      {opcionesCampana.error && <Aviso tipo="alerta" className="mb-3">No se pudo cargar la lista de loops: {opcionesCampana.error}</Aviso>}
      {!datos && (cargando || !campanasListas) && <Cargando />}
      {datos && datos.filas.length === 0 && !cargando && (
        <Vacio titulo={hayFiltros ? "No hay cambios con esos filtros" : "Todavía no hay cambios registrados"}>
          {hayFiltros ? "Pruebe con otro rango de fechas o limpie los filtros." : "Aquí aparecerá cada cambio que se haga en el CRM."}
        </Vacio>
      )}
      {datos && datos.filas.length > 0 && (
        <>
          {/* Escritorio ancho: tabla */}
          <div className="hidden xl:block">
            <Tabla className={cx("transition-opacity", cargando && "opacity-60")}>
              <thead>
                <tr>
                  <Th>Fecha y hora</Th>
                  <Th>Usuario</Th>
                  <Th>Acción</Th>
                  <Th>Sobre qué</Th>
                  <Th>Resumen</Th>
                  <Th><span className="sr-only">Detalle</span></Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {grupos.map(({ principal: f, extra }) => {
                  const expandida = abierta === f.id;
                  const nombreRegistro = f.entidad_id ? mapaNombres[f.entidad_id] : undefined;
                  const quien = actor(f);
                  return (
                    <Fragment key={f.id}>
                      <tr className={cx("align-top", expandida && "bg-blue-50/40")}>
                        <Td className="tabular whitespace-nowrap">{fechaHora(f.fecha)}</Td>
                        <Td className="max-w-56">
                          {quien.nombre ? (
                            <>
                              <span className="block font-medium text-slate-900">{quien.nombre}</span>
                              {quien.correo && <span className="block break-all text-xs text-slate-500">{quien.correo}</span>}
                            </>
                          ) : (
                            <span className="break-all">{quien.correo ?? "—"}</span>
                          )}
                        </Td>
                        <Td>
                          <Insignia tono={TONO_ACCION[f.accion] ?? "gris"}>{ACCIONES[f.accion] ?? f.accion}</Insignia>
                        </Td>
                        <Td>
                          <span className="whitespace-nowrap">{ENTIDADES[f.entidad] ?? f.entidad}</span>
                          {nombreRegistro && <span className="block text-xs text-slate-500">{nombreRegistro}</span>}
                        </Td>
                        <Td className="min-w-64 max-w-xl break-words text-slate-700">
                          <ResumenGrupo principal={f} extra={extra} nombres={mapaNombres} />
                        </Td>
                        <Td className="text-right">
                          <Boton
                            variante="fantasma" tamano="sm" className="whitespace-nowrap"
                            aria-expanded={expandida} aria-controls={`detalle-${f.id}`}
                            onClick={() => setAbierta(expandida ? null : f.id)}
                          >
                            {expandida ? "Ocultar" : "Ver detalle"}
                          </Boton>
                        </Td>
                      </tr>
                      {expandida && (
                        <tr id={`detalle-${f.id}`} className="bg-slate-50">
                          <Td colSpan={COLUMNAS} className="px-5 py-4">
                            <DetalleGrupo principal={f} extra={extra} nombres={mapaNombres} />
                          </Td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </Tabla>
          </div>

          {/* Móvil y pantallas medianas: tarjetas */}
          <ul className={cx("grid gap-3 transition-opacity md:grid-cols-2 xl:hidden", cargando && "opacity-60")}>
            {grupos.map(({ principal: f, extra }) => {
              const expandida = abierta === f.id;
              const nombreRegistro = f.entidad_id ? mapaNombres[f.entidad_id] : undefined;
              const quien = actor(f);
              return (
                <li key={f.id} className={cx("min-w-0 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200", expandida && "md:col-span-2")}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Insignia tono={TONO_ACCION[f.accion] ?? "gris"}>{ACCIONES[f.accion] ?? f.accion}</Insignia>
                    <span className="tabular text-xs text-slate-500">{fechaHora(f.fecha)}</span>
                  </div>
                  <p className="mt-2 text-sm text-slate-800">
                    {quien.nombre ? (
                      <>
                        <span className="font-medium">{quien.nombre}</span>
                        {quien.correo && <span className="block break-all text-xs text-slate-500">{quien.correo}</span>}
                      </>
                    ) : (
                      <span className="break-all text-slate-600">{quien.correo ?? "—"}</span>
                    )}
                  </p>
                  <p className="mt-1 text-sm text-slate-800">
                    <span className="font-medium">{ENTIDADES[f.entidad] ?? f.entidad}</span>
                    {nombreRegistro && <span className="text-slate-500"> · {nombreRegistro}</span>}
                  </p>
                  <div className="mt-2 break-words text-sm text-slate-700">
                    <ResumenGrupo principal={f} extra={extra} nombres={mapaNombres} />
                  </div>
                  <Boton
                    variante="fantasma" tamano="sm" className="mt-2 -ml-3"
                    aria-expanded={expandida} aria-controls={`detalle-movil-${f.id}`}
                    onClick={() => setAbierta(expandida ? null : f.id)}
                  >
                    {expandida ? "Ocultar detalle" : "Ver detalle"}
                  </Boton>
                  {expandida && (
                    <div id={`detalle-movil-${f.id}`} className="mt-2 border-t border-slate-100 pt-3">
                      <DetalleGrupo principal={f} extra={extra} nombres={mapaNombres} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <Paginacion
            pagina={pagina} porPagina={POR_PAGINA} total={datos.total}
            onCambio={(p) => {
              setPagina(p);
              setAbierta(null);
            }}
          />
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- fila agrupada (crear/editar + guardar loop)
function ResumenGrupo({ principal, extra, nombres }: { principal: Auditoria; extra: Auditoria | null; nombres: Nombres }) {
  return (
    <>
      <ResumenDetalle fila={principal} nombres={nombres} />
      {extra && (
        <div className="mt-1 text-xs text-slate-600">
          También guardó · <ResumenDetalle fila={extra} nombres={nombres} />
        </div>
      )}
    </>
  );
}

/** Huella digital: desde dónde se hizo y el sello del registro. */
function Huella({ fila }: { fila: Auditoria }) {
  if (!fila.ip && !fila.dispositivo && !fila.hash) return null;
  return (
    <dl className="grid gap-x-6 gap-y-1 rounded-lg bg-white px-3 py-2 text-xs text-slate-700 ring-1 ring-slate-200 sm:grid-cols-3">
      <div><dt className="font-semibold text-slate-600">Desde la IP</dt><dd className="tabular break-all">{fila.ip ?? "No registrada"}</dd></div>
      <div><dt className="font-semibold text-slate-600">Dispositivo</dt><dd title={fila.dispositivo ?? undefined}>{fila.dispositivo ? dispositivoLegible(fila.dispositivo) : "No registrado"}</dd></div>
      <div><dt className="font-semibold text-slate-600">Sello del registro</dt><dd className="font-mono">{fila.hash ? `${fila.hash.slice(0, 16)}…` : "—"}</dd></div>
    </dl>
  );
}

function DetalleGrupo({ principal, extra, nombres }: { principal: Auditoria; extra: Auditoria | null; nombres: Nombres }) {
  return (
    <div className="space-y-4">
      <Huella fila={principal} />
      <DetalleCompleto fila={principal} nombres={nombres} />
      {extra && (
        <div className="border-t border-slate-200 pt-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-600">Equipo y resultados guardados</p>
          <DetalleCompleto fila={extra} nombres={nombres} sinIdentificador />
        </div>
      )}
    </div>
  );
}
