"use client";

// Bloqueo del caso mientras se gestiona. El servidor lo da por 5 minutos; aquí se renueva cada 2 minutos
// mientras la ficha siga abierta y a la vista, y se suelta al salir, al cerrar la pestaña o al ocultarla.
import { useCallback, useEffect, useRef, useState } from "react";
import { mensajeError, supabase } from "@/lib/supabase/client";

export type Bloqueo =
  | { fase: "ninguno" }
  | { fase: "mio"; hasta: string }
  | { fase: "ajeno"; tomadoPor: string | null; hasta: string | null }
  | { fase: "error"; mensaje: string };

type Respuesta = { ok: true; hasta: string } | { ok: false; tomado_por: string | null; hasta: string | null };

const RENOVAR_CADA_MS = 2 * 60 * 1000;

/**
 * Suelta el caso con una petición que sobrevive al cierre de la pestaña (`keepalive`).
 * Se usa en `pagehide` / `visibilitychange`, donde no se puede esperar una promesa.
 */
function soltarConKeepalive(casoId: string, token: string | null): Promise<unknown> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const llave = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !llave || !token) {
    // Sin token guardado: se intenta por la vía normal (puede no llegar si la página se cierra).
    return Promise.resolve(supabase().rpc("crm_soltar_contacto", { p_caso: casoId })).catch(() => undefined);
  }
  try {
    return fetch(`${url}/rest/v1/rpc/crm_soltar_contacto`, {
      method: "POST",
      keepalive: true,
      headers: { apikey: llave, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_caso: casoId }),
    }).catch(() => undefined);
  } catch {
    return Promise.resolve();
  }
}

/**
 * Bloqueo del caso para registrar la llamada.
 * - `activar`: el caso admite gestión (está en cola).
 * - `inmediato`: tomarlo al abrir la ficha (asesor asignado). Si es `false` (supervisor o administrador que solo
 *   revisa), la ficha se abre en modo lectura y el bloqueo se toma recién con `solicitar()`, al empezar a registrar.
 * `liberar()` se llama después de guardar una gestión: el servidor ya soltó el caso y deja de renovarse.
 */
export function useBloqueo(casoId: string, activar: boolean, inmediato = true) {
  const [bloqueo, setBloqueo] = useState<Bloqueo>({ fase: "ninguno" });
  const [intento, setIntento] = useState(0);
  const [pedido, setPedido] = useState(false);
  // Las llamadas van en fila para que "soltar" nunca se adelante a un "tomar" anterior.
  const fila = useRef<Promise<unknown>>(Promise.resolve());
  const renovar = useRef(false);
  /** El servidor nos dio el bloqueo y no lo hemos soltado. */
  const mio = useRef(false);
  /** Hay un "tomar" en camino. */
  const tomando = useRef(false);
  /** Se guardó la gestión: no volver a tomar solo (al volver a la pestaña, por ejemplo). */
  const liberado = useRef(false);
  /** Token de acceso de la sesión actual, guardado antes para poder soltar en `pagehide`. */
  const token = useRef<string | null>(null);

  const quiere = activar && (inmediato || pedido);

  // Token de la sesión: se lee una vez y se actualiza cuando Supabase lo renueva.
  useEffect(() => {
    let vivo = true;
    const sb = supabase();
    void sb.auth.getSession().then(({ data }) => {
      if (vivo) token.current = data.session?.access_token ?? null;
    });
    const { data: sub } = sb.auth.onAuthStateChange((_evento, sesion) => {
      token.current = sesion?.access_token ?? null;
    });
    return () => {
      vivo = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!quiere) return;
    let vivo = true;
    let oculto = false;
    liberado.current = false;

    const tomar = () => {
      tomando.current = true;
      fila.current = fila.current
        .then(async () => {
          if (!vivo) return;
          const { data, error } = await supabase().rpc("crm_tomar_contacto", { p_caso: casoId });
          if (!vivo) return;
          if (error) {
            renovar.current = false;
            mio.current = false;
            setBloqueo({ fase: "error", mensaje: mensajeError(error) });
            return;
          }
          const r = data as Respuesta;
          renovar.current = r.ok;
          mio.current = r.ok;
          setBloqueo(r.ok ? { fase: "mio", hasta: r.hasta } : { fase: "ajeno", tomadoPor: r.tomado_por, hasta: r.hasta });
        })
        .catch(() => undefined)
        .finally(() => {
          tomando.current = false;
        });
    };

    /** Suelta ya (sin esperar): al cerrar la pestaña o al ocultarla. */
    const soltarYa = () => {
      if (liberado.current) return;
      renovar.current = false;
      mio.current = false;
      const envio = soltarConKeepalive(casoId, token.current);
      fila.current = Promise.all([fila.current, envio]).catch(() => undefined);
    };

    const alOcultarPagina = () => {
      oculto = true;
      soltarYa();
    };

    const alMostrarPagina = (e: PageTransitionEvent) => {
      // Volvió desde la caché del navegador (atrás/adelante): tomar de nuevo.
      if (e.persisted && oculto && !liberado.current) {
        oculto = false;
        tomar();
      }
    };

    const alCambiarVisibilidad = () => {
      if (document.visibilityState === "hidden") {
        oculto = true;
        soltarYa();
      } else if (oculto && !liberado.current) {
        oculto = false;
        tomar();
      }
    };

    tomar();
    const reloj = setInterval(() => {
      if (renovar.current && document.visibilityState !== "hidden") tomar();
    }, RENOVAR_CADA_MS);
    window.addEventListener("pagehide", alOcultarPagina);
    window.addEventListener("pageshow", alMostrarPagina);
    document.addEventListener("visibilitychange", alCambiarVisibilidad);

    return () => {
      vivo = false;
      clearInterval(reloj);
      window.removeEventListener("pagehide", alOcultarPagina);
      window.removeEventListener("pageshow", alMostrarPagina);
      document.removeEventListener("visibilitychange", alCambiarVisibilidad);
      renovar.current = false;
      mio.current = false;
      fila.current = fila.current
        .then(() => supabase().rpc("crm_soltar_contacto", { p_caso: casoId }))
        .catch(() => undefined);
    };
  }, [casoId, quiere, intento]);

  const liberar = useCallback(() => {
    renovar.current = false;
    mio.current = false;
    liberado.current = true;
    setBloqueo({ fase: "ninguno" });
  }, []);

  const reintentar = useCallback(() => setIntento((n) => n + 1), []);

  /**
   * Pide el bloqueo al empezar a registrar (al elegir un resultado). No hace nada si ya lo tiene o va en camino.
   * También lo vuelve a tomar después de guardar, si se registra otra gestión.
   */
  const solicitar = useCallback(() => {
    if (!activar) return;
    if (!inmediato && !pedido) {
      setPedido(true);
      return;
    }
    if (mio.current || tomando.current) return;
    setIntento((n) => n + 1);
  }, [activar, inmediato, pedido]);

  return { bloqueo, liberar, reintentar, solicitar };
}
