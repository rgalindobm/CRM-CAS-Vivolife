"use client";

// Rol de una persona en cada producto (solo administrador). Sin rol en un producto, no ve nada de él.
import { useState } from "react";
import { Aviso, Boton, Campo, Cargando, Modal, Selector, useAvisar } from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Producto, RolProducto, Usuario } from "@/lib/tipos";

type Eleccion = "" | "asesor" | "supervisor";

export function ProductosUsuario({ usuario, onCerrar, onGuardado }: {
  usuario: Usuario; onCerrar: () => void; onGuardado: () => void;
}) {
  const avisar = useAvisar();
  const [cambios, setCambios] = useState<Record<string, Eleccion>>({});
  const [guardando, setGuardando] = useState(false);
  const [errorGuardar, setErrorGuardar] = useState<string | null>(null);

  const { datos, error } = useDatos(async () => {
    const sb = supabase();
    const [productos, roles] = await Promise.all([
      sb.from("crm_productos").select("id, clave, nombre, activo").order("nombre"),
      sb.from("crm_producto_usuarios").select("producto_id, usuario_id, rol").eq("usuario_id", usuario.id),
    ]);
    if (productos.error) throw productos.error;
    if (roles.error) throw roles.error;
    return { productos: productos.data as Producto[], roles: roles.data as RolProducto[] };
  }, [usuario.id]);

  const actual = (p: string): Eleccion => datos?.roles.find((r) => r.producto_id === p)?.rol ?? "";
  const elegido = (p: string): Eleccion => cambios[p] ?? actual(p);
  const hayCambios = !!datos && datos.productos.some((p) => elegido(p.id) !== actual(p.id));
  const quita = !!datos && datos.productos.filter((p) => actual(p.id) !== "" && elegido(p.id) === "");

  async function guardar() {
    if (!datos || guardando) return;
    const roles: Record<string, string | null> = {};
    for (const p of datos.productos) if (elegido(p.id) !== actual(p.id)) roles[p.id] = elegido(p.id) || null;
    setGuardando(true);
    const { error } = await supabase().rpc("crm_guardar_roles_producto", { p_usuario: usuario.id, p_roles: roles });
    setGuardando(false);
    if (error) return setErrorGuardar(mensajeError(error));
    avisar(`Productos de ${usuario.nombre} guardados`, "exito");
    onGuardado();
  }

  return (
    <Modal
      abierto titulo={`Productos de ${usuario.nombre}`} onCerrar={onCerrar}
      pie={
        <>
          <Boton variante="secundario" disabled={guardando} onClick={onCerrar}>Cancelar</Boton>
          <Boton cargando={guardando} disabled={!hayCambios} onClick={() => void guardar()}>Guardar</Boton>
        </>
      }
    >
      {error ? (
        <Aviso tipo="error">{error}</Aviso>
      ) : !datos ? (
        <Cargando />
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-700">
            Elija qué hace esta persona en cada producto. Un <strong>supervisor</strong> gestiona las campañas del producto
            donde esté en el equipo; un <strong>ejecutivo</strong> atiende sus contactos. Sin acceso, no ve nada de ese producto.
          </p>
          {errorGuardar && <Aviso tipo="error">{errorGuardar}</Aviso>}
          {datos.productos.filter((p) => p.activo || actual(p.id) !== "").map((p) => (
            <Campo key={p.id} etiqueta={p.nombre}>
              <Selector value={elegido(p.id)} onChange={(e) => setCambios({ ...cambios, [p.id]: e.target.value as Eleccion })}>
                <option value="">Sin acceso</option>
                <option value="asesor">Ejecutivo</option>
                <option value="supervisor">Supervisor</option>
              </Selector>
            </Campo>
          ))}
          {quita && quita.length > 0 && (
            <Aviso tipo="alerta">
              Al quitar el acceso a {quita.map((p) => p.nombre).join(" y ")}, sale de los equipos de esas campañas. Sus
              contactos asignados no se mueven: reasígnelos desde cada campaña.
            </Aviso>
          )}
        </div>
      )}
    </Modal>
  );
}
