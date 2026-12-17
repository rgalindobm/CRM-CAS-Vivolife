"use client";

// Base limpia de un loop para subir a Markelo.app (.xlsx). La arma el servidor con los mismos filtros de la
// lista de contactos; siempre excluye «No contactar» y queda registrada en el historial como exportación.
import { PENDIENTES, SIN_ASIGNAR } from "@/components/asesor/casos";
import { descargarExcel } from "@/lib/excel";
import { hoyGT } from "@/lib/formato";
import { hojaMarkelo } from "@/lib/markelo";
import { supabase } from "@/lib/supabase/client";

export interface FiltroMarkelo {
  campana: string;
  /** Estado del caso, PENDIENTES o "" (sin estado elegido = solo casos abiertos, salvo incluirCerrados). */
  estado: string;
  /** Id de ejecutivo, SIN_ASIGNAR o "". */
  asesor: string;
  texto: string;
  desde?: string;
  hasta?: string;
  codigo?: string;
  sinGestionar?: boolean;
  incluirCerrados?: boolean;
}

/** Pide la base al servidor y descarga el .xlsx. Devuelve cuántas filas trae. */
export async function descargarMarkelo(f: FiltroMarkelo): Promise<number> {
  const { data, error } = await supabase().rpc("crm_exportar_markelo", {
    p_campana: f.campana,
    p_estado: f.estado && f.estado !== PENDIENTES ? f.estado : null,
    p_asesor: f.asesor && f.asesor !== SIN_ASIGNAR ? f.asesor : null,
    p_sin_asignar: f.asesor === SIN_ASIGNAR,
    p_texto: f.texto || null,
    p_desde: f.desde || null,
    p_hasta: f.hasta || null,
    p_codigo: f.codigo || null,
    p_sin_gestionar: !!f.sinGestionar,
    p_incluir_cerrados: !!f.incluirCerrados && f.estado !== PENDIENTES,
  });
  if (error) throw error;
  const r = data as { campana?: string; filas?: Record<string, unknown>[] } | null;
  const hoja = hojaMarkelo(r?.filas ?? []);
  const nombre = `Markelo - ${r?.campana ?? "loop"} - ${hoyGT()}`.replace(/[\\/:*?"<>|]+/g, " ").slice(0, 120);
  await descargarExcel(nombre, [hoja]);
  return hoja.filas.length;
}
