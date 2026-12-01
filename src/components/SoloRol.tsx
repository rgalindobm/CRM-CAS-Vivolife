"use client";

import type { ReactNode } from "react";
import { usePerfil } from "@/lib/perfil";
import type { Rol } from "@/lib/tipos";
import { Vacio } from "./ui";

/** Muestra el contenido solo a los roles indicados. La seguridad real la aplica la base de datos. */
export function SoloRol({ roles, children }: { roles: Rol[]; children: ReactNode }) {
  const { rol } = usePerfil();
  if (!roles.includes(rol)) {
    return <Vacio titulo="No tiene permiso para ver esta pantalla">Pida acceso a un administrador.</Vacio>;
  }
  return <>{children}</>;
}
