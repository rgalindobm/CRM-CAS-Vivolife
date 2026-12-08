"use client";

// Crear un loop en dos pasos seguidos: primero el nombre, el equipo y cómo se trabaja; luego el filtro que
// decide quién entra y en qué orden (FiltroLoop). Para quien usa el CRM el loop es la unidad de trabajo:
// la campaña (equipo, guion, tope de intentos) se crea sola, una por loop, con el mismo nombre.
import { useState } from "react";
import type { FormEvent } from "react";
import { Aviso, AreaTexto, Boton, Campo, Cargando, Entrada, Modal, Selector } from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { FAMILIAS_LOOP } from "@/lib/formato";
import { mensajeError, productoActivo, supabase } from "@/lib/supabase/client";
import type { FamiliaLoop, Producto, Regla, Resultado, Usuario } from "@/lib/tipos";
import { FiltroLoop } from "./FiltroLoop";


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
  // null = todavía no se tocó: van marcados todos los ejecutivos.
  const [equipo, setEquipo] = useState<Set<string> | null>(null);
  const [intentos, setIntentos] = useState("6");
  const [dias, setDias] = useState("1");
  const [guion, setGuion] = useState("");
  // Si el loop falla después de crear su campaña, se reutiliza en el siguiente intento.
  const [campanaCreada, setCampanaCreada] = useState<string | null>(null);
  const [familia, setFamilia] = useState<FamiliaLoop>("reactivo");
  const [prioridad, setPrioridad] = useState("1");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [creado, setCreado] = useState<string | null>(null);

  const { datos, error: errorDatos } = useDatos(async () => {
    const sb = supabase();
    const [p, u, r] = await Promise.all([
      sb.from("crm_productos").select("id, clave, nombre, activo").eq("activo", true).order("nombre"),
      sb.from("crm_usuarios").select("*").eq("activo", true).order("nombre"),
      sb.from("crm_resultados").select("*").eq("activo", true).order("orden"),
    ]);
    if (p.error) throw p.error;
    if (u.error) throw u.error;
    if (r.error) throw r.error;
    return {
      productos: p.data as Producto[],
      // Quienes llaman: ejecutivos y supervisores (no los canales ni los administradores).
      personas: (u.data as Usuario[]).filter((x) => !x.es_sistema && x.rol !== "admin"),
      resultados: r.data as Resultado[],
    };
  }, []);

  if (creado) {
    return <EditarFiltroLoop reglaId={creado} onCerrar={() => { onCreado(); onCerrar(); }} onGuardado={() => { onCreado(); onCerrar(); }} />;
  }

  const productoElegido = producto || (datos?.productos.length === 1 ? datos.productos[0].id : "");
  const personas = datos?.personas ?? [];
  const marcados = equipo ?? new Set(personas.map((x) => x.id));
  function alternar(id: string) {
    const nuevo = new Set(marcados);
    if (nuevo.has(id)) nuevo.delete(id); else nuevo.add(id);
    setEquipo(nuevo);
  }

  async function crear(ev: FormEvent) {
    ev.preventDefault();
    if (guardando) return;
    const n = Number(prioridad);
    if (!nombre.trim()) return setError("Póngale un nombre al loop.");
    if (descripcion.trim().length < 10) return setError("Describa a quién se llama y para qué: es lo que verá el equipo.");
    if (!productoElegido) return setError("Elija el producto.");
    const tope = Number(intentos);
    const espera = Number(dias);
    if (marcados.size === 0) return setError("Marque al menos una persona que atienda el loop.");
    if (!Number.isInteger(tope) || tope < 1 || tope > 50) return setError("El máximo de intentos va de 1 a 50.");
    if (!Number.isInteger(espera) || espera < 0 || espera > 60) return setError("Los días entre intentos van de 0 a 60.");
    if (!Number.isInteger(n) || n < 1 || n > 999) return setError("La prioridad va de 1 a 999 (1 se atiende primero).");
    const clave = nombre.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
    if (!clave) return setError("El nombre debe tener letras o números.");
    setGuardando(true);
    const sb = supabase();
    let campana = campanaCreada;
    if (!campana) {
      const c = await sb.rpc("crm_guardar_campana", {
        p: {
          nombre: nombre.trim(), producto_id: productoElegido, tipo: "retencion", descripcion: descripcion.trim(),
          max_intentos: tope, dias_entre_intentos: espera, guion: guion.trim() ? guion : null, estado: "activa",
          campos_extra: [], usa_cupones: false, usa_refuerzo_whatsapp: false,
          equipo: [...marcados], resultados: (datos?.resultados ?? []).map((r) => r.id),
        },
      });
      if (c.error) {
        setGuardando(false);
        return setError(/duplicate key|nombre_key/i.test(c.error.message) ? "Ya existe un loop o una campaña con ese nombre. Use otro nombre." : mensajeError(c.error));
      }
      campana = c.data as string;
      setCampanaCreada(campana);
    }
    const { data, error: e } = await sb.rpc("crm_guardar_regla", {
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
            Un loop es un grupo de personas a contactar. Aquí le pone nombre y decide quién lo atiende y cómo; en el
            siguiente paso arma el filtro con las columnas de la base y ve cuántas personas entran.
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
                <Selector value={productoElegido} onChange={(e) => setProducto(e.target.value)}>
                  <option value="">Elija…</option>
                  {datos.productos.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                </Selector>
              </Campo>
            )}
            <Campo etiqueta="Tipo de loop" ayuda={FAMILIAS_LOOP[familia].ayuda}>
              <Selector value={familia} onChange={(e) => setFamilia(e.target.value as FamiliaLoop)}>
                {(Object.keys(FAMILIAS_LOOP) as FamiliaLoop[]).map((f) => <option key={f} value={f}>{FAMILIAS_LOOP[f].etiqueta}</option>)}
              </Selector>
            </Campo>
            <Campo etiqueta="Prioridad" obligatorio ayuda="1 se atiende primero, luego 2, luego 3.">
              <Entrada type="number" min={1} max={999} value={prioridad} onChange={(e) => setPrioridad(e.target.value)} />
            </Campo>
            <Campo etiqueta="Máximo de intentos" obligatorio ayuda="Llamadas sin contacto antes de dejar de insistir.">
              <Entrada type="number" min={1} max={50} value={intentos} onChange={(e) => setIntentos(e.target.value)} />
            </Campo>
            <Campo etiqueta="Días entre intentos" obligatorio ayuda="Cuánto espera el CRM para volver a llamar.">
              <Entrada type="number" min={0} max={60} value={dias} onChange={(e) => setDias(e.target.value)} />
            </Campo>
          </div>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-slate-800">Quién lo atiende <span className="text-red-600">*</span></legend>
            {personas.length === 0 ? (
              <Aviso tipo="alerta">No hay ejecutivos activos. Créelos en Usuarios.</Aviso>
            ) : (
              <div className="grid gap-1.5 sm:grid-cols-2">
                {personas.map((x) => (
                  <label key={x.id} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg bg-slate-50 px-3 text-sm ring-1 ring-inset ring-slate-200">
                    <input type="checkbox" className="h-5 w-5 rounded border-slate-300 text-blue-600" checked={marcados.has(x.id)} onChange={() => alternar(x.id)} />
                    <span className="min-w-0 truncate">{x.nombre}</span>
                    <span className="ml-auto text-xs text-slate-500">{x.rol === "supervisor" ? "Supervisor" : "Ejecutivo"}</span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <Campo etiqueta="Guion" ayuda="Opcional. Lo ve el ejecutivo en la ficha del cliente. Se puede escribir después.">
            <AreaTexto rows={3} value={guion} onChange={(e) => setGuion(e.target.value)} />
          </Campo>
        </form>
      )}
    </Modal>
  );
}
