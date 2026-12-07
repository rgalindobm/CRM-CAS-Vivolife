"use client";

// Filtro de un loop: condiciones sobre los campos de la base del producto. Los campos salen de lo que
// trajo el último Excel; si una carga trae una columna nueva, aparece aquí sin tocar nada.
import { useState } from "react";
import { Aviso, Boton, Campo, Cargando, Entrada, Modal, Selector, useAvisar } from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { num, q } from "@/lib/formato";
import { CLAVES_COLOR, COLORES_LOOP } from "@/lib/loops";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { CampoBaseProducto, ColorLoop, CondicionFiltro, OperadorFiltro, OrdenLoop, Regla, TipoCampo } from "@/lib/tipos";

const OPERADORES: Record<TipoCampo, { op: OperadorFiltro; etiqueta: string; valor: "ninguno" | "texto" | "numero" | "fecha" | "lista" }[]> = {
  texto: [
    { op: "en", etiqueta: "es uno de", valor: "lista" },
    { op: "igual", etiqueta: "es igual a", valor: "texto" },
    { op: "distinto", etiqueta: "no es", valor: "texto" },
    { op: "contiene", etiqueta: "contiene", valor: "texto" },
    { op: "vacio", etiqueta: "está vacío", valor: "ninguno" },
    { op: "no_vacio", etiqueta: "tiene dato", valor: "ninguno" },
  ],
  numero: [
    { op: "mayor_igual", etiqueta: "es mayor o igual a", valor: "numero" },
    { op: "menor", etiqueta: "es menor que", valor: "numero" },
    { op: "mayor", etiqueta: "es mayor que", valor: "numero" },
    { op: "menor_igual", etiqueta: "es menor o igual a", valor: "numero" },
    { op: "igual", etiqueta: "es igual a", valor: "numero" },
    { op: "vacio", etiqueta: "está vacío", valor: "ninguno" },
  ],
  fecha: [
    { op: "proximos_dias", etiqueta: "es en los próximos (días)", valor: "numero" },
    { op: "ultimos_dias", etiqueta: "fue en los últimos (días)", valor: "numero" },
    { op: "hace_mas_de_dias", etiqueta: "fue hace más de (días)", valor: "numero" },
    { op: "antes_de", etiqueta: "es antes del", valor: "fecha" },
    { op: "despues_de", etiqueta: "es después del", valor: "fecha" },
    { op: "vacio", etiqueta: "está vacía", valor: "ninguno" },
    { op: "no_vacio", etiqueta: "tiene fecha", valor: "ninguno" },
  ],
  booleano: [
    { op: "verdadero", etiqueta: "es sí", valor: "ninguno" },
    { op: "falso", etiqueta: "es no", valor: "ninguno" },
  ],
};

interface Fila { uid: number; campo: string; op: OperadorFiltro; valor: string; lista: string[] }

export function FiltroLoop({ regla, onCerrar, onGuardado }: { regla: Regla; onCerrar: () => void; onGuardado: () => void }) {
  const avisar = useAvisar();
  const [filas, setFilas] = useState<Fila[]>(() => (regla.filtro ?? []).map((c, i) => ({
    uid: i, campo: c.campo, op: c.op, valor: Array.isArray(c.valor) ? "" : String(c.valor ?? ""), lista: Array.isArray(c.valor) ? c.valor : [],
  })));
  const [siguiente, setSiguiente] = useState((regla.filtro ?? []).length);
  const [campoMonto, setCampoMonto] = useState(regla.campo_monto ?? "");
  // Orden dentro del loop y color con que se ve en la bandeja.
  const [ordenModo, setOrdenModo] = useState<OrdenLoop>(regla.orden_modo ?? "monto");
  const [ordenCampo, setOrdenCampo] = useState(regla.orden_campo ?? "");
  const [ordenValores, setOrdenValores] = useState<string[]>(regla.orden_valores ?? []);
  const [color, setColor] = useState<ColorLoop | "">(regla.color ?? "");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<"contar" | "guardar" | null>(null);
  const [cuenta, setCuenta] = useState<{ personas: number; con_telefono: number; valor: number } | null>(null);

  const { datos: campos, error: errorCampos } = useDatos(async () => {
    const { data, error } = await supabase().from("crm_base_campos").select("*").eq("producto_id", regla.producto_id).order("etiqueta");
    if (error) throw error;
    return data as CampoBaseProducto[];
  }, [regla.producto_id]);

  const campo = (clave: string) => campos?.find((c) => c.clave === clave);
  const operadores = (clave: string) => OPERADORES[campo(clave)?.tipo ?? "texto"];
  const cambiar = (uid: number, cambio: Partial<Fila>) => {
    setFilas((p) => p.map((f) => (f.uid === uid ? { ...f, ...cambio } : f)));
    setCuenta(null);
  };

  function armar(): CondicionFiltro[] | null {
    if (filas.length === 0) {
      setError("Agregue al menos una condición.");
      return null;
    }
    const salida: CondicionFiltro[] = [];
    for (const f of filas) {
      const def = operadores(f.campo).find((o) => o.op === f.op);
      if (!f.campo || !def) {
        setError("Complete el campo y la condición de cada fila.");
        return null;
      }
      if (def.valor === "lista" && f.lista.length === 0) {
        setError(`Elija al menos un valor para «${campo(f.campo)?.etiqueta ?? f.campo}».`);
        return null;
      }
      if (def.valor !== "ninguno" && def.valor !== "lista" && !f.valor.trim()) {
        setError(`Falta el valor de «${campo(f.campo)?.etiqueta ?? f.campo}».`);
        return null;
      }
      salida.push({ campo: f.campo, op: f.op, ...(def.valor === "lista" ? { valor: f.lista } : def.valor === "ninguno" ? {} : { valor: f.valor.trim() }) });
    }
    if (ordenModo !== "monto" && !ordenCampo) {
      setError("Elija el campo por el que se ordena a las personas dentro del loop.");
      return null;
    }
    if (ordenModo === "valores" && ordenValores.length === 0) {
      setError("Indique el orden de los valores: el primero de la lista se atiende antes.");
      return null;
    }
    setError(null);
    return salida;
  }

  /** Al elegir el campo de «por tipo», la lista arranca con los valores que trae la base. */
  function elegirCampoOrden(clave: string, modo: OrdenLoop) {
    setOrdenCampo(clave);
    setOrdenValores(modo === "valores" ? (campos?.find((c) => c.clave === clave)?.valores ?? []) : []);
  }
  function subir(i: number) {
    setOrdenValores((p) => p.map((v, j) => (j === i - 1 ? p[i] : j === i ? p[i - 1] : v)));
  }

  async function contar() {
    const filtro = armar();
    if (!filtro) return;
    setOcupado("contar");
    const { data, error: e } = await supabase().rpc("crm_loop_contar", { p_producto: regla.producto_id, p_filtro: filtro, p_campo_monto: campoMonto || null });
    setOcupado(null);
    if (e) return setError(mensajeError(e));
    const r = data as { personas: number; con_telefono: number; valor: number };
    setCuenta({ personas: Number(r.personas) || 0, con_telefono: Number(r.con_telefono) || 0, valor: Number(r.valor) || 0 });
  }

  async function guardar(aplicar: boolean) {
    const filtro = armar();
    if (!filtro) return;
    setOcupado("guardar");
    const sb = supabase();
    const g = await sb.rpc("crm_guardar_filtro_loop", { p_regla: regla.id, p_filtro: filtro, p_campo_monto: campoMonto || null });
    if (g.error) {
      setOcupado(null);
      return setError(mensajeError(g.error));
    }
    const o = await sb.rpc("crm_guardar_orden_loop", {
      p_regla: regla.id, p_modo: ordenModo, p_campo: ordenModo === "monto" ? null : ordenCampo,
      p_valores: ordenModo === "valores" ? ordenValores : null, p_color: color || null,
    });
    if (o.error) {
      setOcupado(null);
      return setError(mensajeError(o.error));
    }
    if (aplicar) {
      const r = await sb.rpc("crm_loops_recalcular", { p_regla: regla.id, p_producto: null });
      setOcupado(null);
      if (r.error) return setError(mensajeError(r.error));
      const uno = (r.data as { personas?: number; salieron?: number; error?: string }[])[0];
      if (uno?.error) return setError(uno.error);
      avisar(`${regla.nombre}: ${num(uno?.personas ?? 0)} personas cumplen el filtro; ${num(uno?.salieron ?? 0)} salieron`, "exito");
    } else {
      setOcupado(null);
      avisar("Filtro guardado", "exito");
    }
    onGuardado();
  }

  return (
    <Modal
      abierto titulo={`Quién entra y en qué orden · ${regla.nombre}`} onCerrar={onCerrar} ancho="max-w-3xl"
      pie={
        <>
          <Boton variante="secundario" disabled={ocupado !== null} onClick={onCerrar}>Cancelar</Boton>
          <Boton variante="secundario" cargando={ocupado === "contar"} disabled={ocupado !== null} onClick={() => void contar()}>Contar personas</Boton>
          <Boton variante="secundario" disabled={ocupado !== null} onClick={() => void guardar(false)}>Guardar</Boton>
          <Boton cargando={ocupado === "guardar"} disabled={ocupado !== null} onClick={() => void guardar(true)}>Guardar y actualizar el loop</Boton>
        </>
      }
    >
      {errorCampos ? <Aviso tipo="error">{errorCampos}</Aviso> : !campos ? <Cargando /> : campos.length === 0 ? (
        <Aviso tipo="alerta">
          Este producto todavía no tiene base cargada. Suba el Excel en <strong>Base de clientes</strong> y aquí aparecerán
          sus columnas para armar el filtro.
        </Aviso>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-700">
            Entran al loop los clientes de la base que cumplan <strong>todas</strong> las condiciones y tengan teléfono.
            Cada vez que se carga la base, el loop se actualiza solo: quien deja de cumplir, sale de la cola.
          </p>
          {error && <Aviso tipo="error">{error}</Aviso>}
          {cuenta && (
            <Aviso tipo="exito">
              <strong>{num(cuenta.con_telefono)}</strong> personas entrarían al loop
              {cuenta.personas > cuenta.con_telefono && <> ({num(cuenta.personas - cuenta.con_telefono)} más cumplen pero no tienen nombre o teléfono)</>}
              {campoMonto && <>, con un valor de <strong>{q(cuenta.valor)}</strong></>}.
            </Aviso>
          )}

          <ul className="space-y-3">
            {filas.map((f) => {
              const def = operadores(f.campo).find((o) => o.op === f.op);
              const valores = campo(f.campo)?.valores ?? [];
              return (
                <li key={f.uid} className="grid gap-2 rounded-lg bg-slate-50 p-3 ring-1 ring-inset ring-slate-200 sm:grid-cols-[1fr_1fr_1fr_auto]">
                  <Selector aria-label="Campo" value={f.campo} onChange={(e) => {
                    const nuevo = campos.find((c) => c.clave === e.target.value);
                    cambiar(f.uid, { campo: e.target.value, op: OPERADORES[nuevo?.tipo ?? "texto"][0].op, valor: "", lista: [] });
                  }}>
                    <option value="">Campo…</option>
                    {campos.map((c) => <option key={c.clave} value={c.clave}>{c.etiqueta}</option>)}
                  </Selector>
                  <Selector aria-label="Condición" value={f.op} disabled={!f.campo} onChange={(e) => cambiar(f.uid, { op: e.target.value as OperadorFiltro, valor: "", lista: [] })}>
                    {operadores(f.campo).map((o) => <option key={o.op} value={o.op}>{o.etiqueta}</option>)}
                  </Selector>
                  {def?.valor === "lista" && valores.length > 0 ? (
                    <select
                      multiple aria-label="Valores" value={f.lista} size={Math.min(valores.length, 5)}
                      onChange={(e) => cambiar(f.uid, { lista: [...e.target.selectedOptions].map((o) => o.value) })}
                      className="w-full rounded-lg border-0 bg-white px-2 py-1 text-sm ring-1 ring-inset ring-slate-300 focus:ring-2 focus:ring-sky-500"
                    >
                      {valores.map((v) => <option key={v} value={v}>{v}</option>)}
                    </select>
                  ) : def?.valor === "lista" ? (
                    <Entrada
                      aria-label="Valores separados por coma" placeholder="Valores separados por coma" value={f.lista.join(", ")}
                      onChange={(e) => cambiar(f.uid, { lista: e.target.value.split(",").map((v) => v.trim()).filter(Boolean) })}
                    />
                  ) : def?.valor === "ninguno" || !def ? <span /> : (
                    <Entrada
                      aria-label="Valor" type={def.valor === "numero" ? "number" : def.valor === "fecha" ? "date" : "text"}
                      value={f.valor} onChange={(e) => cambiar(f.uid, { valor: e.target.value })}
                    />
                  )}
                  <Boton variante="fantasma" tamano="sm" className="text-red-700" onClick={() => { setFilas((p) => p.filter((x) => x.uid !== f.uid)); setCuenta(null); }}>
                    Quitar
                  </Boton>
                </li>
              );
            })}
          </ul>
          <Boton variante="secundario" tamano="sm" onClick={() => { setFilas((p) => [...p, { uid: siguiente, campo: "", op: "en", valor: "", lista: [] }]); setSiguiente(siguiente + 1); }}>
            Agregar condición
          </Boton>

          <Campo etiqueta="Campo con el valor de la persona" ayuda="Opcional. Es la «facturación en juego» que muestra el tablero de Loops.">
            <Selector value={campoMonto} onChange={(e) => { setCampoMonto(e.target.value); setCuenta(null); }} className="sm:max-w-sm">
              <option value="">Ninguno</option>
              {campos.filter((c) => c.tipo === "numero").map((c) => <option key={c.clave} value={c.clave}>{c.etiqueta}</option>)}
            </Selector>
          </Campo>

          <fieldset className="space-y-3 rounded-lg bg-slate-50 p-3 ring-1 ring-inset ring-slate-200">
            <legend className="px-1 text-sm font-bold text-slate-900">A quién se llama primero dentro del loop</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              <Selector aria-label="Forma de ordenar" value={ordenModo} onChange={(e) => { const m = e.target.value as OrdenLoop; setOrdenModo(m); elegirCampoOrden("", m); }}>
                <option value="monto">Mayor monto primero</option>
                <option value="valores">Por tipo, en el orden que yo indique</option>
                <option value="mayor">Mayor valor de un campo primero</option>
                <option value="menor">Menor valor de un campo primero</option>
              </Selector>
              {ordenModo !== "monto" && (
                <Selector aria-label="Campo para ordenar" value={ordenCampo} onChange={(e) => elegirCampoOrden(e.target.value, ordenModo)}>
                  <option value="">Campo…</option>
                  {campos.filter((c) => (ordenModo === "valores" ? c.tipo === "texto" || c.tipo === "booleano" : c.tipo === "numero"))
                    .map((c) => <option key={c.clave} value={c.clave}>{c.etiqueta}</option>)}
                </Selector>
              )}
            </div>
            {ordenModo === "monto" && (
              <p className="text-xs text-slate-600">Usa el campo con el valor de la persona elegido arriba. Sin ese campo, se atiende por orden de llegada.</p>
            )}
            {ordenModo === "valores" && ordenCampo && (
              ordenValores.length === 0 ? (
                <Entrada
                  aria-label="Valores en orden, separados por coma" placeholder="Ej. Crédito, Débito"
                  onBlur={(e) => setOrdenValores(e.target.value.split(",").map((v) => v.trim()).filter(Boolean))}
                />
              ) : (
                <ol className="space-y-1.5">
                  {ordenValores.map((v, i) => (
                    <li key={v} className="flex items-center gap-2 rounded-lg bg-white px-3 py-1.5 text-sm ring-1 ring-inset ring-slate-200">
                      <span className="tabular w-6 font-black text-blue-700">{i + 1}.</span>
                      <span className="min-w-0 flex-1 break-words">{v}</span>
                      {i > 0 && <Boton variante="fantasma" tamano="sm" onClick={() => subir(i)}>Subir</Boton>}
                      <Boton variante="fantasma" tamano="sm" className="text-red-700" onClick={() => setOrdenValores((p) => p.filter((x) => x !== v))}>Quitar</Boton>
                    </li>
                  ))}
                  <li className="text-xs text-slate-600">Dentro de cada tipo se llama primero al de mayor monto. Los tipos que no estén en la lista van al final.</li>
                </ol>
              )
            )}
            <div>
              <p className="mb-1.5 text-sm font-medium text-slate-800">Color en la bandeja</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" aria-pressed={color === ""} onClick={() => setColor("")}
                  className={`min-h-11 rounded-full px-4 text-xs font-bold ring-1 ring-inset lg:pointer-fine:min-h-9 ${color === "" ? "bg-blue-50 text-blue-700 ring-2 ring-blue-600" : "bg-white text-slate-700 ring-slate-300"}`}>
                  Automático
                </button>
                {CLAVES_COLOR.map((c) => (
                  <button key={c} type="button" aria-pressed={color === c} onClick={() => setColor(c)}
                    className={`inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-4 text-xs font-bold text-slate-800 ring-inset lg:pointer-fine:min-h-9 ${color === c ? "ring-2 ring-blue-600" : "ring-1 ring-slate-300"}`}>
                    <span className={`h-3.5 w-3.5 rounded-full ${COLORES_LOOP[c].punto}`} />{COLORES_LOOP[c].etiqueta}
                  </button>
                ))}
              </div>
            </div>
          </fieldset>
          {filas.some((f) => f.campo && (regla.filtro ?? []).length >= 0 && !campo(f.campo)) && (
            <Aviso tipo="alerta">Una de las condiciones usa un campo que ya no está en la base. Cámbiela o quítela.</Aviso>
          )}
        </div>
      )}
    </Modal>
  );
}
