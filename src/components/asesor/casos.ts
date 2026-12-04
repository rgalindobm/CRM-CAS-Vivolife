"use client";

// Búsqueda paginada de casos (contactos dentro de una campaña) compartida por las listas de contactos.
import { useState } from "react";
import type { MouseEvent } from "react";
import { supabase } from "@/lib/supabase/client";
import type { Caso } from "@/lib/tipos";

export const POR_PAGINA = 50;
/** Valores especiales de los filtros de las listas. */
export const SIN_ASIGNAR = "sin_asignar";
export const PENDIENTES = "pendientes";

export interface FiltroCasos {
  /** Id de campaña, o "" para todas. */
  campana: string;
  /** Estado del caso, PENDIENTES (los que siguen en cola) o "" para todos. */
  estado: string;
  /** Id de ejecutivo, SIN_ASIGNAR o "" para todos. */
  asesor: string;
  texto: string;
  pagina: number;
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
