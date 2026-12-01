"use client";

// Sesión y perfil del usuario dentro del CRM.
import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { supabase } from "./supabase/client";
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
    const sb = supabase();

    async function cargar() {
      const { data: sesion } = await sb.auth.getSession();
      if (!vivo) return;
      if (!sesion.session) return setEstado({ fase: "sin_sesion" });
      const { data, error } = await sb.rpc("crm_mi_perfil");
      if (!vivo) return;
      if (error) return setEstado({ fase: "error", mensaje: error.message });
      if (!data) return setEstado({ fase: "sin_acceso", email: sesion.session.user.email ?? "" });
      setEstado({ fase: "listo", perfil: data as Perfil });
    }

    cargar();
    const { data: sub } = sb.auth.onAuthStateChange((evento) => {
      if (evento === "SIGNED_OUT") setEstado({ fase: "sin_sesion" });
    });
    return () => {
      vivo = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  return estado;
}

export function ProveedorPerfil({ perfil, children }: { perfil: Perfil; children: ReactNode }) {
  return <Contexto.Provider value={perfil}>{children}</Contexto.Provider>;
}

export async function cerrarSesion() {
  await supabase().auth.signOut();
  window.location.href = "/login";
}
