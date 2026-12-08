"use client";

// Datos del contacto en la ficha: teléfonos grandes, datos de la suscripción y corrección de teléfono/correo.
import { useState } from "react";
import type { ReactNode } from "react";
import { Aviso, Boton, Campo, Entrada, Insignia, Modal, Tarjeta, cx, useAvisar } from "@/components/ui";
import { ESTADOS_CASO, ESTADOS_TARJETA, fecha, fechaHora, num, q, telefono } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Campana, CampoExtra, Caso } from "@/lib/tipos";
import { promocionDe } from "@/lib/promocion";
import { LoopsDeCaso } from "./EtiquetaLoop";
import { AvisoPromocion } from "./PromocionCaso";

function Dato({ etiqueta, children, className }: { etiqueta: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-600">{etiqueta}</dt>
      <dd className="mt-0.5 break-words text-sm font-medium text-slate-900">{children}</dd>
    </div>
  );
}

function Telefono({ numero, etiqueta }: { numero: string; etiqueta: string }) {
  const avisar = useAvisar();
  async function copiar() {
    try {
      await navigator.clipboard.writeText(numero);
      avisar("Teléfono copiado", "exito");
    } catch {
      avisar("No se pudo copiar", "error");
    }
  }
  return (
    <div className="flex items-center gap-3 rounded-lg bg-blue-50 px-4 py-3 ring-1 ring-inset ring-blue-200">
      <div className="min-w-0">
        <p className="text-xs font-medium uppercase tracking-wide text-blue-800">{etiqueta}</p>
        <a href={`tel:${numero}`} className="tabular inline-flex min-h-11 items-center text-2xl font-bold text-blue-800 hover:underline">
          {telefono(numero)}
        </a>
      </div>
      <Boton variante="secundario" className="ml-auto min-h-11" onClick={copiar}>Copiar</Boton>
    </div>
  );
}

function valorExtra(campo: CampoExtra | undefined, valor: string | number | boolean): string {
  if (typeof valor === "boolean") return valor ? "Sí" : "No";
  if (campo?.tipo === "fecha" && typeof valor === "string" && /^\d{4}-\d{2}-\d{2}/.test(valor)) return fecha(valor.slice(0, 10));
  if (campo?.tipo === "numero" && typeof valor === "number") return num(valor);
  return String(valor);
}

const SOLO_TELEFONO = /^[\d\s()+-]*$/;
const CORREO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function digitos(t: string): string {
  return t.replace(/\D/g, "");
}

function CorregirDatos({ caso, onCerrar, onGuardado }: { caso: Caso; onCerrar: () => void; onGuardado: () => void }) {
  const avisar = useAvisar();
  const [tel, setTel] = useState(caso.telefono ?? "");
  const [tel2, setTel2] = useState(caso.telefono2 ?? "");
  const [correo, setCorreo] = useState(caso.correo ?? "");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function telefonoInvalido(t: string): boolean {
    const v = t.trim();
    if (!v) return false;
    const d = digitos(v);
    return !SOLO_TELEFONO.test(v) || d.length < 7 || d.length > 15;
  }

  async function guardar() {
    if (telefonoInvalido(tel) || telefonoInvalido(tel2)) {
      setError("Revise los teléfonos: solo números, de 7 a 15 dígitos.");
      return;
    }
    if (correo.trim() && !CORREO.test(correo.trim())) {
      setError("El correo no tiene un formato válido.");
      return;
    }
    setError(null);
    setGuardando(true);
    const { data, error: e } = await supabase()
      .from("crm_contactos")
      .update({ telefono: tel.trim() || null, telefono2: tel2.trim() || null, correo: correo.trim() || null })
      .eq("id", caso.contacto_id)
      .select("id");
    setGuardando(false);
    if (e) {
      setError(mensajeError(e));
      return;
    }
    if (!data || data.length === 0) {
      setError("No tiene permiso para corregir este contacto.");
      return;
    }
    avisar("Datos corregidos", "exito");
    onGuardado();
  }

  return (
    <Modal
      abierto titulo="Corregir datos del contacto" onCerrar={onCerrar}
      pie={
        <>
          <Boton variante="secundario" className="min-h-11" onClick={onCerrar} disabled={guardando}>Cancelar</Boton>
          <Boton className="min-h-11" onClick={guardar} cargando={guardando}>Guardar</Boton>
        </>
      }
    >
      <div className="space-y-4">
        <Campo etiqueta="Teléfono">
          <Entrada type="tel" inputMode="tel" value={tel} onChange={(e) => setTel(e.target.value)} placeholder="Ej. 5555-1234" autoFocus />
        </Campo>
        <Campo etiqueta="Teléfono 2">
          <Entrada type="tel" inputMode="tel" value={tel2} onChange={(e) => setTel2(e.target.value)} placeholder="Opcional" />
        </Campo>
        <Campo etiqueta="Correo">
          <Entrada type="email" value={correo} onChange={(e) => setCorreo(e.target.value)} placeholder="Opcional" />
        </Campo>
        {error && <Aviso tipo="error">{error}</Aviso>}
        <p className="text-xs text-slate-600">El cambio aplica al contacto en todas sus campañas y queda en el historial de cambios.</p>
      </div>
    </Modal>
  );
}

export function DatosContacto({ caso, campana, hoy, mostrarAsesor, onCambio }: {
  caso: Caso; campana: Campana | null; hoy: string; mostrarAsesor: boolean; onCambio: () => void;
}) {
  const [corrigiendo, setCorrigiendo] = useState(false);
  // En celular y tablet los datos secundarios van plegados para que «Registrar llamada» quede a la vista.
  const [masDatos, setMasDatos] = useState(false);
  const campos = Array.isArray(campana?.campos_extra) ? campana.campos_extra : [];
  const extra = caso.datos_extra ?? {};
  const definidos = campos.filter((c) => extra[c.clave] !== undefined && extra[c.clave] !== null && extra[c.clave] !== "");
  const promocion = promocionDe(extra);
  const sueltos = Object.keys(extra).filter(
    (k) => !campos.some((c) => c.clave === k) && !promocion?.claves.includes(k) && extra[k] !== null && extra[k] !== ""
      // La señal y el segmento ya se muestran arriba, en «Motivo del contacto».
      && !(caso.origen === "senal" && (k === "Señal" || k === "Segmento")),
  );
  const vencida = !!caso.vencimiento && caso.vencimiento < hoy;
  const estado = ESTADOS_CASO[caso.estado];

  return (
    <Tarjeta
      titulo="Datos del contacto"
      accion={<Boton variante="secundario" className="min-h-11" onClick={() => setCorrigiendo(true)}>Corregir datos</Boton>}
    >
      {promocion && <AvisoPromocion promocion={promocion} />}
      {caso.loops && caso.loops.length > 0 ? (
        // El motivo del contacto es el loop: el primero es bajo el que se trabaja; los demás, otros que también cumple.
        <div className="mb-3 rounded-lg bg-blue-50 px-4 py-3 ring-1 ring-inset ring-blue-100">
          <p className="mb-1.5 text-xs font-black uppercase tracking-wider text-blue-600">Motivo del contacto · {caso.producto}</p>
          <LoopsDeCaso loops={caso.loops} />
          {caso.loops.length > 1 && <p className="mt-1.5 text-xs text-slate-600">Se trabaja bajo el primero; también cumple los demás.</p>}
          {caso.segmento && <p className="mt-1 break-words text-sm text-slate-700">{caso.segmento}</p>}
        </div>
      ) : caso.origen === "senal" && (caso.segmento || caso.senal_tipo) && (
        <div className="mb-3 rounded-lg bg-blue-50 px-4 py-3 ring-1 ring-inset ring-blue-100">
          <p className="text-xs font-black uppercase tracking-wider text-blue-600">Motivo del contacto · {caso.producto}</p>
          <p className="mt-0.5 break-words text-base font-semibold text-slate-900">
            {caso.segmento ?? caso.senal_tipo}
          </p>
          {caso.segmento && caso.senal_tipo && (
            <p className="text-xs text-slate-600">Señal: {caso.senal_tipo.replace(/_/g, " ")}</p>
          )}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {caso.telefono
          ? <Telefono numero={caso.telefono} etiqueta="Teléfono" />
          : (
            <div className="rounded-lg bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900 ring-1 ring-inset ring-amber-200">
              Sin teléfono registrado
            </div>
          )}
        {caso.telefono2 && <Telefono numero={caso.telefono2} etiqueta="Teléfono 2" />}
      </div>

      <button
        type="button" aria-expanded={masDatos} aria-controls="mas-datos-contacto" onClick={() => setMasDatos((v) => !v)}
        className="mt-3 flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-1 text-left text-sm font-semibold text-blue-700 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 lg:hidden"
      >
        <span>
          {masDatos ? "Ocultar datos del contacto" : "Más datos del contacto"}
          {!masDatos && (
            <span className="ml-1 font-normal text-slate-600">
              · {q(caso.monto_pendiente)}{caso.vencimiento ? ` · vence ${fecha(caso.vencimiento)}` : ""}
            </span>
          )}
        </span>
        <span aria-hidden className={cx("transition-transform", masDatos && "rotate-180")}>▾</span>
      </button>

      <dl
        id="mas-datos-contacto"
        className={cx("mt-3 grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3 lg:mt-5 lg:grid", masDatos ? "grid" : "hidden")}
      >
        <Dato etiqueta="Monto pendiente">
          <span className="tabular text-lg font-bold">{q(caso.monto_pendiente)}</span>
        </Dato>
        <Dato etiqueta="Estado"><Insignia tono={estado.tono}>{estado.etiqueta}</Insignia></Dato>
        <Dato etiqueta="Intentos">
          <span className={cx("tabular", caso.intentos >= caso.max_intentos && "text-red-700")}>{caso.intentos}/{caso.max_intentos}</span>
        </Dato>
        <Dato etiqueta="ID suscripción"><span className="tabular">{caso.id_suscripcion ?? "—"}</span></Dato>
        <Dato etiqueta="Plan">{caso.plan ?? "—"}</Dato>
        <Dato etiqueta="Vencimiento">
          <span className={cx("tabular", vencida && "text-red-700")}>{fecha(caso.vencimiento)}</span>
          {vencida && <Insignia tono="rojo" className="ml-2">Vencida</Insignia>}
        </Dato>
        <Dato etiqueta="Estado de tarjeta">
          {caso.estado_tarjeta ? (
            <Insignia tono={caso.estado_tarjeta === "con_tarjeta" ? "verde" : "ambar"}>{ESTADOS_TARJETA[caso.estado_tarjeta]}</Insignia>
          ) : "—"}
        </Dato>
        <Dato etiqueta="Correo" className="col-span-2 sm:col-span-2">
          {caso.correo ? <a href={`mailto:${caso.correo}`} className="inline-flex min-h-11 items-center break-all text-blue-700 hover:underline">{caso.correo}</a> : "—"}
        </Dato>
        {caso.ultimo_resultado && (
          <Dato etiqueta="Último resultado">
            {caso.ultimo_resultado}
            {caso.ultima_gestion_en && <span className="block text-xs font-normal text-slate-600">{fechaHora(caso.ultima_gestion_en)}</span>}
          </Dato>
        )}
        {caso.proximo_contacto_en && (
          <Dato etiqueta="Próximo contacto"><span className="tabular">{fechaHora(caso.proximo_contacto_en)}</span></Dato>
        )}
        {caso.compromiso_fecha && (
          <Dato etiqueta="Compromiso">
            <span className="tabular">{fecha(caso.compromiso_fecha)}</span>
            {caso.compromiso_monto !== null && <span className="tabular"> · {q(caso.compromiso_monto)}</span>}
          </Dato>
        )}
        {Number(caso.monto_recuperado) > 0 && (
          <Dato etiqueta="Monto recuperado"><span className="tabular text-emerald-700">{q(caso.monto_recuperado)}</span></Dato>
        )}
        {mostrarAsesor && <Dato etiqueta="Ejecutivo">{caso.asesor ?? "Sin asignar"}</Dato>}
        {definidos.map((c) => (
          <Dato key={c.clave} etiqueta={c.etiqueta || c.clave}>{valorExtra(c, extra[c.clave])}</Dato>
        ))}
        {sueltos.map((k) => (
          <Dato key={k} etiqueta={k.replace(/_/g, " ")}>{valorExtra(undefined, extra[k])}</Dato>
        ))}
      </dl>

      {corrigiendo && (
        <CorregirDatos
          caso={caso}
          onCerrar={() => setCorrigiendo(false)}
          onGuardado={() => {
            setCorrigiendo(false);
            onCambio();
          }}
        />
      )}
    </Tarjeta>
  );
}
