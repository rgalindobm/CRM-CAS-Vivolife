"use client";

// Base de clientes por producto. El administrador sube un Excel; el CRM detecta las columnas que trae,
// actualiza a los clientes que ya conoce y recalcula los loops. Los campos no se definen antes:
// lo que traiga el archivo queda disponible como filtro.
import { useState } from "react";
import { SoloRol } from "@/components/SoloRol";
import {
  Aviso, Boton, Campo, Cargando, Casilla, Encabezado, Indicador, Insignia, Selector, Tabla, Tarjeta, Td, Th, Vacio, useAvisar,
} from "@/components/ui";
import { PAPELES, SENSIBLES, claveColumna, etiquetaCampo } from "@/lib/camposConocidos";
import type { PapelColumna } from "@/lib/camposConocidos";
import { useDatos } from "@/lib/datos";
import { detectarFilaEncabezados, leerLibro } from "@/lib/excel";
import type { Celda } from "@/lib/excel";
import { fechaHora, num } from "@/lib/formato";
import { mensajeError, productoActivo, supabase } from "@/lib/supabase/client";
import type { CampoBaseProducto, CargaBaseProducto, Producto } from "@/lib/tipos";

const LOTE = 2000;
const TIPOS: Record<CampoBaseProducto["tipo"], string> = { texto: "Texto", numero: "Número", fecha: "Fecha", booleano: "Sí o no" };
const NOMBRES_PAPEL: Record<PapelColumna, string> = {
  id_externo: "Identificador del cliente", nombre: "Nombre", telefono: "Teléfono", telefono2: "Teléfono 2", correo: "Correo",
};

interface Archivo {
  nombre: string;
  encabezados: string[];
  claves: string[];
  filas: Celda[][];
}

function valorCelda(v: Celda): string | number | null {
  if (v === null) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  return v;
}

export default function PaginaBase() {
  return (
    <SoloRol roles={["admin"]}>
      <Base />
    </SoloRol>
  );
}

function Base() {
  const avisar = useAvisar();
  const [producto, setProducto] = useState<string>(() => productoActivo() ?? "");
  const [archivo, setArchivo] = useState<Archivo | null>(null);
  const [papeles, setPapeles] = useState<Record<PapelColumna, string>>({ id_externo: "", nombre: "", telefono: "", telefono2: "", correo: "" });
  const [completa, setCompleta] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [avance, setAvance] = useState<string | null>(null);
  const [resultado, setResultado] = useState<Record<string, unknown> | null>(null);

  const productos = useDatos(async () => {
    const { data, error } = await supabase().from("crm_productos").select("id, clave, nombre, activo").eq("activo", true).order("nombre");
    if (error) throw error;
    return data as Producto[];
  }, []);

  const base = useDatos(async () => {
    if (!producto) return null;
    const sb = supabase();
    const [campos, cargas, vigentes] = await Promise.all([
      sb.from("crm_base_campos").select("*").eq("producto_id", producto).order("etiqueta"),
      sb.from("crm_base_cargas").select("*").eq("producto_id", producto).eq("estado", "completada").order("iniciado_en", { ascending: false }).limit(5),
      sb.from("crm_base").select("id", { count: "exact", head: true }).eq("producto_id", producto).eq("vigente", true),
    ]);
    if (campos.error) throw campos.error;
    if (cargas.error) throw cargas.error;
    if (vigentes.error) throw vigentes.error;
    return { campos: campos.data as CampoBaseProducto[], cargas: cargas.data as CargaBaseProducto[], vigentes: vigentes.count ?? 0 };
  }, [producto]);

  async function elegirArchivo(f: File | undefined) {
    setError(null);
    setResultado(null);
    setArchivo(null);
    if (!f) return;
    try {
      const hojas = await leerLibro(f);
      const hoja = hojas.find((h) => h.filas.length > 1);
      if (!hoja) return setError("El archivo no tiene filas con datos.");
      const fila = detectarFilaEncabezados(hoja.filas, Object.values(PAPELES).flat());
      const encabezados = (hoja.filas[fila] ?? []).map((c) => (c === null ? "" : String(c)));
      const claves = encabezados.map((e) => claveColumna(e));
      const filas = hoja.filas.slice(fila + 1).filter((r) => r.some((c) => c !== null));
      // Se propone qué columna cumple cada papel, por su nombre.
      const propuesta = { id_externo: "", nombre: "", telefono: "", telefono2: "", correo: "" } as Record<PapelColumna, string>;
      for (const papel of Object.keys(PAPELES) as PapelColumna[]) {
        propuesta[papel] = PAPELES[papel].find((c) => claves.includes(c)) ?? "";
      }
      setPapeles(propuesta);
      setArchivo({ nombre: f.name, encabezados, claves, filas });
    } catch {
      setError("No se pudo leer el archivo. Use un Excel (.xlsx) o un CSV.");
    }
  }

  const usadas = new Set(Object.values(papeles).filter(Boolean));
  const columnasDatos = archivo
    ? archivo.claves.map((clave, i) => ({ clave, i, encabezado: archivo.encabezados[i] })).filter((c) => c.clave && !usadas.has(c.clave))
    : [];
  const descartadas = columnasDatos.filter((c) => SENSIBLES.test(c.clave));
  const aCargar = columnasDatos.filter((c) => !SENSIBLES.test(c.clave));
  const conocidos = new Set((base.datos?.campos ?? []).map((c) => c.clave));
  const nuevas = aCargar.filter((c) => !conocidos.has(c.clave));
  const faltan = archivo && base.datos ? base.datos.campos.filter((c) => !archivo.claves.includes(c.clave)) : [];

  async function cargar() {
    if (!archivo || !producto || avance) return;
    if (!papeles.id_externo) return setError("Elija la columna que identifica a cada cliente. Sin ella no se puede actualizar la base.");
    if (!papeles.nombre || !papeles.telefono) return setError("Elija las columnas de nombre y teléfono: sin ellas no hay a quién llamar.");
    setError(null);
    const indice = (clave: string) => archivo.claves.indexOf(clave);
    const pos = Object.fromEntries((Object.keys(papeles) as PapelColumna[]).map((p) => [p, papeles[p] ? indice(papeles[p]) : -1])) as Record<PapelColumna, number>;
    const filas = archivo.filas.map((r) => {
      const datos: Record<string, string | number> = {};
      for (const c of aCargar) {
        const v = valorCelda(r[c.i] ?? null);
        if (v !== null && v !== "") datos[c.clave] = v;
      }
      const texto = (i: number) => (i >= 0 && r[i] !== null && r[i] !== undefined ? String(valorCelda(r[i])) : null);
      return {
        id_externo: texto(pos.id_externo), nombre: texto(pos.nombre), telefono: texto(pos.telefono),
        telefono2: texto(pos.telefono2), correo: texto(pos.correo), datos,
      };
    });

    const sb = supabase();
    setAvance("Preparando la carga…");
    const inicio = await sb.rpc("crm_base_carga_iniciar", { p_producto: producto, p_archivo: archivo.nombre, p_completa: completa });
    if (inicio.error) {
      setAvance(null);
      return setError(mensajeError(inicio.error));
    }
    for (let i = 0; i < filas.length; i += LOTE) {
      setAvance(`Subiendo ${num(Math.min(i + LOTE, filas.length))} de ${num(filas.length)} filas…`);
      const lote = await sb.rpc("crm_base_carga_lote", { p_carga: inicio.data, p_filas: filas.slice(i, i + LOTE) });
      if (lote.error) {
        setAvance(null);
        return setError(`${mensajeError(lote.error)} La carga quedó sin terminar: súbala de nuevo.`);
      }
    }
    setAvance("Detectando campos y actualizando loops…");
    const etiquetas = Object.fromEntries(aCargar.map((c) => [c.clave, etiquetaCampo(c.clave, c.encabezado)]));
    const fin = await sb.rpc("crm_base_carga_finalizar", { p_carga: inicio.data, p_etiquetas: etiquetas });
    setAvance(null);
    if (fin.error) return setError(mensajeError(fin.error));
    setResultado(fin.data as Record<string, unknown>);
    setArchivo(null);
    avisar("Base cargada", "exito");
    base.recargar();
  }

  if (productos.error) return <><Encabezado titulo="Base de clientes" /><Aviso tipo="error">{productos.error}</Aviso></>;
  if (!productos.datos) return <><Encabezado titulo="Base de clientes" /><Cargando /></>;
  const ultima = base.datos?.cargas[0];
  const loops = (resultado?.loops ?? []) as { nombre: string; personas?: number; salieron?: number; error?: string }[];

  return (
    <>
      <Encabezado
        titulo="Base de clientes"
        descripcion="Suba el Excel de un producto. El CRM detecta sus columnas, actualiza a los clientes y recalcula los loops."
      />

      <div className="space-y-5">
        <Tarjeta titulo="Cargar base">
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo etiqueta="Producto" obligatorio>
              <Selector value={producto} onChange={(e) => { setProducto(e.target.value); setArchivo(null); setResultado(null); }}>
                <option value="">Seleccione…</option>
                {productos.datos.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </Selector>
            </Campo>
            <Campo etiqueta="Archivo" ayuda="Excel (.xlsx) o CSV. La primera hoja con datos.">
              <input
                type="file" accept=".xlsx,.csv,.txt" disabled={!producto || avance !== null} key={resultado ? "listo" : "vacio"}
                onChange={(e) => void elegirArchivo(e.target.files?.[0])}
                className="block min-h-11 w-full text-sm text-slate-700 file:mr-3 file:min-h-11 file:rounded-full file:border-0 file:bg-blue-50 file:px-4 file:font-bold file:text-blue-700"
              />
            </Campo>
          </div>

          {error && <Aviso tipo="error" className="mt-4">{error}</Aviso>}

          {archivo && (
            <div className="mt-5 space-y-4">
              <p className="text-sm text-slate-700">
                <strong>{archivo.nombre}</strong>: {num(archivo.filas.length)} filas y {num(archivo.encabezados.filter(Boolean).length)} columnas.
                Revise qué columna es cada dato; todas las demás se cargan como campos para filtrar.
              </p>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {(Object.keys(NOMBRES_PAPEL) as PapelColumna[]).map((papel) => (
                  <Campo
                    key={papel} etiqueta={NOMBRES_PAPEL[papel]} obligatorio={papel === "id_externo" || papel === "nombre" || papel === "telefono"}
                    ayuda={papel === "id_externo" ? "No debe cambiar entre cargas (ID de Vivolife, de suscripción…)." : undefined}
                  >
                    <Selector value={papeles[papel]} onChange={(e) => setPapeles({ ...papeles, [papel]: e.target.value })}>
                      <option value="">{papel === "telefono2" || papel === "correo" ? "No viene" : "Seleccione…"}</option>
                      {archivo.claves.map((c, i) => c && !SENSIBLES.test(c) && <option key={`${c}-${i}`} value={c}>{archivo.encabezados[i]}</option>)}
                    </Selector>
                  </Campo>
                ))}
              </div>

              <div className="rounded-lg bg-slate-50 p-4 ring-1 ring-inset ring-slate-200">
                <p className="text-sm font-bold text-slate-900">{num(aCargar.length)} campos para filtrar</p>
                <p className="mt-1 flex flex-wrap gap-1.5">
                  {aCargar.map((c) => (
                    <Insignia key={c.clave} tono={conocidos.has(c.clave) || conocidos.size === 0 ? "gris" : "verde"}>
                      {etiquetaCampo(c.clave, c.encabezado)}{conocidos.size > 0 && !conocidos.has(c.clave) ? " · nuevo" : ""}
                    </Insignia>
                  ))}
                </p>
                {nuevas.length > 0 && conocidos.size > 0 && (
                  <p className="mt-2 text-sm text-emerald-800">{num(nuevas.length)} campos nuevos quedarán disponibles como filtro.</p>
                )}
                {faltan.length > 0 && (
                  <p className="mt-2 text-sm text-amber-900">
                    No vienen en este archivo: {faltan.map((c) => c.etiqueta).join(", ")}. Los clientes conservan el valor que
                    ya tenían en esos campos; los loops que los usan pueden quedar desactualizados.
                  </p>
                )}
                {descartadas.length > 0 && (
                  <p className="mt-2 text-sm text-slate-700">
                    No se cargan por ser datos sensibles: {descartadas.map((c) => c.encabezado).join(", ")}.
                  </p>
                )}
              </div>

              <Casilla
                etiqueta="Este archivo es la base completa del producto: quien no venga deja de contar para los loops"
                checked={completa} onChange={(e) => setCompleta(e.target.checked)}
              />
              <Boton tamano="lg" cargando={avance !== null} onClick={() => void cargar()}>
                {avance ?? `Cargar ${num(archivo.filas.length)} clientes`}
              </Boton>
            </div>
          )}

          {resultado && (
            <Aviso tipo="exito" className="mt-4">
              <p>
                <strong>Base cargada.</strong> {num(Number(resultado.nuevos))} clientes nuevos, {num(Number(resultado.actualizados))} actualizados
                {Number(resultado.ausentes) > 0 && <>, {num(Number(resultado.ausentes))} ya no vienen</>}
                {Number(resultado.invalidos) > 0 && <>, {num(Number(resultado.invalidos))} filas sin identificador descartadas</>}.
              </p>
              {loops.length > 0 ? (
                <ul className="mt-2 list-disc pl-5">
                  {loops.map((l) => (
                    <li key={l.nombre}>
                      {l.nombre}: {l.error ? <span className="font-bold text-red-700">{l.error}</span> : <>{num(l.personas ?? 0)} personas cumplen; {num(l.salieron ?? 0)} salieron</>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1">Todavía no hay loops por filtro en este producto. Créelos en Señales → Reglas.</p>
              )}
            </Aviso>
          )}
        </Tarjeta>

        {producto && (base.error ? <Aviso tipo="error">{base.error}</Aviso> : !base.datos ? <Cargando /> : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Indicador etiqueta="Clientes vigentes" valor={num(base.datos.vigentes)} />
              <Indicador etiqueta="Campos disponibles" valor={num(base.datos.campos.length)} />
              <Indicador etiqueta="Última carga" valor={ultima ? fechaHora(ultima.finalizado_en ?? ultima.iniciado_en) : "Nunca"} detalle={ultima?.archivo ?? undefined} />
              <Indicador etiqueta="En la última carga" valor={ultima ? `${num(ultima.nuevos)} nuevos` : "—"} detalle={ultima ? `${num(ultima.actualizados)} actualizados` : undefined} />
            </div>

            <Tarjeta titulo="Campos disponibles para filtrar">
              {base.datos.campos.length === 0 ? (
                <Vacio titulo="Todavía no hay campos">Suba la primera base de este producto y aquí aparecerán sus columnas.</Vacio>
              ) : (
                <Tabla>
                  <thead><tr><Th>Campo</Th><Th>Tipo</Th><Th>Clientes con dato</Th><Th>Valores</Th><Th>Última vez que vino</Th></tr></thead>
                  <tbody>
                    {base.datos.campos.map((c) => (
                      <tr key={c.clave}>
                        <Td>
                          <span className="font-medium text-slate-900">{c.etiqueta}</span>
                          <span className="block font-mono text-xs text-slate-600">{c.clave}</span>
                        </Td>
                        <Td>{TIPOS[c.tipo]}</Td>
                        <Td className="tabular">{num(c.con_valor)}</Td>
                        <Td className="max-w-xs break-words text-xs text-slate-700">
                          {c.valores.length > 0 ? c.valores.slice(0, 8).join(" · ") + (c.valores.length > 8 ? " …" : "") : "Muchos distintos"}
                        </Td>
                        <Td>
                          {ultima && c.ultima_carga_id !== ultima.id
                            ? <Insignia tono="ambar">No vino en la última carga</Insignia>
                            : <span className="tabular text-sm">{fechaHora(c.visto_en)}</span>}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Tabla>
              )}
            </Tarjeta>
          </>
        ))}
      </div>
    </>
  );
}
