"use client";

// Lista de loops de un producto para reordenar su prioridad: el de arriba se atiende primero.
// «Sugerir por facturación» los ordena de mayor a menor valor en juego; el administrador puede moverlos después.
import { useState } from "react";
import { EtiquetaLoop, NotaPrioridad } from "@/components/asesor/EtiquetaLoop";
import { Aviso, Boton, Cargando, Modal, Selector, cx, useAvisar } from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { num, q } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { ColorLoop } from "@/lib/tipos";

interface Fila {
  campana_id: string; producto_id: string; producto: string; nombre: string; color: ColorLoop | null;
  prioridad: number; activa: boolean; personas: number; valor: number;
}

export function PrioridadLoops({ onCerrar, onGuardado }: { onCerrar: () => void; onGuardado: () => void }) {
  const avisar = useAvisar();
  const [producto, setProducto] = useState("");
  // Orden editado por producto; mientras no se toque, manda el orden guardado.
  const [editado, setEditado] = useState<Record<string, string[]>>({});
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { datos, error: errorDatos } = useDatos(async () => {
    const { data, error } = await supabase().rpc("crm_loops_prioridad");
    if (error) throw error;
    return ((data ?? []) as Fila[]).map((f) => ({ ...f, personas: Number(f.personas) || 0, valor: Number(f.valor) || 0 }));
  }, []);

  const productos = [...new Map((datos ?? []).map((f) => [f.producto_id, f.producto])).entries()];
  const elegido = producto || productos[0]?.[0] || "";
  const delProducto = (datos ?? []).filter((f) => f.producto_id === elegido);
  const porId = new Map(delProducto.map((f) => [f.campana_id, f]));
  const orden = editado[elegido] ?? delProducto.map((f) => f.campana_id);
  const filas = orden.map((id) => porId.get(id)).filter((f): f is Fila => !!f);
  const cambio = !!editado[elegido] && editado[elegido].some((id, i) => porId.get(id)?.prioridad !== i + 1);

  const fijar = (ids: string[]) => { setEditado((p) => ({ ...p, [elegido]: ids })); setError(null); };
  function mover(i: number, a: number) {
    if (a < 0 || a >= orden.length) return;
    const copia = [...orden];
    const [x] = copia.splice(i, 1);
    copia.splice(a, 0, x);
    fijar(copia);
  }
  const sugerir = () => fijar([...delProducto].sort((a, b) => b.valor - a.valor || b.personas - a.personas || a.nombre.localeCompare(b.nombre)).map((f) => f.campana_id));

  async function guardar() {
    setGuardando(true);
    const { error: e } = await supabase().rpc("crm_ordenar_loops", { p_reglas: orden });
    setGuardando(false);
    if (e) return setError(mensajeError(e));
    avisar("Prioridad guardada: las bandejas ya siguen el nuevo orden", "exito");
    onGuardado();
  }

  return (
    <Modal
      abierto titulo="Prioridad de los loops" onCerrar={onCerrar} ancho="max-w-2xl"
      pie={
        <>
          <Boton variante="secundario" disabled={guardando} onClick={onCerrar}>Cancelar</Boton>
          <Boton variante="secundario" disabled={guardando || filas.length < 2} onClick={sugerir}>Sugerir por facturación</Boton>
          <Boton cargando={guardando} disabled={!cambio} onClick={() => void guardar()}>Guardar orden</Boton>
        </>
      }
    >
      {errorDatos ? <Aviso tipo="error">{errorDatos}</Aviso> : !datos ? <Cargando /> : datos.length === 0 ? (
        <Aviso tipo="alerta">Todavía no hay loops. Cree el primero con «Nuevo loop».</Aviso>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-700">
            El loop de arriba se atiende primero. Al guardar, las bandejas de los ejecutivos y «Tomar siguiente» siguen
            este orden de inmediato. Quien está en varios loops se trabaja en el que quede más arriba.
          </p>
          {productos.length > 1 && (
            <Selector aria-label="Producto" value={elegido} onChange={(e) => setProducto(e.target.value)} className="sm:max-w-xs">
              {productos.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
            </Selector>
          )}
          {error && <Aviso tipo="error">{error}</Aviso>}
          <ol className="space-y-2">
            {filas.map((f, i) => (
              <li key={f.campana_id} className={cx("flex items-center gap-3 rounded-xl bg-white p-3 shadow-sm ring-1 ring-inset ring-slate-200", !f.activa && "opacity-70")}>
                <NotaPrioridad prioridad={i + 1} />
                <div className="min-w-0 flex-1">
                  <EtiquetaLoop loop={{ id: f.campana_id, nombre: f.nombre, color: f.color }} />
                  <p className="tabular mt-1 text-xs text-slate-600">
                    <strong className="text-sm font-black text-slate-900">{q(f.valor)}</strong> en juego · {num(f.personas)} {f.personas === 1 ? "persona" : "personas"}
                    {!f.activa && " · pausado"}
                    {f.prioridad !== i + 1 && <span className="ml-1 font-bold text-sky-700">· antes {f.prioridad}</span>}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <Boton variante="secundario" tamano="sm" className="min-h-11 min-w-11" aria-label={`Subir ${f.nombre}`} disabled={i === 0} onClick={() => mover(i, i - 1)}>↑</Boton>
                  <Boton variante="secundario" tamano="sm" className="min-h-11 min-w-11" aria-label={`Bajar ${f.nombre}`} disabled={i === filas.length - 1} onClick={() => mover(i, i + 1)}>↓</Boton>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </Modal>
  );
}
