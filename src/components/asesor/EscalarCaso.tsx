"use client";

// Escalar un caso desde la ficha: a otro equipo, a un teléfono, a un WhatsApp o a un ticket.
import { useState } from "react";
import type { FormEvent } from "react";
import { Aviso, AreaTexto, Boton, Campo, Cargando, Modal, Selector, useAvisar } from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { TIPOS_DESTINO } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Caso, Destino } from "@/lib/tipos";

/** Valor del selector que significa «a los supervisores del loop» (sin destino configurado). */
const SUPERVISORES = "supervisores";

const QUE_PASA_SUPERVISORES =
  "El caso sigue con usted y sube de prioridad. Los supervisores de este loop lo ven en «Escalamientos» para darle seguimiento.";

const QUE_PASA: Record<Destino["tipo"], string> = {
  campana: "El caso pasa a la cola de ese equipo, de primero. Aquí queda como resuelto (trasladado).",
  telefono: "El caso sigue con usted y queda en la bandeja de Escalamientos para que llamen a ese número.",
  whatsapp: "El caso sigue con usted y queda en la bandeja de Escalamientos para que escriban a ese WhatsApp.",
  ticket: "El caso sigue con usted y queda en la bandeja de Escalamientos para abrir el ticket.",
};

export function EscalarCaso({ caso, abierto, onCerrar, onEscalado }: {
  caso: Caso; abierto: boolean; onCerrar: () => void; onEscalado: () => void;
}) {
  return (
    <Modal
      abierto={abierto} titulo="Escalar el caso" onCerrar={onCerrar}
      pie={
        <>
          <Boton variante="secundario" onClick={onCerrar}>Cancelar</Boton>
          <Boton type="submit" form="form-escalar">Escalar</Boton>
        </>
      }
    >
      {abierto && <Formulario caso={caso} onEscalado={onEscalado} />}
    </Modal>
  );
}

function Formulario({ caso, onEscalado }: { caso: Caso; onEscalado: () => void }) {
  const avisar = useAvisar();
  const [destino, setDestino] = useState(SUPERVISORES);
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const { datos: destinos, error: errorCarga } = useDatos(async () => {
    const { data, error } = await supabase().from("crm_destinos").select("*").eq("activo", true).order("nombre");
    if (error) throw error;
    // No tiene sentido escalar a la mismo loop donde ya está el caso.
    return (data as Destino[]).filter((d) => d.campana_id !== caso.campana_id);
  }, [caso.campana_id]);

  async function enviar(ev: FormEvent) {
    ev.preventDefault();
    if (enviando) return;
    if (!destino) return setError("Elija a quién escalar.");
    if (motivo.trim().length < 3) return setError("Escriba el motivo: quien lo reciba debe entender qué necesita la persona.");
    setEnviando(true);
    const { error } = await supabase().rpc("crm_escalar", {
      p_caso: caso.id, p_destino: destino === SUPERVISORES ? null : destino, p_motivo: motivo.trim(),
    });
    setEnviando(false);
    if (error) return setError(mensajeError(error));
    avisar(destino === SUPERVISORES ? "Caso escalado a los supervisores del loop" : "Caso escalado", "exito");
    onEscalado();
  }

  if (errorCarga) return <Aviso tipo="error">{errorCarga}</Aviso>;
  if (!destinos) return <Cargando />;
  const elegido = destinos.find((d) => d.id === destino);
  const ayuda = destino === SUPERVISORES ? QUE_PASA_SUPERVISORES : elegido ? QUE_PASA[elegido.tipo] : undefined;

  return (
    <form id="form-escalar" onSubmit={enviar} noValidate className="space-y-4">
      {error && <Aviso tipo="error">{error}</Aviso>}
      <Campo etiqueta="A quién" obligatorio ayuda={ayuda}>
        <Selector value={destino} onChange={(e) => { setDestino(e.target.value); setError(null); }}>
          <option value={SUPERVISORES}>Supervisores del loop</option>
          {destinos.map((d) => <option key={d.id} value={d.id}>{d.nombre} · {TIPOS_DESTINO[d.tipo]}</option>)}
        </Selector>
      </Campo>
      <Campo etiqueta="Motivo" obligatorio ayuda="No escriba números de tarjeta.">
        <AreaTexto rows={3} maxLength={500} value={motivo} onChange={(e) => { setMotivo(e.target.value); setError(null); }} />
      </Campo>
    </form>
  );
}
