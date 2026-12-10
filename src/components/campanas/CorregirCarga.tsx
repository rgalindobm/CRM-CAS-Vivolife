"use client";

// Corregir una carga subida al loop equivocado: moverla a otro loop o eliminarla.
// Solo toca los casos que esa carga CREÓ; los que solo actualizó siguen como estaban. Todo queda en el historial.
import { useEffect, useState } from "react";
import { Aviso, Boton, Campo, Cargando, Casilla, Entrada, Modal, Selector, useAvisar } from "@/components/ui";
import { num } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Carga } from "@/lib/tipos";

type Resumen = {
  carga_id: string; archivo: string | null; campana_id: string; campana: string;
  base_completa: boolean; resueltos: number; actualizados: number;
  casos: number; con_llamadas: number; movibles: number; contactos_solo_aqui: number;
};
export type LoopDestino = { id: string; nombre: string };

function useResumen(cargaId: string) {
  const [resumen, setResumen] = useState<Resumen | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    void supabase().rpc("crm_resumen_carga", { p_carga: cargaId }).then(({ data, error: e }) => {
      if (!vivo) return;
      if (e) setError(mensajeError(e));
      else setResumen(data as Resumen);
    });
    return () => { vivo = false; };
  }, [cargaId]);
  return { resumen, error };
}

function Nombre({ carga }: { carga: Carga }) {
  return <strong className="break-words">{carga.archivo ?? "Archivo sin nombre"}</strong>;
}

/** Aviso común: lo que la corrección no deshace. */
function NotasExtra({ resumen }: { resumen: Resumen }) {
  return (
    <>
      {resumen.actualizados > 0 && (
        <p className="text-xs text-slate-600">
          {num(resumen.actualizados)} {resumen.actualizados === 1 ? "caso ya estaba" : "casos ya estaban"} en el loop antes de esta carga
          (solo se actualizaron sus datos): no se tocan.
        </p>
      )}
      {resumen.base_completa && resumen.resueltos > 0 && (
        <p className="text-xs text-slate-600">
          Esta carga era «base completa» y marcó {num(resumen.resueltos)} {resumen.resueltos === 1 ? "caso" : "casos"} como resueltos;
          esos no se reabren solos.
        </p>
      )}
    </>
  );
}

export function ModalMoverCarga({ carga, destinos, onCerrar, onHecho }: {
  carga: Carga; destinos: LoopDestino[]; onCerrar: () => void; onHecho: () => void;
}) {
  const avisar = useAvisar();
  const { resumen, error: errorResumen } = useResumen(carga.id);
  const [destino, setDestino] = useState("");
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const opciones = destinos.filter((d) => d.id !== carga.campana_id);

  async function mover() {
    if (!destino) return setError("Elija el loop correcto.");
    setTrabajando(true);
    setError(null);
    const { data, error: e } = await supabase().rpc("crm_mover_carga", { p_carga: carga.id, p_destino: destino });
    setTrabajando(false);
    if (e) return setError(mensajeError(e));
    const r = data as { movidos: number; ya_en_destino: number; con_actividad: number; destino: string };
    const resto = r.ya_en_destino + r.con_actividad;
    avisar(
      `Se ${r.movidos === 1 ? "movió 1 caso" : `movieron ${num(r.movidos)} casos`} a «${r.destino}»`
        + (resto > 0 ? `. ${num(resto)} se quedaron en este loop` : ""),
      "exito",
    );
    onHecho();
  }

  return (
    <Modal
      abierto ancho="max-w-xl" titulo="Mover la carga a otro loop" onCerrar={onCerrar}
      pie={
        <>
          <Boton variante="secundario" onClick={onCerrar} disabled={trabajando}>Cancelar</Boton>
          <Boton onClick={() => void mover()} cargando={trabajando} disabled={!resumen || !destino || resumen.movibles === 0}>
            Mover casos
          </Boton>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-slate-700">
          Para cuando una base se subió en el loop equivocado. Los casos que creó <Nombre carga={carga} /> pasan al loop que elija,
          con sus datos; el asesor se conserva solo si también está en el equipo de ese loop.
        </p>
        {errorResumen && <Aviso tipo="error">{errorResumen}</Aviso>}
        {!resumen && !errorResumen && <Cargando texto="Revisando la carga…" />}
        {resumen && (
          <>
            <ul className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm text-slate-800 ring-1 ring-slate-200">
              <li><strong className="tabular">{num(resumen.casos)}</strong> casos creados por esta carga</li>
              <li><strong className="tabular">{num(resumen.movibles)}</strong> se pueden mover</li>
              {resumen.casos - resumen.movibles > 0 && (
                <li>
                  <strong className="tabular">{num(resumen.casos - resumen.movibles)}</strong> ya tienen llamadas, escalamiento o cupón y se quedan aquí
                </li>
              )}
            </ul>
            <NotasExtra resumen={resumen} />
            {resumen.movibles === 0 && <Aviso tipo="alerta">No hay casos que se puedan mover.</Aviso>}
          </>
        )}
        <Campo etiqueta="Loop correcto" obligatorio ayuda="Solo loops activos del mismo producto que usted administra. Si el contacto ya está en ese loop, no se duplica.">
          <Selector value={destino} onChange={(e) => setDestino(e.target.value)}>
            <option value="">Elija un loop…</option>
            {opciones.map((d) => <option key={d.id} value={d.id}>{d.nombre}</option>)}
          </Selector>
        </Campo>
        {error && <Aviso tipo="error">{error}</Aviso>}
      </div>
    </Modal>
  );
}

export function ModalEliminarCarga({ carga, esAdmin, onCerrar, onHecho }: {
  carga: Carga; esAdmin: boolean; onCerrar: () => void; onHecho: () => void;
}) {
  const avisar = useAvisar();
  const { resumen, error: errorResumen } = useResumen(carga.id);
  const [incluirLlamadas, setIncluirLlamadas] = useState(false);
  const [confirmacion, setConfirmacion] = useState("");
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listo = confirmacion.trim().toUpperCase() === "ELIMINAR";

  async function eliminar() {
    if (!listo) return setError("Escriba ELIMINAR para confirmar.");
    setTrabajando(true);
    setError(null);
    const { data, error: e } = await supabase().rpc("crm_eliminar_carga", {
      p_carga: carga.id, p_confirmacion: confirmacion, p_incluir_con_llamadas: incluirLlamadas,
    });
    setTrabajando(false);
    if (e) return setError(mensajeError(e));
    const r = data as { casos: number; gestiones: number; omitidos: number };
    avisar(
      `Se ${r.casos === 1 ? "eliminó 1 caso" : `eliminaron ${num(r.casos)} casos`}`
        + (r.omitidos > 0 ? `. ${num(r.omitidos)} con llamadas se conservaron` : ""),
      "exito",
    );
    onHecho();
  }

  const conLlamadas = resumen?.con_llamadas ?? 0;
  const seBorran = resumen ? resumen.casos - (incluirLlamadas ? 0 : conLlamadas) : 0;

  return (
    <Modal
      abierto ancho="max-w-xl" titulo="¿Eliminar esta carga?" onCerrar={onCerrar}
      pie={
        <>
          <Boton variante="secundario" onClick={onCerrar} disabled={trabajando}>Cancelar</Boton>
          <Boton variante="peligro" onClick={() => void eliminar()} cargando={trabajando} disabled={!listo || !resumen}>
            Eliminar carga
          </Boton>
        </>
      }
    >
      <div className="space-y-4">
        <Aviso tipo="error">
          Se borran de este loop los casos que creó <Nombre carga={carga} />, y los clientes que solo existían por esta carga.
          <strong> No se puede deshacer</strong>; quedará registrado en el historial. Si solo se subió en el loop equivocado,
          puede usar «Mover» en su lugar.
        </Aviso>
        {errorResumen && <Aviso tipo="error">{errorResumen}</Aviso>}
        {!resumen && !errorResumen && <Cargando texto="Revisando qué se borraría…" />}
        {resumen && (
          <>
            <ul className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm text-slate-800 ring-1 ring-slate-200">
              <li><strong className="tabular">{num(seBorran)}</strong> casos se eliminan</li>
              <li><strong className="tabular">{num(resumen.contactos_solo_aqui)}</strong> clientes solo estaban en esta carga y se borran</li>
              {conLlamadas > 0 && (
                <li><strong className="tabular">{num(conLlamadas)}</strong> casos ya tienen llamadas registradas
                  {incluirLlamadas ? " y también se eliminan, con sus llamadas" : " y se conservan"}</li>
              )}
            </ul>
            {conLlamadas > 0 && esAdmin && (
              <Casilla
                checked={incluirLlamadas} onChange={(e) => setIncluirLlamadas(e.target.checked)}
                etiqueta="Eliminar también los casos con llamadas registradas (y sus llamadas)"
              />
            )}
            {conLlamadas > 0 && !esAdmin && (
              <p className="text-xs text-slate-600">Solo un administrador puede eliminar casos que ya tienen llamadas.</p>
            )}
            <NotasExtra resumen={resumen} />
          </>
        )}
        {error && <Aviso tipo="error">{error}</Aviso>}
        <Campo etiqueta="Para confirmar, escriba ELIMINAR" obligatorio>
          <Entrada
            value={confirmacion} onChange={(e) => setConfirmacion(e.target.value)} autoComplete="off" spellCheck={false}
            placeholder="ELIMINAR" onKeyDown={(e) => { if (e.key === "Enter" && listo) void eliminar(); }}
          />
        </Campo>
      </div>
    </Modal>
  );
}
