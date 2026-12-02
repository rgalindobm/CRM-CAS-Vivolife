"use client";

// Importa desde Excel la lista de contactos a los que Vivolife envió un WhatsApp de refuerzo.
import { useState } from "react";
import { Aviso, Boton, Campo, Cargando, Entrada, Indicador, Modal } from "@/components/ui";
import { mensajeArchivoIlegible } from "@/lib/carga";
import { leerLibro } from "@/lib/excel";
import type { Hoja } from "@/lib/excel";
import { fecha, hoyGT, num } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";
import { leerRefuerzos } from "./lectura";
import type { LecturaRefuerzos } from "./lectura";

interface ResultadoRefuerzos {
  filas: number;
  registrados: number;
  sin_coincidencia: number;
  /** ID de suscripción o teléfono de cada fila sin coincidencia (máximo 200). */
  sin_coincidencia_ids: string[];
}

export function ImportarRefuerzos({ campanaId, onCerrar, onImportado }: {
  campanaId: string; onCerrar: () => void; onImportado: () => void;
}) {
  const [hoy] = useState(() => hoyGT());
  const [archivo, setArchivo] = useState<string | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [lectura, setLectura] = useState<LecturaRefuerzos | null>(null);
  const [fechaDefecto, setFechaDefecto] = useState(hoy);
  const [error, setError] = useState<string | null>(null);
  const [importando, setImportando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoRefuerzos | null>(null);

  async function elegir(f: File | undefined) {
    if (!f) return;
    setArchivo(f.name);
    setLectura(null);
    setError(null);
    setLeyendo(true);
    try {
      let libro: Hoja[];
      try {
        libro = await leerLibro(f);
      } catch (e) {
        throw new Error(mensajeArchivoIlegible(e));
      }
      const l = leerRefuerzos(libro);
      if (l.filas.length === 0) throw new Error("El archivo no tiene filas con ID de suscripción o teléfono.");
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
      const filas = lectura.filas.map((f) => ({ ...f, fecha: f.fecha ?? (fechaDefecto || hoy) }));
      const { data, error: e } = await supabase().rpc("crm_importar_refuerzos", { p_campana: campanaId, p_filas: filas });
      if (e) throw e;
      const r = (data ?? {}) as Partial<ResultadoRefuerzos>;
      setResultado({
        filas: Number(r.filas) || 0,
        registrados: Number(r.registrados) || 0,
        sin_coincidencia: Number(r.sin_coincidencia) || 0,
        sin_coincidencia_ids: Array.isArray(r.sin_coincidencia_ids) ? r.sin_coincidencia_ids : [],
      });
      onImportado();
    } catch (e) {
      setError(mensajeError(e));
    } finally {
      setImportando(false);
    }
  }

  const repetidos = resultado ? Math.max(0, resultado.filas - resultado.registrados - resultado.sin_coincidencia) : 0;

  const pie = resultado ? (
    <Boton onClick={onCerrar}>Listo</Boton>
  ) : (
    <>
      <Boton variante="secundario" onClick={onCerrar} disabled={importando}>Cancelar</Boton>
      <Boton onClick={importar} cargando={importando} disabled={!lectura}>
        {lectura ? `Registrar ${num(lectura.filas.length)} ${lectura.filas.length === 1 ? "refuerzo" : "refuerzos"}` : "Registrar refuerzos"}
      </Boton>
    </>
  );

  return (
    <Modal abierto titulo="Importar refuerzos de WhatsApp desde Excel" onCerrar={importando ? () => {} : onCerrar} pie={pie} ancho="max-w-2xl">
      {resultado ? (
        <div className="space-y-4">
          <Aviso tipo="exito">Importación terminada. Quedó registrada en el historial.</Aviso>
          <div className="grid grid-cols-3 gap-3">
            <Indicador etiqueta="Registrados" valor={num(resultado.registrados)} tono="verde" detalle={`De ${num(resultado.filas)} filas`} />
            <Indicador
              etiqueta="Sin coincidencia" valor={num(resultado.sin_coincidencia)} tono={resultado.sin_coincidencia > 0 ? "ambar" : undefined}
              detalle="No están en esta campaña"
            />
            <Indicador etiqueta="Ya registrados" valor={num(repetidos)} detalle="Mismo contacto y fecha" />
          </div>
          {resultado.sin_coincidencia > 0 && (
            <div>
              <p className="text-sm text-slate-700">
                Las filas sin coincidencia tienen un ID de suscripción o teléfono que no corresponde a ningún contacto de esta campaña.
                Revise que el archivo sea de esta campaña y que los ID estén escritos igual que en la base.
              </p>
              {resultado.sin_coincidencia_ids.length > 0 && (
                <>
                  <p className="mt-3 text-sm font-medium text-slate-800">
                    Sin coincidencia
                    {resultado.sin_coincidencia_ids.length < resultado.sin_coincidencia
                      ? ` (primeros ${num(resultado.sin_coincidencia_ids.length)} de ${num(resultado.sin_coincidencia)})`
                      : ` (${num(resultado.sin_coincidencia)})`}
                  </p>
                  <ul className="mt-2 flex max-h-48 flex-wrap gap-x-4 gap-y-1 overflow-y-auto rounded-lg bg-slate-50 p-3 font-mono text-xs text-slate-800 ring-1 ring-inset ring-slate-200">
                    {resultado.sin_coincidencia_ids.map((id, i) => <li key={`${id}-${i}`} className="whitespace-nowrap">{id}</li>)}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            El archivo (.xlsx o .csv) debe traer una columna <strong>ID de suscripción</strong> y/o <strong>Teléfono</strong>, y
            opcionalmente <strong>Fecha</strong> del envío. Si una fila trae ID, se busca por ID; si no, por teléfono.
          </p>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Archivo</span>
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
                <Indicador etiqueta="Filas a registrar" valor={num(lectura.filas.length)} />
                <Indicador etiqueta="Con ID de suscripción" valor={num(lectura.conId)} />
                <Indicador etiqueta="Solo con teléfono" valor={num(lectura.soloTelefono)} />
              </div>
              <div className="rounded-lg bg-slate-50 px-4 py-3 text-xs text-slate-600 ring-1 ring-inset ring-slate-200">
                <p>
                  <strong className="text-slate-800">{archivo}</strong> · hoja &quot;{lectura.hoja}&quot; · columnas usadas:{" "}
                  {[lectura.columnas.id, lectura.columnas.telefono, lectura.columnas.fecha].filter(Boolean).join(", ")}
                </p>
                {lectura.omitidas > 0 && (
                  <p className="mt-1">{num(lectura.omitidas)} filas no tienen ID ni teléfono válido y no se enviarán.</p>
                )}
              </div>
              {lectura.sinFecha > 0 && (
                <Campo
                  etiqueta="Fecha de envío para las filas sin fecha" className="sm:w-72"
                  ayuda={`${num(lectura.sinFecha)} ${lectura.sinFecha === 1 ? "fila no trae" : "filas no traen"} fecha: se usará el ${fecha(fechaDefecto || hoy)}.`}
                >
                  <Entrada type="date" value={fechaDefecto} max={hoy} onChange={(e) => setFechaDefecto(e.target.value)} />
                </Campo>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
