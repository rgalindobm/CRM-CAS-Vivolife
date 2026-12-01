"use client";

// Registro de una llamada: resultado en un clic, comentario y, según la categoría, fechas y montos.
import { useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { AreaTexto, Aviso, Boton, Campo, Entrada, Selector, cx } from "@/components/ui";
import { CATEGORIAS, aInputFechaHora, deInputFechaHora, hoyGT, sumarDias } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Campana, Caso, Categoria, Motivo, NuevaGestion } from "@/lib/tipos";
import { CATEGORIAS_NO_FINALES, aMonto, ahoraMs, deMonto, pareceTarjeta } from "./util";
import type { ResultadoLlamada, Tono } from "./util";

const TONO_BOTON: Record<Tono, { base: string; activo: string }> = {
  gris: { base: "bg-slate-50 text-slate-800 ring-slate-300 hover:bg-slate-100", activo: "bg-slate-700 text-white ring-slate-700" },
  azul: { base: "bg-blue-50 text-blue-800 ring-blue-200 hover:bg-blue-100", activo: "bg-blue-600 text-white ring-blue-600" },
  verde: { base: "bg-emerald-50 text-emerald-800 ring-emerald-200 hover:bg-emerald-100", activo: "bg-emerald-600 text-white ring-emerald-600" },
  ambar: { base: "bg-amber-50 text-amber-900 ring-amber-200 hover:bg-amber-100", activo: "bg-amber-500 text-white ring-amber-500" },
  rojo: { base: "bg-red-50 text-red-800 ring-red-200 hover:bg-red-100", activo: "bg-red-600 text-white ring-red-600" },
  morado: { base: "bg-violet-50 text-violet-800 ring-violet-200 hover:bg-violet-100", activo: "bg-violet-600 text-white ring-violet-600" },
};

/** Atajos de próximo contacto, en hora de Guatemala (valor para datetime-local). */
const ATAJOS_PROXIMO: { etiqueta: string; valor: () => string }[] = [
  { etiqueta: "Hoy más tarde (+2 h)", valor: () => aInputFechaHora(new Date(Date.now() + 2 * 60 * 60 * 1000)) },
  { etiqueta: "Mañana 9:00", valor: () => `${sumarDias(hoyGT(), 1)}T09:00` },
  { etiqueta: "En 2 días", valor: () => `${sumarDias(hoyGT(), 2)}T09:00` },
  { etiqueta: "En 1 semana", valor: () => `${sumarDias(hoyGT(), 7)}T09:00` },
];

const ATAJOS_COMPROMISO: { etiqueta: string; dias: number }[] = [
  { etiqueta: "Hoy", dias: 0 },
  { etiqueta: "Mañana", dias: 1 },
  { etiqueta: "En 3 días", dias: 3 },
  { etiqueta: "En 1 semana", dias: 7 },
];

type CampoError =
  | "resultado" | "motivo" | "comentario" | "proximaAccion" | "proximaFecha"
  | "compromisoFecha" | "compromisoMonto" | "montoRecuperado";
type Errores = Partial<Record<CampoError, string>>;

function Atajo({ etiqueta, onClick }: { etiqueta: string; onClick: () => void }) {
  return (
    <button
      type="button" onClick={onClick}
      className="min-h-11 rounded-full bg-slate-100 px-4 py-1.5 text-sm font-semibold text-slate-700 ring-1 ring-inset ring-slate-200 hover:bg-blue-50 hover:text-blue-700 hover:ring-blue-200 disabled:opacity-50 sm:min-h-9 sm:px-3 sm:text-xs"
    >
      {etiqueta}
    </button>
  );
}

function ayudaProximo(categoria: Categoria, campana: Campana | null, obligatoria: boolean): string {
  if (obligatoria) return "Obligatoria para este resultado: es cuando el contacto volverá a su cola. Elija un atajo o escriba la fecha.";
  if (categoria === "compromiso") return "Si la deja vacía, el sistema lo agenda para el día del compromiso a las 9:00.";
  if (!campana) return "Si la deja vacía, el sistema la calcula con los días entre intentos de la campaña.";
  const dias = campana.dias_entre_intentos;
  const cuando = dias === 0 ? "de inmediato" : dias === 1 ? "1 día después" : `${dias} días después`;
  return `Si la deja vacía, el sistema la calcula: ${cuando} (días entre intentos de la campaña).`;
}

export function RegistroLlamada({ caso, campana, resultados, motivos, deshabilitado, onGuardada }: {
  caso: Caso;
  campana: Campana | null;
  resultados: ResultadoLlamada[];
  motivos: Motivo[];
  deshabilitado: boolean;
  onGuardada: (categoria: Categoria) => void;
}) {
  const [resultadoId, setResultadoId] = useState<string | null>(null);
  const [motivoId, setMotivoId] = useState("");
  const [comentario, setComentario] = useState("");
  const [proximaAccion, setProximaAccion] = useState("");
  const [proximaFecha, setProximaFecha] = useState("");
  const [compromisoFecha, setCompromisoFecha] = useState("");
  const [compromisoMonto, setCompromisoMonto] = useState("");
  const [montoRecuperado, setMontoRecuperado] = useState("");
  const [errores, setErrores] = useState<Errores>({});
  const [errorServidor, setErrorServidor] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [hoy] = useState(() => hoyGT());
  const cajaComentario = useRef<HTMLDivElement>(null);
  const formulario = useRef<HTMLFormElement>(null);

  const resultado = resultados.find((r) => r.id === resultadoId) ?? null;
  const categoria = resultado?.categoria ?? null;
  const noFinal = categoria !== null && CATEGORIAS_NO_FINALES.includes(categoria);
  const esCompromiso = categoria === "compromiso";
  const esCobro = categoria === "exito" || categoria === "actualizo_pago";
  const motivoObligatorio = !!resultado?.requiere_motivo;
  // El servidor exige la fecha de próximo contacto en "Seguimiento agendado" y en los resultados marcados
  // con «requiere fecha» (hoy también "Contactado"); en Compromiso lo que se exige es la fecha del compromiso.
  const fechaObligatoria = noFinal && categoria !== "compromiso" && (categoria === "seguimiento" || !!resultado?.requiere_fecha);
  const mostrarMotivo = motivoObligatorio || categoria === "no_interesado" || categoria === "cancelado";
  const intento = caso.intentos + 1;
  // El servidor agota el caso si llega al tope sin avance (no aplica si ya hay seguimiento o compromiso).
  const seAgota =
    (categoria === "sin_contacto" || categoria === "contactado")
    && caso.estado !== "seguimiento" && caso.estado !== "compromiso"
    && intento >= caso.max_intentos;

  function sinError(campo: CampoError) {
    setErrores((e) => (e[campo] ? { ...e, [campo]: undefined } : e));
  }

  function elegir(r: ResultadoLlamada) {
    setResultadoId(r.id);
    setErrores({});
    setErrorServidor(null);
    if (r.categoria === "compromiso" && !compromisoMonto) setCompromisoMonto(deMonto(caso.monto_pendiente));
    if ((r.categoria === "exito" || r.categoria === "actualizo_pago") && !montoRecuperado) {
      setMontoRecuperado(deMonto(caso.compromiso_monto ?? caso.monto_pendiente));
    }
    if (!r.requiere_motivo) cajaComentario.current?.querySelector("textarea")?.focus();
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
      if (Number.isNaN(aMonto(compromisoMonto))) e.compromisoMonto = "Monto no válido";
    }
    if (esCobro) {
      const monto = aMonto(montoRecuperado);
      if (Number.isNaN(monto)) e.montoRecuperado = "Monto no válido";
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

  async function guardar() {
    if (deshabilitado || guardando) return;
    const e = validar(ahoraMs());
    if (Object.keys(e).length > 0 || !resultado || !categoria) {
      setErrores(e);
      irAlPrimerError();
      return;
    }
    if (categoria === "no_contactar" && !window.confirm(
      "¿Marcar a este contacto como «No contactar»?\n\nSaldrá de todas las campañas y nadie podrá volver a llamarlo. Solo un administrador puede revertirlo.",
    )) return;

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
      void guardar();
    }
  }

  if (resultados.length === 0) {
    return <Aviso tipo="alerta">Esta campaña no tiene resultados de llamada configurados. Avise a su administrador.</Aviso>;
  }

  return (
    <form ref={formulario} onSubmit={(e) => e.preventDefault()} onKeyDown={alTeclear} noValidate>
      <fieldset disabled={deshabilitado || guardando} className="min-w-0 space-y-4">
        <legend className="sr-only">Registro de llamada</legend>

        <div>
          <p className="mb-2 text-sm font-medium text-slate-700">
            ¿Qué pasó en la llamada?<span className="text-red-600"> *</span>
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
          {errores.resultado && <p className="mt-1.5 text-xs font-medium text-red-600" role="alert">{errores.resultado}</p>}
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
            ayuda="Obligatorio, mínimo 3 caracteres. Corto y claro; nunca escriba números de tarjeta."
          >
            <AreaTexto
              value={comentario} rows={3} maxLength={1000} aria-invalid={!!errores.comentario}
              placeholder="Ej. No contestó, se dejó mensaje de voz"
              onChange={(e) => {
                setComentario(e.target.value);
                sinError("comentario");
              }}
            />
          </Campo>
        </div>

        {esCompromiso && (
          <div className="space-y-3 rounded-lg bg-amber-50 p-3.5 ring-1 ring-inset ring-amber-200">
            <div className="grid grid-cols-2 gap-3">
              <Campo etiqueta="Fecha del compromiso" obligatorio error={errores.compromisoFecha}>
                <Entrada
                  type="date" min={hoy} value={compromisoFecha} aria-invalid={!!errores.compromisoFecha} className="min-h-11"
                  onChange={(e) => {
                    setCompromisoFecha(e.target.value);
                    sinError("compromisoFecha");
                  }}
                />
              </Campo>
              <Campo etiqueta="Monto (Q)" error={errores.compromisoMonto}>
                <Entrada
                  type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00" value={compromisoMonto}
                  aria-invalid={!!errores.compromisoMonto} className="min-h-11"
                  onChange={(e) => {
                    setCompromisoMonto(e.target.value);
                    sinError("compromisoMonto");
                  }}
                />
              </Campo>
            </div>
            <div className="flex flex-wrap gap-2">
              {ATAJOS_COMPROMISO.map((a) => (
                <Atajo
                  key={a.etiqueta} etiqueta={a.etiqueta}
                  onClick={() => {
                    setCompromisoFecha(sumarDias(hoyGT(), a.dias));
                    sinError("compromisoFecha");
                  }}
                />
              ))}
            </div>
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

        {noFinal && (
          <div className="space-y-3 rounded-lg bg-slate-50 p-3.5 ring-1 ring-inset ring-slate-200">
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
            <div className="flex flex-wrap gap-2">
              {ATAJOS_PROXIMO.map((a) => (
                <Atajo
                  key={a.etiqueta} etiqueta={a.etiqueta}
                  onClick={() => {
                    setProximaFecha(a.valor());
                    sinError("proximaFecha");
                  }}
                />
              ))}
              {proximaFecha && !fechaObligatoria && (
                <Atajo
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

        {/* Siempre a la vista al final del formulario (pegado abajo mientras se completa) */}
        <div className="sticky bottom-0 z-10 -mx-5 border-t border-slate-200 bg-white/95 px-5 py-3 backdrop-blur">
          <Boton tamano="lg" className="min-h-14 w-full" onClick={guardar} cargando={guardando}>Guardar gestión</Boton>
          <p className="mt-1.5 hidden text-center text-xs text-slate-500 lg:block">Atajo: Ctrl + Enter</p>
        </div>
      </fieldset>
    </form>
  );
}
