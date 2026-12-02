"use client";

import { useEffect } from "react";
import type { ReactNode } from "react";
import { FranjaArchivados, useVerArchivados } from "@/components/admin/verArchivados";
import { MenuLateral } from "@/components/navegacion/MenuLateral";
import { Boton, Cargando, ProveedorAvisos } from "@/components/ui";
import { ProveedorPerfil, cerrarSesion, useEstadoPerfil } from "@/lib/perfil";

function Centro({ children }: { children: ReactNode }) {
  return <div className="flex min-h-screen items-center justify-center p-6">{children}</div>;
}

export default function LayoutApp({ children }: { children: ReactNode }) {
  const estado = useEstadoPerfil();
  const verArchivados = useVerArchivados();

  useEffect(() => {
    if (estado.fase === "sin_sesion") window.location.href = "/login";
  }, [estado.fase]);

  if (estado.fase === "cargando" || estado.fase === "sin_sesion") {
    return <Centro><Cargando /></Centro>;
  }
  if (estado.fase === "error") {
    return (
      <Centro>
        <div className="max-w-md text-center">
          <h1 className="text-lg font-semibold">No se pudo cargar su perfil</h1>
          <p className="mt-2 text-sm text-slate-600">{estado.mensaje}</p>
          <Boton className="mt-4" onClick={() => window.location.reload()}>Reintentar</Boton>
        </div>
      </Centro>
    );
  }
  if (estado.fase === "sin_acceso") {
    return (
      <Centro>
        <div className="max-w-md rounded-xl bg-white p-8 text-center shadow-sm ring-1 ring-slate-200">
          <h1 className="text-lg font-semibold text-slate-900">Sin acceso al CRM CAS</h1>
          <p className="mt-2 text-sm text-slate-600">
            El correo <strong>{estado.email}</strong> no tiene acceso al CRM: no está registrado o su
            usuario fue desactivado. Pida al administrador que lo revise en la pantalla Usuarios.
          </p>
          <Boton variante="secundario" className="mt-5" onClick={() => void cerrarSesion()}>Cerrar sesión</Boton>
        </div>
      </Centro>
    );
  }

  const { perfil } = estado;
  // Franja fija arriba mientras el administrador tiene encendido «Mostrar archivados».
  const franja = verArchivados && perfil.rol === "admin";

  return (
    <ProveedorPerfil perfil={perfil}>
      <ProveedorAvisos>
        <a
          href="#contenido"
          className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-lg focus:bg-white focus:px-4 focus:py-3 focus:text-sm focus:font-semibold focus:text-blue-700 focus:shadow-lg focus:outline focus:outline-2 focus:outline-blue-600"
        >
          Saltar al contenido
        </a>
        {franja && <FranjaArchivados />}
        <div className="min-h-screen lg:flex">
          <MenuLateral franja={franja} />
          <main id="contenido" tabIndex={-1} className="min-w-0 flex-1 p-4 outline-none sm:p-6 lg:ml-56">
            <div className="mx-auto max-w-7xl">{children}</div>
          </main>
        </div>
      </ProveedorAvisos>
    </ProveedorPerfil>
  );
}
