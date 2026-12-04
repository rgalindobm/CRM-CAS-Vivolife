"use client";

// Reporte diario para Vivolife y exportaciones a Excel. Solo supervisor y administrador.
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { SoloRol } from "@/components/SoloRol";
import { baseVigente, clientes, n, notaGestiones, recuperacionesEfectivas } from "@/components/dashboard/calculos";
import {
  hojaCasos, hojaCupones, hojaGestiones, hojasReporteDiario, paraArchivo, pedirExportacion,
} from "@/components/dashboard/exportaciones";
import { BloquesCampana, Rejilla } from "@/components/dashboard/piezas";
import { OpcionesCampana } from "@/components/navegacion/OpcionesCampana";
import {
  Aviso, Boton, Campo, Cargando, Encabezado, Entrada, Indicador, Modal, Selector, Tarjeta, Vacio, cx, useAvisar,
} from "@/components/ui";
import { campanaPreferida, idsDe, miasPrimero, useMisCampanas } from "@/lib/campanas";
import { useDatos } from "@/lib/datos";
import { descargarExcel } from "@/lib/excel";
import type { HojaExcel } from "@/lib/excel";
import { ESTADOS_CAMPANA, fecha, hoyGT, num, pct, q } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Campana, Dashboard } from "@/lib/tipos";

type CampanaLista = Pick<Campana, "id" | "nombre" | "tipo" | "estado" | "campos_extra" | "usa_cupones">;
interface OpcionAsesor {
  id: string;
  nombre: string;
}

function textoBase(resueltosSinGestion: number): string {
  return resueltosSinGestion > 0 ? "de la base vigente" : "de la base";
}

function etiquetaCampana(c: CampanaLista): string {
  return c.estado === "activa" ? c.nombre : `${c.nombre} (${ESTADOS_CAMPANA[c.estado].etiqueta.toLowerCase()})`;
}

// ---------------------------------------------------------------- reporte diario
function ReporteDiario({ campanas, mias, campanaInicial }: {
  campanas: CampanaLista[]; mias: Set<string>; campanaInicial: string;
}) {
  const avisar = useAvisar();
  const [hoy] = useState(() => hoyGT());
  const [campanaId, setCampanaId] = useState(campanaInicial);
  const [dia, setDia] = useState(hoy);
  const [descargando, setDescargando] = useState(false);

  const { datos, cargando, error, recargar } = useDatos(async () => {
    if (!campanaId || !dia) return null;
    const { data, error: e } = await supabase().rpc("crm_dashboard", {
      p_campana: campanaId, p_asesor: null, p_desde: dia, p_hasta: dia,
    });
    if (e) throw e;
    return data as Dashboard;
  }, [campanaId, dia]);

  // No se muestran números de otra campaña u otro día mientras llega la respuesta.
  const d = datos && datos.campana.id === campanaId && datos.filtros.desde === dia ? datos : null;

  async function descargar() {
    setDescargando(true);
    try {
      const exp = await pedirExportacion({ campana: campanaId, tipo: "reporte_diario", desde: dia, hasta: dia, asesor: null });
      await descargarExcel(`Reporte-${paraArchivo(exp.campana)}-${dia}.xlsx`, hojasReporteDiario(exp, dia));
      avisar(`Reporte descargado: ${num(exp.filas.length)} gestiones del día`, "exito");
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

  return (
    <Tarjeta titulo="Reporte diario para Vivolife">
      <div className="flex flex-wrap items-end gap-3">
        <Campo etiqueta="Campaña" className="w-full sm:mb-5 sm:w-80">
          <Selector value={campanaId} onChange={(e) => setCampanaId(e.target.value)}>
            <OpcionesCampana campanas={campanas} mias={mias} etiqueta={etiquetaCampana} />
          </Selector>
        </Campo>
        <Campo etiqueta="Fecha" className="w-full sm:w-44" ayuda={dia ? fecha(dia) : "Elija una fecha"}>
          <Entrada type="date" value={dia} max={hoy} onChange={(e) => setDia(e.target.value)} />
        </Campo>
        {dia !== hoy && <Boton variante="fantasma" className="sm:mb-5" onClick={() => setDia(hoy)}>Hoy</Boton>}
        <Boton tamano="lg" className="w-full sm:mb-5 sm:ml-auto sm:w-auto" cargando={descargando} disabled={!campanaId || !dia} onClick={descargar}>
          Descargar reporte diario (Excel)
        </Boton>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        El archivo trae tres hojas: Resumen (los mismos números de esta pantalla), Gestiones del día y Por ejecutivo. Cada
        descarga queda registrada en el historial.
      </p>

      <div className="mt-5">
        {!dia ? (
          <Vacio titulo="Elija una fecha" />
        ) : error ? (
          <Aviso tipo="error">
            {error}{" "}
            <button type="button" className="ml-2 min-h-11 font-semibold underline" onClick={recargar}>Reintentar</button>
          </Aviso>
        ) : !d || !rec || !bv ? (
          <Cargando texto="Calculando el reporte…" />
        ) : (
          <div className={cx("space-y-5 transition-opacity", cargando && "opacity-60")} aria-busy={cargando}>
            <section>
              <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-700">
                {dia === hoy ? "Hoy" : "Día"} · {fecha(dia)}
              </h3>
              <Rejilla>
                <Indicador etiqueta="Gestiones del día" valor={num(d.periodo.gestiones)} detalle={`${num(d.periodo.casos_gestionados)} ${d.periodo.casos_gestionados === 1 ? "cliente llamado" : "clientes llamados"}`} />
                <Indicador
                  etiqueta="Clientes contactados" valor={num(d.periodo.casos_contactados)}
                  detalle={`${pct(d.periodo.casos_contactados, d.periodo.casos_gestionados)} de los llamados`}
                />
                <Indicador
                  etiqueta="Compromisos de pago" valor={num(compromisos)}
                  detalle={`${clientes(compromisos, num)} con compromiso${notaGestiones(gestionesCompromiso, compromisos, "compromiso", num)} · ${q(d.periodo.monto_comprometido)}`}
                />
                <Indicador
                  etiqueta="Recuperaciones efectivas" valor={num(rec.cantidad)} tono={rec.cantidad > 0 ? "verde" : undefined}
                  detalle={`${clientes(rec.cantidad, num)} · ${q(rec.monto)} · ${num(rec.porGestion)} por gestión${notaGestiones(rec.gestionesExito, rec.porGestion, "pago", num)} / ${num(rec.porBase)} confirmados por la base`}
                />
                <Indicador etiqueta="Casos pendientes" valor={num(d.foto.pendientes)} detalle="Al momento de consultar" />
                <Indicador etiqueta="Sin contacto" valor={num(d.foto.sin_contacto)} detalle="Llamados que no han contestado" />
              </Rejilla>
              {d.periodo.gestiones === 0 && (
                <Aviso tipo="alerta" className="mt-3">No hay gestiones registradas en esta campaña el {fecha(dia)}.</Aviso>
              )}
            </section>

            <section>
              <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-700">Acumulado de la campaña</h3>
              <Rejilla>
                <Indicador
                  etiqueta="Base" valor={num(bv.cargados)}
                  detalle={bv.resueltos > 0 ? `${num(bv.resueltos)} resueltos por la base · vigente: ${num(bv.vigente)}` : "Contactos cargados"}
                />
                <Indicador etiqueta="Gestionados" valor={num(d.foto.gestionados)} detalle={`${pct(d.foto.gestionados, bv.vigente)} ${textoBase(bv.resueltosSinGestion)}`} />
                <Indicador etiqueta="Contactados" valor={num(d.foto.contactados)} detalle={`${pct(d.foto.contactados, bv.vigente)} ${textoBase(bv.resueltosSinGestion)}`} />
                <Indicador
                  etiqueta="Recuperados" valor={num(d.meta.recuperados)} tono={d.meta.recuperados > 0 ? "verde" : undefined}
                  detalle={`${clientes(n(d.meta.recuperados), num)} · ${pct(d.meta.recuperados, bv.vigente)} ${textoBase(bv.resueltosSinGestion)} · ${q(d.foto.monto_recuperado)}`}
                />
                <Indicador etiqueta="Agotados" valor={num(d.foto.agotados)} detalle="Sin más intentos" />
                <Indicador etiqueta="Monto pendiente" valor={q(n(d.foto.monto_pendiente))} />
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

// ---------------------------------------------------------------- exportar a Excel
type TipoExport = "gestiones" | "casos" | "cupones";
const TIPOS: { valor: TipoExport; etiqueta: string; archivo: string }[] = [
  { valor: "gestiones", etiqueta: "Gestiones", archivo: "Gestiones" },
  { valor: "casos", etiqueta: "Contactos de campaña", archivo: "Contactos" },
  { valor: "cupones", etiqueta: "Cupones", archivo: "Cupones" },
];

function Exportar({ campanas, mias, asesores, campanaInicial }: {
  campanas: CampanaLista[]; mias: Set<string>; asesores: OpcionAsesor[]; campanaInicial: string;
}) {
  const avisar = useAvisar();
  const { esAdmin } = usePerfil();
  const [hoy] = useState(() => hoyGT());
  const [confirmarTodas, setConfirmarTodas] = useState(false);
  const [tipo, setTipo] = useState<TipoExport>("gestiones");
  const [campana, setCampana] = useState(campanaInicial); // "" = todas
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [asesor, setAsesor] = useState("");
  const [trabajando, setTrabajando] = useState(false);
  const [ultima, setUltima] = useState<{ filas: number; archivo: string | null; etiqueta: string } | null>(null);

  const esCupones = tipo === "cupones";
  const conCupones = campanas.filter((c) => c.usa_cupones);
  const opciones = esCupones ? conCupones : campanas;
  // Los cupones siempre se exportan de una campaña concreta.
  const campanaId = esCupones ? (conCupones.some((c) => c.id === campana) ? campana : conCupones[0]?.id ?? "") : campana;
  const rangoInvalido = Boolean(desde && hasta && desde > hasta);
  const bloqueado = rangoInvalido || (esCupones && !campanaId);

  /** El administrador que exporta «Todas» confirma primero: el archivo trae datos de todas las campañas. */
  function pedirExportar() {
    if (esAdmin && !campanaId) setConfirmarTodas(true);
    else void exportar();
  }

  async function exportar() {
    setConfirmarTodas(false);
    setTrabajando(true);
    setUltima(null);
    try {
      const exp = await pedirExportacion({
        campana: campanaId || null,
        tipo,
        desde: esCupones ? null : desde,
        hasta: esCupones ? null : hasta,
        asesor: esCupones ? null : asesor,
      });
      const def = TIPOS.find((t) => t.valor === tipo) ?? TIPOS[0];
      if (exp.filas.length === 0) {
        setUltima({ filas: 0, archivo: null, etiqueta: def.etiqueta });
        return;
      }
      let hoja: HojaExcel;
      if (tipo === "gestiones") hoja = hojaGestiones(exp.filas);
      else if (tipo === "cupones") hoja = hojaCupones(exp.filas);
      else {
        const etiquetas: Record<string, string> = {};
        for (const c of campanas) {
          if (campanaId && c.id !== campanaId) continue;
          for (const x of c.campos_extra ?? []) etiquetas[x.clave] ??= x.etiqueta;
        }
        hoja = hojaCasos(exp.filas, etiquetas);
      }
      const archivo = `${def.archivo}-${paraArchivo(exp.campana ?? "Todas")}-${hoy}.xlsx`;
      await descargarExcel(archivo, [hoja]);
      setUltima({ filas: exp.filas.length, archivo, etiqueta: def.etiqueta });
    } catch (e) {
      avisar(mensajeError(e), "error");
    } finally {
      setTrabajando(false);
    }
  }

  return (
    <Tarjeta titulo="Exportar a Excel">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Campo etiqueta="Qué exportar">
          <Selector value={tipo} onChange={(e) => { setTipo(e.target.value as TipoExport); setUltima(null); }}>
            {TIPOS.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta}</option>)}
          </Selector>
        </Campo>
        <Campo etiqueta="Campaña">
          <Selector value={campanaId} onChange={(e) => setCampana(e.target.value)} disabled={esCupones && conCupones.length === 0}>
            {!esCupones && <option value="">Todas</option>}
            {esCupones && conCupones.length === 0 && <option value="">Ninguna campaña usa cupones</option>}
            <OpcionesCampana campanas={opciones} mias={mias} etiqueta={etiquetaCampana} />
          </Selector>
        </Campo>
        {!esCupones && (
          <>
            <Campo etiqueta="Desde (opcional)" ayuda={desde ? fecha(desde) : undefined}>
              <Entrada type="date" value={desde} max={hasta || undefined} onChange={(e) => setDesde(e.target.value)} />
            </Campo>
            <Campo etiqueta="Hasta (opcional)" ayuda={hasta ? fecha(hasta) : undefined}>
              <Entrada type="date" value={hasta} min={desde || undefined} onChange={(e) => setHasta(e.target.value)} />
            </Campo>
            <Campo etiqueta="Ejecutivo (opcional)">
              <Selector value={asesor} onChange={(e) => setAsesor(e.target.value)}>
                <option value="">Todos</option>
                {asesores.map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}
              </Selector>
            </Campo>
          </>
        )}
      </div>

      <p className="mt-2 text-xs text-slate-500">
        {tipo === "gestiones" && "Una fila por llamada registrada. Sin fechas se exportan todas las gestiones."}
        {tipo === "casos" && "Una fila por contacto en la campaña, con su estado y los datos adicionales de la base. Las fechas filtran por la última gestión; sin fechas se exportan todos."}
        {tipo === "cupones" && "Todos los cupones de la campaña con su estado, contacto y canje."}
      </p>
      {rangoInvalido && <Aviso tipo="error" className="mt-3">La fecha &quot;desde&quot; no puede ser posterior a la fecha &quot;hasta&quot;.</Aviso>}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Boton cargando={trabajando} disabled={bloqueado} onClick={pedirExportar}>Exportar a Excel</Boton>
        <p className="text-xs text-slate-500">Cada exportación queda registrada en el historial (quién, qué y cuándo).</p>
      </div>

      {ultima && ultima.filas > 0 && (
        <Aviso tipo="exito" className="mt-4">
          Se exportaron <strong>{num(ultima.filas)}</strong> {ultima.filas === 1 ? "fila" : "filas"} de {ultima.etiqueta.toLowerCase()} en{" "}
          <span className="font-medium">{ultima.archivo}</span>.
        </Aviso>
      )}
      {ultima && ultima.filas === 0 && (
        <Aviso tipo="alerta" className="mt-4">
          Se exportaron 0 filas: no hay {ultima.etiqueta.toLowerCase()} con esos filtros, así que no se generó ningún archivo.
        </Aviso>
      )}

      <Modal
        abierto={confirmarTodas} titulo="¿Exportar todas las campañas?" onCerrar={() => setConfirmarTodas(false)}
        pie={
          <>
            <Boton variante="secundario" onClick={() => setConfirmarTodas(false)}>Cancelar</Boton>
            <Boton onClick={() => void exportar()}>Sí, exportar todas</Boton>
          </>
        }
      >
        <p className="text-sm text-slate-800">
          Va a exportar <strong>{(TIPOS.find((t) => t.valor === tipo)?.etiqueta ?? "datos").toLowerCase()}</strong> de{" "}
          <strong>todas las campañas</strong>
          {desde || hasta ? ` (${[desde && `desde ${fecha(desde)}`, hasta && `hasta ${fecha(hasta)}`].filter(Boolean).join(" ")})` : " sin filtro de fechas"}
          {asesor ? `, solo de ${asesores.find((a) => a.id === asesor)?.nombre ?? "el ejecutivo elegido"}` : ""}.
        </p>
        <p className="mt-2 text-sm text-slate-700">
          El archivo puede ser grande y trae datos personales de clientes (nombres y teléfonos). La exportación queda
          registrada en el historial. Si solo necesita una campaña, cancele y elíjala en «Campaña».
        </p>
      </Modal>
    </Tarjeta>
  );
}

// ---------------------------------------------------------------- pantalla
function Reportes() {
  const campanaUrl = useSearchParams().get("campana");
  const mis = useMisCampanas();

  const { datos, cargando, error, recargar } = useDatos(async () => {
    const sb = supabase();
    const [campanas, usuarios] = await Promise.all([
      sb.from("crm_campanas").select("id, nombre, tipo, estado, campos_extra, usa_cupones").order("nombre"),
      sb.from("crm_usuarios").select("id, nombre").eq("activo", true).order("nombre"),
    ]);
    if (campanas.error) throw campanas.error;
    if (usuarios.error) throw usuarios.error;
    return {
      campanas: (campanas.data ?? []) as CampanaLista[],
      asesores: (usuarios.data ?? []) as OpcionAsesor[],
    };
  }, []);

  // Se espera también a "Mis campañas" para elegir bien la campaña inicial.
  if (!datos || (mis.cargando && !mis.error)) {
    if (error) {
      return (
        <Aviso tipo="error">
          {error} <button type="button" className="ml-2 font-semibold underline" onClick={recargar}>Reintentar</button>
        </Aviso>
      );
    }
    return cargando ? <Cargando /> : null;
  }
  if (datos.campanas.length === 0) {
    return <Vacio titulo="Todavía no hay campañas">Cuando exista una campaña podrá generar su reporte y sus exportaciones.</Vacio>;
  }

  const mias = idsDe(mis.campanas);
  const campanas = miasPrimero(datos.campanas, mias);
  // Si solo ve una campaña, esa; si no, la de la dirección, luego una suya activa.
  const inicial =
    campanas.find((c) => c.id === campanaUrl) ??
    campanaPreferida(campanas, mias) ??
    campanas[0];

  return (
    <div className="space-y-5">
      {/* La clave reinicia la selección si se llega con otra campaña en la dirección. */}
      <ReporteDiario key={`r-${inicial.id}`} campanas={campanas} mias={mias} campanaInicial={inicial.id} />
      <Exportar key={`e-${inicial.id}`} campanas={campanas} mias={mias} asesores={datos.asesores} campanaInicial={inicial.id} />
    </div>
  );
}

export default function PaginaReportes() {
  return (
    <SoloRol roles={["supervisor", "admin"]}>
      <Encabezado titulo="Reportes" descripcion="Reporte diario para Vivolife y exportaciones a Excel." />
      <Suspense fallback={<Cargando />}>
        <Reportes />
      </Suspense>
    </SoloRol>
  );
}
