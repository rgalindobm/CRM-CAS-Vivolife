"use client";

// Carga de datos para pantallas: evita escribir efectos a mano.
import { useCallback, useEffect, useState } from "react";
import type { DependencyList } from "react";
import { mensajeError } from "./supabase/client";

/**
 * Ejecuta `cargar` al montar y cada vez que cambian `deps`.
 *   const { datos, cargando, error, recargar } = useDatos(async () => {
 *     const { data, error } = await supabase().from("crm_campanas").select("*");
 *     if (error) throw error;
 *     return data as Campana[];
 *   }, []);
 * Mientras recarga conserva los datos anteriores (no parpadea).
 * `deps` solo admite valores simples (texto, número, booleano, null).
 */
export function useDatos<T>(cargar: () => Promise<T>, deps: DependencyList) {
  const [version, setVersion] = useState(0);
  // Las dependencias deben ser valores simples (texto, número, booleano o null).
  const clave = `${JSON.stringify(deps)}:${version}`;
  const [estado, setEstado] = useState<{ clave: string | null; datos?: T; error: string | null }>({
    clave: null,
    error: null,
  });

  useEffect(() => {
    let vivo = true;
    cargar().then(
      (datos) => {
        if (vivo) setEstado({ clave, datos, error: null });
      },
      (e) => {
        if (vivo) setEstado((p) => ({ clave, datos: p.datos, error: mensajeError(e) }));
      },
    );
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave]);

  const recargar = useCallback(() => setVersion((v) => v + 1), []);
  return {
    datos: estado.datos,
    cargando: estado.clave !== clave,
    error: estado.clave === clave ? estado.error : null,
    recargar,
  };
}

/** Devuelve el valor con retraso (para búsquedas mientras se escribe). */
export function useRetraso<T>(valor: T, ms = 300): T {
  const [v, setV] = useState(valor);
  useEffect(() => {
    const t = setTimeout(() => setV(valor), ms);
    return () => clearTimeout(t);
  }, [valor, ms]);
  return v;
}
