"use client";

// Producto en el que se está trabajando. Al cambiarlo, todo el CRM (campañas, colas, señales, loops)
// muestra solo ese producto. El administrador ve todos; los demás, los productos donde tienen rol.
import { useSyncExternalStore } from "react";
import { useDatos } from "@/lib/datos";
import { fijarProductoActivo, productoActivo, supabase } from "@/lib/supabase/client";
import type { Producto } from "@/lib/tipos";

const sinSuscripcion = () => () => {};

export function SelectorProducto({ ruta }: { ruta: string }) {
  // El producto guardado solo existe en el navegador: en el servidor se dibuja sin selección.
  const actual = useSyncExternalStore(sinSuscripcion, productoActivo, () => null);
  const { datos: productos } = useDatos(async () => {
    const { data, error } = await supabase().from("crm_productos").select("id, clave, nombre, activo").eq("activo", true).order("nombre");
    if (error) throw error;
    return data as Producto[];
  }, []);

  function cambiar(id: string) {
    fijarProductoActivo(id || null);
    // Una campaña o una ficha abierta puede ser de otro producto: se vuelve a su lista.
    const destino = ruta.startsWith("/campanas/") ? "/campanas" : ruta.startsWith("/contactos/") ? "/contactos" : ruta;
    window.location.assign(destino);
  }

  // Con un solo producto no hay nada que elegir.
  if (!productos || productos.length < 2) {
    // Si el producto guardado ya no es visible (le quitaron el acceso), se limpia para no dejar todo vacío.
    if (productos && actual && !productos.some((p) => p.id === actual)) fijarProductoActivo(null);
    return null;
  }
  const valido = actual && productos.some((p) => p.id === actual) ? actual : "";

  return (
    <div className="px-5 pb-3 lg:pb-4">
      <label htmlFor="producto-activo" className="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-400">
        Producto
      </label>
      <select
        id="producto-activo" value={valido} onChange={(e) => cambiar(e.target.value)}
        className="min-h-11 w-full rounded-lg border-0 bg-slate-800 px-3 py-2 text-sm font-semibold text-white ring-1 ring-inset ring-slate-600 focus:ring-2 focus:ring-white lg:pointer-fine:min-h-9"
      >
        <option value="">Todos mis productos</option>
        {productos.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
      </select>
    </div>
  );
}
