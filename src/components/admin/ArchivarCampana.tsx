"use client";

// Archivar / restaurar una campaña (solo administrador). Archivar pide confirmación; restaurar es directo.
import Link from "next/link";
import { useRef, useState } from "react";
import { Aviso, Boton, Modal, useAvisar } from "@/components/ui";
import { ESTADOS_CAMPANA } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { EstadoCampana } from "@/lib/tipos";

/** Llama a crm_archivar_campana. Devuelve el mensaje de error, o null si salió bien. */
export async function archivarCampana(campanaId: string, archivar: boolean): Promise<string | null> {
  const { error } = await supabase().rpc("crm_archivar_campana", { p_campana: campanaId, p_archivar: archivar });
  return error ? mensajeError(error) : null;
}

/** Texto tras restaurar: archivar deja la campaña cerrada, y restaurar no la vuelve a activar. */
export function mensajeRestaurada(estado: EstadoCampana | undefined): string {
  if (!estado || estado === "activa") return "La campaña se restauró.";
  return `La campaña se restauró como ${ESTADOS_CAMPANA[estado].etiqueta}. Edítela y cambie el estado a Activa para que los ejecutivos vuelvan a recibir contactos.`;
}

/** Aviso que queda en pantalla después de restaurar, con enlace a Editar si la campaña no quedó activa. */
export function AvisoRestaurada({ campana, onCerrar }: {
  campana: { id: string; nombre: string; estado?: EstadoCampana };
  onCerrar: () => void;
}) {
  const activa = !campana.estado || campana.estado === "activa";
  return (
    <Aviso tipo={activa ? "exito" : "alerta"} className="mb-4">
      <p>
        <strong>{campana.nombre}</strong>: {mensajeRestaurada(campana.estado)}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {!activa && (
          <Link
            href={`/campanas/${campana.id}/editar`}
            className="inline-flex min-h-11 items-center rounded-lg bg-white px-4 text-sm font-semibold text-blue-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50"
          >
            Editar campaña
          </Link>
        )}
        <button type="button" onClick={onCerrar} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-slate-700 hover:bg-white/60">
          Cerrar aviso
        </button>
      </div>
    </Aviso>
  );
}

/** Botón «Archivar campaña» (con confirmación) o «Restaurar campaña» si ya está archivada. */
export function BotonArchivarCampana({ campana, onHecho }: {
  campana: { id: string; nombre: string; archivada?: boolean; estado?: EstadoCampana };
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
    avisar(archivar ? "La campaña quedó archivada" : mensajeRestaurada(campana.estado), "exito");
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
