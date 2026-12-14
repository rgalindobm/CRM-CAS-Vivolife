"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { SoloRol } from "@/components/SoloRol";
import {
  Aviso, Boton, Campo, Cargando, Encabezado, Entrada, Insignia, Modal, Selector, Tabla, Tarjeta, Td, Th, Vacio, cx, useAvisar,
} from "@/components/ui";
import { codigoError, mensajeAdmin } from "@/components/admin/errores";
import { BotonGenerarAcceso } from "@/components/admin/ModalAcceso";
import { ProductosUsuario } from "@/components/admin/ProductosUsuario";
import type { UsuarioArchivable } from "@/components/admin/tiposArchivado";
import { InterruptorArchivados, useVerArchivados } from "@/components/admin/verArchivados";
import { useDatos } from "@/lib/datos";
import { ESTADOS_ACTIVOS, ROLES, num } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Rol } from "@/lib/tipos";

// Cualquier dominio: un correo externo entra solo porque un administrador lo registra aquí.
const CORREO_VALIDO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const ROLES_ORDEN: Rol[] = ["asesor", "supervisor", "admin"];

const DESCRIPCION_ROLES: Record<Rol, string> = {
  asesor: "ve y registra solo sus contactos asignados.",
  supervisor: "ve y gestiona sus loops y a su equipo: carga bases, asigna, exporta, maneja cupones y ve el avance por ejecutivo.",
  admin: "ve y gestiona todas los loops, y además administra loops, usuarios, resultados y motivos.",
};

const FILA_PROPIA = "Es su usuario: pida a otro administrador los cambios de rol o acceso.";

/** Errores de esta pantalla, en español (incluye los cambios sobre el propio usuario, 42501). */
const textoError = (e: unknown) => mensajeAdmin(e, mensajeError);

const TONO_ROL: Record<Rol, "gris" | "azul" | "morado"> = { asesor: "gris", supervisor: "azul", admin: "morado" };
/** Orden de la lista: administradores, supervisores, asesores. */
const ORDEN_ROL: Record<Rol, number> = { admin: 0, supervisor: 1, asesor: 2 };

type Usuario = UsuarioArchivable;
type Conteo = { total: number; pendientes: number } | null;

/** Texto en minúsculas y sin tildes, para buscar. */
function plano(t: string): string {
  return t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

/** Casos asignados a cada usuario: dos conteos livianos (solo cuentan, no traen filas) por persona, en tandas. */
async function contarCasos(ids: string[]): Promise<Record<string, Conteo>> {
  const salida: Record<string, Conteo> = {};
  const contar = async (id: string, soloPendientes: boolean) => {
    let consulta = supabase().from("crm_campana_contactos").select("id", { count: "exact", head: true }).eq("asesor_id", id);
    if (soloPendientes) consulta = consulta.in("estado", ESTADOS_ACTIVOS);
    const { count, error } = await consulta;
    if (error) throw error;
    return count ?? 0;
  };
  for (let i = 0; i < ids.length; i += 8) {
    await Promise.all(
      ids.slice(i, i + 8).map(async (id) => {
        try {
          const [total, pendientes] = await Promise.all([contar(id, false), contar(id, true)]);
          salida[id] = { total, pendientes };
        } catch {
          salida[id] = null;
        }
      }),
    );
  }
  return salida;
}

export default function PaginaUsuarios() {
  return (
    <SoloRol roles={["supervisor", "admin"]}>
      <Usuarios />
    </SoloRol>
  );
}

function Usuarios() {
  const { perfil, esAdmin } = usePerfil();
  const avisar = useAvisar();
  const verArchivados = useVerArchivados();
  const [editando, setEditando] = useState<Usuario | null>(null);
  const [productosDe, setProductosDe] = useState<Usuario | null>(null);
  const [cambiando, setCambiando] = useState<string | null>(null);
  const [cambioRol, setCambioRol] = useState<{ usuario: Usuario; nuevo: Rol } | null>(null);
  const [archivando, setArchivando] = useState<Usuario | null>(null);
  const [desactivando, setDesactivando] = useState<Usuario | null>(null);
  const [texto, setTexto] = useState("");
  const [filtroRol, setFiltroRol] = useState<Rol | "">("");

  const { datos: usuarios, cargando, error, recargar } = useDatos(async () => {
    const { data, error } = await supabase()
      .from("crm_usuarios")
      .select("id, email, nombre, rol, activo, archivado, auth_user_id, creado_en")
      // Los canales agénticos se administran en Señales → Canales y escalamiento.
      .eq("es_sistema", false)
      .order("nombre");
    if (error) throw error;
    return data as Usuario[];
  }, []);

  // En qué loops está cada persona (equipo). Se pide aparte para que la lista aparezca de inmediato.
  const equipos = useDatos(async () => {
    const [eq, camp] = await Promise.all([
      supabase().from("crm_campana_equipo").select("usuario_id, campana_id"),
      supabase().from("crm_campanas").select("id, nombre"),
    ]);
    if (eq.error) throw eq.error;
    if (camp.error) throw camp.error;
    const nombres = new Map((camp.data as { id: string; nombre: string }[]).map((c) => [c.id, c.nombre]));
    const porUsuario: Record<string, string[]> = {};
    for (const f of eq.data as { usuario_id: string; campana_id: string }[]) {
      const nombre = nombres.get(f.campana_id);
      if (nombre) (porUsuario[f.usuario_id] ??= []).push(nombre);
    }
    for (const lista of Object.values(porUsuario)) lista.sort((a, b) => a.localeCompare(b, "es"));
    return porUsuario;
  }, []);

  // Casos asignados por persona (solo vuelve a contar si cambia la lista de personas).
  const idsClave = usuarios?.map((u) => u.id).join(",") ?? "";
  const conteos = useDatos(async (): Promise<Record<string, Conteo>> => (idsClave ? contarCasos(idsClave.split(",")) : {}), [idsClave]);

  /** Activar es inmediato; desactivar pide confirmación (ModalDesactivar). */
  async function activar(u: Usuario) {
    setCambiando(u.id);
    const { data, error } = await supabase().from("crm_usuarios").update({ activo: true }).eq("id", u.id).select("id");
    setCambiando(null);
    if (error) return avisar(textoError(error), "error");
    if (!data || data.length === 0) return avisar(`No se pudo activar a ${u.nombre}. Recargue la página e intente de nuevo.`, "error");
    avisar(`${u.nombre} tiene acceso de nuevo. Use «Generar acceso» para enviarle cómo entrar.`, "exito");
    recargar();
  }

  async function restaurar(u: Usuario) {
    setCambiando(u.id);
    const { error } = await supabase().rpc("crm_archivar_usuario", { p_usuario: u.id, p_archivar: false });
    setCambiando(null);
    if (error) return avisar(textoError(error), "error");
    avisar(`${u.nombre} se restauró. Sigue inactivo: use «Activar» para que vuelva a entrar.`, "exito");
    recargar();
  }

  const buscado = plano(texto);
  const lista = (usuarios ?? [])
    .filter((u) => (!filtroRol || u.rol === filtroRol) && (!buscado || plano(`${u.nombre} ${u.email}`).includes(buscado)))
    .sort(
      (a, b) =>
        Number(!!a.archivado) - Number(!!b.archivado) ||
        ORDEN_ROL[a.rol] - ORDEN_ROL[b.rol] ||
        a.nombre.localeCompare(b.nombre, "es"),
    );
  const activos = usuarios?.filter((u) => u.activo).length ?? 0;
  const hayFiltros = buscado !== "" || filtroRol !== "";

  // ---- piezas que se repiten en la tabla (escritorio) y en las tarjetas (móvil)
  function controlRol(u: Usuario) {
    // En la fila propia no se ofrece el cambio de rol (el servidor tampoco lo permite).
    if (!esAdmin || u.archivado || u.id === perfil.id) return <Insignia tono={TONO_ROL[u.rol]}>{ROLES[u.rol]}</Insignia>;
    return (
      <Selector
        aria-label={`Rol de ${u.nombre}`} value={u.rol} disabled={cambiando === u.id}
        title="Cambiar el rol"
        className="w-full py-1.5 sm:w-44"
        onChange={(e) => setCambioRol({ usuario: u, nuevo: e.target.value as Rol })}
      >
        {ROLES_ORDEN.map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}
      </Selector>
    );
  }

  function celdaEquipo(u: Usuario) {
    if (equipos.error && !equipos.datos) return <span className="text-slate-600">—</span>;
    if (!equipos.datos) return <span className="text-slate-600">…</span>;
    const nombres = equipos.datos[u.id] ?? [];
    if (nombres.length === 0) return <span className="text-slate-600">Ninguna</span>;
    const visibles = nombres.slice(0, 3);
    return (
      <span title={nombres.join(", ")}>
        {visibles.join(", ")}
        {nombres.length > visibles.length && <span className="text-slate-600"> +{nombres.length - visibles.length} más</span>}
      </span>
    );
  }

  function celdaCasos(u: Usuario) {
    if (!conteos.datos) return <span className="text-slate-600">…</span>;
    const c = conteos.datos[u.id];
    if (c === undefined || c === null) return <span className="text-slate-600">—</span>;
    if (c.total === 0) return <span className="text-slate-600">Ninguno</span>;
    return (
      <span className="tabular">
        <strong className="text-slate-900">{num(c.pendientes)}</strong> pendientes
        <span className="text-slate-600"> · {num(c.total)} en total</span>
      </span>
    );
  }

  function celdaEstado(u: Usuario) {
    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {u.archivado ? <Insignia tono="gris">Archivado</Insignia> : <Insignia tono={u.activo ? "verde" : "rojo"}>{u.activo ? "Activo" : "Inactivo"}</Insignia>}
        {!u.auth_user_id && !u.archivado && <span className="text-xs text-amber-700">Pendiente de primer ingreso</span>}
      </div>
    );
  }

  function acciones(u: Usuario) {
    const soyYo = u.id === perfil.id;
    if (u.archivado) {
      return esAdmin ? (
        <Boton variante="secundario" tamano="sm" cargando={cambiando === u.id} onClick={() => void restaurar(u)}>Restaurar</Boton>
      ) : null;
    }
    return (
      <>
        {(esAdmin || u.rol === "asesor") && <BotonGenerarAcceso usuario={u} />}
        {esAdmin && <Boton variante="secundario" tamano="sm" onClick={() => setEditando(u)}>Editar</Boton>}
        {/* El administrador ya ve todos los productos: no hay nada que elegir. */}
        {esAdmin && u.rol !== "admin" && <Boton variante="secundario" tamano="sm" onClick={() => setProductosDe(u)}>Productos</Boton>}
        {esAdmin && soyYo && <p className="basis-full text-xs text-slate-600">{FILA_PROPIA}</p>}
        {esAdmin && !soyYo && (
          <>
            <Boton
              variante={u.activo ? "fantasma" : "secundario"} tamano="sm" className="min-w-24"
              cargando={cambiando === u.id} onClick={() => (u.activo ? setDesactivando(u) : void activar(u))}
            >
              {u.activo ? "Desactivar" : "Activar"}
            </Boton>
            <Boton variante="fantasma" tamano="sm" className="text-red-700 hover:bg-red-50" onClick={() => setArchivando(u)}>
              Archivar
            </Boton>
          </>
        )}
      </>
    );
  }

  return (
    <>
      <Encabezado
        titulo="Usuarios y roles"
        descripcion={
          esAdmin
            ? "Quién puede entrar al CRM y qué puede hacer. Solo entra quien esté registrado aquí."
            : "Genere aquí el acceso de los ejecutivos. Solo un administrador agrega usuarios o cambia roles."
        }
      />

      <ul className="mb-5 grid gap-2 text-sm text-slate-700 sm:grid-cols-3">
        {ROLES_ORDEN.map((r) => (
          <li key={r} className="rounded-lg bg-white px-4 py-3 ring-1 ring-slate-200">
            <strong className="text-slate-900">{ROLES[r]}:</strong> {DESCRIPCION_ROLES[r]}
          </li>
        ))}
      </ul>

      {esAdmin && <FormularioAgregar onAgregado={recargar} />}

      <Aviso tipo="info" className="mt-5">
        <strong>Cómo entra cada persona:</strong> pulse <em>Generar acceso</em> y envíele el mensaje por Teams o WhatsApp.
        Trae un enlace y un código: son el mismo acceso, sirve una sola vez con cualquiera de los dos y vence en 1 hora.
        No se usan contraseñas ni correo.
      </Aviso>

      <div className="mt-5 flex flex-wrap items-end gap-3">
        <Campo etiqueta="Buscar" className="w-full sm:w-72">
          <Entrada type="search" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Nombre o correo" autoComplete="off" />
        </Campo>
        <Campo etiqueta="Rol" className="w-full sm:w-52">
          <Selector value={filtroRol} onChange={(e) => setFiltroRol(e.target.value as Rol | "")}>
            <option value="">Todos los roles</option>
            {ROLES_ORDEN.map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}
          </Selector>
        </Campo>
        {hayFiltros && <Boton variante="fantasma" onClick={() => { setTexto(""); setFiltroRol(""); }}>Quitar filtros</Boton>}
        <InterruptorArchivados className="sm:ml-auto" />
      </div>
      {esAdmin && verArchivados && (
        <Aviso tipo="alerta" className="mt-3">
          Está viendo también los usuarios archivados. Use «Restaurar» para devolverlos a la lista (quedan inactivos hasta que los active).
        </Aviso>
      )}

      <div className="mt-4">
        {error && <Aviso tipo="error" className="mb-3">{error}</Aviso>}
        {!usuarios && cargando && <Cargando />}
        {usuarios && usuarios.length === 0 && <Vacio titulo="Todavía no hay usuarios">Agregue el primero con el formulario de arriba.</Vacio>}
        {usuarios && usuarios.length > 0 && lista.length === 0 && <Vacio titulo="Ningún usuario coincide">Cambie la búsqueda o el filtro de rol.</Vacio>}
        {lista.length > 0 && (
          <>
            {/* Escritorio ancho: tabla */}
            <div className="hidden xl:block">
              <Tabla>
                <thead>
                  <tr>
                    <Th>Usuario</Th>
                    <Th>Rol</Th>
                    <Th>Loops (equipo)</Th>
                    <Th>Casos asignados</Th>
                    <Th>Estado</Th>
                    <Th className="text-right">Acciones</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lista.map((u) => (
                    <tr key={u.id} className={cx("align-top", (!u.activo || u.archivado) && "bg-slate-50/70")}>
                      <Td>
                        <span className="font-medium text-slate-900">{u.nombre}</span>
                        {u.id === perfil.id && <span className="ml-2 text-xs font-normal text-slate-600">(usted)</span>}
                        <span className="block break-all text-xs text-slate-600">{u.email}</span>
                      </Td>
                      <Td className="min-w-40">{controlRol(u)}</Td>
                      <Td className="max-w-56 break-words">{celdaEquipo(u)}</Td>
                      <Td>{celdaCasos(u)}</Td>
                      <Td>{celdaEstado(u)}</Td>
                      <Td>
                        <div className="flex max-w-xs flex-wrap justify-end gap-2">{acciones(u)}</div>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Tabla>
            </div>

            {/* Móvil y pantallas medianas: tarjetas */}
            <ul className="grid gap-3 md:grid-cols-2 xl:hidden">
              {lista.map((u) => (
                <li key={u.id} className={cx("rounded-xl p-4 shadow-sm ring-1 ring-slate-200", u.activo && !u.archivado ? "bg-white" : "bg-slate-50")}>
                  <p className="font-semibold text-slate-900">
                    {u.nombre}
                    {u.id === perfil.id && <span className="ml-2 text-xs font-normal text-slate-600">(usted)</span>}
                  </p>
                  <p className="break-all text-sm text-slate-600">{u.email}</p>
                  <div className="mt-2">{celdaEstado(u)}</div>
                  <dl className="mt-3 space-y-2 text-sm">
                    <div>
                      <dt className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-600">Rol</dt>
                      <dd>{controlRol(u)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-semibold uppercase tracking-wide text-slate-600">Loops (equipo)</dt>
                      <dd className="text-slate-800">{celdaEquipo(u)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-semibold uppercase tracking-wide text-slate-600">Casos asignados</dt>
                      <dd className="text-slate-800">{celdaCasos(u)}</dd>
                    </div>
                  </dl>
                  <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">{acciones(u)}</div>
                </li>
              ))}
            </ul>
          </>
        )}
        {usuarios && usuarios.length > 0 && (
          <p className="mt-3 text-xs text-slate-600">
            {lista.length === usuarios.length ? `${usuarios.length} usuarios` : `${lista.length} de ${usuarios.length} usuarios`} · {activos} activos.
            Los usuarios no se borran: para quitar el acceso, desactívelos; para sacarlos de las listas, archívelos
            (su historial de llamadas se conserva).
          </p>
        )}
      </div>

      {productosDe && (
        <ProductosUsuario
          key={productosDe.id} usuario={productosDe} onCerrar={() => setProductosDe(null)}
          onGuardado={() => { setProductosDe(null); recargar(); }}
        />
      )}

      {editando && (
        <ModalEditar
          key={editando.id}
          usuario={editando}
          soyYo={editando.id === perfil.id}
          onCerrar={() => setEditando(null)}
          onGuardado={() => {
            setEditando(null);
            recargar();
          }}
        />
      )}

      {cambioRol && (
        <ModalCambioRol
          key={cambioRol.usuario.id}
          usuario={cambioRol.usuario}
          nuevo={cambioRol.nuevo}
          onCerrar={() => setCambioRol(null)}
          onHecho={() => {
            setCambioRol(null);
            recargar();
          }}
        />
      )}

      {desactivando && (
        <ModalDesactivar
          key={desactivando.id}
          usuario={desactivando}
          onCerrar={() => setDesactivando(null)}
          onHecho={() => {
            setDesactivando(null);
            recargar();
          }}
        />
      )}

      {archivando && (
        <ModalArchivar
          key={archivando.id}
          usuario={archivando}
          conteo={conteos.datos?.[archivando.id] ?? null}
          onCerrar={() => setArchivando(null)}
          onHecho={() => {
            setArchivando(null);
            recargar();
          }}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------- Cambiar rol (confirmación breve)
function ModalCambioRol({ usuario, nuevo, onCerrar, onHecho }: {
  usuario: Usuario; nuevo: Rol; onCerrar: () => void; onHecho: () => void;
}) {
  const avisar = useAvisar();
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cambiar() {
    if (guardando) return;
    setGuardando(true);
    setError(null);
    const { data, error: err } = await supabase().from("crm_usuarios").update({ rol: nuevo }).eq("id", usuario.id).select("id");
    setGuardando(false);
    if (err) return setError(textoError(err));
    if (!data || data.length === 0) return setError("No se pudo cambiar el rol.");
    avisar(`${usuario.nombre} ahora es ${ROLES[nuevo]}`, "exito");
    onHecho();
  }

  return (
    <Modal
      abierto titulo="Cambiar rol" onCerrar={() => { if (!guardando) onCerrar(); }}
      pie={
        <>
          <Boton variante="secundario" disabled={guardando} onClick={onCerrar}>Cancelar</Boton>
          <Boton cargando={guardando} onClick={() => void cambiar()}>Sí, cambiar</Boton>
        </>
      }
    >
      <p className="text-sm text-slate-800">
        ¿Cambiar a <strong>{usuario.nombre}</strong> de <strong>{ROLES[usuario.rol]}</strong> a <strong>{ROLES[nuevo]}</strong>?
      </p>
      <p className="mt-2 text-sm text-slate-600">{ROLES[nuevo]}: {DESCRIPCION_ROLES[nuevo]}</p>
      {usuario.rol === "admin" && (
        <p className="mt-2 text-sm text-slate-600">Al dejar de ser administrador se borra su código fijo, si lo tenía.</p>
      )}
      {error && <Aviso tipo="error" className="mt-3">{error}</Aviso>}
    </Modal>
  );
}

// ---------------------------------------------------------------- Desactivar (quitar el acceso)
function ModalDesactivar({ usuario, onCerrar, onHecho }: { usuario: Usuario; onCerrar: () => void; onHecho: () => void }) {
  const avisar = useAvisar();
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function desactivar() {
    if (trabajando) return;
    setTrabajando(true);
    setError(null);
    const { data, error: err } = await supabase().from("crm_usuarios").update({ activo: false }).eq("id", usuario.id).select("id");
    setTrabajando(false);
    if (err) return setError(textoError(err));
    if (!data || data.length === 0) return setError("No se pudo quitar el acceso. Recargue la página e intente de nuevo.");
    avisar(`${usuario.nombre} ya no tiene acceso`, "exito");
    onHecho();
  }

  return (
    <Modal
      abierto titulo="Desactivar usuario" onCerrar={() => { if (!trabajando) onCerrar(); }}
      pie={
        <>
          <Boton variante="secundario" disabled={trabajando} onClick={onCerrar}>Cancelar</Boton>
          <Boton variante="peligro" cargando={trabajando} onClick={() => void desactivar()}>Sí, quitar el acceso</Boton>
        </>
      }
    >
      <p className="text-sm text-slate-800">¿Quitar el acceso a <strong>{usuario.nombre}</strong> ({usuario.email})?</p>
      <p className="mt-2 text-sm text-slate-700">
        Se cerrará su sesión y no podrá entrar hasta que lo active de nuevo. Sus casos asignados y su historial no cambian.
      </p>
      {usuario.rol === "admin" && (
        <Aviso tipo="alerta" className="mt-3">
          Es administrador: se borra su código fijo y no se recupera al activarlo. Tendrá que crear uno nuevo.
        </Aviso>
      )}
      {error && <Aviso tipo="error" className="mt-3">{error}</Aviso>}
    </Modal>
  );
}

// ---------------------------------------------------------------- Archivar
function ModalArchivar({ usuario, conteo, onCerrar, onHecho }: {
  usuario: Usuario; conteo: Conteo; onCerrar: () => void; onHecho: () => void;
}) {
  const avisar = useAvisar();
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function archivar() {
    if (trabajando) return;
    setTrabajando(true);
    setError(null);
    const { error: err } = await supabase().rpc("crm_archivar_usuario", { p_usuario: usuario.id, p_archivar: true });
    setTrabajando(false);
    if (err) return setError(textoError(err));
    avisar(`${usuario.nombre} quedó archivado`, "exito");
    onHecho();
  }

  return (
    <Modal
      abierto titulo="Archivar usuario" onCerrar={() => { if (!trabajando) onCerrar(); }}
      pie={
        <>
          <Boton variante="secundario" disabled={trabajando} onClick={onCerrar}>Cancelar</Boton>
          <Boton variante="peligro" cargando={trabajando} onClick={() => void archivar()}>Sí, archivar</Boton>
        </>
      }
    >
      <p className="text-sm text-slate-800">¿Archivar a <strong>{usuario.nombre}</strong> ({usuario.email})?</p>
      <p className="mt-2 text-sm text-slate-700">
        Pierde el acceso y su código fijo, sale de los equipos y de las listas. Su historial se conserva. Sus casos
        asignados no se mueven: reasígnelos antes en Loops &gt; Asignación.
      </p>
      {conteo && conteo.pendientes > 0 && (
        <Aviso tipo="alerta" className="mt-3">
          Tiene <strong>{num(conteo.pendientes)}</strong> {conteo.pendientes === 1 ? "caso pendiente" : "casos pendientes"} asignados.
          Reasígnelos antes de archivar.
        </Aviso>
      )}
      <p className="mt-2 text-sm text-slate-600">Puede restaurarlo después con «Mostrar archivados» (queda inactivo hasta que lo active).</p>
      {error && <Aviso tipo="error" className="mt-3">{error}</Aviso>}
    </Modal>
  );
}

// ---------------------------------------------------------------- Agregar
function FormularioAgregar({ onAgregado }: { onAgregado: () => void }) {
  const avisar = useAvisar();
  const [email, setEmail] = useState("");
  const [nombre, setNombre] = useState("");
  const [rol, setRol] = useState<Rol>("asesor");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [agregado, setAgregado] = useState<Usuario | null>(null);

  async function agregar(e: FormEvent) {
    e.preventDefault();
    const correo = email.trim().toLowerCase();
    const nombreLimpio = nombre.trim();
    setAgregado(null);
    if (!CORREO_VALIDO.test(correo)) return setError("Escriba un correo válido, sin espacios.");
    if (!nombreLimpio) return setError("Escriba el nombre de la persona.");
    setError(null);
    setGuardando(true);
    const { data, error: err } = await supabase()
      .from("crm_usuarios")
      .insert({ email: correo, nombre: nombreLimpio, rol })
      .select("id, email, nombre, rol, activo, archivado, auth_user_id, creado_en")
      .single();
    setGuardando(false);
    if (err) {
      return setError(codigoError(err) === "23505" ? "Ese correo ya está registrado" : textoError(err));
    }
    setEmail("");
    setNombre("");
    setRol("asesor");
    setAgregado((data as Usuario | null) ?? { id: "", email: correo, nombre: nombreLimpio, rol, activo: true, auth_user_id: null, creado_en: "" });
    avisar("Usuario agregado", "exito");
    onAgregado();
  }

  return (
    <Tarjeta titulo="Agregar usuario">
      <form onSubmit={agregar} className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-[1.3fr_1.3fr_1fr_auto]" noValidate>
        <Campo etiqueta="Correo" obligatorio ayuda="De trabajo o personal">
          <Entrada
            type="email" value={email} onChange={(e) => setEmail(e.target.value)}
            placeholder="nombre@mibluemedical.com" autoComplete="off" autoCapitalize="none" spellCheck={false} required
          />
        </Campo>
        <Campo etiqueta="Nombre" obligatorio>
          <Entrada value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre y apellido" autoComplete="off" required />
        </Campo>
        <Campo etiqueta="Rol" obligatorio>
          <Selector value={rol} onChange={(e) => setRol(e.target.value as Rol)}>
            {ROLES_ORDEN.map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}
          </Selector>
        </Campo>
        <div className="sm:pt-6">
          <Boton type="submit" cargando={guardando} className="w-full whitespace-nowrap">Agregar usuario</Boton>
        </div>
      </form>
      {error && <Aviso tipo="error" className="mt-3">{error}</Aviso>}
      {agregado && !error && (
        <Aviso tipo="exito" className="mt-3">
          <p>
            Listo: <strong>{agregado.nombre}</strong> ya está en la lista. Ahora pulse «Generar acceso» en su fila (o aquí
            abajo) y envíele el enlace y el código por Teams o WhatsApp. No recibe ningún correo y no se crea contraseña.
          </p>
          {agregado.id && (
            <div className="mt-2">
              <BotonGenerarAcceso usuario={agregado} />
            </div>
          )}
        </Aviso>
      )}
    </Tarjeta>
  );
}

// ---------------------------------------------------------------- Editar
function ModalEditar({ usuario, soyYo, onCerrar, onGuardado }: {
  usuario: Usuario; soyYo: boolean; onCerrar: () => void; onGuardado: () => void;
}) {
  const avisar = useAvisar();
  const [nombre, setNombre] = useState(usuario.nombre);
  const [rol, setRol] = useState<Rol>(usuario.rol);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    const nombreLimpio = nombre.trim();
    if (!nombreLimpio) return setError("Escriba el nombre de la persona.");
    setError(null);
    setGuardando(true);
    // En la fila propia nunca se envía el rol: nadie se quita a sí mismo el rol de administrador.
    const cambios = soyYo ? { nombre: nombreLimpio } : { nombre: nombreLimpio, rol };
    const { error: err } = await supabase().from("crm_usuarios").update(cambios).eq("id", usuario.id);
    setGuardando(false);
    if (err) return setError(textoError(err));
    avisar("Usuario actualizado", "exito");
    onGuardado();
  }

  return (
    <Modal
      abierto
      titulo="Editar usuario"
      onCerrar={onCerrar}
      pie={
        <>
          <Boton variante="secundario" onClick={onCerrar}>Cancelar</Boton>
          <Boton type="submit" form="form-editar-usuario" cargando={guardando}>Guardar</Boton>
        </>
      }
    >
      <form id="form-editar-usuario" onSubmit={guardar} className="space-y-4" noValidate>
        <Campo etiqueta="Correo" ayuda="El correo no se cambia. Si está mal, desactive este usuario y agregue uno nuevo.">
          <Entrada value={usuario.email} disabled readOnly />
        </Campo>
        <Campo etiqueta="Nombre" obligatorio>
          <Entrada value={nombre} onChange={(e) => setNombre(e.target.value)} autoComplete="off" autoFocus required />
        </Campo>
        <Campo
          etiqueta="Rol"
          obligatorio
          ayuda={soyYo ? "No puede cambiar su propio rol. Pídalo a otro administrador." : undefined}
        >
          <Selector value={rol} onChange={(e) => setRol(e.target.value as Rol)} disabled={soyYo}>
            {ROLES_ORDEN.map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}
          </Selector>
        </Campo>
        {error && <Aviso tipo="error">{error}</Aviso>}
      </form>
    </Modal>
  );
}
