"use client";

import { Insignia, Tarjeta, cx } from "@/components/ui";
import { CATEGORIAS, fecha, fechaHora, q } from "@/lib/formato";
import type { Gestion } from "@/lib/tipos";

export interface Nombres {
  usuarios: Record<string, string>;
  resultados: Record<string, string>;
  motivos: Record<string, string>;
  campanas: Record<string, string>;
}

/** Todas las llamadas registradas del contacto (en cualquier campaña), de la más reciente a la más antigua. */
export function HistorialGestiones({ gestiones, nombres, casoId }: {
  gestiones: Gestion[]; nombres: Nombres; casoId: string;
}) {
  return (
    <div id="historial" className="scroll-mt-4">
      <Tarjeta titulo={`Historial de gestiones (${gestiones.length})`}>
        {gestiones.length === 0 ? (
          <p className="text-sm text-slate-600">Todavía no hay llamadas registradas para este contacto.</p>
        ) : (
          <ol className="space-y-3">
            {gestiones.map((g) => {
              const categoria = CATEGORIAS[g.categoria];
              const deOtraCampana = g.campana_contacto_id !== casoId;
              return (
                <li
                  key={g.id}
                  className={cx("rounded-lg p-3.5 ring-1 ring-inset", deOtraCampana ? "bg-slate-50 ring-slate-200" : "bg-white ring-slate-200")}
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="tabular text-sm font-semibold text-slate-900">{fechaHora(g.fecha_hora)}</span>
                    <Insignia tono={categoria?.tono ?? "gris"}>{nombres.resultados[g.resultado_id] ?? categoria?.etiqueta ?? "Resultado"}</Insignia>
                    {g.motivo_id && <Insignia>Motivo: {nombres.motivos[g.motivo_id] ?? "—"}</Insignia>}
                    <span className="ml-auto text-xs text-slate-600">Intento {g.intento_numero}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    {nombres.usuarios[g.asesor_id] ?? "Usuario"} · {nombres.campanas[g.campana_id] ?? "Campaña"}
                    {deOtraCampana && " (otra campaña)"}
                  </p>
                  <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-800">{g.comentario}</p>
                  {(g.proxima_accion || g.proxima_fecha || g.compromiso_fecha || g.monto_recuperado !== null) && (
                    <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
                      {(g.proxima_accion || g.proxima_fecha) && (
                        <div>
                          <dt className="inline font-semibold">Próxima acción: </dt>
                          <dd className="inline">
                            {g.proxima_accion ?? "Volver a llamar"}
                            {g.proxima_fecha && <span className="tabular"> · {fechaHora(g.proxima_fecha)}</span>}
                          </dd>
                        </div>
                      )}
                      {g.compromiso_fecha && (
                        <div>
                          <dt className="inline font-semibold">Compromiso: </dt>
                          <dd className="tabular inline">
                            {fecha(g.compromiso_fecha)}{g.compromiso_monto !== null && ` · ${q(g.compromiso_monto)}`}
                          </dd>
                        </div>
                      )}
                      {g.monto_recuperado !== null && (
                        <div>
                          <dt className="inline font-semibold">Monto recuperado: </dt>
                          <dd className="tabular inline font-semibold text-emerald-700">{q(g.monto_recuperado)}</dd>
                        </div>
                      )}
                    </dl>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </Tarjeta>
    </div>
  );
}
