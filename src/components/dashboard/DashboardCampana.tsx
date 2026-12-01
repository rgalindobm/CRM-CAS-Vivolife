"use client";

// Dashboard de una campaña. Los datos vienen de crm_dashboard (al asesor el servidor le devuelve solo lo suyo).
import { useState } from "react";
import type { ReactNode } from "react";
import {
  Aviso, Boton, Campo, Cargando, Entrada, Indicador, Insignia, Selector, Tabla, Tarjeta, Td, Th, Vacio, cx, useAvisar,
} from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { descargarExcel } from "@/lib/excel";
import { CATEGORIAS, fecha, fechaHora, hoyGT, num, pct, q, sumarDias } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Dashboard } from "@/lib/tipos";
import { GraficaPorDia } from "./GraficaPorDia";
import { n, razon, recuperacionesEfectivas } from "./calculos";
import { hojaGestiones, paraArchivo, pedirExportacion } from "./exportaciones";
import { BarraAvance, BloquesCampana, Rejilla } from "./piezas";

interface OpcionAsesor {
  id: string;
  nombre: string;
}

function textoRango(desde: string, hasta: string): string {
  if (desde && hasta) return desde === hasta ? `el ${fecha(desde)}` : `del ${fecha(desde)} al ${fecha(hasta)}`;
  if (desde) return `desde el ${fecha(desde)}`;
  if (hasta) return `hasta el ${fecha(hasta)}`;
  return "toda la campaña";
}

function Seccion({ titulo, nota, children }: { titulo: string; nota?: string; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-700">{titulo}</h2>
        {nota && <p className="text-xs text-slate-500">{nota}</p>}
      </div>
      {children}
    </section>
  );
}

export function DashboardCampana({ campanaId }: { campanaId: string }) {
  const { esGestor } = usePerfil();
  const avisar = useAvisar();
  const [hoy] = useState(() => hoyGT());
  const [asesor, setAsesor] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [exportando, setExportando] = useState(false);

  const rangoInvalido = Boolean(desde && hasta && desde > hasta);

  const asesores = useDatos(async () => {
    if (!esGestor) return [] as OpcionAsesor[];
    const { data, error } = await supabase()
      .from("crm_usuarios").select("id, nombre").eq("activo", true).order("nombre");
    if (error) throw error;
    return (data ?? []) as OpcionAsesor[];
  }, [esGestor]);

  const { datos, cargando, error, recargar } = useDatos(async () => {
    if (rangoInvalido) throw new Error("La fecha \"desde\" no puede ser posterior a la fecha \"hasta\".");
    const { data, error: e } = await supabase().rpc("crm_dashboard", {
      p_campana: campanaId,
      p_asesor: esGestor && asesor ? asesor : null,
      p_desde: desde || null,
      p_hasta: hasta || null,
    });
    if (e) throw e;
    return data as Dashboard;
  }, [campanaId, esGestor, asesor, desde, hasta]);

  const atajos: { etiqueta: string; desde: string; hasta: string }[] = [
    { etiqueta: "Hoy", desde: hoy, hasta: hoy },
    { etiqueta: "Últimos 7 días", desde: sumarDias(hoy, -6), hasta: hoy },
    { etiqueta: "Este mes", desde: `${hoy.slice(0, 8)}01`, hasta: hoy },
    { etiqueta: "Todo", desde: "", hasta: "" },
  ];

  async function exportar() {
    setExportando(true);
    try {
      const exp = await pedirExportacion({ campana: campanaId, tipo: "gestiones", desde, hasta, asesor });
      if (exp.filas.length === 0) {
        avisar("No hay gestiones para exportar con esos filtros", "info");
        return;
      }
      const rango = desde || hasta ? `${desde || "inicio"}_a_${hasta || hoy}` : hoy;
      await descargarExcel(`Gestiones-${paraArchivo(exp.campana)}-${rango}.xlsx`, [hojaGestiones(exp.filas)]);
      avisar(`Se exportaron ${num(exp.filas.length)} gestiones`, "exito");
    } catch (e) {
      avisar(mensajeError(e), "error");
    } finally {
      setExportando(false);
    }
  }

  // Mientras llega otra campaña no se muestran los números de la anterior.
  const d = datos && datos.campana.id === campanaId ? datos : undefined;

  const filtros = (
    <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <div className="flex flex-wrap items-end gap-3">
        {esGestor && (
          <Campo etiqueta="Asesor" className="w-full sm:w-56">
            <Selector value={asesor} onChange={(e) => setAsesor(e.target.value)}>
              <option value="">Todos</option>
              {(asesores.datos ?? []).map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}
            </Selector>
          </Campo>
        )}
        <Campo etiqueta="Desde" className="w-[calc(50%-0.375rem)] sm:w-40">
          <Entrada type="date" value={desde} max={hasta || undefined} onChange={(e) => setDesde(e.target.value)} />
        </Campo>
        <Campo etiqueta="Hasta" className="w-[calc(50%-0.375rem)] sm:w-40">
          <Entrada type="date" value={hasta} min={desde || undefined} onChange={(e) => setHasta(e.target.value)} />
        </Campo>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Atajos de fechas">
          {atajos.map((a) => {
            const activo = a.desde === desde && a.hasta === hasta;
            return (
              <button
                key={a.etiqueta} type="button" aria-pressed={activo}
                onClick={() => { setDesde(a.desde); setHasta(a.hasta); }}
                className={cx(
                  "rounded-lg px-3 py-2.5 text-sm font-semibold ring-1 ring-inset transition-colors",
                  activo ? "bg-blue-600 text-white ring-blue-600" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50",
                )}
              >
                {a.etiqueta}
              </button>
            );
          })}
        </div>
        {esGestor && (
          <Boton variante="secundario" className="sm:ml-auto" cargando={exportando} disabled={rangoInvalido} onClick={exportar}>
            Exportar gestiones (Excel)
          </Boton>
        )}
      </div>
      <p className="mt-3 text-xs text-slate-500">
        Los números de la base son la foto actual y no cambian con las fechas. La actividad (gestiones, compromisos y
        recuperado) corresponde al rango elegido: <strong className="font-semibold text-slate-700">{textoRango(desde, hasta)}</strong>.
        {!esGestor && " Usted ve solo su propia actividad y sus contactos asignados."}
      </p>
    </div>
  );

  if (!d) {
    return (
      <div className="space-y-5">
        {filtros}
        {error ? (
          <Aviso tipo="error">
            {error} <button type="button" className="ml-2 font-semibold underline" onClick={recargar}>Reintentar</button>
          </Aviso>
        ) : (
          <Cargando texto="Calculando indicadores…" />
        )}
      </div>
    );
  }

  const { foto, periodo, meta } = d;
  const base = n(foto.base);
  const rec = recuperacionesEfectivas(periodo);
  const totalGestiones = n(periodo.gestiones);
  const hayMetas = meta.meta_diaria !== null || meta.meta_total !== null;
  const maxEmbudo = Math.max(base, ...d.embudo.map((e) => n(e.cantidad)), 1);
  const totalMotivos = d.por_motivo.reduce((s, m) => s + n(m.cantidad), 0);

  return (
    <div className="space-y-5">
      {filtros}
      {error && (
        <Aviso tipo="error">
          {error} <button type="button" className="ml-2 font-semibold underline" onClick={recargar}>Reintentar</button>
        </Aviso>
      )}

      <div className={cx("space-y-5 transition-opacity", cargando && "opacity-60")} aria-busy={cargando}>
        {base === 0 && (
          <Aviso tipo="alerta">
            {esGestor ? "Esta campaña todavía no tiene contactos cargados." : "Todavía no tiene contactos asignados en esta campaña."}
          </Aviso>
        )}

        <Seccion titulo="Base" nota="Foto actual">
          <Rejilla>
            <Indicador
              etiqueta="Base" valor={num(base)}
              detalle={esGestor ? `${num(foto.sin_asignar)} sin asignar` : "Contactos asignados a usted"}
            />
            <Indicador
              etiqueta="Pendientes" valor={num(foto.pendientes)}
              detalle={`${num(foto.nuevos)} nuevos · ${num(foto.seguimiento)} en seguimiento · ${num(foto.compromiso)} con compromiso`}
            />
            <Indicador
              etiqueta="Sin contacto" valor={num(foto.sin_contacto)} tono={foto.sin_contacto > 0 ? "ambar" : undefined}
              detalle="Ya se les llamó y no han contestado"
            />
            <Indicador etiqueta="Intentos promedio" valor={n(foto.intentos_promedio).toFixed(1)} detalle="Llamadas por contacto gestionado" />
            <Indicador etiqueta="Agotados" valor={num(foto.agotados)} detalle={`${pct(foto.agotados, base)} de la base · sin más intentos`} />
            <Indicador
              etiqueta="Monto pendiente" valor={q(foto.monto_pendiente)}
              detalle={n(foto.monto_comprometido) > 0 ? `${q(foto.monto_comprometido)} con compromiso vigente` : "De casos aún sin resolver"}
            />
          </Rejilla>
          {foto.compromisos_vencidos > 0 && (
            <Aviso tipo="alerta" className="mt-3">
              {num(foto.compromisos_vencidos)} {foto.compromisos_vencidos === 1 ? "compromiso de pago ya venció" : "compromisos de pago ya vencieron"} y
              {foto.compromisos_vencidos === 1 ? " sigue" : " siguen"} sin resolverse.
            </Aviso>
          )}
        </Seccion>

        <Seccion titulo="Actividad" nota={textoRango(desde, hasta)}>
          <Rejilla>
            <Indicador
              etiqueta="Gestionados" valor={num(periodo.casos_gestionados)}
              detalle={`${pct(periodo.casos_gestionados, base)} de la base · ${num(totalGestiones)} gestiones`}
            />
            <Indicador
              etiqueta="Contactados" valor={num(periodo.casos_contactados)}
              detalle={`${pct(periodo.casos_contactados, base)} de la base · ${pct(periodo.casos_contactados, periodo.casos_gestionados)} de los gestionados`}
            />
            <Indicador
              etiqueta="Conversión" valor={pct(periodo.recuperaciones, base)} tono={periodo.recuperaciones > 0 ? "verde" : undefined}
              detalle={`${num(periodo.recuperaciones)} pagaron o renovaron, sobre la base`}
            />
            <Indicador
              etiqueta="Compromisos" valor={num(periodo.compromisos_generados)}
              detalle={`${num(periodo.compromisos_cumplidos)} cumplidos (${pct(periodo.compromisos_cumplidos, periodo.compromisos_generados)}) · ${q(periodo.monto_comprometido)}`}
            />
            <Indicador
              etiqueta="Recuperaciones efectivas" valor={num(rec.cantidad)} tono={rec.cantidad > 0 ? "verde" : undefined}
              detalle={`${num(rec.porGestion)} por gestión / ${num(rec.porBase)} confirmadas por base`}
            />
            <Indicador
              etiqueta="Recuperado" valor={q(rec.monto)} tono={rec.monto > 0 ? "verde" : undefined}
              detalle={`${q(rec.montoPorGestion)} por gestión / ${q(rec.montoPorBase)} confirmadas por base`}
            />
          </Rejilla>
          {d.campana.tipo === "metodo_pago" && (
            <p className="mt-2 text-sm text-slate-600">
              Métodos de pago actualizados en el rango: <strong className="tabular text-slate-900">{num(periodo.metodos_actualizados)}</strong>
            </p>
          )}
        </Seccion>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Tarjeta titulo="Avance contra meta">
            {!hayMetas && <p className="text-sm text-slate-600">Esta campaña no tiene metas definidas.</p>}
            <div className="space-y-5">
              {meta.meta_diaria !== null && (
                <BarraAvance
                  etiqueta="Gestiones de hoy contra la meta diaria" valor={n(meta.gestiones_hoy)} total={n(meta.meta_diaria)}
                  nota={`Hoy, ${fecha(hoy)}. No depende del rango de fechas.`}
                />
              )}
              {meta.meta_total !== null && (
                <BarraAvance
                  etiqueta="Recuperados contra la meta total" valor={n(meta.recuperados)} total={n(meta.meta_total)}
                  nota="Acumulado de la campaña."
                />
              )}
              {meta.proyeccion_estimada !== null && (
                <div className={cx("rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-3", !hayMetas && "mt-4")}>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">Proyección (estimación)</p>
                  <p className="tabular mt-0.5 text-xl font-bold text-slate-900">
                    {num(meta.proyeccion_estimada)} <span className="text-sm font-medium text-slate-600">recuperados al cierre</span>
                    {meta.meta_total !== null && (
                      <span className="text-sm font-medium text-slate-600"> · {pct(meta.proyeccion_estimada, meta.meta_total)} de la meta</span>
                    )}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Es una estimación lineal, no un dato real: supone que se mantiene el ritmo de los {num(meta.dias_transcurridos)} días
                    transcurridos de {num(meta.dias_totales)} que dura la campaña.
                  </p>
                </div>
              )}
            </div>
          </Tarjeta>

          <Tarjeta titulo="Embudo" accion={<span className="text-xs text-slate-500">Foto actual · % sobre la base</span>}>
            <ul className="space-y-2.5">
              {d.embudo.map((e) => (
                <li key={e.etapa} className="grid grid-cols-[7.5rem_1fr_auto] items-center gap-3">
                  <span className="text-sm font-medium text-slate-700">{e.etapa}</span>
                  <span className="h-6 overflow-hidden rounded bg-slate-100">
                    <span
                      className="block h-full rounded bg-blue-600"
                      style={{ width: `${Math.max(razon(n(e.cantidad), maxEmbudo), e.cantidad > 0 ? 1 : 0)}%` }}
                    />
                  </span>
                  <span className="tabular w-28 text-right text-sm">
                    <strong className="text-slate-900">{num(e.cantidad)}</strong>{" "}
                    <span className="text-slate-500">({pct(e.cantidad, base)})</span>
                  </span>
                </li>
              ))}
            </ul>
          </Tarjeta>
        </div>

        <Tarjeta titulo="Gestiones por día" accion={<span className="text-xs text-slate-500">{textoRango(desde, hasta)}</span>}>
          <GraficaPorDia dias={d.por_dia} />
        </Tarjeta>

        <Seccion titulo="Gestiones por asesor" nota={textoRango(desde, hasta)}>
          {d.por_asesor.length === 0 ? (
            <Vacio titulo="Sin gestiones en este rango" />
          ) : (
            <Tabla>
              <thead>
                <tr>
                  <Th>Asesor</Th>
                  <Th className="text-right">Gestiones</Th>
                  <Th className="text-right">Casos</Th>
                  <Th className="text-right">Contactados</Th>
                  <Th className="text-right">Compromisos</Th>
                  <Th className="text-right">Recuperados</Th>
                  <Th className="text-right">Q recuperado</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {d.por_asesor.map((a) => (
                  <tr key={a.asesor_id}>
                    <Td className="font-medium">{a.asesor}</Td>
                    <Td className="tabular text-right">{num(a.gestiones)}</Td>
                    <Td className="tabular text-right">{num(a.casos)}</Td>
                    <Td className="tabular text-right">
                      {num(a.contactados)} <span className="text-slate-500">({pct(a.contactados, a.casos)})</span>
                    </Td>
                    <Td className="tabular text-right">{num(a.compromisos)}</Td>
                    <Td className="tabular text-right">{num(a.recuperados)}</Td>
                    <Td className="tabular text-right">{q(a.monto_recuperado)}</Td>
                  </tr>
                ))}
              </tbody>
            </Tabla>
          )}
        </Seccion>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Seccion titulo="Por resultado" nota="% del total de gestiones">
            {d.por_resultado.length === 0 ? (
              <Vacio titulo="Sin gestiones en este rango" />
            ) : (
              <Tabla>
                <thead>
                  <tr>
                    <Th>Resultado</Th>
                    <Th>Tipo</Th>
                    <Th className="text-right">Gestiones</Th>
                    <Th className="text-right">%</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {d.por_resultado.map((r) => (
                    <tr key={`${r.resultado}|${r.categoria}`}>
                      <Td className="font-medium">{r.resultado}</Td>
                      <Td>
                        <Insignia tono={CATEGORIAS[r.categoria]?.tono ?? "gris"}>{CATEGORIAS[r.categoria]?.etiqueta ?? r.categoria}</Insignia>
                      </Td>
                      <Td className="tabular text-right">{num(r.cantidad)}</Td>
                      <Td className="tabular text-right">{pct(r.cantidad, totalGestiones)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Tabla>
            )}
          </Seccion>

          <Seccion titulo="Motivos de no interés">
            {d.por_motivo.length === 0 ? (
              <Vacio titulo="Sin motivos registrados en este rango" />
            ) : (
              <Tabla>
                <thead>
                  <tr>
                    <Th>Motivo</Th>
                    <Th className="text-right">Veces</Th>
                    <Th className="text-right">%</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {d.por_motivo.map((m) => (
                    <tr key={m.motivo}>
                      <Td className="font-medium">{m.motivo}</Td>
                      <Td className="tabular text-right">{num(m.cantidad)}</Td>
                      <Td className="tabular text-right">{pct(m.cantidad, totalMotivos)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Tabla>
            )}
          </Seccion>
        </div>

        <BloquesCampana d={d} />

        <div className="flex flex-wrap items-center gap-x-3 text-xs text-slate-500">
          <span>Actualizado: {fechaHora(d.generado_en)}.</span>
          <button type="button" className="min-h-11 px-2 font-semibold text-blue-700 underline-offset-2 hover:underline" onClick={recargar}>
            Actualizar
          </button>
        </div>
      </div>
    </div>
  );
}
