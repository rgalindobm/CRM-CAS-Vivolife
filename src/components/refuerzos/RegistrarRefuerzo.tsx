"use client";

// Registra a mano un WhatsApp de refuerzo para un contacto de la campaña.
import { useState } from "react";
import { AreaTexto, Aviso, Boton, Campo, Cargando, Entrada, Modal, useAvisar } from "@/components/ui";
import { useDatos, useRetraso } from "@/lib/datos";
import { hoyGT, telefono } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";

interface Encontrado {
  id: string;
  contacto_id: string;
  nombre: string;
  id_suscripcion: string | null;
  telefono: string | null;
}

export function RegistrarRefuerzo({ campanaId, onCerrar, onRegistrado }: {
  campanaId: string; onCerrar: () => void; onRegistrado: () => void;
}) {
  const avisar = useAvisar();
  const [hoy] = useState(() => hoyGT());
  const [busqueda, setBusqueda] = useState("");
  const buscado = useRetraso(busqueda.trim(), 300);
  const [elegido, setElegido] = useState<Encontrado | null>(null);
  const [dia, setDia] = useState(hoy);
  const [nota, setNota] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Se quitan los símbolos que tienen significado en el filtro.
  const termino = buscado.replace(/[,()"\\%*]/g, " ").replace(/\s+/g, " ").trim();

  const resultados = useDatos(async () => {
    if (termino.length < 2) return { termino, filas: [] as Encontrado[] };
    const digitos = termino.replace(/\D/g, "");
    const partes = [`nombre.ilike."%${termino}%"`, `id_suscripcion.ilike."%${termino}%"`];
    if (digitos.length >= 3) partes.push(`telefono.ilike."%${digitos}%"`, `telefono2.ilike."%${digitos}%"`);
    const { data, error: e } = await supabase()
      .from("crm_v_casos").select("id, contacto_id, nombre, id_suscripcion, telefono")
      .eq("campana_id", campanaId).or(partes.join(",")).order("nombre").limit(10);
    if (e) throw e;
    return { termino, filas: (data ?? []) as Encontrado[] };
  }, [campanaId, termino]);

  const alDia = resultados.datos?.termino === termino;

  async function guardar() {
    if (!elegido || !dia) return;
    setGuardando(true);
    setError(null);
    try {
      const { error: e } = await supabase().from("crm_refuerzos_whatsapp").insert({
        campana_id: campanaId,
        contacto_id: elegido.contacto_id,
        fecha_envio: dia,
        origen: "manual",
        nota: nota.trim() || null,
      });
      if (e) {
        if (e.code === "23505") {
          setError(`Ya hay un refuerzo registrado para ${elegido.nombre} en esa fecha. Elija otra fecha u otro contacto.`);
          return;
        }
        throw e;
      }
      avisar("Refuerzo registrado", "exito");
      onRegistrado();
      onCerrar();
    } catch (e) {
      setError(mensajeError(e));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Modal
      abierto titulo="Registrar refuerzo de WhatsApp" onCerrar={guardando ? () => {} : onCerrar}
      pie={
        <>
          <Boton variante="secundario" onClick={onCerrar} disabled={guardando}>Cancelar</Boton>
          <Boton onClick={guardar} cargando={guardando} disabled={!elegido || !dia}>Registrar refuerzo</Boton>
        </>
      }
    >
      <div className="space-y-4">
        {elegido ? (
          <div className="flex items-start justify-between gap-3 rounded-lg bg-blue-50 px-4 py-3 ring-1 ring-inset ring-blue-200">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-900">{elegido.nombre}</p>
              <p className="text-xs text-slate-600">
                {elegido.id_suscripcion ? `ID ${elegido.id_suscripcion} · ` : ""}{telefono(elegido.telefono)}
              </p>
            </div>
            <Boton variante="fantasma" tamano="sm" onClick={() => { setElegido(null); setError(null); }}>Cambiar</Boton>
          </div>
        ) : (
          <div>
            <Campo etiqueta="Contacto" obligatorio ayuda="Busque por nombre, teléfono o ID de suscripción dentro de esta campaña.">
              <Entrada
                type="search" value={busqueda} autoFocus placeholder="Escriba al menos 2 letras o números"
                onChange={(e) => setBusqueda(e.target.value)}
              />
            </Campo>
            <div className="mt-2">
              {termino.length < 2 ? null : resultados.error ? (
                <Aviso tipo="error">{resultados.error}</Aviso>
              ) : !alDia ? (
                <Cargando texto="Buscando…" />
              ) : resultados.datos && resultados.datos.filas.length === 0 ? (
                <p className="rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-600">Ningún contacto de esta campaña coincide.</p>
              ) : (
                <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-lg ring-1 ring-inset ring-slate-200">
                  {(resultados.datos?.filas ?? []).map((c) => (
                    <li key={c.id}>
                      <button
                        type="button" onClick={() => setElegido(c)}
                        className="block w-full px-4 py-2.5 text-left hover:bg-blue-50 focus-visible:bg-blue-50 focus-visible:outline-none"
                      >
                        <span className="block text-sm font-medium text-slate-900">{c.nombre}</span>
                        <span className="block text-xs text-slate-500">
                          {c.id_suscripcion ? `ID ${c.id_suscripcion} · ` : ""}{telefono(c.telefono)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        <Campo etiqueta="Fecha de envío" obligatorio className="sm:w-56">
          <Entrada type="date" value={dia} max={hoy} onChange={(e) => setDia(e.target.value)} />
        </Campo>
        <Campo etiqueta="Nota (opcional)">
          <AreaTexto value={nota} maxLength={300} onChange={(e) => setNota(e.target.value)} placeholder="Ej.: recordatorio de pago enviado por Vivolife" />
        </Campo>
        {error && <Aviso tipo="error">{error}</Aviso>}
      </div>
    </Modal>
  );
}
