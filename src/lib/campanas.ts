"use client";

// "Mis campañas": las campañas donde el usuario está en el equipo o tiene contactos asignados.
// Se piden una sola vez por sesión (el menú y las pantallas comparten la misma lista).
import { useCallback, useSyncExternalStore } from "react";
import { usePerfil } from "./perfil";
import { mensajeError, supabase } from "./supabase/client";
import type { EstadoCampana, TipoCampana } from "./tipos";

/** Fila de `crm_mis_campanas()`. `asignados`/`pendientes` son los casos asignados al usuario. */
export interface MiCampana {
  id: string;
  nombre: string;
  tipo: TipoCampana;
  estado: EstadoCampana;
  en_equipo: boolean;
  asignados: number;
  pendientes: number;
}

interface Estado {
  usuario: string | null;
  campanas?: MiCampana[];
  error: string | null;
}

const INICIAL: Estado = { usuario: null, error: null };
let estado: Estado = INICIAL;
let pedido: { usuario: string; promesa: Promise<void> } | null = null;
const oyentes = new Set<() => void>();

function emitir(nuevo: Estado) {
  estado = nuevo;
  oyentes.forEach((o) => o());
}

function normalizar(data: unknown): MiCampana[] {
  return ((data ?? []) as MiCampana[]).map((c) => ({
    ...c,
    en_equipo: Boolean(c.en_equipo),
    asignados: Number(c.asignados) || 0,
    pendientes: Number(c.pendientes) || 0,
  }));
}

/** Vuelve a pedir la lista (por ejemplo, con el botón «Actualizar» de Inicio). */
export function recargarMisCampanas(usuario: string): Promise<void> {
  if (pedido && pedido.usuario === usuario) return pedido.promesa;
  if (estado.usuario !== usuario) emitir({ usuario, error: null });
  else if (estado.error) emitir({ ...estado, error: null });

  // Se arranca en una microtarea para que `pedido` ya esté asignado cuando termine.
  const promesa = Promise.resolve().then(async () => {
    try {
      const { data, error } = await supabase().rpc("crm_mis_campanas");
      if (error) throw error;
      if (estado.usuario === usuario) emitir({ usuario, campanas: normalizar(data), error: null });
    } catch (e) {
      if (estado.usuario === usuario) emitir({ usuario, campanas: estado.campanas, error: mensajeError(e) });
    } finally {
      if (pedido?.usuario === usuario) pedido = null;
    }
  });
  pedido = { usuario, promesa };
  return promesa;
}

const leer = () => estado;
const leerServidor = () => INICIAL;

/**
 * Lista de "mis campañas" del usuario actual (todas, con cualquier estado).
 * `campanas` es undefined mientras carga. La primera pantalla que la usa la pide; las demás la reutilizan.
 */
export function useMisCampanas() {
  const { perfil } = usePerfil();
  const usuario = perfil.id;

  const suscribir = useCallback(
    (oyente: () => void) => {
      oyentes.add(oyente);
      if (estado.usuario !== usuario || (!estado.campanas && !estado.error && !pedido)) {
        void recargarMisCampanas(usuario);
      }
      return () => {
        oyentes.delete(oyente);
      };
    },
    [usuario],
  );

  const e = useSyncExternalStore(suscribir, leer, leerServidor);
  const propio = e.usuario === usuario;
  const recargar = useCallback(() => recargarMisCampanas(usuario), [usuario]);
  return {
    campanas: propio ? e.campanas : undefined,
    error: propio ? e.error : null,
    cargando: !propio || (!e.campanas && !e.error),
    recargar,
  };
}

/** Ids de una lista de "mis campañas". */
export function idsDe(lista: MiCampana[] | undefined): Set<string> {
  return new Set((lista ?? []).map((c) => c.id));
}

/** Pone primero las campañas del usuario, sin cambiar el orden dentro de cada grupo. */
export function miasPrimero<T extends { id: string }>(lista: T[], mias: Set<string>): T[] {
  return [...lista.filter((c) => mias.has(c.id)), ...lista.filter((c) => !mias.has(c.id))];
}

/**
 * Campaña a preseleccionar en un filtro: la única visible, si hay exactamente una; si no, "" (todas).
 */
export function unicaCampana(lista: { id: string }[] | undefined): string {
  return lista && lista.length === 1 ? lista[0].id : "";
}

/** Campaña inicial para pantallas que siempre trabajan con una: mía y activa, luego activa, luego la primera. */
export function campanaPreferida<T extends { id: string; estado: EstadoCampana }>(lista: T[], mias: Set<string>): T | undefined {
  return (
    lista.find((c) => mias.has(c.id) && c.estado === "activa") ??
    lista.find((c) => c.estado === "activa") ??
    lista.find((c) => mias.has(c.id)) ??
    lista[0]
  );
}

// ---------------------------------------------------------------- preferencias locales (solo comodidad)
/** Lee un valor guardado en este navegador. Devuelve null si no hay o si el navegador no lo permite. */
export function leerLocal(clave: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(clave);
  } catch {
    return null;
  }
}

/** Guarda (o borra, con null) un valor en este navegador. Si no se puede, no pasa nada. */
export function guardarLocal(clave: string, valor: string | null): void {
  try {
    if (valor === null) window.localStorage.removeItem(clave);
    else window.localStorage.setItem(clave, valor);
  } catch {
    // Navegación privada o almacenamiento bloqueado: la preferencia simplemente no se recuerda.
  }
}
