"use client";

// Limpieza de loops (solo administrador): archivar o eliminar varios a la vez.
// Archivar no borra nada (se puede restaurar). Eliminar borra el loop y todo lo que cuelga de él; pide escribir ELIMINAR.
import { useEffect, useState } from "react";
import { Aviso, Boton, Campo, Cargando, Entrada, Insignia, Modal, useAvisar } from "@/components/ui";
import { ESTADOS_CAMPANA, num } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { EstadoCampana } from "@/lib/tipos";
import { archivarCampana } from "./ArchivarCampana";

type LoopElegido = { id: string; nombre: string; archivada?: boolean };
type Resumen = {
  id: string; nombre: string; estado: EstadoCampana; archivada: boolean;
  casos: number; gestiones: number; cupones_usados: number; contactos_solo_aqui: number;
};

/** Barra fija con las acciones sobre los loops marcados. */
export function BarraLimpieza({ elegidos, onListo, onCancelar }: {
  elegidos: LoopElegido[];
  /** Se llama después de archivar o eliminar, para recargar la lista. */
  onListo: () => void;
  onCancelar: () => void;
}) {
  const [accion, setAccion] = useState<"archivar" | "eliminar" | null>(null);
  const n = elegidos.length;
  const porArchivar = elegidos.filter((l) => !l.archivada);

  return (
    <>
      <div
        role="region" aria-label="Acciones sobre los loops marcados"
        className="sticky bottom-3 z-30 mt-5 flex flex-wrap items-center gap-2 rounded-xl bg-white p-3 shadow-lg ring-1 ring-slate-300"
      >
        <p className="mr-auto px-1 text-sm font-semibold text-slate-800" aria-live="polite">
          {n === 0 ? "Marque los loops que quiere archivar o eliminar" : `${num(n)} ${n === 1 ? "loop marcado" : "loops marcados"}`}
        </p>
        <Boton variante="secundario" disabled={porArchivar.length === 0} onClick={() => setAccion("archivar")}>
          Archivar{porArchivar.length > 0 ? ` (${num(porArchivar.length)})` : ""}
        </Boton>
        <Boton variante="peligro" disabled={n === 0} onClick={() => setAccion("eliminar")}>
          Eliminar{n > 0 ? ` (${num(n)})` : ""}
        </Boton>
        <Boton variante="fantasma" onClick={onCancelar}>Terminar</Boton>
      </div>
      {accion === "archivar" && (
        <ModalArchivar loops={porArchivar} onCerrar={() => setAccion(null)} onHecho={() => { setAccion(null); onListo(); }} />
      )}
      {accion === "eliminar" && (
        <ModalEliminar loops={elegidos} onCerrar={() => setAccion(null)} onHecho={() => { setAccion(null); onListo(); }} />
      )}
    </>
  );
}

function ListaNombres({ loops }: { loops: LoopElegido[] }) {
  return (
    <ul className="mt-2 max-h-48 list-disc space-y-1 overflow-y-auto pl-5 text-sm text-slate-800">
      {loops.map((l) => <li key={l.id}>{l.nombre}</li>)}
    </ul>
  );
}

function ModalArchivar({ loops, onCerrar, onHecho }: { loops: LoopElegido[]; onCerrar: () => void; onHecho: () => void }) {
  const avisar = useAvisar();
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function archivar() {
    setTrabajando(true);
    setError(null);
    let hechos = 0;
    for (const l of loops) {
      const e = await archivarCampana(l.id, true);
      if (e) {
        setTrabajando(false);
        setError(`Se archivaron ${hechos} de ${loops.length}. «${l.nombre}» no se pudo archivar: ${e}`);
        if (hechos > 0) onHecho();
        return;
      }
      hechos++;
    }
    setTrabajando(false);
    avisar(hechos === 1 ? "Se archivó 1 loop" : `Se archivaron ${hechos} loops`, "exito");
    onHecho();
  }

  return (
    <Modal
      abierto titulo={`¿Archivar ${loops.length === 1 ? "1 loop" : `${loops.length} loops`}?`} onCerrar={onCerrar}
      pie={
        <>
          <Boton variante="secundario" onClick={onCerrar} disabled={trabajando}>Cancelar</Boton>
          <Boton onClick={() => void archivar()} cargando={trabajando}>Sí, archivar</Boton>
        </>
      }
    >
      {error && <Aviso tipo="error" className="mb-3">{error}</Aviso>}
      <p className="text-sm text-slate-700">
        Dejan de verse en la lista, en las bandejas y en los conteos. <strong>No se borra nada</strong>: puede verlos y
        restaurarlos con «Mostrar archivados».
      </p>
      <ListaNombres loops={loops} />
    </Modal>
  );
}

function ModalEliminar({ loops, onCerrar, onHecho }: { loops: LoopElegido[]; onCerrar: () => void; onHecho: () => void }) {
  const avisar = useAvisar();
  const [resumen, setResumen] = useState<Resumen[] | null>(null);
  const [errorResumen, setErrorResumen] = useState<string | null>(null);
  const [confirmacion, setConfirmacion] = useState("");
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ids = loops.map((l) => l.id).join(",");
  useEffect(() => {
    let vivo = true;
    void supabase().rpc("crm_resumen_eliminar_campanas", { p_campanas: ids.split(",") }).then(({ data, error: e }) => {
      if (!vivo) return;
      if (e) setErrorResumen(mensajeError(e));
      else setResumen((data ?? []) as Resumen[]);
    });
    return () => { vivo = false; };
  }, [ids]);

  const listo = confirmacion.trim().toUpperCase() === "ELIMINAR";
  const conHistorial = (resumen ?? []).filter((r) => r.gestiones > 0 && !r.archivada);
  const total = (k: keyof Pick<Resumen, "casos" | "gestiones" | "contactos_solo_aqui">) =>
    (resumen ?? []).reduce((s, r) => s + (r[k] ?? 0), 0);

  async function eliminar() {
    if (!listo) return setError("Escriba ELIMINAR para confirmar.");
    setTrabajando(true);
    setError(null);
    const { data, error: e } = await supabase().rpc("crm_eliminar_campanas", {
      p_campanas: loops.map((l) => l.id), p_confirmacion: confirmacion,
    });
    setTrabajando(false);
    if (e) return setError(mensajeError(e));
    const r = data as { loops: number; casos: number; gestiones: number };
    avisar(`Se eliminaron ${r.loops === 1 ? "1 loop" : `${r.loops} loops`} (${num(r.casos)} casos, ${num(r.gestiones)} gestiones)`, "exito");
    onHecho();
  }

  return (
    <Modal
      abierto ancho="max-w-2xl"
      titulo={`¿Eliminar ${loops.length === 1 ? "1 loop" : `${loops.length} loops`} para siempre?`}
      onCerrar={onCerrar}
      pie={
        <>
          <Boton variante="secundario" onClick={onCerrar} disabled={trabajando}>Cancelar</Boton>
          <Boton variante="peligro" onClick={() => void eliminar()} cargando={trabajando} disabled={!listo || !resumen}>
            Eliminar para siempre
          </Boton>
        </>
      }
    >
      <div className="space-y-4">
        <Aviso tipo="error">
          Se borran el loop y todo lo que tiene: casos, llamadas registradas, cupones, refuerzos, cargas y escalamientos,
          y los clientes que solo estaban en estos loops. <strong>No se puede deshacer.</strong> Úselo para loops de prueba;
          para un loop real que ya terminó, use «Archivar».
        </Aviso>
        {errorResumen && <Aviso tipo="error">{errorResumen}</Aviso>}
        {!resumen && !errorResumen && <Cargando texto="Revisando qué se borraría…" />}
        {resumen && (
          <div className="overflow-x-auto rounded-lg ring-1 ring-slate-200">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-600">
                <tr><th className="px-3 py-2">Loop</th><th className="px-3 py-2 text-right">Casos</th><th className="px-3 py-2 text-right">Llamadas</th><th className="px-3 py-2 text-right">Clientes que se borran</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {resumen.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2">
                      <span className="font-medium text-slate-900">{r.nombre}</span>{" "}
                      {r.archivada
                        ? <Insignia tono="gris">Archivado</Insignia>
                        : <Insignia tono={ESTADOS_CAMPANA[r.estado]?.tono}>{ESTADOS_CAMPANA[r.estado]?.etiqueta ?? r.estado}</Insignia>}
                    </td>
                    <td className="tabular px-3 py-2 text-right">{num(r.casos)}</td>
                    <td className="tabular px-3 py-2 text-right">{num(r.gestiones)}</td>
                    <td className="tabular px-3 py-2 text-right">{num(r.contactos_solo_aqui)}</td>
                  </tr>
                ))}
              </tbody>
              {resumen.length > 1 && (
                <tfoot className="bg-slate-50 font-semibold">
                  <tr>
                    <td className="px-3 py-2">Total</td>
                    <td className="tabular px-3 py-2 text-right">{num(total("casos"))}</td>
                    <td className="tabular px-3 py-2 text-right">{num(total("gestiones"))}</td>
                    <td className="tabular px-3 py-2 text-right">{num(total("contactos_solo_aqui"))}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
        {conHistorial.length > 0 && (
          <Aviso tipo="alerta">
            {conHistorial.length === 1 ? "Este loop no está archivado y tiene llamadas registradas" : `${conHistorial.length} de estos loops no están archivados y tienen llamadas registradas`}.
            Si es un loop real, archívelo en lugar de eliminarlo.
          </Aviso>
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
