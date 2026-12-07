"use client";

// Crear un loop en dos pasos seguidos: primero el nombre y quién lo atiende; luego el filtro que decide
// quién entra y en qué orden (FiltroLoop). Todo dentro del CRM, sin tocar la pantalla técnica de señales.
import { useState } from "react";
import type { FormEvent } from "react";
import { Aviso, AreaTexto, Boton, Campo, Cargando, Entrada, Modal, Selector } from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { FAMILIAS_LOOP } from "@/lib/formato";
import { mensajeError, productoActivo, supabase } from "@/lib/supabase/client";
import type { FamiliaLoop, Producto, Regla } from "@/lib/tipos";
import { FiltroLoop } from "./FiltroLoop";

interface CampanaOpcion { id: string; nombre: string; producto_id: string; estado: string }

/** Abre el editor de filtro y orden de un loop que ya existe. */
export function EditarFiltroLoop({ reglaId, onCerrar, onGuardado }: { reglaId: string; onCerrar: () => void; onGuardado: () => void }) {
  const { datos: regla, error } = useDatos(async () => {
    const { data, error } = await supabase().from("crm_reglas").select("*").eq("id", reglaId).single();
    if (error) throw error;
    return data as Regla;
  }, [reglaId]);
  if (error) return <Modal abierto titulo="Loop" onCerrar={onCerrar}><Aviso tipo="error">{error}</Aviso></Modal>;
  if (!regla) return <Modal abierto titulo="Loop" onCerrar={onCerrar}><Cargando /></Modal>;
  return <FiltroLoop regla={regla} onCerrar={onCerrar} onGuardado={onGuardado} />;
}

export function NuevoLoop({ onCerrar, onCreado }: { onCerrar: () => void; onCreado: () => void }) {
  const [nombre, setNombre] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [producto, setProducto] = useState(productoActivo() ?? "");
  const [campana, setCampana] = useState("");
  const [familia, setFamilia] = useState<FamiliaLoop>("reactivo");
  const [prioridad, setPrioridad] = useState("1");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [creado, setCreado] = useState<string | null>(null);

  const { datos, error: errorDatos } = useDatos(async () => {
    const sb = supabase();
    const [p, c] = await Promise.all([
      sb.from("crm_productos").select("id, clave, nombre, activo").eq("activo", true).order("nombre"),
      sb.from("crm_campanas").select("id, nombre, producto_id, estado").eq("archivada", false).order("nombre"),
    ]);
    if (p.error) throw p.error;
    if (c.error) throw c.error;
    return { productos: p.data as Producto[], campanas: c.data as CampanaOpcion[] };
  }, []);

  if (creado) {
    return <EditarFiltroLoop reglaId={creado} onCerrar={() => { onCreado(); onCerrar(); }} onGuardado={() => { onCreado(); onCerrar(); }} />;
  }

  const productoElegido = producto || (datos?.productos.length === 1 ? datos.productos[0].id : "");
  const campanas = (datos?.campanas ?? []).filter((c) => c.producto_id === productoElegido);

  async function crear(ev: FormEvent) {
    ev.preventDefault();
    if (guardando) return;
    const n = Number(prioridad);
    if (!nombre.trim()) return setError("Póngale un nombre al loop.");
    if (descripcion.trim().length < 10) return setError("Describa a quién se llama y para qué: es lo que verá el equipo.");
    if (!productoElegido) return setError("Elija el producto.");
    if (!campana) return setError("Elija la campaña cuyo equipo atenderá el loop.");
    if (!Number.isInteger(n) || n < 1 || n > 999) return setError("La prioridad va de 1 a 999 (1 se atiende primero).");
    const clave = nombre.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
    if (!clave) return setError("El nombre debe tener letras o números.");
    setGuardando(true);
    const { data, error: e } = await supabase().rpc("crm_guardar_regla", {
      p: {
        nombre: nombre.trim(), senal_tipo: `${`filtro_${clave}`.slice(0, 52)}_${Date.now().toString(36).slice(-6)}`, segmento: null, campana_id: campana, prioridad: n,
        accion: "abrir", asignacion: "cola", familia, descripcion: descripcion.trim(), activa: true,
      },
    });
    setGuardando(false);
    if (e) return setError(/duplicate key|unica/i.test(e.message) ? "Ya existe un loop con ese nombre en esa campaña." : mensajeError(e));
    setCreado(data as string);
  }

  return (
    <Modal
      abierto titulo="Nuevo loop" onCerrar={onCerrar} ancho="max-w-2xl"
      pie={
        <>
          <Boton variante="secundario" disabled={guardando} onClick={onCerrar}>Cancelar</Boton>
          <Boton type="submit" form="nuevo-loop" cargando={guardando}>Continuar: elegir quién entra</Boton>
        </>
      }
    >
      {errorDatos ? <Aviso tipo="error">{errorDatos}</Aviso> : !datos ? <Cargando /> : (
        <form id="nuevo-loop" onSubmit={crear} className="space-y-4">
          <p className="text-sm text-slate-700">
            Un loop es un grupo de personas a contactar. Aquí le pone nombre y decide quién lo atiende; en el siguiente
            paso arma el filtro con las columnas de la base y ve cuántas personas entran.
          </p>
          {error && <Aviso tipo="error">{error}</Aviso>}
          <Campo etiqueta="Nombre del loop" obligatorio>
            <Entrada value={nombre} maxLength={80} placeholder="Ej. Mora 60 días" onChange={(e) => setNombre(e.target.value)} />
          </Campo>
          <Campo etiqueta="Descripción" obligatorio ayuda="A quién se llama y para qué. La ve el equipo en el tablero.">
            <AreaTexto rows={2} value={descripcion} maxLength={400} onChange={(e) => setDescripcion(e.target.value)} />
          </Campo>
          <div className="grid gap-4 sm:grid-cols-2">
            {datos.productos.length > 1 && (
              <Campo etiqueta="Producto" obligatorio>
                <Selector value={productoElegido} onChange={(e) => { setProducto(e.target.value); setCampana(""); }}>
                  <option value="">Elija…</option>
                  {datos.productos.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                </Selector>
              </Campo>
            )}
            <Campo etiqueta="Campaña que lo atiende" obligatorio ayuda={productoElegido && campanas.length === 0 ? "Este producto no tiene campañas: cree una en Campañas." : "Su equipo recibe a las personas del loop."}>
              <Selector value={campana} disabled={!productoElegido} onChange={(e) => setCampana(e.target.value)}>
                <option value="">Elija…</option>
                {campanas.map((c) => <option key={c.id} value={c.id}>{c.nombre}{c.estado !== "activa" ? ` (${c.estado})` : ""}</option>)}
              </Selector>
            </Campo>
            <Campo etiqueta="Tipo de loop" ayuda={FAMILIAS_LOOP[familia].ayuda}>
              <Selector value={familia} onChange={(e) => setFamilia(e.target.value as FamiliaLoop)}>
                {(Object.keys(FAMILIAS_LOOP) as FamiliaLoop[]).map((f) => <option key={f} value={f}>{FAMILIAS_LOOP[f].etiqueta}</option>)}
              </Selector>
            </Campo>
            <Campo etiqueta="Prioridad" obligatorio ayuda="1 se atiende primero, luego 2, luego 3.">
              <Entrada type="number" min={1} max={999} value={prioridad} onChange={(e) => setPrioridad(e.target.value)} />
            </Campo>
          </div>
        </form>
      )}
    </Modal>
  );
}
