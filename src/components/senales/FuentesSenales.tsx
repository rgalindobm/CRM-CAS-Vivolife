"use client";

// Fuentes (quién envía señales) y productos. Solo administrador.
import { useState } from "react";
import type { FormEvent } from "react";
import {
  Aviso, Boton, Campo, Cargando, Entrada, Insignia, Modal, Selector, Tabla, Tarjeta, Td, Th, Vacio, useAvisar,
} from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { fechaHora } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Fuente, Producto } from "@/lib/tipos";

const URL_SENALES = `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}/functions/v1/crm-senales`;
const CLAVE_VALIDA = /^[a-z][a-z0-9_]{1,39}$/;

function Copiable({ texto, etiqueta }: { texto: string; etiqueta: string }) {
  const avisar = useAvisar();
  async function copiar() {
    try {
      await navigator.clipboard.writeText(texto);
      avisar(`${etiqueta} copiada`, "exito");
    } catch {
      avisar("No se pudo copiar; selecciónela y cópiela a mano", "error");
    }
  }
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 break-all rounded-md bg-slate-100 px-3 py-2 text-xs text-slate-900">{texto}</code>
      <Boton variante="secundario" tamano="sm" onClick={copiar}>Copiar</Boton>
    </div>
  );
}

/** `soloLectura`: el supervisor ve fuentes y productos; crear, cambiar llaves o desactivar es del administrador. */
export function FuentesSenales({ soloLectura = false }: { soloLectura?: boolean }) {
  const avisar = useAvisar();
  const [nuevaFuente, setNuevaFuente] = useState<{ nombre: string; producto_id: string } | null>(null);
  const [nuevoProducto, setNuevoProducto] = useState<{ nombre: string; clave: string } | null>(null);
  const [errorForm, setErrorForm] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [ocupada, setOcupada] = useState<string | null>(null);
  const [porRenovar, setPorRenovar] = useState<Fuente | null>(null);
  const [llave, setLlave] = useState<{ fuente: string; valor: string } | null>(null);

  const { datos, cargando, error, recargar } = useDatos(async () => {
    const sb = supabase();
    const [fuentes, productos] = await Promise.all([
      sb.from("crm_fuentes").select("*").order("nombre"),
      sb.from("crm_productos").select("id, clave, nombre, activo").order("nombre"),
    ]);
    if (fuentes.error) throw fuentes.error;
    if (productos.error) throw productos.error;
    return { fuentes: fuentes.data as Fuente[], productos: productos.data as Producto[] };
  }, []);

  if (error) return <Aviso tipo="error">{error}</Aviso>;
  if (!datos || cargando) return <Cargando />;
  const { fuentes, productos } = datos;
  const nombreProducto = (id: string) => productos.find((p) => p.id === id)?.nombre ?? "—";

  async function generarLlave(f: Pick<Fuente, "id" | "nombre">) {
    setOcupada(f.id);
    const { data, error } = await supabase().rpc("crm_generar_llave_fuente", { p_fuente: f.id });
    setOcupada(null);
    setPorRenovar(null);
    if (error) return avisar(mensajeError(error), "error");
    setLlave({ fuente: f.nombre, valor: data as string });
    recargar();
  }

  async function crearFuente(ev: FormEvent) {
    ev.preventDefault();
    if (!nuevaFuente || guardando) return;
    const nombre = nuevaFuente.nombre.trim();
    if (!nombre) return setErrorForm("Escriba un nombre para la fuente.");
    if (!nuevaFuente.producto_id) return setErrorForm("Elija el producto.");
    setGuardando(true);
    const { data, error } = await supabase().rpc("crm_guardar_fuente", { p: { nombre, producto_id: nuevaFuente.producto_id, tipo: "fabric" } });
    setGuardando(false);
    if (error) {
      return setErrorForm(/duplicate key/i.test(error.message) ? "Ya existe una fuente con ese nombre." : mensajeError(error));
    }
    setNuevaFuente(null);
    // Una fuente sin llave no sirve: se genera de una vez y se muestra.
    await generarLlave({ id: data as string, nombre });
  }

  async function cambiarActiva(f: Fuente) {
    setOcupada(f.id);
    const { error } = await supabase().rpc("crm_guardar_fuente", { p: { id: f.id, nombre: f.nombre, activa: !f.activa } });
    setOcupada(null);
    if (error) return avisar(mensajeError(error), "error");
    avisar(f.activa ? `«${f.nombre}» ya no puede enviar señales` : `«${f.nombre}» puede enviar señales de nuevo`, "exito");
    recargar();
  }

  async function crearProducto(ev: FormEvent) {
    ev.preventDefault();
    if (!nuevoProducto || guardando) return;
    const nombre = nuevoProducto.nombre.trim();
    const clave = nuevoProducto.clave.trim().toLowerCase();
    if (!nombre) return setErrorForm("Escriba el nombre del producto.");
    if (!CLAVE_VALIDA.test(clave)) return setErrorForm("La clave va en minúsculas, sin espacios (por ejemplo: bluemeds).");
    setGuardando(true);
    const { error } = await supabase().rpc("crm_guardar_producto", { p: { nombre, clave } });
    setGuardando(false);
    if (error) {
      return setErrorForm(/duplicate key/i.test(error.message) ? "Ya existe un producto con ese nombre o esa clave." : mensajeError(error));
    }
    avisar("Producto agregado", "exito");
    setNuevoProducto(null);
    recargar();
  }

  async function cambiarProducto(p: Producto) {
    setOcupada(p.id);
    const { error } = await supabase().rpc("crm_guardar_producto", { p: { id: p.id, nombre: p.nombre, activo: !p.activo } });
    setOcupada(null);
    if (error) return avisar(mensajeError(error), "error");
    recargar();
  }

  return (
    <div className="space-y-5">
      {soloLectura && <Aviso tipo="info">Puede ver las fuentes y los productos. Crearlos o cambiar sus llaves lo hace el administrador.</Aviso>}
      <Tarjeta
        titulo="Fuentes"
        accion={soloLectura ? undefined : <Boton tamano="sm" onClick={() => { setErrorForm(null); setNuevaFuente({ nombre: "", producto_id: "" }); }}>Agregar fuente</Boton>}
      >
        <p className="mb-3 text-sm text-slate-700">
          Una fuente es un sistema que envía señales, por ejemplo un notebook programado en Fabric. Cada fuente tiene su
          propia llave y pertenece a un producto. Las señales se envían a:
        </p>
        <Copiable texto={URL_SENALES} etiqueta="Dirección" />

        <div className="mt-4">
          {fuentes.length === 0 ? (
            <Vacio titulo="Todavía no hay fuentes">Agregue una para obtener la llave que usará Fabric.</Vacio>
          ) : (
            <Tabla>
              <thead><tr><Th>Fuente</Th><Th>Producto</Th><Th>Llave</Th><Th>Último envío</Th><Th>Estado</Th>{!soloLectura && <Th />}</tr></thead>
              <tbody>
                {fuentes.map((f) => (
                  <tr key={f.id}>
                    <Td><span className="font-medium text-slate-900">{f.nombre}</span></Td>
                    <Td>{nombreProducto(f.producto_id)}</Td>
                    <Td className="tabular">
                      {f.llave_pista ? <>termina en <code>{f.llave_pista}</code><span className="block text-xs text-slate-600">{fechaHora(f.llave_generada_en)}</span></> : "Sin llave"}
                    </Td>
                    <Td className="tabular">{f.ultimo_uso_en ? fechaHora(f.ultimo_uso_en) : "Nunca"}</Td>
                    <Td><Insignia tono={f.activa ? "verde" : "gris"}>{f.activa ? "Activa" : "Desactivada"}</Insignia></Td>
                    {!soloLectura && <Td className="whitespace-nowrap text-right">
                      <Boton variante="secundario" tamano="sm" onClick={() => (f.llave_pista ? setPorRenovar(f) : void generarLlave(f))} cargando={ocupada === f.id && !porRenovar}>
                        {f.llave_pista ? "Cambiar llave" : "Generar llave"}
                      </Boton>{" "}
                      <Boton variante="fantasma" tamano="sm" onClick={() => cambiarActiva(f)} disabled={ocupada === f.id}>
                        {f.activa ? "Desactivar" : "Activar"}
                      </Boton>
                    </Td>}
                  </tr>
                ))}
              </tbody>
            </Tabla>
          )}
        </div>
      </Tarjeta>

      <Tarjeta
        titulo="Productos"
        accion={soloLectura ? undefined : <Boton variante="secundario" tamano="sm" onClick={() => { setErrorForm(null); setNuevoProducto({ nombre: "", clave: "" }); }}>Agregar producto</Boton>}
      >
        <Tabla>
          <thead><tr><Th>Producto</Th><Th>Clave</Th><Th>Estado</Th>{!soloLectura && <Th />}</tr></thead>
          <tbody>
            {productos.map((p) => (
              <tr key={p.id}>
                <Td><span className="font-medium text-slate-900">{p.nombre}</span></Td>
                <Td><code>{p.clave}</code></Td>
                <Td><Insignia tono={p.activo ? "verde" : "gris"}>{p.activo ? "Activo" : "Inactivo"}</Insignia></Td>
                {!soloLectura && <Td className="text-right">
                  <Boton variante="fantasma" tamano="sm" cargando={ocupada === p.id} onClick={() => cambiarProducto(p)}>
                    {p.activo ? "Desactivar" : "Activar"}
                  </Boton>
                </Td>}
              </tr>
            ))}
          </tbody>
        </Tabla>
        <p className="mt-3 text-xs text-slate-600">
          Un producto inactivo no acepta señales nuevas ni aparece al crear campañas. Lo que ya existe no se toca.
        </p>
      </Tarjeta>

      <Modal
        abierto={nuevaFuente !== null} titulo="Nueva fuente" onCerrar={() => setNuevaFuente(null)}
        pie={
          <>
            <Boton variante="secundario" disabled={guardando} onClick={() => setNuevaFuente(null)}>Cancelar</Boton>
            <Boton type="submit" form="form-fuente" cargando={guardando}>Crear y generar llave</Boton>
          </>
        }
      >
        {nuevaFuente && (
          <form id="form-fuente" onSubmit={crearFuente} noValidate className="space-y-4">
            {errorForm && <Aviso tipo="error">{errorForm}</Aviso>}
            <Campo etiqueta="Nombre" obligatorio ayuda="Por ejemplo: Fabric · Bluemeds retención">
              <Entrada value={nuevaFuente.nombre} maxLength={120} autoFocus onChange={(e) => setNuevaFuente({ ...nuevaFuente, nombre: e.target.value })} />
            </Campo>
            <Campo etiqueta="Producto" obligatorio ayuda="Todas las señales de esta fuente serán de este producto. No se puede cambiar después.">
              <Selector value={nuevaFuente.producto_id} onChange={(e) => setNuevaFuente({ ...nuevaFuente, producto_id: e.target.value })}>
                <option value="">Seleccione…</option>
                {productos.filter((p) => p.activo).map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </Selector>
            </Campo>
          </form>
        )}
      </Modal>

      <Modal
        abierto={nuevoProducto !== null} titulo="Nuevo producto" onCerrar={() => setNuevoProducto(null)}
        pie={
          <>
            <Boton variante="secundario" disabled={guardando} onClick={() => setNuevoProducto(null)}>Cancelar</Boton>
            <Boton type="submit" form="form-producto" cargando={guardando}>Agregar producto</Boton>
          </>
        }
      >
        {nuevoProducto && (
          <form id="form-producto" onSubmit={crearProducto} noValidate className="space-y-4">
            {errorForm && <Aviso tipo="error">{errorForm}</Aviso>}
            <Campo etiqueta="Nombre" obligatorio>
              <Entrada value={nuevoProducto.nombre} maxLength={80} autoFocus onChange={(e) => setNuevoProducto({ ...nuevoProducto, nombre: e.target.value })} />
            </Campo>
            <Campo etiqueta="Clave" obligatorio ayuda="Minúsculas, sin espacios. No se puede cambiar después.">
              <Entrada value={nuevoProducto.clave} maxLength={40} placeholder="bluemeds" onChange={(e) => setNuevoProducto({ ...nuevoProducto, clave: e.target.value })} />
            </Campo>
          </form>
        )}
      </Modal>

      <Modal
        abierto={porRenovar !== null} titulo="Cambiar la llave" onCerrar={() => setPorRenovar(null)}
        pie={
          <>
            <Boton variante="secundario" onClick={() => setPorRenovar(null)}>Cancelar</Boton>
            <Boton variante="peligro" cargando={ocupada === porRenovar?.id} onClick={() => porRenovar && generarLlave(porRenovar)}>
              Cambiar llave
            </Boton>
          </>
        }
      >
        <p className="text-sm text-slate-700">
          La llave actual de <strong>{porRenovar?.nombre}</strong> dejará de funcionar de inmediato. La fuente no podrá
          enviar señales hasta que le ponga la llave nueva.
        </p>
      </Modal>

      <Modal
        abierto={llave !== null} titulo="Llave de la fuente" onCerrar={() => setLlave(null)}
        pie={<Boton onClick={() => setLlave(null)}>Ya la guardé</Boton>}
      >
        {llave && (
          <div className="space-y-3">
            <Aviso tipo="alerta">
              Copie la llave ahora: <strong>no se vuelve a mostrar</strong>. Guárdela como secreto en Fabric; no la
              envíe por chat ni por correo.
            </Aviso>
            <p className="text-sm text-slate-700">Llave de <strong>{llave.fuente}</strong>:</p>
            <Copiable texto={llave.valor} etiqueta="Llave" />
            <p className="text-xs text-slate-600">
              Se envía en el encabezado <code>x-crm-llave</code> de cada envío a <code className="break-all">{URL_SENALES}</code>.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
