"use client";

// Búsqueda paginada de casos (contactos dentro de un loop) compartida por las listas de contactos.
import { useState } from "react";
import type { MouseEvent } from "react";
import { supabase } from "@/lib/supabase/client";
import type { Caso } from "@/lib/tipos";

export const POR_PAGINA = 50;
/** Valores especiales de los filtros de las listas. */
export const SIN_ASIGNAR = "sin_asignar";
export const PENDIENTES = "pendientes";

export interface FiltroCasos {
  /** Id de loop, o "" para todas. */
  campana: string;
  /** Estado del caso, PENDIENTES (los que siguen en cola) o "" para todos. */
  estado: string;
  /** Id de ejecutivo, SIN_ASIGNAR o "" para todos. */
  asesor: string;
  texto: string;
  pagina: number;
  /** Ingresó al loop desde / hasta (AAAA-MM-DD, hora de Guatemala). */
  desde?: string;
  hasta?: string;
  /** Código de rechazo o segmento (B51, 51, INSUFFICIENT_FUND…). */
  codigo?: string;
  /** Solo los que aún no tienen ninguna llamada registrada. */
  sinGestionar?: boolean;
  /** Filtros sobre datos extra de la base (todos deben cumplirse). */
  extras?: { campo: string; op: string; valor?: string | string[] }[];
  /** Orden por un dato extra o por una columna de la lista; sin él, por nombre. */
  orden?: { campo: string; tipo: string; dir: "asc" | "desc" } | { columna: string; dir: "asc" | "desc" } | null;
}

export interface PaginaCasos {
  filas: Caso[];
  /** Total de casos que cumplen el filtro (no solo los de esta página). */
  total: number;
}

/** Una página de casos con su total, en un solo viaje a la base (`crm_buscar_casos`). */
export async function buscarCasos(f: FiltroCasos): Promise<PaginaCasos> {
  const { data, error } = await supabase().rpc("crm_buscar_casos", {
    p_campana: f.campana || null,
    p_estado: f.estado && f.estado !== PENDIENTES ? f.estado : null,
    p_asesor: f.asesor && f.asesor !== SIN_ASIGNAR ? f.asesor : null,
    p_sin_asignar: f.asesor === SIN_ASIGNAR,
    p_texto: f.texto || null,
    p_pendientes: f.estado === PENDIENTES,
    p_pagina: f.pagina,
    p_por_pagina: POR_PAGINA,
    p_desde: f.desde || null,
    p_hasta: f.hasta || null,
    p_codigo: f.codigo || null,
    p_sin_gestionar: !!f.sinGestionar,
    p_filtros: f.extras?.length ? f.extras : null,
    p_orden: f.orden ?? null,
  });
  if (error) throw error;
  const r = data as { total?: number | string | null; filas?: Caso[] | null } | null;
  return { total: Number(r?.total) || 0, filas: r?.filas ?? [] };
}

/**
 * Página actual de una lista. Vuelve sola a la 1 cuando cambia `clave` (los filtros),
 * sin efectos ni cargas dobles.
 */
export function usePagina(clave: string): [number, (n: number) => void] {
  const [estado, setEstado] = useState({ clave, n: 1 });
  return [estado.clave === clave ? estado.n : 1, (n: number) => setEstado({ clave, n })];
}

/**
 * Clic en una fila de la lista: abre el contacto, salvo que el clic sea sobre un enlace, botón o casilla,
 * o que la persona esté seleccionando texto. Con Ctrl/Cmd abre en otra pestaña.
 */
export function alClicFila(e: MouseEvent<HTMLElement>, href: string, ir: (href: string) => void) {
  if (e.defaultPrevented) return;
  if (e.target instanceof Element && e.target.closest("a, button, input, select, textarea, label, summary")) return;
  if (window.getSelection()?.toString()) return;
  if (e.ctrlKey || e.metaKey) {
    window.open(href, "_blank", "noopener");
    return;
  }
  ir(href);
}
