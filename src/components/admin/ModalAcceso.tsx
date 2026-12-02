"use client";

// Genera un acceso de un solo uso (enlace + código) para un usuario y permite copiarlo
// para enviarlo por Teams o WhatsApp. Lo genera la función crm-generar-acceso de Supabase.
import { useState } from "react";
import { Aviso, Boton, Cargando, Modal, useAvisar } from "@/components/ui";
import { supabase } from "@/lib/supabase/client";
import type { Usuario } from "@/lib/tipos";

interface Acceso {
  enlace: string;
  codigo: string | null;
  email: string;
  nombre: string;
  vence_minutos: number;
}

async function pedirAcceso(usuarioId: string): Promise<Acceso> {
  const { data, error } = await supabase().functions.invoke("crm-generar-acceso", {
    body: { usuario_id: usuarioId, origen: window.location.origin },
  });
  if (error) {
    // El cuerpo del error trae el mensaje en español.
    const contexto = (error as { context?: Response }).context;
    let mensaje = "No se pudo generar el acceso";
    try {
      const cuerpo = contexto ? await contexto.json() : null;
      if (cuerpo?.error) mensaje = cuerpo.error;
    } catch {
      /* se usa el mensaje genérico */
    }
    throw new Error(mensaje);
  }
  return data as Acceso;
}

async function copiar(texto: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    return false;
  }
}

export function BotonGenerarAcceso({ usuario }: { usuario: Usuario }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <Boton variante="secundario" tamano="sm" disabled={!usuario.activo} onClick={() => setAbierto(true)}>
        Generar acceso
      </Boton>
      {abierto && <ModalAcceso usuario={usuario} onCerrar={() => setAbierto(false)} />}
    </>
  );
}

function ModalAcceso({ usuario, onCerrar }: { usuario: Usuario; onCerrar: () => void }) {
  const avisar = useAvisar();
  const [acceso, setAcceso] = useState<Acceso | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generando, setGenerando] = useState(false);

  async function generar() {
    setGenerando(true);
    setError(null);
    try {
      setAcceso(await pedirAcceso(usuario.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo generar el acceso");
    } finally {
      setGenerando(false);
    }
  }

  const mensaje = acceso
    ? `Hola ${acceso.nombre.split(" ")[0]}, este es su acceso al CRM CAS (vence en ${acceso.vence_minutos} minutos y sirve una sola vez):\n` +
      `${acceso.enlace}\n` +
      (acceso.codigo
        ? `Si el enlace no abre, entre a ${window.location.origin}/login con su correo ${acceso.email} y el código ${acceso.codigo}. ` +
          "El enlace y el código son el mismo acceso: use solo uno de los dos."
        : "")
    : "";

  async function copiarTexto(texto: string, que: string) {
    if (await copiar(texto)) avisar(`${que} copiado`, "exito");
    else avisar("No se pudo copiar. Selecciónelo y cópielo a mano.", "error");
  }

  return (
    <Modal
      abierto
      titulo={`Acceso para ${usuario.nombre}`}
      onCerrar={onCerrar}
      ancho="max-w-xl"
      pie={
        acceso ? (
          <>
            <Boton variante="secundario" onClick={onCerrar}>Cerrar</Boton>
            <Boton onClick={() => copiarTexto(mensaje, "Mensaje")}>Copiar mensaje para enviar</Boton>
          </>
        ) : (
          <>
            <Boton variante="secundario" onClick={onCerrar}>Cancelar</Boton>
            <Boton cargando={generando} onClick={generar}>Generar acceso</Boton>
          </>
        )
      }
    >
      {!acceso && !generando && (
        <div className="space-y-3 text-sm text-slate-700">
          <p>
            Se generará un enlace y un código para que <strong>{usuario.email}</strong> entre al CRM sin contraseña.
            Envíelos por Teams o WhatsApp directamente a esa persona.
          </p>
          <ul className="list-disc space-y-1 pl-5 text-slate-600">
            <li>El enlace y el código son el mismo acceso: sirve una sola vez, con cualquiera de los dos, y vence en 1 hora.</li>
            <li>Después de entrar, la sesión queda abierta en ese navegador; no hace falta repetirlo cada día.</li>
            <li>Si genera uno nuevo, el anterior deja de servir.</li>
            <li>Queda registrado en el historial quién lo generó y para quién.</li>
          </ul>
          {error && <Aviso tipo="error">{error}</Aviso>}
        </div>
      )}
      {generando && <Cargando texto="Generando acceso…" />}
      {acceso && (
        <div className="space-y-4 text-sm">
          <Aviso tipo="exito">Acceso listo. Envíelo solo a {acceso.nombre}; quien lo tenga puede entrar con su usuario.</Aviso>
          <p className="text-slate-700">
            El enlace y el código son el mismo acceso: sirve una sola vez, con cualquiera de los dos. Si la persona ya entró con
            uno, el otro deja de servir.
          </p>
          <div>
            <p className="mb-1 font-medium text-slate-700">Enlace (vence en {acceso.vence_minutos} min)</p>
            <div className="flex gap-2">
              <input
                readOnly value={acceso.enlace} onFocus={(e) => e.currentTarget.select()} aria-label="Enlace de acceso"
                className="min-w-0 flex-1 rounded-lg bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 ring-1 ring-inset ring-slate-300"
              />
              <Boton variante="secundario" tamano="sm" onClick={() => copiarTexto(acceso.enlace, "Enlace")}>Copiar</Boton>
            </div>
          </div>
          {acceso.codigo && (
            <div>
              <p className="mb-1 font-medium text-slate-700">Código (para entrar en la pantalla de inicio con su correo)</p>
              <div className="flex items-center gap-3">
                <span className="tabular rounded-lg bg-slate-100 px-4 py-2 font-mono text-2xl font-bold tracking-widest text-slate-900">
                  {acceso.codigo}
                </span>
                <Boton variante="secundario" tamano="sm" onClick={() => copiarTexto(acceso.codigo!, "Código")}>Copiar</Boton>
              </div>
            </div>
          )}
          <div>
            <p className="mb-1 font-medium text-slate-700">Mensaje listo para enviar</p>
            <pre className="whitespace-pre-wrap break-all rounded-lg bg-slate-50 p-3 text-xs text-slate-700 ring-1 ring-inset ring-slate-200">{mensaje}</pre>
          </div>
        </div>
      )}
    </Modal>
  );
}
