"use client";

// Importa los canjes de cupones desde el Excel que envía Vivolife.
import { useState } from "react";
import { Aviso, Boton, Cargando, Indicador, Insignia, Modal, Tabla, Td, Th } from "@/components/ui";
import { leerLibro } from "@/lib/excel";
import { num } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";
import { leerCanjes } from "./canjes";
import type { LecturaCanjes } from "./canjes";

interface ResultadoCanjes {
  canjeados: number;
  ya_canjeados: number;
  sin_canjear: number;
  no_encontrados: string[];
}

const CRITERIOS: Record<LecturaCanjes["criterio"], string> = {
  estado: "Se toma como canjeado lo que la columna Estado marca \"Canjeado\".",
  usos: "El archivo no trae columna Estado: se toma como canjeado todo cupón con Usos mayor que 0.",
  todos: "El archivo no trae columnas Estado ni Usos: todos los códigos se toman como canjeados.",
};

export function ImportarCanjes({ campanaId, onCerrar, onImportado }: { campanaId: string; onCerrar: () => void; onImportado: () => void }) {
  const [archivo, setArchivo] = useState<string | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [lectura, setLectura] = useState<LecturaCanjes | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importando, setImportando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoCanjes | null>(null);

  async function elegir(f: File | undefined) {
    if (!f) return;
    setArchivo(f.name);
    setLectura(null);
    setError(null);
    setLeyendo(true);
    try {
      const l = leerCanjes(await leerLibro(f));
      if (l.filas.length === 0) throw new Error(`La hoja "${l.hoja}" no tiene códigos de cupón debajo de los encabezados.`);
      setLectura(l);
    } catch (e) {
      setError(mensajeError(e));
    } finally {
      setLeyendo(false);
    }
  }

  async function importar() {
    if (!lectura) return;
    setImportando(true);
    setError(null);
    try {
      const { data, error: e } = await supabase().rpc("crm_importar_canjes", { p_filas: lectura.filas, p_campana: campanaId });
      if (e) throw e;
      const r = data as ResultadoCanjes;
      setResultado({ ...r, no_encontrados: r.no_encontrados ?? [] });
      onImportado();
    } catch (e) {
      setError(mensajeError(e));
    } finally {
      setImportando(false);
    }
  }

  const pie = resultado ? (
    <Boton onClick={onCerrar}>Listo</Boton>
  ) : (
    <>
      <Boton variante="secundario" onClick={onCerrar} disabled={importando}>Cancelar</Boton>
      <Boton onClick={importar} cargando={importando} disabled={!lectura || lectura.canjeados === 0}>
        {lectura ? `Importar ${num(lectura.canjeados)} ${lectura.canjeados === 1 ? "canje" : "canjes"}` : "Importar canjes"}
      </Boton>
    </>
  );

  return (
    <Modal abierto titulo="Importar canjes desde Excel de Vivolife" onCerrar={importando ? () => {} : onCerrar} pie={pie} ancho="max-w-3xl">
      {resultado ? (
        <div className="space-y-4">
          <Aviso tipo="exito">Importación terminada. El detalle quedó registrado en el historial.</Aviso>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Indicador etiqueta="Canjeados ahora" valor={num(resultado.canjeados)} tono="verde" detalle="Se actualizaron con este archivo" />
            <Indicador etiqueta="Ya estaban canjeados" valor={num(resultado.ya_canjeados)} detalle="No se modificaron" />
            <Indicador etiqueta="Sin canjear" valor={num(resultado.sin_canjear)} detalle="Aparecen en el archivo sin uso" />
            <Indicador
              etiqueta="No encontrados" valor={num(resultado.no_encontrados.length)}
              tono={resultado.no_encontrados.length > 0 ? "ambar" : undefined}
            />
          </div>
          {resultado.no_encontrados.length > 0 && (
            <div>
              <p className="text-sm font-medium text-slate-800">
                Códigos no encontrados ({num(resultado.no_encontrados.length)})
              </p>
              <p className="text-xs text-slate-500">
                Son cupones que no pertenecen a esta campaña (por ejemplo, de otro programa de Vivolife). No se hizo nada con ellos.
              </p>
              <ul className="mt-2 max-h-48 overflow-y-auto rounded-lg bg-slate-50 p-3 font-mono text-xs text-slate-700 ring-1 ring-inset ring-slate-200">
                {resultado.no_encontrados.map((c) => <li key={c} className="break-all">{c}</li>)}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Suba el archivo de cupones que envía Vivolife (.xlsx). Se lee la hoja <strong>Detalle</strong> y se usan las columnas
            Código, Estado, Fecha pedido, Sede y Pedido. Los cupones marcados como canjeados quedarán canjeados aquí.
          </p>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Archivo de Vivolife</span>
            <input
              type="file" accept=".xlsx,.csv" disabled={leyendo || importando}
              onChange={(e) => elegir(e.target.files?.[0])}
              className="block w-full rounded-lg text-sm text-slate-700 ring-1 ring-inset ring-slate-300 file:mr-3 file:cursor-pointer file:rounded-l-lg file:border-0 file:bg-blue-600 file:px-4 file:py-2.5 file:text-sm file:font-semibold file:text-white hover:file:bg-blue-700"
            />
          </label>

          {leyendo && <Cargando texto="Leyendo el archivo…" />}
          {error && <Aviso tipo="error">{error}</Aviso>}

          {lectura && (
            <>
              <div className="grid grid-cols-3 gap-3">
                <Indicador etiqueta="Códigos en el archivo" valor={num(lectura.filas.length)} />
                <Indicador etiqueta="Canjeados" valor={num(lectura.canjeados)} tono="verde" detalle="Se marcarán como canjeados" />
                <Indicador etiqueta="Sin canjear" valor={num(lectura.sinCanjear)} detalle="No se modifican" />
              </div>
              <div className="rounded-lg bg-slate-50 px-4 py-3 text-xs text-slate-600 ring-1 ring-inset ring-slate-200">
                <p>
                  <strong className="text-slate-800">{archivo}</strong> · hoja &quot;{lectura.hoja}&quot; · columnas usadas:{" "}
                  {[lectura.columnas.codigo, lectura.columnas.estado, lectura.columnas.usos, lectura.columnas.fecha, lectura.columnas.sede, lectura.columnas.referencia]
                    .filter(Boolean).join(", ")}
                </p>
                <p className="mt-1">{CRITERIOS[lectura.criterio]}</p>
                {lectura.repetidos > 0 && (
                  <p className="mt-1">{num(lectura.repetidos)} filas con código repetido se unieron en una sola.</p>
                )}
              </div>
              {lectura.canjeados === 0 && (
                <Aviso tipo="alerta">El archivo no trae ningún cupón canjeado, así que no hay nada que importar.</Aviso>
              )}
              <div>
                <p className="mb-1 text-xs font-medium text-slate-600">Vista previa (primeras filas)</p>
                <Tabla className="shadow-none">
                  <thead>
                    <tr>
                      <Th>Código</Th>
                      <Th>Estado</Th>
                      <Th>Fecha</Th>
                      <Th>Sede</Th>
                      <Th>Pedido</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {lectura.filas.slice(0, 8).map((f) => (
                      <tr key={f.codigo}>
                        <Td className="break-all font-mono text-xs">{f.codigo}</Td>
                        <Td>
                          <Insignia tono={f.estado === "canjeado" ? "verde" : "gris"}>
                            {f.estado === "canjeado" ? "Canjeado" : "Sin canjear"}
                          </Insignia>
                        </Td>
                        <Td className="whitespace-nowrap">{f.fecha ?? "—"}</Td>
                        <Td>{f.sede ?? "—"}</Td>
                        <Td>{f.referencia ?? "—"}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Tabla>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
