"use client";

// Reporte por periodo para Vivolife: día, semana, mes o rango, con comparativo contra otros periodos.
// En pantalla y en el Excel (hojas Resumen, Comparativo, Por día, Gestiones y Por ejecutivo).
import { useState } from "react";
import { baseVigente, clientes, n, notaGestiones, recuperacionesEfectivas } from "@/components/dashboard/calculos";
import {
  cambio, hojaComparativo, hojaPorDia, indicadoresComparativo, referencia, type Indicador, type PeriodoConDatos,
} from "@/components/dashboard/comparativo";
import { hojasReporte, paraArchivo, pedirExportacion } from "@/components/dashboard/exportaciones";
import { BloquesCampana, Rejilla } from "@/components/dashboard/piezas";
import { OpcionesCampana } from "@/components/navegacion/OpcionesCampana";
import {
  Aviso, Boton, Campo, Cargando, Casilla, Entrada, Indicador as Tarjetita, Selector, Tarjeta, Vacio, cx, useAvisar,
} from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { descargarExcel } from "@/lib/excel";
import { fecha, hoyGT, num, pct, q } from "@/lib/formato";
import {
  ajustarAHoy, mesesRecientes, opcionesComparar, periodoDia, periodoMes, periodoRango, periodoSemana, periodosComparar,
  type OpcionComparar, type Periodo, type TipoPeriodo,
} from "@/lib/periodos";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Campana, Dashboard } from "@/lib/tipos";

export type CampanaReporte = Pick<Campana, "id" | "nombre" | "tipo" | "estado" | "campos_extra" | "usa_cupones">;

const TIPOS: { valor: TipoPeriodo; etiqueta: string }[] = [
  { valor: "dia", etiqueta: "Diario" },
  { valor: "semana", etiqueta: "Semanal" },
  { valor: "mes", etiqueta: "Mensual" },
  { valor: "rango", etiqueta: "Rango de fechas" },
];
const SUFIJO: Record<TipoPeriodo, string> = { dia: "del día", semana: "de la semana", mes: "del mes", rango: "del periodo" };
const MAX_MESES_ELEGIDOS = 12;

function textoBase(resueltosSinGestion: number): string {
  return resueltosSinGestion > 0 ? "de la base vigente" : "de la base";
}

async function tablero(campana: string, p: Periodo): Promise<Dashboard> {
  const { data, error } = await supabase().rpc("crm_dashboard", {
    p_campana: campana, p_asesor: null, p_desde: p.desde, p_hasta: p.hasta,
  });
  if (error) throw error;
  return data as Dashboard;
}

/** Pide los tableros de varios periodos, de 4 en 4 para no saturar la base. */
async function tableros(campana: string, periodos: Periodo[]): Promise<PeriodoConDatos[]> {
  const salida: PeriodoConDatos[] = [];
  for (let i = 0; i < periodos.length; i += 4) {
    const lote = periodos.slice(i, i + 4);
    const ds = await Promise.all(lote.map((p) => tablero(campana, p)));
    lote.forEach((p, j) => salida.push({ periodo: p, d: ds[j] }));
  }
  return salida;
}

function valorTexto(ind: Indicador, v: number | null): string {
  if (v === null) return "—";
  if (ind.formato === "moneda") return q(v);
  if (ind.formato === "porcentaje") return `${(v * 100).toLocaleString("es-GT", { maximumFractionDigits: 1 })}%`;
  if (ind.formato === "decimal") return v.toLocaleString("es-GT", { maximumFractionDigits: 1 });
  return num(v);
}

function CambioTexto({ ind, actual, contra }: { ind: Indicador; actual: number | null; contra: number | null }) {
  const { diferencia, variacion } = cambio(ind, actual, contra);
  if (diferencia === null) return <span className="text-slate-400">—</span>;
  if (Math.abs(diferencia) < 1e-9) return <span className="text-slate-600">Igual</span>;
  const sube = diferencia > 0;
  const texto = ind.formato === "porcentaje"
    ? `${sube ? "+" : "−"}${Math.abs(diferencia * 100).toLocaleString("es-GT", { maximumFractionDigits: 1 })} pts`
    : variacion !== null
      ? `${sube ? "+" : "−"}${Math.abs(variacion * 100).toLocaleString("es-GT", { maximumFractionDigits: 1 })}%`
      : `${sube ? "+" : "−"}${valorTexto(ind, Math.abs(diferencia))}`;
  return (
    <span className={cx("font-semibold", sube ? "text-emerald-700" : "text-rose-700")}>
      <span aria-hidden>{sube ? "▲" : "▼"}</span> {texto}
      <span className="sr-only">{sube ? " más" : " menos"}</span>
    </span>
  );
}

function TablaComparativo({ tipoCampana, actual, comparar }: {
  tipoCampana: string; actual: PeriodoConDatos; comparar: PeriodoConDatos[];
}) {
  const inds = indicadoresComparativo(tipoCampana);
  const varios = comparar.length > 1;
  return (
    <div className="relative overflow-x-auto rounded-xl ring-1 ring-slate-200">
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        <caption className="sr-only">Comparativo de {actual.periodo.etiqueta}</caption>
        <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-600">
          <tr>
            <th scope="col" className="sticky left-0 bg-slate-50 px-3 py-2">Indicador</th>
            <th scope="col" className="whitespace-nowrap bg-blue-50 px-3 py-2 text-right text-blue-900" title={actual.periodo.etiqueta}>
              {actual.periodo.corta}
            </th>
            {comparar.map((c) => (
              <th key={c.periodo.desde} scope="col" className="whitespace-nowrap px-3 py-2 text-right" title={c.periodo.etiqueta}>
                {c.periodo.corta}
              </th>
            ))}
            {varios && <th scope="col" className="whitespace-nowrap px-3 py-2 text-right">Promedio</th>}
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-right">
              {varios ? "Cambio vs promedio" : `Cambio vs ${comparar[0].periodo.corta}`}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 bg-white">
          {inds.map((ind) => {
            const va = ind.valor(actual.d, actual.periodo);
            const ref = referencia(ind, comparar);
            return (
              <tr key={ind.clave}>
                <th scope="row" className="sticky left-0 bg-white px-3 py-2 text-left font-medium text-slate-800">{ind.etiqueta}</th>
                <td className="tabular whitespace-nowrap bg-blue-50/50 px-3 py-2 text-right font-semibold text-slate-900">{valorTexto(ind, va)}</td>
                {comparar.map((c) => (
                  <td key={c.periodo.desde} className="tabular whitespace-nowrap px-3 py-2 text-right text-slate-700">
                    {valorTexto(ind, ind.valor(c.d, c.periodo))}
                  </td>
                ))}
                {varios && <td className="tabular whitespace-nowrap px-3 py-2 text-right text-slate-700">{valorTexto(ind, ref)}</td>}
                <td className="tabular whitespace-nowrap px-3 py-2 text-right"><CambioTexto ind={ind} actual={va} contra={ref} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ReportePeriodo({ campanas, mias, campanaInicial, etiqueta }: {
  campanas: CampanaReporte[]; mias: Set<string>; campanaInicial: string; etiqueta: (c: CampanaReporte) => string;
}) {
  const avisar = useAvisar();
  const [hoy] = useState(() => hoyGT());
  const [campanaId, setCampanaId] = useState(campanaInicial);
  const [tipo, setTipo] = useState<TipoPeriodo>("dia");
  const [dia, setDia] = useState(hoy);
  const [mes, setMes] = useState(hoy.slice(0, 7));
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [comparar, setComparar] = useState<OpcionComparar>("ninguno");
  const [elegidos, setElegidos] = useState<string[]>([]);
  const [mismosDias, setMismosDias] = useState(true);
  const [descargando, setDescargando] = useState(false);

  const meses = mesesRecientes(hoy, 25);
  const rangoInvalido = tipo === "rango" && Boolean(desde && hasta && desde > hasta);
  const base: Periodo | null =
    tipo === "dia" ? (dia ? periodoDia(dia) : null)
    : tipo === "semana" ? (dia ? periodoSemana(dia) : null)
    : tipo === "mes" ? (mes ? periodoMes(mes) : null)
    : desde && hasta && !rangoInvalido ? periodoRango(desde, hasta) : null;
  const opciones = opcionesComparar(tipo);
  const opcion = opciones.some((o) => o.valor === comparar) ? comparar : "ninguno";
  const ajustado = base ? ajustarAHoy(base, periodosComparar(tipo, base, opcion, elegidos), hoy, mismosDias) : null;
  const actual = ajustado?.actual ?? null;
  const periodosComp = ajustado?.comparar ?? [];
  const claveComp = periodosComp.map((p) => `${p.desde}_${p.hasta}`).join(",");

  const { datos, cargando, error, recargar } = useDatos(async () => {
    if (!campanaId || !actual) return null;
    const [principal, ...resto] = await tableros(campanaId, [actual, ...periodosComp]);
    return { clave: `${campanaId}:${actual.desde}:${actual.hasta}:${claveComp}`, actual: principal, comparar: resto };
  }, [campanaId, actual?.desde ?? null, actual?.hasta ?? null, claveComp]);

  // No se muestran números de otro loop u otro periodo mientras llega la respuesta.
  const vigente = datos && actual && datos.clave === `${campanaId}:${actual.desde}:${actual.hasta}:${claveComp}` ? datos : null;
  const d = vigente?.actual.d ?? null;
  const sufijo = SUFIJO[tipo];

  function cambiarTipo(t: TipoPeriodo) {
    setTipo(t);
    setComparar("ninguno");
    if (t === "rango" && !desde && !hasta) { setDesde(`${hoy.slice(0, 7)}-01`); setHasta(hoy); }
  }

  function alternarMes(m: string) {
    setElegidos((xs) => (xs.includes(m) ? xs.filter((x) => x !== m) : xs.length >= MAX_MESES_ELEGIDOS ? xs : [...xs, m]));
  }

  async function descargar() {
    if (!actual || !vigente) return;
    setDescargando(true);
    try {
      const exp = await pedirExportacion({ campana: campanaId, tipo: "reporte_diario", desde: actual.desde, hasta: actual.hasta, asesor: null });
      const hojas = hojasReporte(exp, actual, sufijo);
      const tipoCampana = vigente.actual.d.campana.tipo;
      if (vigente.comparar.length > 0) hojas.splice(1, 0, hojaComparativo(tipoCampana, vigente.actual, vigente.comparar));
      if (actual.desde !== actual.hasta) hojas.splice(vigente.comparar.length > 0 ? 2 : 1, 0, hojaPorDia(vigente.actual.d));
      const fechas = actual.desde === actual.hasta ? actual.desde : `${actual.desde}_a_${actual.hasta}`;
      const extra = vigente.comparar.length > 0 ? "-comparativo" : "";
      await descargarExcel(`Reporte-${paraArchivo(exp.campana)}-${fechas}${extra}.xlsx`, hojas);
      avisar(`Reporte descargado: ${num(exp.filas.length)} gestiones ${sufijo}`, "exito");
    } catch (e) {
      avisar(mensajeError(e), "error");
    } finally {
      setDescargando(false);
    }
  }

  const rec = d ? recuperacionesEfectivas(d.periodo) : null;
  const bv = d ? baseVigente(d.foto) : null;
  const compromisos = d ? n(d.periodo.compromisos_generados) : 0;
  const gestionesCompromiso = d ? Math.max(n(d.periodo.gestiones_compromiso), compromisos) : 0;
  const esHoy = tipo === "dia" && dia === hoy;

  return (
    <Tarjeta titulo="Reporte para Vivolife">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Campo etiqueta="Loop">
          <Selector value={campanaId} onChange={(e) => setCampanaId(e.target.value)}>
            <OpcionesCampana campanas={campanas} mias={mias} etiqueta={etiqueta} />
          </Selector>
        </Campo>
        <Campo etiqueta="Tipo de reporte">
          <Selector value={tipo} onChange={(e) => cambiarTipo(e.target.value as TipoPeriodo)}>
            {TIPOS.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta}</option>)}
          </Selector>
        </Campo>

        {tipo === "dia" && (
          <Campo etiqueta="Fecha" ayuda={dia ? fecha(dia) : "Elija una fecha"}>
            <Entrada type="date" value={dia} max={hoy} onChange={(e) => setDia(e.target.value)} />
          </Campo>
        )}
        {tipo === "semana" && (
          <Campo etiqueta="Semana (elija cualquier día)" ayuda={base ? base.etiqueta : "Elija una fecha"}>
            <Entrada type="date" value={dia} max={hoy} onChange={(e) => setDia(e.target.value)} />
          </Campo>
        )}
        {tipo === "mes" && (
          <Campo etiqueta="Mes">
            <Selector value={mes} onChange={(e) => setMes(e.target.value)}>
              {meses.map((m) => <option key={m.desde} value={m.desde.slice(0, 7)}>{m.etiqueta}</option>)}
            </Selector>
          </Campo>
        )}
        {tipo === "rango" && (
          <>
            <Campo etiqueta="Desde" ayuda={desde ? fecha(desde) : undefined}>
              <Entrada type="date" value={desde} max={hasta || hoy} onChange={(e) => setDesde(e.target.value)} />
            </Campo>
            <Campo etiqueta="Hasta" ayuda={hasta ? fecha(hasta) : undefined}>
              <Entrada type="date" value={hasta} min={desde || undefined} max={hoy} onChange={(e) => setHasta(e.target.value)} />
            </Campo>
          </>
        )}

        <Campo etiqueta="Comparar con" className={tipo === "rango" ? "lg:col-span-2" : undefined}>
          <Selector value={opcion} onChange={(e) => setComparar(e.target.value as OpcionComparar)}>
            {opciones.map((o) => <option key={o.valor} value={o.valor}>{o.etiqueta}</option>)}
          </Selector>
        </Campo>
      </div>

      {tipo === "mes" && opcion === "elegir" && (
        <fieldset className="mt-3 rounded-xl p-3 ring-1 ring-slate-200">
          <legend className="px-1 text-sm font-semibold text-slate-800">
            Meses para comparar <span className="font-normal text-slate-600">(hasta {MAX_MESES_ELEGIDOS})</span>
          </legend>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4 lg:grid-cols-6">
            {meses.filter((m) => m.desde.slice(0, 7) !== mes).map((m) => {
              const clave = m.desde.slice(0, 7);
              const marcado = elegidos.includes(clave);
              return (
                <Casilla
                  key={clave} etiqueta={m.etiqueta} checked={marcado}
                  disabled={!marcado && elegidos.length >= MAX_MESES_ELEGIDOS}
                  onChange={() => alternarMes(clave)}
                />
              );
            })}
          </div>
        </fieldset>
      )}

      {ajustado?.enCurso && opcion !== "ninguno" && (
        <div className="mt-3">
          <Casilla
            checked={mismosDias} onChange={(e) => setMismosDias(e.target.checked)}
            etiqueta={`El periodo está en curso (${ajustado.dias} ${ajustado.dias === 1 ? "día" : "días"}): comparar solo los mismos primeros días de cada periodo`}
          />
        </div>
      )}
      {rangoInvalido && <Aviso tipo="error" className="mt-3">La fecha «desde» no puede ser posterior a «hasta».</Aviso>}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Boton tamano="lg" cargando={descargando} disabled={!campanaId || !vigente} onClick={descargar}>
          {periodosComp.length > 0 ? "Descargar reporte con comparativo (Excel)" : "Descargar reporte (Excel)"}
        </Boton>
        {tipo === "dia" && dia !== hoy && <Boton variante="fantasma" onClick={() => setDia(hoy)}>Hoy</Boton>}
        {(tipo === "semana" && dia !== hoy) && <Boton variante="fantasma" onClick={() => setDia(hoy)}>Esta semana</Boton>}
        {(tipo === "mes" && mes !== hoy.slice(0, 7)) && <Boton variante="fantasma" onClick={() => setMes(hoy.slice(0, 7))}>Este mes</Boton>}
      </div>
      <p className="mt-2 text-xs text-slate-500">
        El archivo trae las hojas Resumen{periodosComp.length > 0 ? ", Comparativo" : ""}
        {actual && actual.desde !== actual.hasta ? ", Por día" : ""}, Gestiones y Por ejecutivo. Cada descarga queda registrada
        en el historial.
      </p>

      <div className="mt-5">
        {!actual ? (
          <Vacio titulo={tipo === "rango" ? "Elija las fechas «desde» y «hasta»" : "Elija una fecha"} />
        ) : error ? (
          <Aviso tipo="error">
            {error}{" "}
            <button type="button" className="ml-2 min-h-11 font-semibold underline" onClick={recargar}>Reintentar</button>
          </Aviso>
        ) : !d || !rec || !bv || !vigente ? (
          <Cargando texto={periodosComp.length > 0 ? "Calculando el reporte y el comparativo…" : "Calculando el reporte…"} />
        ) : (
          <div className={cx("space-y-5 transition-opacity", cargando && "opacity-60")} aria-busy={cargando}>
            <section>
              <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-700">
                {esHoy ? `Hoy · ${fecha(dia)}` : actual.etiqueta}
              </h3>
              <Rejilla>
                <Tarjetita
                  etiqueta={`Gestiones ${sufijo}`} valor={num(d.periodo.gestiones)}
                  detalle={`${num(d.periodo.casos_gestionados)} ${d.periodo.casos_gestionados === 1 ? "cliente llamado" : "clientes llamados"}`}
                />
                <Tarjetita
                  etiqueta="Clientes contactados" valor={num(d.periodo.casos_contactados)}
                  detalle={`${pct(d.periodo.casos_contactados, d.periodo.casos_gestionados)} de los llamados`}
                />
                <Tarjetita
                  etiqueta="Compromisos de pago" valor={num(compromisos)}
                  detalle={`${clientes(compromisos, num)} con compromiso${notaGestiones(gestionesCompromiso, compromisos, "compromiso", num)} · ${q(d.periodo.monto_comprometido)}`}
                />
                <Tarjetita
                  etiqueta="Recuperaciones efectivas" valor={num(rec.cantidad)} tono={rec.cantidad > 0 ? "verde" : undefined}
                  detalle={`${clientes(rec.cantidad, num)} · ${q(rec.monto)} · ${num(rec.porGestion)} por gestión${notaGestiones(rec.gestionesExito, rec.porGestion, "pago", num)} / ${num(rec.porBase)} confirmados por la base`}
                />
                <Tarjetita etiqueta="Casos pendientes" valor={num(d.foto.pendientes)} detalle="Al momento de consultar" />
                <Tarjetita etiqueta="Sin contacto" valor={num(d.foto.sin_contacto)} detalle="Llamados que no han contestado" />
              </Rejilla>
              {d.periodo.gestiones === 0 && (
                <Aviso tipo="alerta" className="mt-3">No hay gestiones registradas en este loop {tipo === "dia" ? `el ${fecha(dia)}` : "en este periodo"}.</Aviso>
              )}
            </section>

            {vigente.comparar.length > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-700">Comparativo</h3>
                <TablaComparativo tipoCampana={d.campana.tipo} actual={vigente.actual} comparar={vigente.comparar} />
                <p className="mt-2 text-xs text-slate-600">
                  {vigente.comparar.length > 1
                    ? "El cambio compara el periodo elegido contra el promedio de los periodos comparados."
                    : "El cambio compara el periodo elegido contra el periodo comparado."}{" "}
                  En los porcentajes el cambio está en puntos. Pase el cursor sobre una columna para ver sus fechas completas.
                </p>
              </section>
            )}

            <section>
              <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-700">Acumulado del loop</h3>
              <Rejilla>
                <Tarjetita
                  etiqueta="Base" valor={num(bv.cargados)}
                  detalle={bv.resueltos > 0 ? `${num(bv.resueltos)} resueltos por la base · vigente: ${num(bv.vigente)}` : "Contactos cargados"}
                />
                <Tarjetita etiqueta="Gestionados" valor={num(d.foto.gestionados)} detalle={`${pct(d.foto.gestionados, bv.vigente)} ${textoBase(bv.resueltosSinGestion)}`} />
                <Tarjetita etiqueta="Contactados" valor={num(d.foto.contactados)} detalle={`${pct(d.foto.contactados, bv.vigente)} ${textoBase(bv.resueltosSinGestion)}`} />
                <Tarjetita
                  etiqueta="Recuperados" valor={num(d.meta.recuperados)} tono={d.meta.recuperados > 0 ? "verde" : undefined}
                  detalle={`${clientes(n(d.meta.recuperados), num)} · ${pct(d.meta.recuperados, bv.vigente)} ${textoBase(bv.resueltosSinGestion)} · ${q(d.foto.monto_recuperado)}`}
                />
                <Tarjetita etiqueta="Agotados" valor={num(d.foto.agotados)} detalle="Sin más intentos" />
                <Tarjetita etiqueta="Monto pendiente" valor={q(n(d.foto.monto_pendiente))} />
              </Rejilla>
              {bv.resueltosSinGestion > 0 && (
                <p className="mt-2 text-xs text-slate-600">
                  Resueltos por la base (ya no vienen en el archivo): {num(bv.resueltos)}. Los porcentajes usan la base vigente
                  ({num(bv.vigente)} = {num(bv.cargados)} cargados − {num(bv.resueltosSinGestion)} resueltos sin gestión).
                </p>
              )}
            </section>

            <BloquesCampana d={d} />
          </div>
        )}
      </div>
    </Tarjeta>
  );
}
