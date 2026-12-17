"use client";

// Ordenar y filtrar la lista de contactos por los datos extra de la base (aseguradora, última canasta, fecha del
// último cobro, grupo…). El catálogo sale de la base (`crm_campos_extra`): qué datos tiene el loop y de qué tipo es
// cada uno. Un dato nuevo que llegue en la próxima carga aparece aquí solo.
import { useState } from "react";
import type { ReactNode } from "react";
import { Boton, Entrada, Selector, Th, cx } from "@/components/ui";
import { useDatos, useRetraso } from "@/lib/datos";
import { fecha, num } from "@/lib/formato";
import { supabase } from "@/lib/supabase/client";
import type { Caso } from "@/lib/tipos";

export type TipoExtra = "texto" | "numero" | "fecha" | "booleano";
export interface CampoExtraLista {
  clave: string; etiqueta: string; tipo: TipoExtra; con_valor: number; distintos: number; valores: string[];
  minimo: string | null; maximo: string | null;
}
export type OrdenCasos = { campo: string; tipo: TipoExtra; dir: "asc" | "desc" } | { columna: string; dir: "asc" | "desc" };
export interface CondicionExtra { campo: string; op: string; valor?: string | string[] }
interface Fila { uid: number; campo: string; op: string; valor: string; lista: string[] }

type Entrada_ = "ninguno" | "texto" | "numero" | "fecha" | "lista";
const OPERADORES: Record<TipoExtra, { op: string; etiqueta: string; valor: Entrada_ }[]> = {
  texto: [
    { op: "en", etiqueta: "es", valor: "lista" },
    { op: "contiene", etiqueta: "contiene", valor: "texto" },
    { op: "no_vacio", etiqueta: "tiene dato", valor: "ninguno" },
    { op: "vacio", etiqueta: "está vacío", valor: "ninguno" },
  ],
  numero: [
    { op: "mayor_igual", etiqueta: "mayor o igual a", valor: "numero" },
    { op: "menor_igual", etiqueta: "menor o igual a", valor: "numero" },
    { op: "no_vacio", etiqueta: "tiene dato", valor: "ninguno" },
    { op: "vacio", etiqueta: "está vacío", valor: "ninguno" },
  ],
  fecha: [
    { op: "fecha_desde", etiqueta: "desde el", valor: "fecha" },
    { op: "fecha_hasta", etiqueta: "hasta el", valor: "fecha" },
    { op: "ultimos_dias", etiqueta: "en los últimos (días)", valor: "numero" },
    { op: "hace_mas_de_dias", etiqueta: "hace más de (días)", valor: "numero" },
    { op: "no_vacio", etiqueta: "tiene fecha", valor: "ninguno" },
    { op: "vacio", etiqueta: "sin fecha", valor: "ninguno" },
  ],
  booleano: [
    { op: "verdadero", etiqueta: "es sí", valor: "ninguno" },
    { op: "falso", etiqueta: "es no", valor: "ninguno" },
  ],
};
/** Primer sentido al ordenar: lo más útil para llamar primero (más reciente, mayor monto, A–Z). */
const PRIMERA: Record<TipoExtra, "asc" | "desc"> = { fecha: "desc", numero: "desc", texto: "asc", booleano: "desc" };
const SENTIDO: Record<TipoExtra, { asc: string; desc: string }> = {
  fecha: { desc: "más reciente primero", asc: "más antiguo primero" },
  numero: { desc: "mayor a menor", asc: "menor a mayor" },
  texto: { asc: "A a Z", desc: "Z a A" },
  booleano: { desc: "sí primero", asc: "no primero" },
};

/** Valor de un dato extra para mostrar en la tabla: las fechas AAAA-MM-DD se leen como DD/MM/AAAA. */
export function valorExtra(c: Caso, campo: CampoExtraLista): string {
  const v = c.datos_extra?.[campo.clave];
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Sí" : "No";
  const t = String(v);
  return campo.tipo === "fecha" && /^\d{4}-\d{2}-\d{2}/.test(t) ? fecha(t.slice(0, 10)) : t;
}

/**
 * Estado de orden, filtros y columnas de datos extra de un loop. `clave` cambia cuando cambia lo que se pide a la
 * base, para volver a la página 1 y recargar. Sin loop elegido no hay datos extra que ofrecer.
 */
export function useDatosExtra(campanaId: string) {
  const catalogo = useDatos(async () => {
    if (!campanaId) return [] as CampoExtraLista[];
    const { data, error } = await supabase().rpc("crm_campos_extra", { p_campana: campanaId });
    if (error) throw error;
    return ((data ?? []) as CampoExtraLista[]).map((c) => ({ ...c, etiqueta: c.etiqueta.charAt(0).toUpperCase() + c.etiqueta.slice(1), con_valor: Number(c.con_valor) || 0, distintos: Number(c.distintos) || 0, valores: c.valores ?? [] }));
  }, [campanaId]);
  const [de, setDe] = useState(campanaId);
  const [orden, setOrden] = useState<OrdenCasos | null>(null);
  const [filas, setFilas] = useState<Fila[]>([]);
  const [siguiente, setSiguiente] = useState(0);
  const [elegidas, setElegidas] = useState<string[] | null>(null);
  // Al cambiar de loop, el orden y los filtros del anterior ya no aplican.
  if (de !== campanaId) {
    setDe(campanaId); setOrden(null); setFilas([]); setElegidas(null);
  }
  const campos = catalogo.datos ?? [];
  const campo = (clave: string) => campos.find((c) => c.clave === clave);

  const completas: CondicionExtra[] = [];
  for (const f of filas) {
    const def = OPERADORES[campo(f.campo)?.tipo ?? "texto"].find((o) => o.op === f.op);
    if (!f.campo || !def) continue;
    if (def.valor === "lista") { if (f.lista.length) completas.push({ campo: f.campo, op: "en", valor: f.lista }); }
    else if (def.valor === "ninguno") completas.push({ campo: f.campo, op: f.op });
    else if (f.valor.trim()) completas.push({ campo: f.campo, op: f.op, valor: f.valor.trim() });
  }
  // Mientras se escribe un valor no se consulta en cada tecla.
  const filtrosTexto = useRetraso(JSON.stringify(completas), 350);
  const filtros = JSON.parse(filtrosTexto) as CondicionExtra[];
  // Columnas visibles: las que eligió la persona o, si no eligió, las cuatro con más datos; siempre la del orden y las filtradas.
  const base = elegidas ?? campos.slice(0, 4).map((c) => c.clave);
  const forzadas = [orden && "campo" in orden ? orden.campo : null, ...completas.map((c) => c.campo)].filter((x): x is string => !!x);
  const columnas = campos.filter((c) => base.includes(c.clave) || forzadas.includes(c.clave));

  return {
    campos, cargando: catalogo.cargando, error: catalogo.error, orden, setOrden, filas, setFilas, siguiente, setSiguiente,
    filtros, columnas, elegidas: base, setElegidas, campo,
    activos: completas.length + (orden ? 1 : 0),
    clave: `${JSON.stringify(orden)}|${filtrosTexto}`,
    limpiar: () => { setOrden(null); setFilas([]); },
  };
}
export type DatosExtra = ReturnType<typeof useDatosExtra>;

/** Encabezado de columna que ordena al hacer clic: primer clic, el sentido más útil; segundo, el contrario; tercero, quita el orden. */
export function ThOrden({ extra, campo, columna, tipo = "texto", children, className }: {
  extra: DatosExtra; campo?: CampoExtraLista; columna?: string; tipo?: TipoExtra; children: ReactNode; className?: string;
}) {
  const t = campo?.tipo ?? tipo;
  const o = extra.orden;
  const activo = o && (campo ? "campo" in o && o.campo === campo.clave : "columna" in o && o.columna === columna);
  const dir = activo ? o.dir : null;
  function alternar() {
    const nueva = !dir ? PRIMERA[t] : dir === PRIMERA[t] ? (PRIMERA[t] === "asc" ? "desc" : "asc") : null;
    extra.setOrden(!nueva ? null : campo ? { campo: campo.clave, tipo: campo.tipo, dir: nueva } : { columna: columna as string, dir: nueva });
  }
  return (
    <Th className={className}>
      <button
        type="button" onClick={alternar} aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none"}
        title={dir ? `Ordenado: ${SENTIDO[t][dir]}. Clic para cambiar.` : `Ordenar: ${SENTIDO[t][PRIMERA[t]]}`}
        className={cx("-mx-1.5 inline-flex min-h-8 items-center gap-1 rounded-md px-1.5 text-left font-black uppercase tracking-wider hover:bg-blue-100", activo ? "text-blue-800" : "text-blue-600")}
      >
        {children}
        <span aria-hidden className={cx("text-sm leading-none", activo ? "text-blue-800" : "text-slate-400")}>{dir === "asc" ? "↑" : dir === "desc" ? "↓" : "↕"}</span>
      </button>
    </Th>
  );
}

/** Panel sobre la lista: ordenar por, filtros combinados y qué columnas de datos se ven. */
export function PanelDatosExtra({ extra, alCambiar }: { extra: DatosExtra; alCambiar?: () => void }) {
  const [abierto, setAbierto] = useState(false);
  const { campos } = extra;
  if (campos.length === 0) return null;
  const cambiar = (uid: number, c: Partial<Fila>) => { extra.setFilas(extra.filas.map((f) => (f.uid === uid ? { ...f, ...c } : f))); alCambiar?.(); };
  const o = extra.orden;
  const valorOrden = !o ? "" : "campo" in o ? `c|${o.campo}|${o.dir}` : `k|${o.columna}|${o.dir}`;
  function elegirOrden(v: string) {
    alCambiar?.();
    if (!v) return extra.setOrden(null);
    const [k, nombre, dir] = v.split("|") as [string, string, "asc" | "desc"];
    if (k === "k") return extra.setOrden({ columna: nombre, dir });
    const c = extra.campo(nombre);
    if (c) extra.setOrden({ campo: c.clave, tipo: c.tipo, dir });
  }
  function agregar() {
    const c = campos[0];
    extra.setFilas([...extra.filas, { uid: extra.siguiente, campo: c.clave, op: OPERADORES[c.tipo][0].op, valor: "", lista: [] }]);
    extra.setSiguiente(extra.siguiente + 1);
    setAbierto(true);
  }
  function alternarColumna(clave: string) {
    extra.setElegidas(extra.elegidas.includes(clave) ? extra.elegidas.filter((x) => x !== clave) : [...extra.elegidas, clave]);
  }

  return (
    <section aria-label="Ordenar y filtrar por datos de la base" className="rounded-xl bg-white px-4 py-3 shadow-sm ring-1 ring-slate-200">
      <div className="flex flex-wrap items-end gap-3">
        <label className="w-full sm:w-80">
          <span className="mb-1 block text-sm font-medium text-slate-700">Ordenar por</span>
          <Selector value={valorOrden} className="min-h-11" onChange={(e) => elegirOrden(e.target.value)}>
            <option value="">Nombre (A a Z)</option>
            <option value="k|monto_pendiente|desc">Monto pendiente: mayor a menor</option>
            <option value="k|creado_en|desc">Ingreso al loop: más reciente primero</option>
            {campos.map((c) => (
              <optgroup key={c.clave} label={c.etiqueta}>
                <option value={`c|${c.clave}|${PRIMERA[c.tipo]}`}>{c.etiqueta}: {SENTIDO[c.tipo][PRIMERA[c.tipo]]}</option>
                <option value={`c|${c.clave}|${PRIMERA[c.tipo] === "asc" ? "desc" : "asc"}`}>{c.etiqueta}: {SENTIDO[c.tipo][PRIMERA[c.tipo] === "asc" ? "desc" : "asc"]}</option>
              </optgroup>
            ))}
          </Selector>
        </label>
        <Boton variante="secundario" className="min-h-11" onClick={agregar}>Agregar filtro por dato</Boton>
        <Boton variante="fantasma" className="min-h-11" aria-expanded={abierto} onClick={() => setAbierto(!abierto)}>
          {abierto ? "Ocultar columnas" : "Elegir columnas"}
        </Boton>
        {extra.activos > 0 && <Boton variante="fantasma" className="min-h-11" onClick={() => { extra.limpiar(); alCambiar?.(); }}>Quitar orden y filtros de datos</Boton>}
      </div>

      {extra.filas.length > 0 && (
        <ul className="mt-3 space-y-2">
          {extra.filas.map((f) => {
            const c = extra.campo(f.campo);
            const ops = OPERADORES[c?.tipo ?? "texto"];
            const def = ops.find((x) => x.op === f.op) ?? ops[0];
            const conLista = def.valor === "lista" && (c?.valores.length ?? 0) > 0;
            return (
              <li key={f.uid} className="grid gap-2 rounded-lg bg-slate-50 p-2.5 ring-1 ring-inset ring-slate-200 sm:grid-cols-[1.2fr_1fr_1.4fr_auto]">
                <Selector aria-label="Dato" value={f.campo} onChange={(e) => {
                  const n = extra.campo(e.target.value);
                  cambiar(f.uid, { campo: e.target.value, op: OPERADORES[n?.tipo ?? "texto"][0].op, valor: "", lista: [] });
                }}>
                  {campos.map((x) => <option key={x.clave} value={x.clave}>{x.etiqueta}</option>)}
                </Selector>
                <Selector aria-label="Condición" value={def.op} onChange={(e) => cambiar(f.uid, { op: e.target.value, valor: "", lista: [] })}>
                  {ops.map((x) => <option key={x.op} value={x.op}>{x.etiqueta}</option>)}
                </Selector>
                {conLista ? (
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Valores">
                    {c!.valores.map((v) => {
                      const marcado = f.lista.includes(v);
                      return (
                        <button key={v} type="button" aria-pressed={marcado}
                          onClick={() => cambiar(f.uid, { lista: marcado ? f.lista.filter((x) => x !== v) : [...f.lista, v] })}
                          className={cx("min-h-9 rounded-full px-3 text-xs font-bold ring-1 ring-inset", marcado ? "bg-blue-600 text-white ring-blue-600" : "bg-white text-slate-700 ring-slate-300 hover:bg-blue-50")}>
                          {v}
                        </button>
                      );
                    })}
                  </div>
                ) : def.valor === "lista" ? (
                  <Entrada aria-label="Valores separados por coma" placeholder="Valores separados por coma" value={f.lista.join(", ")}
                    onChange={(e) => cambiar(f.uid, { lista: e.target.value.split(",").map((v) => v.trim()).filter(Boolean) })} />
                ) : def.valor === "ninguno" ? <span /> : (
                  <Entrada aria-label="Valor" type={def.valor === "numero" ? "number" : def.valor === "fecha" ? "date" : "text"} value={f.valor}
                    placeholder={def.valor === "numero" && c?.tipo === "numero" && c.minimo ? `Entre ${num(Number(c.minimo))} y ${num(Number(c.maximo))}` : undefined}
                    onChange={(e) => cambiar(f.uid, { valor: e.target.value })} />
                )}
                <Boton variante="fantasma" tamano="sm" className="text-red-700" onClick={() => { extra.setFilas(extra.filas.filter((x) => x.uid !== f.uid)); alCambiar?.(); }}>Quitar</Boton>
              </li>
            );
          })}
          <li className="text-xs text-slate-600">Se muestran los contactos que cumplen todos los filtros a la vez.</li>
        </ul>
      )}

      {abierto && (
        <div className="mt-3">
          <p className="mb-1.5 text-sm font-medium text-slate-700">Datos que se ven como columnas</p>
          <div className="flex flex-wrap gap-1.5">
            {campos.map((c) => {
              const marcado = extra.columnas.some((x) => x.clave === c.clave);
              return (
                <button key={c.clave} type="button" aria-pressed={marcado} onClick={() => alternarColumna(c.clave)}
                  title={`${c.tipo === "numero" ? "Número" : c.tipo === "fecha" ? "Fecha" : c.tipo === "booleano" ? "Sí o no" : "Texto"} · ${num(c.con_valor)} contactos con dato`}
                  className={cx("min-h-9 rounded-full px-3 text-xs font-bold ring-1 ring-inset", marcado ? "bg-blue-600 text-white ring-blue-600" : "bg-white text-slate-700 ring-slate-300 hover:bg-blue-50")}>
                  {c.etiqueta}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
