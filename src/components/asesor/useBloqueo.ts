"use client";

// Bloqueo del caso mientras se gestiona (15 minutos en el servidor; aquí se renueva mientras siga abierto).
import { useCallback, useEffect, useRef, useState } from "react";
import { mensajeError, supabase } from "@/lib/supabase/client";

export type Bloqueo =
  | { fase: "ninguno" }
  | { fase: "mio"; hasta: string }
  | { fase: "ajeno"; tomadoPor: string | null; hasta: string | null }
  | { fase: "error"; mensaje: string };

type Respuesta = { ok: true; hasta: string } | { ok: false; tomado_por: string | null; hasta: string | null };

const RENOVAR_CADA_MS = 5 * 60 * 1000;

/**
 * Toma el caso al abrir la ficha (si `activar`) y lo suelta al salir.
 * `liberar()` se llama después de guardar una gestión: el servidor ya soltó el caso y deja de renovarse.
 */
export function useBloqueo(casoId: string, activar: boolean) {
  const [bloqueo, setBloqueo] = useState<Bloqueo>({ fase: "ninguno" });
  const [intento, setIntento] = useState(0);
  // Las llamadas van en fila para que "soltar" nunca se adelante a un "tomar" anterior.
  const fila = useRef<Promise<unknown>>(Promise.resolve());
  const renovar = useRef(false);

  useEffect(() => {
    if (!activar) return;
    let vivo = true;

    const tomar = () => {
      fila.current = fila.current
        .then(async () => {
          if (!vivo) return;
          const { data, error } = await supabase().rpc("crm_tomar_contacto", { p_caso: casoId });
          if (!vivo) return;
          if (error) {
            renovar.current = false;
            setBloqueo({ fase: "error", mensaje: mensajeError(error) });
            return;
          }
          const r = data as Respuesta;
          renovar.current = r.ok;
          setBloqueo(r.ok ? { fase: "mio", hasta: r.hasta } : { fase: "ajeno", tomadoPor: r.tomado_por, hasta: r.hasta });
        })
        .catch(() => undefined);
    };

    tomar();
    const reloj = setInterval(() => {
      if (renovar.current) tomar();
    }, RENOVAR_CADA_MS);

    return () => {
      vivo = false;
      clearInterval(reloj);
      renovar.current = false;
      fila.current = fila.current
        .then(() => supabase().rpc("crm_soltar_contacto", { p_caso: casoId }))
        .catch(() => undefined);
    };
  }, [casoId, activar, intento]);

  const liberar = useCallback(() => {
    renovar.current = false;
    setBloqueo({ fase: "ninguno" });
  }, []);

  const reintentar = useCallback(() => setIntento((n) => n + 1), []);

  return { bloqueo, liberar, reintentar };
}
