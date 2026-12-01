"use client";

// Archivar / restaurar una campaña (solo administrador). Archivar pide confirmación; restaurar es directo.
import { useRef, useState } from "react";
import { Aviso, Boton, Modal, useAvisar } from "@/components/ui";
import { mensajeError, supabase } from "@/lib/supabase/client";

/** Llama a crm_archivar_campana. Devuelve el mensaje de error, o null si salió bien. */
export async function archivarCampana(campanaId: string, archivar: boolean): Promise<string | null> {
  const { error } = await supabase().rpc("crm_archivar_campana", { p_campana: campanaId, p_archivar: archivar });
  return error ? mensajeError(error) : null;
}

/** Botón «Archivar campaña» (con confirmación) o «Restaurar campaña» si ya está archivada. */
export function BotonArchivarCampana({ campana, onHecho }: {
  campana: { id: string; nombre: string; archivada?: boolean };
  /** Recibe true si quedó archivada, false si se restauró. */
  onHecho: (archivada: boolean) => void;
}) {
  const avisar = useAvisar();
  const [confirmando, setConfirmando] = useState(false);
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ocupado = useRef(false);
  const archivada = Boolean(campana.archivada);

  async function ejecutar(archivar: boolean) {
    if (ocupado.current) return; // evita el doble clic
    ocupado.current = true;
    setTrabajando(true);
    setError(null);
    const e = await archivarCampana(campana.id, archivar);
    ocupado.current = false;
    setTrabajando(false);
    if (e) {
      if (archivar) setError(e);
      else avisar(e, "error");
      return;
    }
    setConfirmando(false);
    avisar(archivar ? "La campaña quedó archivada" : "La campaña se restauró", "exito");
    onHecho(archivar);
  }

  if (archivada) {
    return (
      <Boton variante="secundario" cargando={trabajando} onClick={() => void ejecutar(false)}>Restaurar campaña</Boton>
    );
  }

  return (
    <>
      <Boton variante="secundario" onClick={() => { setError(null); setConfirmando(true); }}>Archivar campaña</Boton>
      {confirmando && (
        <Modal
          abierto titulo="Archivar campaña" onCerrar={() => { if (!trabajando) setConfirmando(false); }}
          pie={
            <>
              <Boton variante="secundario" disabled={trabajando} onClick={() => setConfirmando(false)}>Cancelar</Boton>
              <Boton variante="peligro" cargando={trabajando} onClick={() => void ejecutar(true)}>Sí, archivar</Boton>
            </>
          }
        >
          <p className="text-sm text-slate-800">¿Archivar la campaña <strong>{campana.nombre}</strong>?</p>
          <p className="mt-2 text-sm text-slate-700">
            Deja de aparecer en listas, reportes y filtros. Se conservan sus contactos, llamadas y cupones.
          </p>
          <p className="mt-2 text-sm text-slate-600">
            Si estaba activa, queda cerrada. Puede restaurarla después con «Mostrar archivados» en el menú.
          </p>
          {error && <Aviso tipo="error" className="mt-3">{error}</Aviso>}
        </Modal>
      )}
    </>
  );
}
