"use client";

// Sesión y perfil del usuario dentro del CRM.
import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { mensajeError, supabase } from "./supabase/client";
import type { Perfil } from "./tipos";

type Estado =
  | { fase: "cargando" }
  | { fase: "sin_sesion" }
  | { fase: "sin_acceso"; email: string }
  | { fase: "error"; mensaje: string }
  | { fase: "listo"; perfil: Perfil };

const Contexto = createContext<Perfil | null>(null);

/** Perfil del usuario actual. Solo se usa dentro de las pantallas de la app. */
export function usePerfil() {
  const perfil = useContext(Contexto);
  if (!perfil) throw new Error("usePerfil se usa dentro de <ProveedorPerfil>");
  return {
    perfil,
    rol: perfil.rol,
    esAdmin: perfil.rol === "admin",
    /** Supervisor o administrador. */
    esGestor: perfil.rol === "admin" || perfil.rol === "supervisor",
    esAsesor: perfil.rol === "asesor",
  };
}

export function useEstadoPerfil(): Estado {
  const [estado, setEstado] = useState<Estado>({ fase: "cargando" });

  useEffect(() => {
    let vivo = true;
    let ultimaRevision = 0;
    const sb = supabase();

    async function cargar() {
      const { data: sesion } = await sb.auth.getSession();
      if (!vivo) return;
      if (!sesion.session) return setEstado({ fase: "sin_sesion" });
      const { data, error } = await sb.rpc("crm_mi_perfil");
      if (!vivo) return;
      if (error && /Sesión cerrada/i.test(error.message)) {
        // La sesión se cerró en otro dispositivo o la revocó un administrador.
        await sb.auth.signOut({ scope: "local" });
        return setEstado({ fase: "sin_sesion" });
      }
      if (error) {
        const texto = mensajeError(error);
        return setEstado({
          fase: "error",
          mensaje: /conexión/i.test(texto)
            ? "Sin conexión con el CRM. Revise su internet y pulse Reintentar."
            : texto,
        });
      }
      if (!data) {
        // La sesión pudo cerrarse en otro dispositivo: se confirma con el servidor antes de decir "sin acceso".
        const { error: errUsuario } = await sb.auth.getUser();
        if (!vivo) return;
        if (errUsuario && /session|jwt|not.?found|expired/i.test(errUsuario.message)) {
          await sb.auth.signOut({ scope: "local" });
          return setEstado({ fase: "sin_sesion" });
        }
        return setEstado({ fase: "sin_acceso", email: sesion.session.user.email ?? "" });
      }
      ultimaRevision = Date.now();
      setEstado({ fase: "listo", perfil: data as Perfil });
    }

    // Al volver a la pestaña, confirma con el servidor que la sesión sigue abierta
    // (se pudo cerrar en otro dispositivo o el usuario pudo quedar sin acceso).
    async function revisar() {
      if (document.visibilityState !== "visible" || Date.now() - ultimaRevision < 60_000) return;
      ultimaRevision = Date.now();
      const { error } = await sb.auth.getUser();
      if (!vivo) return;
      if (error && error.status && error.status >= 400 && error.status < 500) {
        await sb.auth.signOut({ scope: "local" });
        setEstado({ fase: "sin_sesion" });
      }
    }

    cargar();
    document.addEventListener("visibilitychange", revisar);
    const reloj = setInterval(() => void revisar(), 2 * 60_000);
    const { data: sub } = sb.auth.onAuthStateChange((evento) => {
      if (evento === "SIGNED_OUT") setEstado({ fase: "sin_sesion" });
    });
    return () => {
      vivo = false;
      document.removeEventListener("visibilitychange", revisar);
      clearInterval(reloj);
      sub.subscription.unsubscribe();
    };
  }, []);

  return estado;
}

export function ProveedorPerfil({ perfil, children }: { perfil: Perfil; children: ReactNode }) {
  return <Contexto.Provider value={perfil}>{children}</Contexto.Provider>;
}

/**
 * Cierra la sesión. Por defecto solo en este dispositivo; con `todos` cierra la sesión
 * en todos los dispositivos de la cuenta (la base de datos deja de responderles al instante).
 */
export async function cerrarSesion(todos = false) {
  const sb = supabase();
  try {
    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token;
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const llave = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    // Se cierra primero en el servidor y se espera la respuesta: así el token deja de servir
    // aunque alguien lo haya copiado. Luego se borra la sesión de este navegador.
    if (token && url && llave) {
      await fetch(`${url}/auth/v1/logout?scope=${todos ? "global" : "local"}`, {
        method: "POST",
        keepalive: true,
        headers: { apikey: llave, Authorization: `Bearer ${token}` },
      }).catch(() => undefined);
    }
    await sb.auth.signOut({ scope: "local" });
  } finally {
    window.location.href = "/login";
  }
}
