"use client";

// Cupones de una campaña: resumen, lista, canjes (a mano o desde el Excel de Vivolife) y exportación.
import Link from "next/link";
import { useState } from "react";
import { hojaCupones, paraArchivo, pedirExportacion } from "@/components/dashboard/exportaciones";
import {
  Aviso, Boton, Campo, Cargando, Entrada, Indicador, Insignia, Modal, Paginacion, Selector, Tabla, Td, Th, Vacio, cx, useAvisar,
} from "@/components/ui";
import { useDatos, useRetraso } from "@/lib/datos";
import { descargarExcel } from "@/lib/excel";
import { ESTADOS_CUPON, fechaHora, hoyGT, num, pct } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Cupon, EstadoCupon } from "@/lib/tipos";
import { CrearCupones } from "./CrearCupones";
import { ImportarCanjes } from "./ImportarCanjes";

const POR_PAGINA = 50;
const ESTADOS: EstadoCupon[] = ["disponible", "asignado", "canjeado"];

interface ContactoCupon {
  id: string;
  nombre: string;
  id_suscripcion: string | null;
}
type TipoAccion = "canjear" | "deshacer" | "liberar";
interface Accion {
  tipo: TipoAccion;
  cupon: Cupon;
  contacto: string | null;
}

const TEXTOS: Record<TipoAccion, { titulo: string; boton: string; hecho: string }> = {
  canjear: { titulo: "Marcar cupón como canjeado", boton: "Marcar canjeado", hecho: "Cupón marcado como canjeado" },
  deshacer: { titulo: "Deshacer canje", boton: "Deshacer canje", hecho: "Se deshizo el canje" },
  liberar: { titulo: "Liberar cupón", boton: "Liberar cupón", hecho: "Cupón liberado" },
};

export function CuponesCampana({ campanaId }: { campanaId: string }) {
  const { esGestor, esAdmin } = usePerfil();
  const avisar = useAvisar();
  const [busqueda, setBusqueda] = useState("");
  const buscado = useRetraso(busqueda.trim(), 300);
  const [estado, setEstado] = useState<"" | EstadoCupon>("");
  const [pagina, setPagina] = useState(1);
  const [accion, setAccion] = useState<Accion | null>(null);
  const [ejecutando, setEjecutando] = useState(false);
  const [importando, setImportando] = useState(false);
  const [creando, setCreando] = useState(false);
  const [exportando, setExportando] = useState(false);

  // Resumen por conteos (no depende de la búsqueda ni de la página).
  const resumen = useDatos(async () => {
    const contar = async (e?: EstadoCupon) => {
      let c = supabase().from("crm_cupones").select("id", { count: "exact", head: true }).eq("campana_id", campanaId);
      if (e) c = c.eq("estado", e);
      const { count, error } = await c;
      if (error) throw error;
      return count ?? 0;
    };
    const ultimo = async () => {
      const { data, error } = await supabase()
        .from("crm_cupones").select("numero").eq("campana_id", campanaId).order("numero", { ascending: false }).limit(1);
      if (error) throw error;
      return Number((data?.[0] as { numero: number } | undefined)?.numero ?? 0);
    };
    const [total, disponibles, asignados, canjeados, mayor] = await Promise.all([
      contar(), contar("disponible"), contar("asignado"), contar("canjeado"), ultimo(),
    ]);
    return { campanaId, total, disponibles, asignados, canjeados, mayor };
  }, [campanaId]);

  const lista = useDatos(async () => {
    const sb = supabase();
    let c = sb.from("crm_cupones").select("*", { count: "exact" }).eq("campana_id", campanaId);
    const termino = buscado.replace(/[%*\\]/g, "");
    if (termino) c = c.ilike("codigo", `%${termino}%`);
    if (estado) c = c.eq("estado", estado);
    const inicio = (pagina - 1) * POR_PAGINA;
    const { data, count, error } = await c.order("numero").order("codigo").range(inicio, inicio + POR_PAGINA - 1);
    if (error) {
      // La página pedida ya no existe (por ejemplo, tras liberar el último cupón de la lista).
      if (error.code === "PGRST103" && pagina > 1) {
        setPagina(1);
        return { campanaId, filas: [] as Cupon[], total: 0, contactos: {}, usuarios: {} };
      }
      throw error;
    }
    const filas = (data ?? []) as Cupon[];
    const unicos = (v: (string | null)[]) => [...new Set(v.filter((x): x is string => Boolean(x)))];
    const idsContactos = unicos(filas.map((f) => f.contacto_id));
    const idsUsuarios = unicos(filas.map((f) => f.asignado_por));
    const [rc, ru] = await Promise.all([
      idsContactos.length
        ? sb.from("crm_contactos").select("id, nombre, id_suscripcion").in("id", idsContactos)
        : Promise.resolve({ data: [], error: null }),
      idsUsuarios.length
        ? sb.from("crm_usuarios").select("id, nombre").in("id", idsUsuarios)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (rc.error) throw rc.error;
    if (ru.error) throw ru.error;
    const contactos: Record<string, ContactoCupon> = {};
    for (const k of (rc.data ?? []) as ContactoCupon[]) contactos[k.id] = k;
    const usuarios: Record<string, string> = {};
    for (const u of (ru.data ?? []) as { id: string; nombre: string }[]) usuarios[u.id] = u.nombre;
    return { campanaId, filas, total: count ?? 0, contactos, usuarios };
  }, [campanaId, buscado, estado, pagina]);

  function refrescar() {
    resumen.recargar();
    lista.recargar();
  }

  async function ejecutar() {
    if (!accion) return;
    setEjecutando(true);
    try {
      const sb = supabase();
      const { error } =
        accion.tipo === "liberar"
          ? await sb.rpc("crm_liberar_cupon", { p_cupon: accion.cupon.id })
          : await sb.rpc("crm_marcar_canje", { p_cupon: accion.cupon.id, p_canjeado: accion.tipo === "canjear", p_fecha: null });
      if (error) throw error;
      avisar(TEXTOS[accion.tipo].hecho, "exito");
      setAccion(null);
      refrescar();
    } catch (e) {
      avisar(mensajeError(e), "error");
    } finally {
      setEjecutando(false);
    }
  }

  async function exportar() {
    setExportando(true);
    try {
      const exp = await pedirExportacion({ campana: campanaId, tipo: "cupones" });
      if (exp.filas.length === 0) {
        avisar("Esta campaña no tiene cupones para exportar", "info");
        return;
      }
      await descargarExcel(`Cupones-${paraArchivo(exp.campana)}-${hoyGT()}.xlsx`, [hojaCupones(exp.filas)]);
      avisar(`Se exportaron ${num(exp.filas.length)} cupones`, "exito");
    } catch (e) {
      avisar(mensajeError(e), "error");
    } finally {
      setExportando(false);
    }
  }

  /** Botones de acción de un cupón (los mismos en la tabla y en las tarjetas del celular). */
  function acciones(c: Cupon, nombre: string | null, ancho = false) {
    const clase = ancho ? "flex-1" : undefined;
    return (
      <>
        {c.estado === "canjeado" ? (
          <Boton variante="secundario" tamano="sm" className={clase} onClick={() => setAccion({ tipo: "deshacer", cupon: c, contacto: nombre })}>
            Deshacer canje
          </Boton>
        ) : (
          <Boton variante="secundario" tamano="sm" className={clase} onClick={() => setAccion({ tipo: "canjear", cupon: c, contacto: nombre })}>
            Marcar canjeado
          </Boton>
        )}
        {c.estado === "asignado" && (
          <Boton variante="fantasma" tamano="sm" className={clase} onClick={() => setAccion({ tipo: "liberar", cupon: c, contacto: nombre })}>
            Liberar
          </Boton>
        )}
      </>
    );
  }

  /** Nombre del contacto (con enlace si se puede abrir) e ID de suscripción. */
  function celdaContacto(c: Cupon, contacto: ContactoCupon | undefined) {
    if (!c.contacto_id) return <span className="text-slate-500">Sin contacto</span>;
    const nombre = contacto?.nombre ?? null;
    return (
      <>
        {c.campana_contacto_id ? (
          <Link href={`/contactos/${c.campana_contacto_id}`} className="inline-flex min-h-11 items-center font-medium text-blue-700 hover:underline lg:pointer-fine:min-h-0">
            {nombre ?? "Ver contacto"}
          </Link>
        ) : (
          <span className="font-medium">{nombre ?? "Contacto"}</span>
        )}
        {contacto?.id_suscripcion && <span className="block text-xs text-slate-600">ID {contacto.id_suscripcion}</span>}
      </>
    );
  }

  const r = resumen.datos && resumen.datos.campanaId === campanaId ? resumen.datos : undefined;
  const l = lista.datos && lista.datos.campanaId === campanaId ? lista.datos : undefined;
  const usados = r ? r.asignados + r.canjeados : 0;

  return (
    <div className="space-y-5">
      {resumen.error && <Aviso tipo="error">{resumen.error}</Aviso>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Indicador etiqueta="Total" valor={r ? num(r.total) : "…"} detalle={r ? `${num(usados)} usados (${pct(usados, r.total)})` : undefined} />
        <Indicador
          etiqueta="Disponibles" valor={r ? num(r.disponibles) : "…"}
          tono={r && r.total > 0 && r.disponibles === 0 ? "rojo" : undefined}
          detalle={r && r.total > 0 && r.disponibles === 0 ? "Ya no quedan cupones" : undefined}
        />
        <Indicador etiqueta="Asignados" valor={r ? num(r.asignados) : "…"} detalle="Entregados, aún sin canjear" />
        <Indicador etiqueta="Canjeados" valor={r ? num(r.canjeados) : "…"} tono="verde" />
        <Indicador etiqueta="Tasa de canje" valor={r ? pct(r.canjeados, usados) : "…"} detalle="Canjeados / usados" />
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <Campo etiqueta="Buscar por código" className="w-full sm:w-72">
          <Entrada
            type="search" value={busqueda} placeholder="Código o parte del código"
            onChange={(e) => { setBusqueda(e.target.value); setPagina(1); }}
          />
        </Campo>
        <Campo etiqueta="Estado" className="w-full sm:w-44">
          <Selector value={estado} onChange={(e) => { setEstado(e.target.value as "" | EstadoCupon); setPagina(1); }}>
            <option value="">Todos</option>
            {ESTADOS.map((e) => <option key={e} value={e}>{ESTADOS_CUPON[e].etiqueta}</option>)}
          </Selector>
        </Campo>
        {esGestor && (
          <div className="flex flex-wrap gap-2 sm:ml-auto">
            <Boton onClick={() => setImportando(true)}>Importar canjes de Vivolife</Boton>
            <Boton variante="secundario" cargando={exportando} onClick={exportar}>Exportar cupones (Excel)</Boton>
            {esAdmin && <Boton variante="secundario" onClick={() => setCreando(true)}>Crear cupones</Boton>}
          </div>
        )}
      </div>

      {lista.error && (
        <Aviso tipo="error">
          {lista.error} <button type="button" className="ml-2 font-semibold underline" onClick={lista.recargar}>Reintentar</button>
        </Aviso>
      )}

      {!l ? (
        !lista.error && <Cargando texto="Cargando cupones…" />
      ) : l.filas.length === 0 ? (
        r && r.total === 0 ? (
          <Vacio titulo="Esta campaña todavía no tiene cupones">
            {esAdmin ? "Use \"Crear cupones\" para cargar los códigos que entregó Vivolife." : "Pida al administrador que cargue los códigos."}
          </Vacio>
        ) : (
          <Vacio titulo="Ningún cupón coincide con la búsqueda">Cambie el código o el estado.</Vacio>
        )
      ) : (
        <div className={cx("transition-opacity", lista.cargando && "opacity-60")} aria-busy={lista.cargando}>
          {/* Celular, tablet y pantallas medianas: una tarjeta por cupón, con estado y acciones a la vista. */}
          <ul className="space-y-3 md:grid md:grid-cols-2 md:gap-3 md:space-y-0 xl:hidden">
            {l.filas.map((c) => {
              const contacto = c.contacto_id ? l.contactos[c.contacto_id] : undefined;
              const nombre = contacto?.nombre ?? null;
              return (
                <li key={c.id} className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="whitespace-nowrap font-mono text-sm font-semibold text-slate-900">{c.codigo}</span>
                    <Insignia tono={ESTADOS_CUPON[c.estado].tono}>{ESTADOS_CUPON[c.estado].etiqueta}</Insignia>
                  </div>
                  <div className="mt-2 text-sm">{celdaContacto(c, contacto)}</div>
                  <dl className="mt-2 space-y-0.5 text-xs text-slate-600">
                    {c.asignado_en && (
                      <div>
                        <dt className="inline">Asignado: </dt>
                        <dd className="inline">{(c.asignado_por && l.usuarios[c.asignado_por]) || "—"} · {fechaHora(c.asignado_en)}</dd>
                      </div>
                    )}
                    {c.canjeado_en && (
                      <div>
                        <dt className="inline">Canjeado: </dt>
                        <dd className="inline">
                          {fechaHora(c.canjeado_en)}
                          {c.canje_sede && <> · {c.canje_sede}</>}
                          {c.canje_referencia && <> · Ref. {c.canje_referencia}</>}
                        </dd>
                      </div>
                    )}
                  </dl>
                  {esGestor && <div className="mt-3 flex flex-wrap gap-2">{acciones(c, nombre, true)}</div>}
                </li>
              );
            })}
          </ul>

          {/* Pantalla ancha: tabla. */}
          <Tabla className="hidden xl:block">
            <thead>
              <tr>
                <Th>Código</Th>
                <Th>Estado</Th>
                <Th>Contacto</Th>
                <Th>Asignado por / fecha</Th>
                <Th>Canjeado el</Th>
                <Th>Sede</Th>
                <Th>Referencia</Th>
                {esGestor && <Th className="text-right">Acciones</Th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {l.filas.map((c) => {
                const contacto = c.contacto_id ? l.contactos[c.contacto_id] : undefined;
                const nombre = contacto?.nombre ?? null;
                return (
                  <tr key={c.id}>
                    <Td className="whitespace-nowrap font-mono text-xs">{c.codigo}</Td>
                    <Td><Insignia tono={ESTADOS_CUPON[c.estado].tono}>{ESTADOS_CUPON[c.estado].etiqueta}</Insignia></Td>
                    <Td>{c.contacto_id ? celdaContacto(c, contacto) : <span className="text-slate-500">—</span>}</Td>
                    <Td>
                      {c.asignado_en ? (
                        <>
                          <span>{(c.asignado_por && l.usuarios[c.asignado_por]) || "—"}</span>
                          <span className="block whitespace-nowrap text-xs text-slate-600">{fechaHora(c.asignado_en)}</span>
                        </>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </Td>
                    <Td className="whitespace-nowrap">{c.canjeado_en ? fechaHora(c.canjeado_en) : <span className="text-slate-500">—</span>}</Td>
                    <Td>{c.canje_sede ?? <span className="text-slate-500">—</span>}</Td>
                    <Td>{c.canje_referencia ?? <span className="text-slate-500">—</span>}</Td>
                    {esGestor && (
                      <Td className="text-right">
                        <div className="flex justify-end gap-1.5 whitespace-nowrap">{acciones(c, nombre)}</div>
                      </Td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </Tabla>
          <Paginacion pagina={pagina} porPagina={POR_PAGINA} total={l.total} onCambio={setPagina} />
        </div>
      )}

      <Modal
        abierto={accion !== null} titulo={accion ? TEXTOS[accion.tipo].titulo : ""}
        onCerrar={() => { if (!ejecutando) setAccion(null); }}
        pie={
          <>
            <Boton variante="secundario" onClick={() => setAccion(null)} disabled={ejecutando}>Cancelar</Boton>
            <Boton variante={accion?.tipo === "canjear" ? "exito" : "peligro"} cargando={ejecutando} onClick={ejecutar}>
              {accion ? TEXTOS[accion.tipo].boton : ""}
            </Boton>
          </>
        }
      >
        {accion && (
          <div className="space-y-2 text-sm text-slate-700">
            <p>
              Cupón <span className="whitespace-nowrap font-mono font-semibold text-slate-900">{accion.cupon.codigo}</span>
              {accion.contacto && <> · {accion.contacto}</>}
            </p>
            {accion.tipo === "canjear" && (
              <p>
                Quedará como canjeado con la fecha y hora de este momento.
                {accion.cupon.estado === "disponible" && " Este cupón no está asignado a ningún contacto."}
              </p>
            )}
            {accion.tipo === "deshacer" && (
              <p>
                Volverá a estar {accion.cupon.contacto_id ? "asignado al contacto" : "disponible"} y se borrarán la fecha, la sede y la
                referencia del canje.
              </p>
            )}
            {accion.tipo === "liberar" && (
              <p>Se le quitará al contacto y quedará disponible para entregarlo a otra persona. Hágalo solo si el cliente no lo va a usar.</p>
            )}
          </div>
        )}
      </Modal>

      {importando && <ImportarCanjes campanaId={campanaId} onCerrar={() => setImportando(false)} onImportado={refrescar} />}
      {creando && (
        <CrearCupones
          campanaId={campanaId} siguiente={(r?.mayor ?? 0) + 1}
          onCerrar={() => setCreando(false)} onCreado={refrescar}
        />
      )}
    </div>
  );
}
