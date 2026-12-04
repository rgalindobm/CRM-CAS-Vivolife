"use client";

// Registro de una llamada: resultado en un clic, comentario y, según la categoría, fechas y montos.
// Para "No contesta" y demás resultados sin contacto el comentario se prellena: se registra en 2 toques.
import { useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { AreaTexto, Aviso, Boton, Campo, Entrada, Modal, Selector, cx } from "@/components/ui";
import { CATEGORIAS, ZONA, aInputFechaHora, deInputFechaHora, fecha, fechaHora, hoyGT, sumarDias } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Campana, Caso, Categoria, EstadoCaso, Motivo, NuevaGestion } from "@/lib/tipos";
import { CATEGORIAS_NO_FINALES, aMonto, ahoraMs, deMonto, pareceTarjeta } from "./util";
import type { ResultadoLlamada, Tono } from "./util";

// Colores con contraste AA (≥ 4.5:1) también en el botón elegido.
const TONO_BOTON: Record<Tono, { base: string; activo: string }> = {
  gris: { base: "bg-slate-50 text-slate-800 ring-slate-300 hover:bg-slate-100", activo: "bg-slate-700 text-white ring-slate-700" },
  azul: { base: "bg-blue-50 text-blue-800 ring-blue-200 hover:bg-blue-100", activo: "bg-blue-700 text-white ring-blue-700" },
  verde: { base: "bg-emerald-50 text-emerald-800 ring-emerald-200 hover:bg-emerald-100", activo: "bg-emerald-700 text-white ring-emerald-700" },
  ambar: { base: "bg-amber-50 text-amber-900 ring-amber-200 hover:bg-amber-100", activo: "bg-amber-700 text-white ring-amber-700" },
  rojo: { base: "bg-red-50 text-red-800 ring-red-200 hover:bg-red-100", activo: "bg-red-700 text-white ring-red-700" },
  morado: { base: "bg-violet-50 text-violet-800 ring-violet-200 hover:bg-violet-100", activo: "bg-violet-700 text-white ring-violet-700" },
};

const HORA_INICIO = "08:00";
const HORA_FIN = "18:00";

/** Si la fecha (AAAA-MM-DD) cae en domingo, pasa al lunes (se llama de lunes a sábado, como el servidor). */
function diaHabil(fechaISO: string): string {
  return new Date(`${fechaISO}T12:00:00Z`).getUTCDay() === 0 ? sumarDias(fechaISO, 1) : fechaISO;
}

/** «Hoy más tarde (+2 h)» solo si dentro de 2 h sigue siendo hoy y horario hábil (08:00–18:00 de Guatemala). */
function masTardeHoy(): string | null {
  const valor = aInputFechaHora(new Date(Date.now() + 2 * 60 * 60 * 1000));
  const [dia, hhmm] = valor.split("T");
  if (dia !== hoyGT() || !hhmm || hhmm < HORA_INICIO || hhmm >= HORA_FIN) return null;
  return valor;
}

type Atajo = { etiqueta: string; valor: () => string };

/** Atajos de próximo contacto, en hora de Guatemala (valor para datetime-local), siempre en horario hábil. */
function atajosProximo(conMasTarde: boolean): Atajo[] {
  const lista: Atajo[] = [
    { etiqueta: "Mañana 9:00", valor: () => `${diaHabil(sumarDias(hoyGT(), 1))}T09:00` },
    { etiqueta: "En 2 días", valor: () => `${diaHabil(sumarDias(hoyGT(), 2))}T09:00` },
    { etiqueta: "En 1 semana", valor: () => `${diaHabil(sumarDias(hoyGT(), 7))}T09:00` },
  ];
  if (conMasTarde) lista.unshift({ etiqueta: "Hoy más tarde (+2 h)", valor: () => masTardeHoy() ?? `${diaHabil(sumarDias(hoyGT(), 1))}T09:00` });
  return lista;
}

const ATAJOS_COMPROMISO: { etiqueta: string; dias: number }[] = [
  { etiqueta: "Paga hoy", dias: 0 },
  { etiqueta: "Paga mañana", dias: 1 },
  { etiqueta: "Paga en 3 días", dias: 3 },
  { etiqueta: "Paga en 1 semana", dias: 7 },
];

/** Comentarios rápidos para los resultados sin contacto. */
const COMENTARIOS_RAPIDOS = ["No contestó", "Buzón de voz", "Número equivocado", "Teléfono apagado", "Línea ocupada"];

/** Comentario sugerido según el nombre del resultado sin contacto. */
function comentarioSugerido(nombre: string): string {
  const n = nombre.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (n.includes("buzon")) return "Buzón de voz";
  if (n.includes("equivoc") || n.includes("errad") || n.includes("incorrect") || n.includes("no existe")) return "Número equivocado";
  if (n.includes("apagad") || n.includes("fuera de servicio")) return "Teléfono apagado";
  if (n.includes("ocupad")) return "Línea ocupada";
  return "No contestó";
}

/** Estados en los que un nuevo «Pagó o renovó» / «Actualizó método» pide confirmación. */
const AVISO_COBRO_REPETIDO: Partial<Record<EstadoCaso, string>> = {
  recuperado: "Este cliente ya figura como pagado. ¿Registrar otro pago?",
  metodo_actualizado: "Este cliente ya figura con el método de pago actualizado. ¿Registrar otra gestión de cobro?",
  resuelto: "Este contacto ya figura como resuelto en la base. ¿Registrar un pago de todos modos?",
};

const fmtDiaSemana = new Intl.DateTimeFormat("es-GT", { timeZone: ZONA, weekday: "long" });

/** «jueves 04/12/2026» a partir de AAAA-MM-DD. */
function fechaLarga(fechaISO: string): string {
  const d = new Date(`${fechaISO}T12:00:00-06:00`);
  if (Number.isNaN(d.getTime())) return "";
  return `${fmtDiaSemana.format(d)} ${fecha(fechaISO)}`;
}

/** «jueves 04/12/2026 09:00» a partir del valor de un datetime-local. */
function fechaHoraLarga(valor: string): string {
  const iso = deInputFechaHora(valor);
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${fmtDiaSemana.format(d)} ${fechaHora(iso)}`;
}

type CampoError =
  | "resultado" | "motivo" | "comentario" | "proximaAccion" | "proximaFecha"
  | "compromisoFecha" | "compromisoMonto" | "montoRecuperado";
type Errores = Partial<Record<CampoError, string>>;

function BotonAtajo({ etiqueta, onClick, activo }: { etiqueta: string; onClick: () => void; activo?: boolean }) {
  return (
    <button
      type="button" onClick={onClick} aria-pressed={activo}
      className={cx(
        "min-h-11 rounded-full px-4 py-1.5 text-sm font-semibold ring-1 ring-inset disabled:opacity-50 sm:pointer-fine:min-h-9 sm:px-3",
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600",
        activo
          ? "bg-blue-700 text-white ring-blue-700"
          : "bg-slate-100 text-slate-700 ring-slate-200 hover:bg-blue-50 hover:text-blue-700 hover:ring-blue-200",
      )}
    >
      {etiqueta}
    </button>
  );
}

/** Fecha elegida escrita en dd/mm/aaaa (los campos nativos muestran el formato del navegador). */
function FechaElegida({ texto }: { texto: string }) {
  if (!texto) return null;
  return (
    <p className="mt-1 text-xs font-medium text-slate-700" aria-live="polite">
      Elegida: <span className="tabular">{texto}</span>
    </p>
  );
}

function ayudaProximo(categoria: Categoria, campana: Campana | null, obligatoria: boolean): string {
  if (obligatoria) return "Obligatoria para este resultado: es cuando el contacto volverá a su cola. Elija un atajo o escriba la fecha.";
  if (categoria === "compromiso") return "Si la deja vacía, el sistema lo agenda para el día del compromiso a las 9:00.";
  if (!campana) return "Si la deja vacía, el sistema la calcula con los días entre intentos de la campaña, en horario de 08:00 a 18:00.";
  const dias = campana.dias_entre_intentos;
  const cuando = dias === 0 ? "de inmediato" : dias === 1 ? "1 día después" : `${dias} días después`;
  return `Si la deja vacía, el sistema la calcula: ${cuando} (días entre intentos de la campaña), en horario de 08:00 a 18:00.`;
}

export function RegistroLlamada({ caso, campana, resultados, motivos, deshabilitado, onEmpezar, onGuardada }: {
  caso: Caso;
  campana: Campana | null;
  resultados: ResultadoLlamada[];
  motivos: Motivo[];
  deshabilitado: boolean;
  /** Se llama al elegir un resultado (la ficha toma el bloqueo si aún no lo tiene). */
  onEmpezar?: () => void;
  onGuardada: (categoria: Categoria) => void;
}) {
  const [resultadoId, setResultadoId] = useState<string | null>(null);
  const [motivoId, setMotivoId] = useState("");
  const [comentario, setComentario] = useState("");
  // Último comentario puesto automáticamente: si el ejecutivo no lo cambió, se reemplaza al cambiar de resultado.
  const [sugerido, setSugerido] = useState<string | null>(null);
  const [proximaAccion, setProximaAccion] = useState("");
  const [proximaFecha, setProximaFecha] = useState("");
  const [verProximo, setVerProximo] = useState(false);
  const [compromisoFecha, setCompromisoFecha] = useState("");
  const [compromisoMonto, setCompromisoMonto] = useState("");
  const [montoRecuperado, setMontoRecuperado] = useState("");
  const [errores, setErrores] = useState<Errores>({});
  const [errorServidor, setErrorServidor] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [porConfirmar, setPorConfirmar] = useState<ResultadoLlamada | null>(null);
  const [confirmarNoContactar, setConfirmarNoContactar] = useState(false);
  const [hoy] = useState(() => hoyGT());
  // Se calcula al abrir el formulario: «Hoy más tarde» solo si cae antes de las 18:00 de Guatemala.
  const [atajos] = useState(() => atajosProximo(masTardeHoy() !== null));
  const cajaComentario = useRef<HTMLDivElement>(null);
  const formulario = useRef<HTMLFormElement>(null);

  const resultado = resultados.find((r) => r.id === resultadoId) ?? null;
  const categoria = resultado?.categoria ?? null;
  const noFinal = categoria !== null && CATEGORIAS_NO_FINALES.includes(categoria);
  const esCompromiso = categoria === "compromiso";
  const esCobro = categoria === "exito" || categoria === "actualizo_pago";
  const sinContacto = categoria === "sin_contacto";
  const motivoObligatorio = !!resultado?.requiere_motivo;
  // El servidor exige la fecha de próximo contacto en "Seguimiento agendado" y en los resultados marcados
  // con «requiere fecha» (hoy también "Contactado"); en Compromiso lo que se exige es la fecha del compromiso.
  const fechaObligatoria = noFinal && categoria !== "compromiso" && (categoria === "seguimiento" || !!resultado?.requiere_fecha);
  const mostrarMotivo = motivoObligatorio || categoria === "no_interesado" || categoria === "cancelado";
  // En Compromiso el próximo contacto se calcula solo: queda oculto tras «Cambiar próximo contacto».
  const mostrarProximo = noFinal && (!esCompromiso || verProximo || !!errores.proximaFecha || !!errores.proximaAccion);
  const intento = caso.intentos + 1;
  // El servidor agota el caso si llega al tope sin avance (no aplica si ya hay seguimiento o compromiso).
  const seAgota =
    (categoria === "sin_contacto" || categoria === "contactado")
    && caso.estado !== "seguimiento" && caso.estado !== "compromiso"
    && intento >= caso.max_intentos;

  function sinError(campo: CampoError) {
    setErrores((e) => (e[campo] ? { ...e, [campo]: undefined } : e));
  }

  /** Comentario tocado a mano: ya no se reemplaza solo. */
  const comentarioPropio = comentario.trim() !== "" && comentario !== sugerido;

  function aplicar(r: ResultadoLlamada) {
    setResultadoId(r.id);
    setErrores({});
    setErrorServidor(null);
    onEmpezar?.();
    if (r.categoria === "compromiso" && !compromisoMonto) setCompromisoMonto(deMonto(caso.monto_pendiente));
    if ((r.categoria === "exito" || r.categoria === "actualizo_pago") && !montoRecuperado) {
      setMontoRecuperado(deMonto(caso.compromiso_monto ?? caso.monto_pendiente));
    }
    if (r.categoria === "sin_contacto") {
      // Comentario sugerido y editable: «No contesta» se guarda sin escribir.
      if (!comentarioPropio) {
        const texto = comentarioSugerido(r.nombre);
        setComentario(texto);
        setSugerido(texto);
      }
      return;
    }
    if (!comentarioPropio && sugerido !== null) {
      setComentario("");
      setSugerido(null);
    }
    if (!r.requiere_motivo) cajaComentario.current?.querySelector("textarea")?.focus();
  }

  function elegir(r: ResultadoLlamada) {
    const aviso = AVISO_COBRO_REPETIDO[caso.estado];
    if (aviso && (r.categoria === "exito" || r.categoria === "actualizo_pago") && r.id !== resultadoId) {
      setPorConfirmar(r);
      return;
    }
    aplicar(r);
  }

  function usarComentarioRapido(texto: string) {
    const actual = comentario.trim();
    const nuevo = !actual || !comentarioPropio ? texto : `${actual.replace(/[.\s]+$/, "")}. ${texto}`;
    setComentario(nuevo);
    setSugerido(!actual || !comentarioPropio ? texto : null);
    sinError("comentario");
  }

  function validar(ahora: number): Errores {
    const e: Errores = {};
    if (!resultado || !categoria) e.resultado = "Elija el resultado de la llamada";
    const texto = comentario.trim();
    if (texto.length < 3) e.comentario = "Escriba un comentario corto (mínimo 3 caracteres)";
    else if (pareceTarjeta(texto)) e.comentario = "No escriba números de tarjeta en el CRM";
    if (!resultado || !categoria) return e;

    if (motivoObligatorio && !motivoId) e.motivo = "Elija el motivo";
    if (noFinal) {
      if (pareceTarjeta(proximaAccion)) e.proximaAccion = "No escriba números de tarjeta en el CRM";
      if (proximaFecha) {
        const iso = deInputFechaHora(proximaFecha);
        const t = iso ? new Date(iso).getTime() : Number.NaN;
        if (Number.isNaN(t)) e.proximaFecha = "Fecha no válida";
        else if (t <= ahora) e.proximaFecha = "La fecha y hora deben ser futuras";
      } else if (fechaObligatoria) {
        e.proximaFecha = categoria === "seguimiento"
          ? "Indique la fecha y hora del seguimiento"
          : "Este resultado exige fecha y hora de próximo contacto: elija un atajo o escríbala";
      }
    }
    if (esCompromiso) {
      if (!compromisoFecha) e.compromisoFecha = "Indique la fecha del compromiso";
      else if (compromisoFecha < hoy) e.compromisoFecha = "La fecha del compromiso no puede ser pasada";
      const monto = aMonto(compromisoMonto);
      if (monto === null || monto === 0) e.compromisoMonto = "Indique el monto del compromiso";
      else if (Number.isNaN(monto)) e.compromisoMonto = "Monto no válido: escriba solo números, ej. 350.50";
    }
    if (esCobro) {
      const monto = aMonto(montoRecuperado);
      if (Number.isNaN(monto)) e.montoRecuperado = "Monto no válido: escriba solo números, ej. 350.50";
      else if (monto === null && categoria === "exito") e.montoRecuperado = "Indique el monto recuperado (escriba 0 si no aplica)";
    }
    return e;
  }

  /** Lleva la vista al primer campo con error (en el celular el formulario es largo). */
  function irAlPrimerError() {
    requestAnimationFrame(() => {
      const el = formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]');
      if (!el) return;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.focus({ preventScroll: true });
    });
  }

  function guardar() {
    if (deshabilitado || guardando) return;
    const e = validar(ahoraMs());
    if (Object.keys(e).length > 0 || !resultado || !categoria) {
      setErrores(e);
      irAlPrimerError();
      return;
    }
    if (categoria === "no_contactar") {
      setConfirmarNoContactar(true);
      return;
    }
    void enviar();
  }

  async function enviar() {
    if (!resultado || !categoria) return;
    const nueva: NuevaGestion = {
      campana_contacto_id: caso.id,
      resultado_id: resultado.id,
      motivo_id: mostrarMotivo ? motivoId || null : null,
      comentario: comentario.trim(),
    };
    if (noFinal) {
      nueva.proxima_accion = proximaAccion.trim() || null;
      nueva.proxima_fecha = proximaFecha ? deInputFechaHora(proximaFecha) : null;
    }
    if (esCompromiso) {
      nueva.compromiso_fecha = compromisoFecha;
      nueva.compromiso_monto = aMonto(compromisoMonto);
    }
    if (esCobro) nueva.monto_recuperado = aMonto(montoRecuperado);

    setErrores({});
    setErrorServidor(null);
    setGuardando(true);
    const { error } = await supabase().from("crm_gestiones").insert(nueva);
    setGuardando(false);
    if (error) {
      setErrorServidor(mensajeError(error));
      return;
    }
    onGuardada(categoria);
  }

  function alTeclear(e: KeyboardEvent<HTMLFormElement>) {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      guardar();
    }
  }

  if (resultados.length === 0) {
    return <Aviso tipo="alerta">Esta campaña no tiene resultados de llamada configurados. Avise a su administrador.</Aviso>;
  }

  return (
    <>
      <form ref={formulario} onSubmit={(e) => e.preventDefault()} onKeyDown={alTeclear} noValidate>
        <fieldset disabled={deshabilitado || guardando} className="min-w-0 space-y-4">
          <legend className="sr-only">Registro de llamada</legend>

          <div>
            <p className="mb-2 text-sm font-medium text-slate-700">
              ¿Qué pasó en la llamada?<span className="text-red-700" aria-hidden> *</span>
            </p>
            <div className="grid grid-cols-2 gap-2">
              {resultados.map((r) => {
                const tono = TONO_BOTON[CATEGORIAS[r.categoria]?.tono ?? "gris"];
                const elegido = r.id === resultadoId;
                return (
                  <button
                    key={r.id} type="button" aria-pressed={elegido} onClick={() => elegir(r)}
                    className={cx(
                      "min-h-14 rounded-lg px-3 py-2.5 text-left text-sm font-semibold leading-tight ring-1 ring-inset transition-colors",
                      "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600",
                      "disabled:cursor-not-allowed disabled:opacity-50",
                      elegido ? cx(tono.activo, "shadow-md") : tono.base,
                    )}
                  >
                    {elegido && <span aria-hidden>✓ </span>}
                    {r.nombre}
                  </button>
                );
              })}
            </div>
            {errores.resultado && <p className="mt-1.5 text-xs font-medium text-red-700" role="alert">{errores.resultado}</p>}
          </div>

          {categoria === "no_contactar" && (
            <Aviso tipo="error">El contacto saldrá de todas las campañas y nadie podrá volver a llamarlo.</Aviso>
          )}
          {seAgota && (
            <Aviso tipo="alerta">
              Es el último intento ({intento} de {caso.max_intentos}): con este resultado el caso quedará como «Agotado» y saldrá de su cola.
            </Aviso>
          )}

          {mostrarMotivo && (
            <Campo etiqueta="Motivo" obligatorio={motivoObligatorio} error={errores.motivo}>
              <Selector
                value={motivoId} autoFocus={motivoObligatorio} aria-invalid={!!errores.motivo} className="min-h-11"
                onChange={(e) => {
                  setMotivoId(e.target.value);
                  sinError("motivo");
                }}
              >
                <option value="">{motivoObligatorio ? "Elija un motivo…" : "Sin motivo"}</option>
                {motivos.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
              </Selector>
            </Campo>
          )}

          <div ref={cajaComentario}>
            <Campo
              etiqueta="Comentario" obligatorio error={errores.comentario}
              ayuda={sinContacto && !comentarioPropio
                ? "Comentario sugerido: cámbielo si hace falta o guarde tal cual."
                : "Obligatorio, mínimo 3 caracteres. Corto y claro; nunca escriba números de tarjeta."}
            >
              <AreaTexto
                value={comentario} rows={sinContacto ? 2 : 3} maxLength={1000} aria-invalid={!!errores.comentario}
                placeholder="Ej. Habló con el titular, pide llamar por la tarde"
                onChange={(e) => {
                  setComentario(e.target.value);
                  sinError("comentario");
                }}
              />
            </Campo>
            {sinContacto && (
              <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Comentarios rápidos">
                {COMENTARIOS_RAPIDOS.map((t) => (
                  <BotonAtajo key={t} etiqueta={t} activo={comentario === t} onClick={() => usarComentarioRapido(t)} />
                ))}
              </div>
            )}
          </div>

          {esCompromiso && (
            <div className="space-y-3 rounded-lg bg-amber-50 p-3.5 ring-1 ring-inset ring-amber-200">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Campo etiqueta="Fecha del compromiso" obligatorio error={errores.compromisoFecha}>
                    <Entrada
                      type="date" min={hoy} value={compromisoFecha} aria-invalid={!!errores.compromisoFecha} className="min-h-11"
                      onChange={(e) => {
                        setCompromisoFecha(e.target.value);
                        sinError("compromisoFecha");
                      }}
                    />
                  </Campo>
                  <FechaElegida texto={compromisoFecha ? fechaLarga(compromisoFecha) : ""} />
                </div>
                <Campo etiqueta="Monto del compromiso (Q)" obligatorio error={errores.compromisoMonto}>
                  <Entrada
                    type="number" inputMode="decimal" min="0.01" step="0.01" placeholder="0.00" value={compromisoMonto}
                    aria-invalid={!!errores.compromisoMonto} className="min-h-11"
                    onChange={(e) => {
                      setCompromisoMonto(e.target.value);
                      sinError("compromisoMonto");
                    }}
                  />
                </Campo>
              </div>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Atajos de fecha del compromiso">
                {ATAJOS_COMPROMISO.map((a) => {
                  const valor = sumarDias(hoy, a.dias);
                  return (
                    <BotonAtajo
                      key={a.etiqueta} etiqueta={a.etiqueta} activo={compromisoFecha === valor}
                      onClick={() => {
                        setCompromisoFecha(sumarDias(hoyGT(), a.dias));
                        sinError("compromisoFecha");
                      }}
                    />
                  );
                })}
              </div>
              {!mostrarProximo && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-700">
                  <span>
                    Próximo contacto: {proximaFecha
                      ? <strong className="tabular">{fechaHoraLarga(proximaFecha)}</strong>
                      : "el día del compromiso a las 9:00 (automático)."}
                  </span>
                  <button
                    type="button" onClick={() => setVerProximo(true)} aria-expanded={false}
                    className="inline-flex min-h-11 items-center font-semibold text-blue-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    Cambiar próximo contacto
                  </button>
                </div>
              )}
            </div>
          )}

          {esCobro && (
            <div className="rounded-lg bg-emerald-50 p-3.5 ring-1 ring-inset ring-emerald-200">
              <Campo
                etiqueta="Monto recuperado (Q)" obligatorio={categoria === "exito"} error={errores.montoRecuperado}
                ayuda={categoria === "exito"
                  ? "Lo que el cliente pagó. Corríjalo si es distinto."
                  : "Déjelo vacío si solo actualizó el método de pago y todavía no se cobró."}
              >
                <Entrada
                  type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00" value={montoRecuperado}
                  aria-invalid={!!errores.montoRecuperado} className="min-h-11"
                  onChange={(e) => {
                    setMontoRecuperado(e.target.value);
                    sinError("montoRecuperado");
                  }}
                />
              </Campo>
            </div>
          )}

          {mostrarProximo && (
            <div className="space-y-3 rounded-lg bg-white p-3.5 ring-1 ring-inset ring-slate-300">
              {esCompromiso && (
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-800">Próximo contacto (opcional)</p>
                  <button
                    type="button"
                    onClick={() => {
                      setVerProximo(false);
                      setProximaFecha("");
                      setProximaAccion("");
                      sinError("proximaFecha");
                      sinError("proximaAccion");
                    }}
                    className="inline-flex min-h-11 items-center text-sm font-semibold text-blue-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    Usar el automático
                  </button>
                </div>
              )}
              <Campo etiqueta="Próxima acción" error={errores.proximaAccion}>
                <Entrada
                  value={proximaAccion} maxLength={200} placeholder="Opcional. Ej. Llamar por la tarde"
                  aria-invalid={!!errores.proximaAccion} className="min-h-11"
                  onChange={(e) => {
                    setProximaAccion(e.target.value);
                    sinError("proximaAccion");
                  }}
                />
              </Campo>
              <div>
                <Campo
                  etiqueta="Próximo contacto" obligatorio={fechaObligatoria} error={errores.proximaFecha}
                  ayuda={categoria ? ayudaProximo(categoria, campana, fechaObligatoria) : undefined}
                >
                  <Entrada
                    type="datetime-local" value={proximaFecha} aria-invalid={!!errores.proximaFecha}
                    aria-required={fechaObligatoria} className="min-h-11"
                    onChange={(e) => {
                      setProximaFecha(e.target.value);
                      sinError("proximaFecha");
                    }}
                  />
                </Campo>
                <FechaElegida texto={proximaFecha ? fechaHoraLarga(proximaFecha) : ""} />
              </div>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Atajos de próximo contacto">
                {atajos.map((a) => (
                  <BotonAtajo
                    key={a.etiqueta} etiqueta={a.etiqueta}
                    onClick={() => {
                      setProximaFecha(a.valor());
                      sinError("proximaFecha");
                    }}
                  />
                ))}
                {proximaFecha && !fechaObligatoria && (
                  <BotonAtajo
                    etiqueta="Quitar fecha"
                    onClick={() => {
                      setProximaFecha("");
                      sinError("proximaFecha");
                    }}
                  />
                )}
              </div>
            </div>
          )}

          {errorServidor && <Aviso tipo="error">{errorServidor}</Aviso>}

          {/* Siempre a la vista al final del formulario (pegado abajo mientras se completa), con el resultado elegido. */}
          <div className="sticky bottom-0 z-10 -mx-5 border-t border-slate-200 bg-white/95 px-5 py-3 backdrop-blur">
            <Boton tamano="lg" className="min-h-14 w-full" onClick={guardar} cargando={guardando}>
              <span className="min-w-0 truncate">{resultado ? `Guardar: ${resultado.nombre}` : "Guardar gestión"}</span>
            </Boton>
            <p className="mt-1.5 hidden text-center text-xs text-slate-600 lg:block">Atajo: Ctrl + Enter</p>
          </div>
        </fieldset>
      </form>

      <Modal
        abierto={porConfirmar !== null}
        titulo="¿Registrar otro pago?"
        onCerrar={() => setPorConfirmar(null)}
        pie={
          <>
            <Boton variante="secundario" className="min-h-11" onClick={() => setPorConfirmar(null)}>Cancelar</Boton>
            <Boton
              className="min-h-11"
              onClick={() => {
                if (porConfirmar) aplicar(porConfirmar);
                setPorConfirmar(null);
              }}
            >
              Sí, registrar otro
            </Boton>
          </>
        }
      >
        <p className="text-sm text-slate-800">{AVISO_COBRO_REPETIDO[caso.estado]}</p>
        <p className="mt-2 text-sm text-slate-600">
          Regístrelo solo si el cliente hizo un pago nuevo. Si fue un error, pulse «Cancelar».
        </p>
      </Modal>

      <Modal
        abierto={confirmarNoContactar}
        titulo="¿Marcar como «No contactar»?"
        onCerrar={() => setConfirmarNoContactar(false)}
        pie={
          <>
            <Boton variante="secundario" className="min-h-11" onClick={() => setConfirmarNoContactar(false)}>Cancelar</Boton>
            <Boton
              variante="peligro" className="min-h-11"
              onClick={() => {
                setConfirmarNoContactar(false);
                void enviar();
              }}
            >
              Sí, no contactar
            </Boton>
          </>
        }
      >
        <p className="text-sm text-slate-800">
          <strong>{caso.nombre}</strong> saldrá de todas las campañas y nadie podrá volver a llamarlo.
          Solo un administrador puede revertirlo.
        </p>
      </Modal>
    </>
  );
}
