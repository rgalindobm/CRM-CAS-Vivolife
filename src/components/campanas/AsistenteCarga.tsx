"use client";

// Carga de una base Excel/CSV a una campaña: archivo → columnas → revisión → carga por lotes → resumen.
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent, ReactNode } from "react";
import type { CampanaArchivable } from "@/components/admin/tiposArchivado";
import {
  Aviso, Boton, Cargando, Casilla, Encabezado, Indicador, Insignia, Modal, Selector, Tabla, Tarjeta, Td, Th, Vacio, cx, useAvisar,
} from "@/components/ui";
import { aplicarPlan, prepararResumen } from "@/lib/asistenteCarga";
import type { PlanCarga, RespuestaAsistente, ResumenAsistente } from "@/lib/asistenteCarga";
import { CAMPOS_BASE, PROHIBIDOS, TAMANO_LOTE, clavesDeFilas, detectarMapeo, mensajeArchivoIlegible, validarBase } from "@/lib/carga";
import type { CampoBase, FilaValidada, Mapeo, OpcionesCarga } from "@/lib/carga";
import { useDatos } from "@/lib/datos";
import { leerLibro, normalizar } from "@/lib/excel";
import type { Celda, Hoja } from "@/lib/excel";
import { ESTADOS_TARJETA, fecha, num, q, telefono } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { CampoExtra, FilaBase, PreviaCarga, ResultadoLoteCarga, ResumenCarga } from "@/lib/tipos";
import { leerCampana } from "./datos";

type Destino = NonNullable<Mapeo["columnas"][number]>;
type Fase = "preparar" | "cargando" | "error" | "listo";

/**
 * Asistente de IA: interpreta el archivo a partir de un resumen enmascarado.
 * `enviado` es exactamente lo que salió hacia la IA (para «Ver lo enviado»).
 */
type EstadoIA =
  | { fase: "inactivo" }
  | { fase: "consultando"; enviado: ResumenAsistente }
  | { fase: "listo"; enviado: ResumenAsistente; plan: PlanCarga }
  | { fase: "no_disponible"; enviado: ResumenAsistente | null; detalle: string | null }
  | { fase: "omitido"; enviado: ResumenAsistente | null };

const FILAS_VISTA = 20;
const MAX_OBSERVACIONES = 100;
/** Máximo de ID bloqueados que se guardan para mostrar (el servidor devuelve hasta 200 por lote). */
const MAX_BLOQUEADOS_IDS = 1000;
const ESPERA_IA_MS = 120_000;
const SIN_OPCIONES: OpcionesCarga = {};
const FORMATOS_FECHA: Record<NonNullable<OpcionesCarga["formatoFecha"]>, string> = {
  "dd/mm/aaaa": "día/mes/año",
  "mm/dd/aaaa": "mes/día/año",
  "aaaa-mm-dd": "año-mes-día",
};

/** Pide el plan a la función crm-asistente-carga. Nunca lanza: si algo falla, se usa el lector estándar. */
async function pedirPlan(resumen: ResumenAsistente): Promise<RespuestaAsistente | { rechazado: string }> {
  try {
    const { data, error } = await supabase().functions.invoke("crm-asistente-carga", { body: resumen, timeout: ESPERA_IA_MS });
    if (error) {
      // La función respondió con error antes de consultar a la IA (sesión, permiso, solicitud).
      let mensaje = "No se pudo consultar al asistente";
      try {
        const contexto = (error as { context?: Response }).context;
        const cuerpo = contexto ? await contexto.json() : null;
        if (typeof cuerpo?.error === "string") mensaje = cuerpo.error;
      } catch {
        /* se usa el mensaje genérico */
      }
      return { rechazado: mensaje };
    }
    const r = data as Partial<{ configurado: boolean; plan: PlanCarga; error: string }> | null;
    if (r?.configurado === false) return { configurado: false };
    if (r?.configurado === true && r.plan && Array.isArray(r.plan.columnas)) return { configurado: true, plan: r.plan };
    return { configurado: true, error: typeof r?.error === "string" ? r.error : "Respuesta no válida del asistente" };
  } catch (e) {
    return { rechazado: mensajeError(e) };
  }
}

interface Envio {
  cargaId: string | null;
  archivo: string;
  baseCompleta: boolean;
  filas: FilaBase[];
  /** Filas que el navegador descartó (con error y duplicadas): se informan al servidor para el historial. */
  invalidosPrevios: number;
  duplicadosPrevios: number;
  /** Lotes ya guardados en el servidor. */
  hechos: number;
  /** ID de los contactos que están en otra campaña que quien carga no administra (acumulados de cada lote). */
  bloqueadosIds: string[];
}

function aDestino(valor: string): Destino | null {
  if (valor.startsWith("extra:") && valor.length > 6) return valor as Destino;
  return CAMPOS_BASE.find((c) => c.campo === valor)?.campo ?? null;
}

function textoCelda(v: Celda): string {
  if (v === null) return "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : fecha(v.toISOString().slice(0, 10));
  return String(v);
}

function valorLimpio(f: FilaValidada, d: Destino): string {
  if (d.startsWith("extra:")) return String(f.datos.extra?.[d.slice(6)] ?? "");
  switch (d as CampoBase) {
    case "telefono": return f.datos.telefono ? telefono(f.datos.telefono) : "";
    case "telefono2": return f.datos.telefono2 ? telefono(f.datos.telefono2) : "";
    case "vencimiento": return f.datos.vencimiento ? fecha(f.datos.vencimiento) : "";
    case "monto_pendiente": return f.datos.monto_pendiente ? q(f.datos.monto_pendiente) : "";
    case "estado_tarjeta": return f.datos.estado_tarjeta ? ESTADOS_TARJETA[f.datos.estado_tarjeta] : "";
    default: return f.datos[d as Exclude<CampoBase, "telefono" | "telefono2" | "vencimiento" | "monto_pendiente" | "estado_tarjeta">] ?? "";
  }
}

/** Qué salió hacia la IA, para auditoría: el JSON exacto que se envió. */
function LineaEnviado({ enviado }: { enviado: ResumenAsistente }) {
  return (
    <details className="mt-2 text-xs text-slate-500">
      <summary className="cursor-pointer">
        Se enviaron a la IA solo los encabezados y 5 filas de muestra con los datos personales ocultos.{" "}
        <span className="font-semibold text-blue-700 underline">Ver lo enviado</span>
      </summary>
      <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-700 ring-1 ring-slate-200">
        {JSON.stringify(enviado, null, 2)}
      </pre>
    </details>
  );
}

export function AsistenteCarga({ campanaId }: { campanaId: string }) {
  const { datos, cargando, error } = useDatos(() => leerCampana(campanaId), [campanaId]);
  const { esAdmin } = usePerfil();

  if (error) return <><Encabezado titulo="Cargar base" /><Aviso tipo="error">{error}</Aviso></>;
  if (cargando) return <Cargando texto="Cargando campaña…" />;
  if (!datos) {
    return (
      <>
        <Encabezado titulo="Cargar base" />
        <Vacio titulo="Campaña no encontrada">
          {esAdmin
            ? "Revise el enlace. Si la campaña fue archivada, encienda «Mostrar archivados» y restáurela antes de cargar."
            : "Revise el enlace o vuelva a la lista de campañas."}
        </Vacio>
      </>
    );
  }
  const campana: CampanaArchivable = datos;
  if (campana.archivada) return <CampanaArchivada campana={campana} />;
  return <Asistente key={campana.id} campana={campana} />;
}

/** El servidor rechaza cargas en campañas archivadas: se avisa antes de pedir el archivo. */
function CampanaArchivada({ campana }: { campana: CampanaArchivable }) {
  const router = useRouter();
  const { esAdmin } = usePerfil();
  return (
    <>
      <Encabezado titulo="Cargar base" descripcion={<>Campaña: <strong>{campana.nombre}</strong></>}>
        <Boton variante="secundario" onClick={() => router.push(`/campanas/${campana.id}`)}>Volver a la campaña</Boton>
      </Encabezado>
      <Aviso tipo="alerta">
        <p className="font-semibold">Esta campaña está archivada; restáurela antes de cargar una base.</p>
        <p className="mt-1">
          {esAdmin
            ? "Abra la campaña y use «Restaurar campaña». Después podrá cargar la base."
            : "Pida a un administrador que la restaure."}
        </p>
      </Aviso>
    </>
  );
}

function Asistente({ campana }: { campana: CampanaArchivable }) {
  const router = useRouter();
  const avisar = useAvisar();
  const camposExtra: CampoExtra[] = campana.campos_extra;

  // Paso 1: archivo
  const [archivo, setArchivo] = useState<File | null>(null);
  const [hojas, setHojas] = useState<Hoja[] | null>(null);
  const [hojaIdx, setHojaIdx] = useState(0);
  const [leyendo, setLeyendo] = useState(false);
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null);
  const [sobreZona, setSobreZona] = useState(false);
  // Paso 2: asistente de IA y correcciones del usuario al mapeo (null = usar el sugerido/detectado)
  const [ia, setIa] = useState<EstadoIA>({ fase: "inactivo" });
  /** Número de la consulta vigente: las respuestas de consultas viejas o saltadas se descartan. */
  const consultaIA = useRef(0);
  const [columnasManual, setColumnasManual] = useState<Mapeo["columnas"] | null>(null);
  // Paso 4 y 5
  const [baseCompleta, setBaseCompleta] = useState(false);
  const [fase, setFase] = useState<Fase>("preparar");
  const [progreso, setProgreso] = useState({ lotes: 0, hechos: 0, filas: 0, total: 0 });
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [resumen, setResumen] = useState<ResumenCarga | null>(null);
  const [bloqueadosIds, setBloqueadosIds] = useState<string[]>([]);
  // Base completa: antes de cargar se cuenta cuántos pendientes quedarían resueltos y se pide confirmación.
  const [previa, setPrevia] = useState<PreviaCarga | null>(null);
  const [consultandoPrevia, setConsultandoPrevia] = useState(false);
  const [errorPrevia, setErrorPrevia] = useState<string | null>(null);
  const envio = useRef<Envio | null>(null);
  /** Evita dos envíos a la vez (doble clic): se saltarían o repetirían lotes. */
  const enviando = useRef(false);

  const filas = hojas?.[hojaIdx]?.filas ?? null;
  const planIA = ia.fase === "listo" ? ia.plan : null;
  const aplicado = useMemo(
    () => (filas && planIA ? aplicarPlan(filas, planIA, { campos_extra: camposExtra }) : null),
    [filas, planIA, camposExtra],
  );
  const detectado = useMemo(
    () => (filas && !aplicado ? detectarMapeo(filas, camposExtra) : null),
    [filas, aplicado, camposExtra],
  );
  const base = aplicado?.mapeo ?? detectado;
  const opciones = aplicado?.opciones ?? SIN_OPCIONES;
  const mapeo = useMemo<Mapeo | null>(
    () => (base ? { ...base, columnas: columnasManual ?? base.columnas } : null),
    [base, columnasManual],
  );
  const validacion = useMemo(() => (filas && mapeo ? validarBase(filas, mapeo, opciones) : null), [filas, mapeo, opciones]);

  // Evita cerrar la pestaña a media carga.
  useEffect(() => {
    if (fase !== "cargando") return;
    const avisarSalida = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", avisarSalida);
    return () => window.removeEventListener("beforeunload", avisarSalida);
  }, [fase]);

  async function elegirArchivo(f: File) {
    const nombre = f.name.toLowerCase();
    if (!nombre.endsWith(".xlsx") && !nombre.endsWith(".csv")) {
      setErrorArchivo(
        nombre.endsWith(".xls")
          ? "El formato .xls antiguo no se admite. Abra el archivo en Excel y guárdelo como .xlsx o .csv."
          : "Elija un archivo de Excel (.xlsx) o CSV (.csv).",
      );
      return;
    }
    setLeyendo(true);
    setErrorArchivo(null);
    let leido: { libro: Hoja[]; idx: number } | null = null;
    try {
      const libro = await leerLibro(f);
      const idx = Math.max(0, libro.findIndex((h) => h.filas.length > 1));
      setArchivo(f);
      setHojas(libro);
      setHojaIdx(idx);
      setColumnasManual(null);
      setBaseCompleta(false);
      leido = { libro, idx };
    } catch (e) {
      setErrorArchivo(mensajeArchivoIlegible(e));
    } finally {
      setLeyendo(false);
    }
    if (leido) await interpretarConIA(leido.libro[leido.idx], f.name);
  }

  /** Envía a la IA solo el resumen enmascarado de la hoja y aplica su plan si responde. */
  async function interpretarConIA(hoja: Hoja | undefined, nombreArchivo: string) {
    const id = ++consultaIA.current;
    if (!hoja || hoja.filas.length < 2) {
      setIa({ fase: "inactivo" });
      return;
    }
    const enviado = prepararResumen(hoja.filas, campana, { archivo: nombreArchivo, hoja: hoja.nombre });
    setIa({ fase: "consultando", enviado });
    const r = await pedirPlan(enviado);
    if (id !== consultaIA.current) return; // se saltó, o cambió el archivo o la hoja
    setColumnasManual(null);
    if ("rechazado" in r) setIa({ fase: "no_disponible", enviado: null, detalle: r.rechazado });
    else if (!r.configurado) setIa({ fase: "no_disponible", enviado: null, detalle: null });
    else if ("plan" in r) setIa({ fase: "listo", enviado, plan: r.plan });
    else setIa({ fase: "no_disponible", enviado, detalle: r.error });
  }

  function usarLectorEstandar() {
    consultaIA.current++;
    setColumnasManual(null);
    setIa((antes) => ({ fase: "omitido", enviado: antes.fase === "consultando" ? antes.enviado : null }));
  }

  function cambiarHoja(idx: number) {
    setHojaIdx(idx);
    setColumnasManual(null);
    if (archivo) void interpretarConIA(hojas?.[idx], archivo.name);
  }

  function alSoltar(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setSobreZona(false);
    const f = e.dataTransfer.files?.[0];
    if (f && !leyendo) void elegirArchivo(f);
  }

  function etiquetaDestino(d: Destino): string {
    if (d.startsWith("extra:")) {
      const clave = d.slice(6);
      return `Extra: ${camposExtra.find((x) => x.clave === clave)?.etiqueta ?? clave}`;
    }
    return CAMPOS_BASE.find((c) => c.campo === d)?.etiqueta ?? d;
  }

  function nombreColumna(i: number): string {
    return mapeo?.encabezados[i] || `Columna ${i + 1} (sin título)`;
  }

  function cambiarColumna(col: number, valor: string) {
    if (!mapeo) return;
    const destino = aDestino(valor);
    const nuevas = [...mapeo.columnas];
    if (destino) {
      // Un campo solo puede venir de una columna: se quita de la que lo tenía.
      const otra = nuevas.findIndex((c, i) => c === destino && i !== col);
      if (otra >= 0) {
        nuevas[otra] = null;
        avisar(
          `La columna «${nombreColumna(otra)}» del archivo ya no se carga (ahora «${etiquetaDestino(destino)}» viene de «${nombreColumna(col)}»).`,
          "info",
        );
      }
    }
    nuevas[col] = destino;
    setColumnasManual(nuevas);
  }

  async function enviar() {
    const e = envio.current;
    if (!e || enviando.current) return;
    enviando.current = true;
    setFase("cargando");
    setErrorCarga(null);
    const sb = supabase();
    const lotes = Math.ceil(e.filas.length / TAMANO_LOTE);
    try {
      if (!e.cargaId) {
        const { data, error } = await sb.rpc("crm_carga_iniciar", {
          p_campana: campana.id, p_archivo: e.archivo, p_base_completa: e.baseCompleta,
          p_invalidos_previos: e.invalidosPrevios, p_duplicados_previos: e.duplicadosPrevios,
        });
        if (error) throw error;
        e.cargaId = data as string;
      }
      while (e.hechos < lotes) {
        const desde = e.hechos * TAMANO_LOTE;
        const { data: lote, error } = await sb.rpc("crm_carga_lote", { p_carga: e.cargaId, p_filas: e.filas.slice(desde, desde + TAMANO_LOTE) });
        if (error) throw error;
        const ids = (lote as ResultadoLoteCarga | null)?.bloqueados_ids ?? [];
        for (const id of ids) {
          if (e.bloqueadosIds.length >= MAX_BLOQUEADOS_IDS) break;
          if (typeof id === "string" && !e.bloqueadosIds.includes(id)) e.bloqueadosIds.push(id);
        }
        e.hechos += 1;
        setProgreso({ lotes, hechos: e.hechos, filas: Math.min(e.hechos * TAMANO_LOTE, e.filas.length), total: e.filas.length });
      }
      const { data, error } = await sb.rpc("crm_carga_finalizar", { p_carga: e.cargaId });
      if (error) throw error;
      envio.current = null;
      setResumen(data as ResumenCarga);
      setBloqueadosIds(e.bloqueadosIds);
      setFase("listo");
    } catch (err) {
      // El envío queda guardado: «Reintentar» sigue desde el lote que falló.
      setErrorCarga(mensajeError(err));
      setFase("error");
    } finally {
      enviando.current = false;
    }
  }

  /** Filas válidas y no duplicadas: lo único que se envía al servidor. */
  function filasAEnviar(): FilaBase[] {
    return validacion ? validacion.filas.filter((f) => f.errores.length === 0 && !f.duplicada).map((f) => f.datos) : [];
  }

  async function iniciar() {
    if (fase !== "preparar" || envio.current || !validacion || !archivo || consultandoPrevia) return;
    const aEnviar = filasAEnviar();
    if (aEnviar.length === 0) return;
    if (!baseCompleta) return comenzar(aEnviar);
    // Base completa: primero se cuenta cuántos pendientes se resolverían, y se confirma con ese número.
    setConsultandoPrevia(true);
    setErrorPrevia(null);
    const { data, error } = await supabase().rpc("crm_carga_previa", { p_campana: campana.id, p_claves: clavesDeFilas(aEnviar) });
    setConsultandoPrevia(false);
    if (error) {
      setErrorPrevia(`No se pudo calcular cuántos casos quedarían resueltos: ${mensajeError(error)}`);
      return;
    }
    const p = (data ?? {}) as Partial<PreviaCarga>;
    setPrevia({ pendientes: Number(p.pendientes) || 0, se_resolverian: Number(p.se_resolverian) || 0 });
  }

  function comenzar(aEnviar: FilaBase[]) {
    if (fase !== "preparar" || envio.current || !validacion || !archivo || aEnviar.length === 0) return;
    setPrevia(null);
    envio.current = {
      cargaId: null, archivo: archivo.name, baseCompleta, filas: aEnviar, hechos: 0,
      invalidosPrevios: validacion.conError, duplicadosPrevios: validacion.duplicadas, bloqueadosIds: [],
    };
    setProgreso({ lotes: Math.ceil(aEnviar.length / TAMANO_LOTE), hechos: 0, filas: 0, total: aEnviar.length });
    void enviar();
  }

  function reiniciar() {
    envio.current = null;
    consultaIA.current++;
    setIa({ fase: "inactivo" });
    setArchivo(null);
    setHojas(null);
    setHojaIdx(0);
    setColumnasManual(null);
    setBaseCompleta(false);
    setErrorArchivo(null);
    setErrorCarga(null);
    setResumen(null);
    setBloqueadosIds([]);
    setPrevia(null);
    setErrorPrevia(null);
    setProgreso({ lotes: 0, hechos: 0, filas: 0, total: 0 });
    setFase("preparar");
  }

  const encabezado = (
    <Encabezado titulo="Cargar base" descripcion={<>Campaña: <strong>{campana.nombre}</strong></>}>
      <Boton variante="secundario" disabled={fase === "cargando"} onClick={() => router.push(`/campanas/${campana.id}`)}>
        Volver a la campaña
      </Boton>
    </Encabezado>
  );

  // ---------------------------------------------------------------- Paso 6: resumen
  if (fase === "listo" && resumen) {
    const entraron = resumen.nuevos + resumen.actualizados + resumen.reactivados;
    const bloqueados = resumen.bloqueados ?? 0;
    const resueltos = resumen.resueltos ?? 0;
    return (
      <>
        {encabezado}
        <Tarjeta titulo={entraron > 0 ? "Base cargada" : "No se cargó ningún contacto"}>
          {entraron > 0 ? (
            <Aviso tipo="exito">
              Se procesaron {num(resumen.filas)} filas de <strong>{archivo?.name}</strong>: {num(entraron)}{" "}
              {entraron === 1 ? "contacto entró o se actualizó" : "contactos entraron o se actualizaron"} en la campaña.
              El historial de llamadas no se modificó.
            </Aviso>
          ) : (
            <Aviso tipo="alerta">
              <p className="font-semibold">Ninguna fila de {archivo?.name ?? "el archivo"} entró a la campaña.</p>
              <p className="mt-1">
                {bloqueados > 0
                  ? `Los contactos que ya están en una campaña que usted no administra no se corrigen en el archivo: pida a un administrador que los cargue.${(resumen.invalidos ?? 0) > 0 ? " Las filas con error sí debe corregirlas en el archivo." : ""}`
                  : "Revise abajo por qué se dejaron fuera, corrija el archivo y vuelva a cargarlo."}
              </p>
            </Aviso>
          )}

          {bloqueados > 0 && (
            <Aviso tipo="alerta" className="mt-3">
              <p className="font-semibold">
                {num(bloqueados)} {bloqueados === 1 ? "contacto no se cargó porque ya está" : "contactos no se cargaron porque ya están"} en
                otra campaña que usted no administra.
              </p>
              <p className="mt-1">Pida a un administrador que cargue estos contactos.</p>
              {bloqueadosIds.length > 0 && (
                <>
                  <p className="mt-2 text-xs font-medium">
                    {bloqueadosIds.length < bloqueados
                      ? `ID de suscripción o teléfono (primeros ${num(bloqueadosIds.length)} de ${num(bloqueados)}):`
                      : "ID de suscripción o teléfono:"}
                  </p>
                  <ul className="mt-1 flex max-h-48 flex-wrap gap-x-3 gap-y-1 overflow-y-auto rounded-md bg-white/70 p-2 font-mono text-xs text-slate-800 ring-1 ring-inset ring-amber-200">
                    {bloqueadosIds.map((id) => <li key={id} className="break-all">{id}</li>)}
                  </ul>
                </>
              )}
            </Aviso>
          )}

          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Indicador etiqueta="Filas del archivo" valor={num(resumen.filas)} detalle="Filas con datos debajo de los encabezados" />
            <Indicador etiqueta="Nuevos" valor={num(resumen.nuevos)} detalle="Contactos que entran a la campaña" tono={resumen.nuevos > 0 ? "verde" : undefined} />
            <Indicador etiqueta="Actualizados" valor={num(resumen.actualizados)} detalle="Ya estaban; se actualizaron sus datos" />
            <Indicador etiqueta="Reactivados" valor={num(resumen.reactivados)} detalle="Estaban resueltos y volvieron a venir pendientes" />
            <Indicador etiqueta="Duplicados" valor={num(resumen.duplicados)} detalle="Repetidos; no se cargaron dos veces" tono={resumen.duplicados > 0 ? "ambar" : undefined} />
            <Indicador etiqueta="Con error" valor={num(resumen.invalidos)} detalle="Sin nombre, o sin ID ni teléfono" tono={resumen.invalidos > 0 ? "rojo" : undefined} />
            <Indicador
              etiqueta="Bloqueados" valor={num(bloqueados)} detalle="En otra campaña que usted no administra"
              tono={bloqueados > 0 ? "ambar" : undefined}
            />
            <Indicador
              etiqueta="Resueltos" valor={num(resueltos)}
              detalle={baseCompleta ? "Ya no vienen en la base completa" : "Solo con «base completa»"}
            />
          </div>
          <div className="mt-5 flex flex-wrap gap-3">
            {entraron > 0 && (
              <Boton tamano="lg" onClick={() => router.push(`/campanas/${campana.id}#asignacion`)}>Ir a asignación</Boton>
            )}
            <Boton tamano="lg" variante={entraron > 0 ? "secundario" : "primario"} onClick={reiniciar}>Cargar otra base</Boton>
          </div>
        </Tarjeta>
      </>
    );
  }

  // ---------------------------------------------------------------- Paso 5: carga en curso o con error
  if (fase === "cargando" || fase === "error") {
    const porcentaje = progreso.total ? Math.round((100 * progreso.filas) / progreso.total) : 0;
    return (
      <>
        {encabezado}
        <Tarjeta titulo={fase === "cargando" ? "Cargando la base…" : "La carga se detuvo"}>
          <p className="text-sm text-slate-700">
            <strong>{archivo?.name}</strong> · {num(progreso.filas)} de {num(progreso.total)} contactos enviados
            {progreso.lotes > 1 && <> (lote {Math.min(progreso.hechos + (fase === "cargando" ? 1 : 0), progreso.lotes)} de {progreso.lotes})</>}
          </p>
          <div
            className="mt-3 h-4 w-full overflow-hidden rounded-full bg-slate-200" role="progressbar"
            aria-label="Avance de la carga" aria-valuemin={0} aria-valuemax={100} aria-valuenow={porcentaje}
          >
            <div
              className={cx("h-full rounded-full transition-all", fase === "error" ? "bg-amber-500" : "bg-blue-600")}
              style={{ width: `${porcentaje}%` }}
            />
          </div>
          <p className="tabular mt-1 text-right text-xs text-slate-500">{porcentaje}%</p>

          {fase === "cargando" && (
            <p className="mt-3 text-sm text-slate-600">No cierre esta ventana hasta que termine.</p>
          )}

          {fase === "error" && (
            <>
              <Aviso tipo="error" className="mt-3">
                {errorCarga}
                <span className="mt-1 block">Lo enviado hasta ahora quedó guardado. Reintente para continuar desde donde se detuvo.</span>
              </Aviso>
              <div className="mt-4 flex flex-wrap gap-3">
                <Boton tamano="lg" onClick={() => void enviar()}>Reintentar</Boton>
                <Boton tamano="lg" variante="secundario" onClick={reiniciar}>Empezar de nuevo</Boton>
              </div>
              <p className="mt-2 text-xs text-slate-500">
                Si empieza de nuevo y sube el mismo archivo, los contactos ya enviados solo se actualizan; no se duplican.
              </p>
            </>
          )}
        </Tarjeta>
      </>
    );
  }

  // ---------------------------------------------------------------- Pasos 1 a 4
  const columnas = mapeo?.columnas ?? [];
  const tieneNombre = columnas.includes("nombre");
  const tieneClave = columnas.includes("id_suscripcion") || columnas.includes("telefono");
  const mapeoCompleto = tieneNombre && tieneClave;
  const sinFilas = !!validacion && validacion.filas.length === 0;
  // «Teléfono 2» también se muestra cuando sale de una celda con dos teléfonos.
  const telefonosJuntos = opciones.telefonosEnUnaCelda !== undefined && columnas[opciones.telefonosEnUnaCelda] === "telefono";
  const destinosVista: Destino[] = [
    ...CAMPOS_BASE.map((c) => c.campo).filter((c) => columnas.includes(c) || (c === "telefono2" && telefonosJuntos)),
    ...camposExtra.map((x): Destino => `extra:${x.clave}`).filter((d) => columnas.includes(d)),
  ];
  const observaciones = validacion?.filas.filter((f) => f.errores.length > 0 || f.avisos.length > 0) ?? [];
  const primeraFilaDatos = (mapeo?.filaEncabezados ?? 0) + 1;
  /** Mientras la IA interpreta el archivo no se muestran columnas ni revisión. */
  const mapeoVisible = ia.fase === "consultando" ? null : mapeo;
  const sensibles = new Set(aplicado?.sensibles ?? []);
  const compuestoActivo = opciones.nombreCompuesto && columnas[opciones.nombreCompuesto[0]] === "nombre"
    ? opciones.nombreCompuesto
    : null;
  const ajustes: string[] = [];
  if (aplicado) {
    if (compuestoActivo) {
      ajustes.push(`El nombre se arma uniendo ${compuestoActivo.filter((c, k) => k === 0 || !columnas[c]).map((c) => `«${nombreColumna(c)}»`).join(" + ")}.`);
    }
    const t = opciones.telefonosEnUnaCelda;
    if (t !== undefined && columnas[t] === "telefono") {
      ajustes.push(`«${nombreColumna(t)}» trae dos teléfonos en la misma celda: el segundo va a «Teléfono 2».`);
    }
    if (opciones.formatoFecha && columnas.includes("vencimiento")) ajustes.push(`Las fechas se leen como ${FORMATOS_FECHA[opciones.formatoFecha]}.`);
    if (opciones.separadorDecimal && columnas.includes("monto_pendiente")) {
      ajustes.push(`Los montos usan ${opciones.separadorDecimal === "," ? "coma" : "punto"} decimal.`);
    }
    if (planIA?.estado_tarjeta_valores?.length && columnas.includes("estado_tarjeta")) {
      ajustes.push(`Estado de tarjeta: ${planIA.estado_tarjeta_valores.map((e) => `«${e.valor}» = ${ESTADOS_TARJETA[e.estado]}`).join(", ")}.`);
    }
  }

  /** Primer valor con dato de la columna, para reconocerla. */
  function ejemplo(col: number): string {
    if (!filas) return "";
    for (let i = primeraFilaDatos; i < Math.min(filas.length, primeraFilaDatos + 50); i++) {
      const v = filas[i]?.[col] ?? null;
      if (v !== null) return textoCelda(v);
    }
    return "";
  }

  /** Ejemplo y selector de destino de una columna del archivo (se usan en la tabla y en las tarjetas del celular). */
  function columnaVista(titulo: string, i: number): { ejemplo: string; control: ReactNode } {
    const sensible = sensibles.has(i) || PROHIBIDOS.test(normalizar(titulo));
    const sugerencia = aplicado?.sugerencias[i] ?? null;
    // El motivo y la insignia de la IA solo se muestran mientras el destino sigue siendo el que ella sugirió.
    const comoIA = !!aplicado && (columnas[i] ?? null) === (aplicado.mapeo.columnas[i] ?? null);
    const seUneAlNombre = !!compuestoActivo && compuestoActivo.indexOf(i) > 0 && !columnas[i];
    return {
      ejemplo: sensible ? "•••" : ejemplo(i) || "—",
      control: (
        <>
          {sensible ? (
            <Insignia tono="rojo">Dato sensible: no se carga</Insignia>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Selector
                aria-label={`Campo para la columna ${nombreColumna(i)}`} className="w-full md:w-auto md:min-w-52"
                value={columnas[i] ?? ""} onChange={(e) => cambiarColumna(i, e.target.value)}
              >
                <option value="">No cargar</option>
                {CAMPOS_BASE.map((c) => <option key={c.campo} value={c.campo}>{c.etiqueta}</option>)}
                {camposExtra.map((x) => <option key={x.clave} value={`extra:${x.clave}`}>Extra: {x.etiqueta}</option>)}
              </Selector>
              {sugerencia && comoIA && <Insignia tono="azul">Sugerido por IA</Insignia>}
            </div>
          )}
          {seUneAlNombre && <p className="mt-1 text-xs font-medium text-slate-700">Se une a «Nombre»</p>}
          {sugerencia?.motivo && comoIA && <p className="mt-1 max-w-md text-xs text-slate-600">{sugerencia.motivo}</p>}
        </>
      ),
    };
  }

  /** Revisión de una fila: insignia según su estado. */
  function insigniaFila(f: FilaValidada) {
    return f.errores.length > 0 ? <Insignia tono="rojo">Error</Insignia>
      : f.duplicada ? <Insignia tono="ambar">Duplicada</Insignia>
        : f.avisos.length > 0 ? <Insignia tono="ambar">Aviso</Insignia>
          : <Insignia tono="verde">Correcta</Insignia>;
  }

  return (
    <>
      {encabezado}
      <div className="space-y-5">
        <Tarjeta titulo="1. Archivo">
          <label
            onDragOver={(e) => { e.preventDefault(); setSobreZona(true); }}
            onDragLeave={() => setSobreZona(false)}
            onDrop={alSoltar}
            className={cx(
              "flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors",
              "focus-within:border-blue-600 focus-within:bg-blue-50",
              sobreZona ? "border-blue-600 bg-blue-50" : "border-slate-300 bg-slate-50 hover:border-blue-400 hover:bg-blue-50/50",
            )}
          >
            <input
              type="file" accept=".xlsx,.csv" className="sr-only" disabled={leyendo}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = ""; // permite volver a elegir el mismo archivo
                if (f) void elegirArchivo(f);
              }}
            />
            {leyendo ? (
              <span className="text-base font-semibold text-slate-700">Leyendo el archivo…</span>
            ) : archivo ? (
              <>
                <span className="text-base font-semibold text-slate-900">{archivo.name}</span>
                <span className="mt-1 text-sm text-blue-700 underline">Elegir otro archivo</span>
              </>
            ) : (
              <>
                <span className="text-base font-semibold text-slate-900">Elija el archivo o arrástrelo aquí</span>
                <span className="mt-1 text-sm text-slate-600">Excel (.xlsx) o CSV (.csv)</span>
              </>
            )}
          </label>

          {errorArchivo && <Aviso tipo="error" className="mt-3">{errorArchivo}</Aviso>}

          <p className="mt-3 text-sm text-slate-600">
            ¿No tiene el formato?{" "}
            <a href="/plantillas/plantilla-base.xlsx" download className="inline-flex min-h-11 items-center font-semibold text-blue-700 hover:underline">Descargar plantilla</a>
            {" · "}
            <a href="/plantillas/ejemplo-base.xlsx" download className="inline-flex min-h-11 items-center font-semibold text-blue-700 hover:underline">Descargar ejemplo</a>
          </p>

          {hojas && hojas.length > 1 && (
            <label className="mt-4 block max-w-sm">
              <span className="mb-1 block text-sm font-medium text-slate-700">Hoja del libro</span>
              <Selector value={hojaIdx} disabled={leyendo} onChange={(e) => cambiarHoja(Number(e.target.value))}>
                {hojas.map((h, i) => (
                  <option key={i} value={i}>{h.nombre} ({num(Math.max(0, h.filas.length - 1))} filas)</option>
                ))}
              </Selector>
            </label>
          )}
        </Tarjeta>

        {ia.fase === "consultando" && (
          <Tarjeta titulo="2. Columnas">
            <div className="flex flex-wrap items-center gap-3" role="status">
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" aria-hidden />
              <span className="text-sm font-semibold text-slate-800">Interpretando el archivo con IA…</span>
              <Boton variante="secundario" tamano="sm" onClick={usarLectorEstandar}>Usar lector estándar</Boton>
            </div>
            <p className="mt-2 text-xs text-slate-500">Suele tardar menos de un minuto.</p>
            <LineaEnviado enviado={ia.enviado} />
          </Tarjeta>
        )}

        {mapeoVisible && sinFilas && (
          <Aviso tipo="alerta">
            {hojas && hojas.length > 1 ? "Esta hoja no tiene filas con datos. Elija otra hoja." : "El archivo no tiene filas con datos debajo de los encabezados."}
          </Aviso>
        )}

        {mapeoVisible && !sinFilas && (
          <Tarjeta titulo="2. Columnas">
            {ia.fase === "listo" && (
              <div className="mb-3">
                <p className="text-sm text-slate-600">
                  El asistente de IA interpretó el archivo (encabezados en la fila {mapeoVisible.filaEncabezados + 1}).
                  Revise a qué campo va cada columna y corrija lo que haga falta.
                </p>
                <LineaEnviado enviado={ia.enviado} />
                {aplicado && aplicado.advertencias.length > 0 && (
                  <Aviso tipo="alerta" className="mt-3">
                    <ul className="list-disc space-y-1 pl-5">
                      {aplicado.advertencias.map((a, k) => <li key={k}>{a}</li>)}
                    </ul>
                  </Aviso>
                )}
                {ajustes.length > 0 && (
                  <div className="mt-3 text-sm text-slate-700">
                    <span className="font-semibold">Ajustes que se aplican a todas las filas:</span>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5">
                      {ajustes.map((a, k) => <li key={k}>{a}</li>)}
                    </ul>
                  </div>
                )}
              </div>
            )}
            {ia.fase !== "listo" && (
              <div className="mb-3">
                <p className="text-sm text-slate-600">
                  Encabezados leídos de la fila {mapeoVisible.filaEncabezados + 1}. Revise a qué campo va cada columna y corrija lo que haga falta.
                </p>
                {ia.fase === "no_disponible" && (
                  <p className="mt-1 text-xs text-slate-500">
                    Asistente de IA no disponible: se usó el lector estándar.{ia.detalle && <> ({ia.detalle})</>}
                  </p>
                )}
                {ia.fase === "omitido" && (
                  <p className="mt-1 text-xs text-slate-500">
                    Se usó el lector estándar.{" "}
                    <button
                      type="button" className="font-semibold text-blue-700 underline"
                      onClick={() => archivo && void interpretarConIA(hojas?.[hojaIdx], archivo.name)}
                    >
                      Interpretar con IA
                    </button>
                  </p>
                )}
                {(ia.fase === "no_disponible" || ia.fase === "omitido") && ia.enviado && <LineaEnviado enviado={ia.enviado} />}
              </div>
            )}
            {/* Celular: una tarjeta por columna. Pantallas anchas: tabla. */}
            <ul className="space-y-3 md:hidden">
              {mapeoVisible.encabezados.map((titulo, i) => {
                const c = columnaVista(titulo, i);
                return (
                  <li key={i} className="rounded-lg bg-white p-3 ring-1 ring-slate-200">
                    <p className="font-medium text-slate-900">{nombreColumna(i)}</p>
                    <p className="mt-0.5 truncate text-sm text-slate-600">Ejemplo: {c.ejemplo}</p>
                    <div className="mt-2">{c.control}</div>
                  </li>
                );
              })}
            </ul>
            <Tabla className="hidden md:block">
              <thead>
                <tr>
                  <Th>Columna del archivo</Th>
                  <Th>Ejemplo</Th>
                  <Th>Se carga como</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {mapeoVisible.encabezados.map((titulo, i) => {
                  const c = columnaVista(titulo, i);
                  return (
                    <tr key={i}>
                      <Td className="font-medium">{nombreColumna(i)}</Td>
                      <Td className="max-w-56 truncate text-slate-600">{c.ejemplo}</Td>
                      <Td>{c.control}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </Tabla>
            {columnasManual && (
              <Boton variante="fantasma" tamano="sm" className="mt-2" onClick={() => setColumnasManual(null)}>
                {aplicado ? "Volver a lo sugerido por la IA" : "Volver a la detección automática"}
              </Boton>
            )}
            {!mapeoCompleto && (
              <Aviso tipo="error" className="mt-3">
                Para cargar la base indique qué columna es{" "}
                {!tieneNombre && <strong>Nombre</strong>}
                {!tieneNombre && !tieneClave && " y cuál es "}
                {!tieneClave && <><strong>ID de suscripción</strong> o <strong>Teléfono</strong> (al menos una de las dos)</>}.
              </Aviso>
            )}
          </Tarjeta>
        )}

        {mapeoVisible && validacion && !sinFilas && mapeoCompleto && (
          <Tarjeta titulo="3. Revisión">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Indicador etiqueta="Filas válidas" valor={num(validacion.validas)} detalle="Se cargan" tono="verde" />
              <Indicador etiqueta="Con error" valor={num(validacion.conError)} detalle="No se cargan" tono={validacion.conError > 0 ? "rojo" : undefined} />
              <Indicador etiqueta="Duplicadas en el archivo" valor={num(validacion.duplicadas)} detalle="No se cargan" tono={validacion.duplicadas > 0 ? "ambar" : undefined} />
              <Indicador etiqueta="Con avisos" valor={num(validacion.conAviso)} detalle="Se cargan; revise el dato señalado" tono={validacion.conAviso > 0 ? "ambar" : undefined} />
            </div>

            <h3 className="mb-2 mt-5 text-sm font-semibold text-slate-900">
              Así se cargarán los datos (primeras {Math.min(FILAS_VISTA, validacion.filas.length)} filas)
            </h3>
            {/* Celular: una tarjeta por fila con «campo: valor». Pantallas anchas: tabla. */}
            <ul className="space-y-3 md:hidden">
              {validacion.filas.slice(0, FILAS_VISTA).map((f) => (
                <li
                  key={f.fila}
                  className={cx("rounded-lg p-3 ring-1 ring-slate-200", f.errores.length > 0 || f.duplicada ? "bg-slate-50" : "bg-white")}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="tabular text-sm font-semibold text-slate-900">Fila {f.fila}</span>
                    {insigniaFila(f)}
                  </div>
                  <dl className="mt-2 space-y-1 text-sm">
                    {destinosVista.map((d) => (
                      <div key={d} className="flex gap-2">
                        <dt className="w-32 shrink-0 text-slate-600">{etiquetaDestino(d)}</dt>
                        <dd className="min-w-0 break-words text-slate-900">{valorLimpio(f, d) || <span className="text-slate-500">—</span>}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
            <Tabla className="hidden md:block">
              <thead>
                <tr>
                  <Th>Fila</Th>
                  {destinosVista.map((d) => <Th key={d}>{etiquetaDestino(d)}</Th>)}
                  <Th>Revisión</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {validacion.filas.slice(0, FILAS_VISTA).map((f) => (
                  <tr key={f.fila} className={f.errores.length > 0 || f.duplicada ? "bg-slate-50 text-slate-600" : undefined}>
                    <Td className="tabular">{f.fila}</Td>
                    {destinosVista.map((d) => <Td key={d} className="max-w-56 truncate">{valorLimpio(f, d) || <span className="text-slate-500">—</span>}</Td>)}
                    <Td>{insigniaFila(f)}</Td>
                  </tr>
                ))}
              </tbody>
            </Tabla>

            {observaciones.length > 0 && (
              <>
                <h3 className="mb-2 mt-5 text-sm font-semibold text-slate-900">
                  Filas con error o aviso ({num(observaciones.length)})
                </h3>
                <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-lg ring-1 ring-slate-200">
                  {observaciones.slice(0, MAX_OBSERVACIONES).map((f) => (
                    <li key={f.fila} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 text-sm">
                      <span className="tabular w-20 shrink-0 font-semibold text-slate-900">Fila {f.fila}</span>
                      {f.errores.length > 0 ? <Insignia tono="rojo">No se carga</Insignia>
                        : f.duplicada ? <Insignia tono="ambar">No se carga</Insignia>
                          : <Insignia tono="ambar">Aviso</Insignia>}
                      <span className="text-slate-700">{[...f.errores, ...f.avisos].join(" · ")}</span>
                    </li>
                  ))}
                </ul>
                {observaciones.length > MAX_OBSERVACIONES && (
                  <p className="mt-2 text-sm text-slate-600">y {num(observaciones.length - MAX_OBSERVACIONES)} filas más con observaciones.</p>
                )}
              </>
            )}
          </Tarjeta>
        )}

        {mapeoVisible && validacion && !sinFilas && mapeoCompleto && (
          <Tarjeta titulo="4. Cargar">
            <Casilla
              checked={baseCompleta} onChange={(e) => setBaseCompleta(e.target.checked)}
              etiqueta="Esta es la base completa de pendientes: los casos que ya no aparecen se marcan como resueltos"
            />
            <p className="mt-2 text-sm text-slate-600">
              Cargar una base nunca borra el historial: los contactos que ya existen solo se actualizan y conservan sus llamadas.
            </p>
            {(validacion.conError > 0 || validacion.duplicadas > 0) && validacion.validas > 0 && (
              <p className="mt-2 text-sm text-slate-600">
                No se cargan {num(validacion.conError + validacion.duplicadas)} filas (con error o duplicadas); quedarán anotadas en el historial de cargas.
              </p>
            )}
            {errorPrevia && <Aviso tipo="error" className="mt-4">{errorPrevia}</Aviso>}
            {validacion.validas === 0 ? (
              <Aviso tipo="error" className="mt-4">No hay filas válidas para cargar. Corrija el archivo o las columnas.</Aviso>
            ) : (
              <Boton tamano="lg" variante="exito" className="mt-4 w-full sm:w-auto" cargando={consultandoPrevia} onClick={() => void iniciar()}>
                Cargar {num(validacion.validas)} {validacion.validas === 1 ? "contacto" : "contactos"}
              </Boton>
            )}
          </Tarjeta>
        )}

        {previa && validacion && (
          <Modal
            abierto titulo="Cargar como base completa" onCerrar={() => setPrevia(null)}
            pie={
              <>
                <Boton variante="secundario" onClick={() => setPrevia(null)}>Cancelar</Boton>
                {previa.se_resolverian > 0 ? (
                  <Boton variante="peligro" onClick={() => comenzar(filasAEnviar())}>
                    Sí, marcar {num(previa.se_resolverian)} como {previa.se_resolverian === 1 ? "resuelto" : "resueltos"}
                  </Boton>
                ) : (
                  <Boton variante="exito" onClick={() => comenzar(filasAEnviar())}>
                    Cargar {num(validacion.validas)} {validacion.validas === 1 ? "contacto" : "contactos"}
                  </Boton>
                )}
              </>
            }
          >
            {previa.se_resolverian > 0 ? (
              <p className="text-sm text-slate-800">
                Se marcarán como resueltos <strong>{num(previa.se_resolverian)}</strong>{" "}
                {previa.se_resolverian === 1 ? "caso pendiente que no viene" : "casos pendientes que no vienen"} en este archivo
                (de {num(previa.pendientes)}).
              </p>
            ) : (
              <p className="text-sm text-slate-800">
                {previa.pendientes === 0
                  ? "La campaña no tiene casos pendientes: ninguno se marcará como resuelto."
                  : `Los ${num(previa.pendientes)} casos pendientes vienen en este archivo: ninguno se marcará como resuelto.`}
              </p>
            )}
            <p className="mt-2 text-sm text-slate-600">
              No se borra nada: los casos resueltos conservan su historial de llamadas y vuelven a quedar pendientes si llegan en una
              base futura.
            </p>
          </Modal>
        )}
      </div>
    </>
  );
}
