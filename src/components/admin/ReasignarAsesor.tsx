"use client";

// «Reasignar de un ejecutivo a otros» (supervisor o administrador que gestiona la campaña).
// Tres pasos: origen, destinos y vista previa automática. No se ejecuta nada hasta confirmar.
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { Aviso, Boton, Campo, Cargando, Casilla, Insignia, Modal, Selector, Tarjeta, cx, useAvisar } from "@/components/ui";
import { useDatos, useRetraso } from "@/lib/datos";
import { ROLES, num } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Rol } from "@/lib/tipos";
import type { UsuarioArchivable } from "./tiposArchivado";

interface AsesorConCasos {
  usuario_id: string;
  nombre: string;
  email: string;
  rol: string;
  activo: boolean;
  archivado: boolean;
  pendientes: number;
  total: number;
}

interface FilaReparto {
  asesor_id: string;
  nombre: string;
  rol: string;
  casos: number;
  ya_tiene: number;
}

interface RespuestaReasignar {
  simulado: boolean;
  origen_id: string;
  origen_nombre: string | null;
  casos_a_mover: number;
  movidos: number;
  reparto: FilaReparto[];
}

const etiquetaRol = (r: string) => (ROLES as Record<string, string>)[r] ?? r;
const casosTexto = (n: number) => `${num(n)} ${n === 1 ? "caso" : "casos"}`;
const personasTexto = (n: number) => `${num(n)} ${n === 1 ? "persona" : "personas"}`;

function normalizar(data: unknown): RespuestaReasignar {
  const d = (data ?? {}) as Partial<RespuestaReasignar>;
  return {
    simulado: Boolean(d.simulado),
    origen_id: d.origen_id ?? "",
    origen_nombre: d.origen_nombre ?? null,
    casos_a_mover: Number(d.casos_a_mover) || 0,
    movidos: Number(d.movidos) || 0,
    reparto: (d.reparto ?? []).map((r) => ({
      asesor_id: r.asesor_id, nombre: r.nombre, rol: r.rol, casos: Number(r.casos) || 0, ya_tiene: Number(r.ya_tiene) || 0,
    })),
  };
}

/** Tabla «Cómo quedaría el reparto» (tarjetas en móvil). */
function TablaReparto({ filas, recibe }: { filas: FilaReparto[]; recibe: string }) {
  const totalCasos = filas.reduce((a, f) => a + f.casos, 0);
  const totalFinal = filas.reduce((a, f) => a + f.casos + f.ya_tiene, 0);
  const totalAntes = filas.reduce((a, f) => a + f.ya_tiene, 0);
  return (
    <>
      <div className="hidden overflow-x-auto rounded-xl ring-1 ring-slate-200 md:block">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead>
            <tr>
              <th scope="col" className="bg-slate-50 px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-600">Destino</th>
              <th scope="col" className="bg-slate-50 px-4 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-slate-600">{recibe}</th>
              <th scope="col" className="bg-slate-50 px-4 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-slate-600">Ya tenía</th>
              <th scope="col" className="bg-slate-50 px-4 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-slate-600">Total resultante</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {filas.map((f) => (
              <tr key={f.asesor_id}>
                <td className="px-4 py-2.5 text-slate-800">
                  <span className="font-medium">{f.nombre}</span> <span className="text-slate-500">· {etiquetaRol(f.rol)}</span>
                </td>
                <td className="tabular px-4 py-2.5 text-right font-semibold text-blue-700">+{num(f.casos)}</td>
                <td className="tabular px-4 py-2.5 text-right text-slate-700">{num(f.ya_tiene)}</td>
                <td className="tabular px-4 py-2.5 text-right font-semibold text-slate-900">{num(f.casos + f.ya_tiene)}</td>
              </tr>
            ))}
            <tr className="bg-slate-50 font-semibold">
              <td className="px-4 py-2.5 text-slate-800">Total</td>
              <td className="tabular px-4 py-2.5 text-right text-blue-700">+{num(totalCasos)}</td>
              <td className="tabular px-4 py-2.5 text-right text-slate-700">{num(totalAntes)}</td>
              <td className="tabular px-4 py-2.5 text-right text-slate-900">{num(totalFinal)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <ul className="space-y-2 md:hidden">
        {filas.map((f) => (
          <li key={f.asesor_id} className="rounded-lg bg-white p-3 ring-1 ring-slate-200">
            <p className="text-sm font-medium text-slate-900">{f.nombre} <span className="font-normal text-slate-500">· {etiquetaRol(f.rol)}</span></p>
            <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
              <div><dt className="text-[11px] uppercase tracking-wide text-slate-500">{recibe}</dt><dd className="tabular text-base font-bold text-blue-700">+{num(f.casos)}</dd></div>
              <div><dt className="text-[11px] uppercase tracking-wide text-slate-500">Ya tenía</dt><dd className="tabular text-base font-semibold text-slate-700">{num(f.ya_tiene)}</dd></div>
              <div><dt className="text-[11px] uppercase tracking-wide text-slate-500">Total</dt><dd className="tabular text-base font-bold text-slate-900">{num(f.casos + f.ya_tiene)}</dd></div>
            </dl>
          </li>
        ))}
        <li className="rounded-lg bg-slate-50 p-3 text-sm font-semibold text-slate-800 ring-1 ring-slate-200">
          Total: <span className="tabular">+{num(totalCasos)}</span> casos movidos
        </li>
      </ul>
    </>
  );
}

function Paso({ n, titulo, children }: { n: number; titulo: string; children: ReactNode }) {
  return (
    <section className="mt-5 first:mt-0">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white" aria-hidden>{n}</span>
        {titulo}
      </h3>
      {children}
    </section>
  );
}

export function ReasignarAsesor({ campanaId, usuarios, equipo, alTerminar }: {
  campanaId: string;
  /** Usuarios del CRM visibles para quien está en la pantalla. */
  usuarios: UsuarioArchivable[];
  /** Ids del equipo de la campaña. */
  equipo: string[];
  /** Se llama después de reasignar, para refrescar los conteos de la pestaña. */
  alTerminar: () => void;
}) {
  const avisar = useAvisar();
  const { esAdmin } = usePerfil();
  const porId = new Map(usuarios.map((u) => [u.id, u]));
  const [origen, setOrigen] = useState("");
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [agregados, setAgregados] = useState<string[]>([]);
  const [confirmando, setConfirmando] = useState(false);
  const [trabajando, setTrabajando] = useState(false);
  const [errorEjecutar, setErrorEjecutar] = useState<string | null>(null);
  const [hecho, setHecho] = useState<RespuestaReasignar | null>(null);
  const ocupado = useRef(false);

  // Quiénes tienen casos en la campaña (incluye archivados e inactivos) y cuántos pendientes tienen hoy.
  const lista = useDatos(async () => {
    const { data, error } = await supabase().rpc("crm_asesores_con_casos", { p_campana: campanaId });
    if (error) throw error;
    return ((data ?? []) as AsesorConCasos[]).map((a) => ({ ...a, pendientes: Number(a.pendientes) || 0, total: Number(a.total) || 0 }));
  }, [campanaId]);
  const conCasos = lista.datos ?? [];
  const pendientesDe = new Map(conCasos.map((a) => [a.usuario_id, a.pendientes]));
  const elOrigen = conCasos.find((a) => a.usuario_id === origen);

  // Destinos: equipo activo no archivado + las personas que agregue el administrador. El origen nunca es destino.
  // El supervisor solo reasigna dentro del equipo (agregar gente al equipo es tarea del administrador).
  const activo = (u: UsuarioArchivable | undefined): u is UsuarioArchivable => !!u && u.activo && !u.archivado;
  const delEquipo = equipo.map((id) => porId.get(id)).filter(activo);
  const extras = (esAdmin ? agregados : []).filter((id) => !equipo.includes(id)).map((id) => porId.get(id)).filter(activo);
  const candidatos = [...delEquipo, ...extras].filter((u) => u.id !== origen);
  const porAgregar = esAdmin
    ? usuarios.filter((u) => activo(u) && u.rol !== "admin" && u.id !== origen && !candidatos.some((c) => c.id === u.id))
    : [];
  const elegidos = candidatos.filter((u) => marcados.has(u.id));

  const clave = origen && elegidos.length > 0 ? `${origen}|${elegidos.map((u) => u.id).join(",")}` : "";
  const claveRetrasada = useRetraso(clave, 300);

  // Vista previa: se pide sola al elegir origen y destinos. Solo calcula; no cambia nada.
  const simulacion = useDatos(async () => {
    if (!claveRetrasada) return null;
    const [o, d] = claveRetrasada.split("|");
    const { data, error } = await supabase().rpc("crm_reasignar_asesor", {
      p_campana: campanaId, p_origen: o, p_destinos: d.split(","), p_simular: true,
    });
    if (error) throw error;
    return { clave: claveRetrasada, resp: normalizar(data) };
  }, [campanaId, claveRetrasada]);

  const esperando = clave !== "" && (clave !== claveRetrasada || simulacion.cargando);
  const vista = !esperando && clave !== "" && simulacion.datos?.clave === clave ? simulacion.datos.resp : null;
  const errorVista = clave !== "" && clave === claveRetrasada ? simulacion.error : null;
  const aMover = vista?.casos_a_mover ?? 0;
  const bloqueado = trabajando;

  function elegirOrigen(id: string) {
    setOrigen(id);
    setHecho(null);
    setMarcados((p) => {
      if (!p.has(id)) return p;
      const s = new Set(p);
      s.delete(id);
      return s;
    });
  }

  function alternar(id: string) {
    setHecho(null);
    setMarcados((p) => {
      const s = new Set(p);
      if (s.has(id)) s.delete(id);
      else s.add(id);
      return s;
    });
  }

  function marcarTodos(todos: boolean) {
    setHecho(null);
    setMarcados(todos ? new Set(candidatos.map((u) => u.id)) : new Set());
  }

  function agregar(id: string) {
    if (!id) return;
    setHecho(null);
    setAgregados((p) => (p.includes(id) ? p : [...p, id]));
    setMarcados((p) => new Set(p).add(id));
  }

  function cerrarConfirmacion() {
    if (!ocupado.current) {
      setConfirmando(false);
      setErrorEjecutar(null);
    }
  }

  async function ejecutar() {
    if (ocupado.current || !vista) return; // protege contra doble clic
    ocupado.current = true;
    setTrabajando(true);
    setErrorEjecutar(null);
    const { data, error } = await supabase().rpc("crm_reasignar_asesor", {
      p_campana: campanaId, p_origen: origen, p_destinos: elegidos.map((u) => u.id), p_simular: false,
    });
    ocupado.current = false;
    setTrabajando(false);
    if (error) {
      setErrorEjecutar(mensajeError(error));
      return;
    }
    const resp = normalizar(data);
    setHecho(resp);
    setConfirmando(false);
    setOrigen("");
    setMarcados(new Set());
    avisar(`Se reasignaron ${casosTexto(resp.movidos)}`, "exito");
    lista.recargar();
    alTerminar();
  }

  const resumen = vista && (
    <p className="text-sm text-slate-800">
      Se moverán <strong>{casosTexto(vista.casos_a_mover)} pendientes</strong> de <strong>{vista.origen_nombre ?? "la persona de origen"}</strong>{" "}
      a {personasTexto(vista.reparto.length)}. El historial de llamadas no cambia.
    </p>
  );

  return (
    <Tarjeta titulo="Reasignar de un ejecutivo a otros" className="lg:col-span-2">
      <p className="text-sm text-slate-600">
        Pase los casos pendientes de una persona a otras, por ejemplo cuando alguien sale o se archiva. Primero verá cómo
        quedaría; no se cambia nada hasta que confirme. La acción queda en el Historial.
      </p>

      {hecho && (
        <div className="mt-4" role="status">
          <Aviso tipo="exito">
            <p className="font-semibold">
              {hecho.movidos === 0
                ? "No había casos pendientes por mover."
                : `Se reasignaron ${casosTexto(hecho.movidos)} de ${hecho.origen_nombre ?? "la persona de origen"} a ${personasTexto(hecho.reparto.length)}.`}
            </p>
            <p className="mt-1">El historial de llamadas no cambió. Quedó registrado en el Historial.</p>
          </Aviso>
          {hecho.movidos > 0 && (
            <div className="mt-3">
              <p className="mb-2 text-sm font-medium text-slate-700">Cómo quedó el reparto</p>
              <TablaReparto filas={hecho.reparto} recibe="Recibió" />
            </div>
          )}
        </div>
      )}

      <div className="mt-5">
        {lista.error && <Aviso tipo="error" className="mb-3">{lista.error}</Aviso>}

        <Paso n={1} titulo="¿De quién se quitan los casos?">
          {!lista.datos && lista.cargando ? <Cargando texto="Buscando personas con casos…" /> : conCasos.length === 0 ? (
            <p className="text-sm text-slate-500">Nadie tiene casos asignados en esta campaña.</p>
          ) : (
            <>
              <Campo etiqueta="Persona de origen" className="max-w-xl">
                <Selector value={origen} disabled={bloqueado} onChange={(e) => elegirOrigen(e.target.value)}>
                  <option value="">Elija a quién se le quitan los casos…</option>
                  {conCasos.map((a) => (
                    <option key={a.usuario_id} value={a.usuario_id}>
                      {a.nombre} · {etiquetaRol(a.rol)}{a.archivado ? " · Archivado" : !a.activo ? " · Inactivo" : ""} — {num(a.pendientes)} pendientes de {num(a.total)}
                    </option>
                  ))}
                </Selector>
              </Campo>
              {elOrigen && (
                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg bg-slate-50 px-4 py-3 text-sm ring-1 ring-slate-200">
                  <span className="font-medium text-slate-900">{elOrigen.nombre}</span>
                  <span className="text-slate-600">{etiquetaRol(elOrigen.rol)}</span>
                  {elOrigen.archivado && <Insignia tono="gris">Archivado</Insignia>}
                  {!elOrigen.archivado && !elOrigen.activo && <Insignia tono="rojo">Inactivo</Insignia>}
                  <span className="tabular text-slate-700">
                    <strong>{num(elOrigen.pendientes)}</strong> pendientes · {num(elOrigen.total)} en total
                  </span>
                </div>
              )}
            </>
          )}
        </Paso>

        <Paso n={2} titulo="¿Quiénes los reciben?">
          {!origen ? (
            <p className="text-sm text-slate-500">Primero elija la persona de origen.</p>
          ) : (
            <>
              {candidatos.length === 0 ? (
                <p className="text-sm text-slate-600">
                  {esAdmin
                    ? "No hay otras personas activas en el equipo. Agregue una con el selector de abajo."
                    : "No hay otras personas activas en el equipo. Pida a un administrador que agregue personas."}
                </p>
              ) : (
                <fieldset disabled={bloqueado}>
                  <legend className="sr-only">Personas que reciben los casos</legend>
                  <div className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
                    {candidatos.map((u) => (
                      <Casilla
                        key={u.id} checked={marcados.has(u.id)} onChange={() => alternar(u.id)}
                        etiqueta={
                          <span>
                            {u.nombre} <span className="text-slate-500">· {etiquetaRol(u.rol as Rol)}</span>
                            <span className="block text-xs text-slate-500">{num(pendientesDe.get(u.id) ?? 0)} pendientes hoy</span>
                          </span>
                        }
                      />
                    ))}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Boton variante="fantasma" tamano="sm" onClick={() => marcarTodos(true)}>Marcar todos</Boton>
                    <Boton variante="fantasma" tamano="sm" onClick={() => marcarTodos(false)} disabled={marcados.size === 0}>Quitar marcas</Boton>
                  </div>
                </fieldset>
              )}
              {porAgregar.length > 0 && (
                <Campo etiqueta="Agregar a otra persona (asesor o supervisor activo)" className="mt-3 max-w-xl">
                  <Selector value="" disabled={bloqueado} onChange={(e) => agregar(e.target.value)}>
                    <option value="">Elija una persona…</option>
                    {porAgregar.map((u) => <option key={u.id} value={u.id}>{u.nombre} · {etiquetaRol(u.rol)}</option>)}
                  </Selector>
                </Campo>
              )}
            </>
          )}
        </Paso>

        <Paso n={3} titulo="Cómo quedaría el reparto">
          {clave === "" ? (
            <p className="text-sm text-slate-500">Elija el origen y al menos un destino para ver la vista previa.</p>
          ) : esperando ? (
            <Cargando texto="Calculando el reparto…" />
          ) : errorVista ? (
            <Aviso tipo="error">{errorVista}</Aviso>
          ) : vista ? (
            <div className={cx("space-y-3", simulacion.cargando && "opacity-60")}>
              {vista.casos_a_mover === 0 ? (
                <Aviso tipo="alerta">{vista.origen_nombre ?? "Esa persona"} no tiene casos pendientes para mover.</Aviso>
              ) : (
                <>
                  <TablaReparto filas={vista.reparto} recibe="Recibe" />
                  <Aviso tipo="info">
                    Se moverán <strong>{casosTexto(vista.casos_a_mover)} pendientes</strong>; el historial de llamadas no cambia.
                    {esAdmin && " Los destinos que no estén en el equipo de la campaña se agregan a él."}
                  </Aviso>
                </>
              )}
            </div>
          ) : null}
        </Paso>

        <Boton
          tamano="lg" className="mt-5 w-full sm:w-auto" disabled={!vista || aMover === 0 || bloqueado}
          onClick={() => { setErrorEjecutar(null); setConfirmando(true); }}
        >
          {aMover > 0 ? `Reasignar ${casosTexto(aMover)}` : "Reasignar"}
        </Boton>
      </div>

      {confirmando && vista && (
        <Modal
          abierto titulo="Confirmar reasignación" onCerrar={cerrarConfirmacion} ancho="max-w-2xl"
          pie={
            <>
              <Boton variante="secundario" disabled={trabajando} onClick={cerrarConfirmacion}>Cancelar</Boton>
              <Boton cargando={trabajando} onClick={() => void ejecutar()}>Sí, reasignar</Boton>
            </>
          }
        >
          <div className="space-y-3">
            {resumen}
            <TablaReparto filas={vista.reparto} recibe="Recibe" />
            <p className="text-xs text-slate-500">La acción queda registrada en el Historial.</p>
            {errorEjecutar && <Aviso tipo="error">{errorEjecutar}</Aviso>}
          </div>
        </Modal>
      )}
    </Tarjeta>
  );
}
