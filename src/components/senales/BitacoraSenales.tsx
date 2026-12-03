"use client";

// Bitácora de señales recibidas: qué llegó, de qué producto y qué pasó con cada una.
import Link from "next/link";
import { useState } from "react";
import {
  Aviso, Boton, Cargando, Indicador, Insignia, Paginacion, Selector, Tabla, Tarjeta, Td, Th, Vacio, useAvisar,
} from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { ESTADOS_SENAL, fechaHora, num, telefono } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { EstadoSenal, Producto, ResumenSenal, Senal } from "@/lib/tipos";

const POR_PAGINA = 50;
const DIAS = 30;
const CON_CASO: EstadoSenal[] = ["caso_creado", "caso_actualizado", "caso_reabierto", "caso_cerrado"];

/** «cancelacion_reciente» → «cancelacion reciente». */
export const nombreSenal = (tipo: string) => tipo.replace(/_/g, " ");

export function BitacoraSenales() {
  const { esAdmin } = usePerfil();
  const avisar = useAvisar();
  const [producto, setProducto] = useState("");
  const [estado, setEstado] = useState<EstadoSenal | "">("");
  const [tipo, setTipo] = useState("");
  const [pagina, setPagina] = useState(1);
  const [reprocesando, setReprocesando] = useState(false);

  const base = useDatos(async () => {
    const sb = supabase();
    const [productos, resumen] = await Promise.all([
      sb.from("crm_productos").select("id, clave, nombre, activo").order("nombre"),
      sb.rpc("crm_senales_resumen", { p_dias: DIAS }),
    ]);
    if (productos.error) throw productos.error;
    if (resumen.error) throw resumen.error;
    return {
      productos: productos.data as Producto[],
      resumen: ((resumen.data ?? []) as ResumenSenal[]).map((r) => ({ ...r, total: Number(r.total) || 0 })),
    };
  }, []);

  const lista = useDatos(async () => {
    let consulta = supabase()
      .from("crm_senales")
      .select(
        "id, fuente_id, producto_id, tipo, nombre, telefono, segmento, datos, ocurrida_en, recibida_en, estado, detalle, regla_id, campana_id, caso_id",
        { count: "exact" },
      )
      .order("recibida_en", { ascending: false })
      .range((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA - 1);
    if (producto) consulta = consulta.eq("producto_id", producto);
    if (estado) consulta = consulta.eq("estado", estado);
    if (tipo) consulta = consulta.eq("tipo", tipo);
    const { data, error, count } = await consulta;
    if (error) throw error;
    return { filas: data as Senal[], total: count ?? 0 };
  }, [producto, estado, tipo, pagina]);

  if (base.error) return <Aviso tipo="error">{base.error}</Aviso>;
  if (!base.datos) return <Cargando />;

  const { productos, resumen } = base.datos;
  const delProducto = resumen.filter((r) => !producto || r.producto_id === producto);
  const suma = (estados: EstadoSenal[]) => delProducto.filter((r) => estados.includes(r.estado)).reduce((t, r) => t + r.total, 0);
  const recibidas = delProducto.reduce((t, r) => t + r.total, 0);
  const sinRegla = suma(["sin_regla"]);
  const tipos = [...new Set(delProducto.map((r) => r.tipo))].sort();
  const nombreProducto = (id: string) => productos.find((p) => p.id === id)?.nombre ?? "—";

  function filtrar(cambio: () => void) {
    cambio();
    setPagina(1);
  }

  async function reprocesar() {
    setReprocesando(true);
    const { data, error } = await supabase().rpc("crm_reprocesar_senales", {
      p_producto: producto || null, p_tipo: tipo || null,
    });
    setReprocesando(false);
    if (error) return avisar(mensajeError(error), "error");
    const r = data as { revisadas: number; resumen: Partial<Record<EstadoSenal, number>> };
    const creados = (r.resumen.caso_creado ?? 0) + (r.resumen.caso_reabierto ?? 0);
    avisar(
      r.revisadas === 0
        ? "No había señales sin regla"
        : `Se revisaron ${num(r.revisadas)} señales: ${num(creados)} casos nuevos, ${num(r.resumen.sin_regla ?? 0)} siguen sin regla`,
      creados > 0 ? "exito" : "info",
    );
    base.recargar();
    lista.recargar();
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Indicador etiqueta={`Recibidas (${DIAS} días)`} valor={num(recibidas)} />
        <Indicador etiqueta="Casos creados o reabiertos" valor={num(suma(["caso_creado", "caso_reabierto"]))} tono="verde" />
        <Indicador etiqueta="Cerrados por señal (ya pagó)" valor={num(suma(["caso_cerrado"]))} tono="verde" />
        <Indicador
          etiqueta="Sin regla" valor={num(sinRegla)} tono={sinRegla > 0 ? "ambar" : undefined}
          detalle={sinRegla > 0 ? "Nadie las está atendiendo" : undefined}
        />
      </div>

      {sinRegla > 0 && (
        <Aviso tipo="alerta" className="flex flex-wrap items-center justify-between gap-3">
          <span>
            Hay <strong>{num(sinRegla)}</strong> señales sin regla: llegaron pero no cayeron en ninguna campaña.
            {esAdmin ? " Cree la regla en la pestaña «Reglas» y luego reprocéselas." : " Pida al administrador que cree la regla."}
          </span>
          {esAdmin && (
            <Boton variante="secundario" tamano="sm" cargando={reprocesando} onClick={reprocesar}>
              Reprocesar las que no tienen regla
            </Boton>
          )}
        </Aviso>
      )}

      <Tarjeta titulo="Señales recibidas">
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <Selector aria-label="Producto" value={producto} onChange={(e) => filtrar(() => { setProducto(e.target.value); setTipo(""); })}>
            <option value="">Todos los productos</option>
            {productos.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
          </Selector>
          <Selector aria-label="Tipo de señal" value={tipo} onChange={(e) => filtrar(() => setTipo(e.target.value))}>
            <option value="">Todas las señales</option>
            {tipos.map((t) => <option key={t} value={t}>{nombreSenal(t)}</option>)}
          </Selector>
          <Selector aria-label="Qué pasó" value={estado} onChange={(e) => filtrar(() => setEstado(e.target.value as EstadoSenal | ""))}>
            <option value="">Cualquier resultado</option>
            {(Object.keys(ESTADOS_SENAL) as EstadoSenal[]).filter((s) => s !== "nueva").map((s) => (
              <option key={s} value={s}>{ESTADOS_SENAL[s].etiqueta}</option>
            ))}
          </Selector>
        </div>

        {lista.error ? (
          <Aviso tipo="error">{lista.error}</Aviso>
        ) : !lista.datos ? (
          <Cargando />
        ) : lista.datos.filas.length === 0 ? (
          <Vacio titulo={recibidas === 0 && !estado ? "Todavía no ha llegado ninguna señal" : "No hay señales con esos filtros"}>
            {recibidas === 0 && !estado
              ? "Cuando una fuente envíe señales aparecerán aquí, con lo que pasó con cada una."
              : "Cambie los filtros para ver otras."}
          </Vacio>
        ) : (
          <>
            <Tabla>
              <thead>
                <tr>
                  <Th>Recibida</Th><Th className="hidden sm:table-cell">Producto</Th><Th>Señal</Th><Th>Persona</Th><Th>Qué pasó</Th><Th />
                </tr>
              </thead>
              <tbody>
                {lista.datos.filas.map((s) => {
                  const e = ESTADOS_SENAL[s.estado];
                  return (
                    <tr key={s.id}>
                      <Td className="tabular whitespace-nowrap">{fechaHora(s.recibida_en)}</Td>
                      <Td className="hidden sm:table-cell">{nombreProducto(s.producto_id)}</Td>
                      <Td>
                        <span className="font-medium text-slate-900">{nombreSenal(s.tipo)}</span>
                        {s.segmento && <span className="block text-xs text-slate-600">{s.segmento}</span>}
                      </Td>
                      <Td>
                        <span className="font-medium text-slate-900">{s.nombre ?? "—"}</span>
                        {s.telefono && <span className="tabular block text-xs text-slate-600">{telefono(s.telefono)}</span>}
                      </Td>
                      <Td>
                        <Insignia tono={e.tono}>{e.etiqueta}</Insignia>
                        <span className="mt-0.5 block max-w-xs text-xs text-slate-600">{s.detalle ?? e.ayuda}</span>
                      </Td>
                      <Td className="text-right">
                        {s.caso_id && CON_CASO.includes(s.estado) && (
                          <Link href={`/contactos/${s.caso_id}`} className="text-sm font-semibold text-blue-700 hover:underline">
                            Ver caso
                          </Link>
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Tabla>
            <Paginacion pagina={pagina} porPagina={POR_PAGINA} total={lista.datos.total} onCambio={setPagina} />
          </>
        )}
      </Tarjeta>
    </div>
  );
}
