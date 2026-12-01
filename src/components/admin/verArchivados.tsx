"use client";

// Modo administrador «Mostrar archivados». El valor vive en localStorage y el cliente de Supabase lo manda
// como cabecera en cada petición (ver src/lib/supabase/client.ts). Al cambiarlo se recarga la página.
import { useSyncExternalStore } from "react";
import { Boton, Interruptor } from "@/components/ui";
import { usePerfil } from "@/lib/perfil";
import { fijarVerArchivados, verArchivadosActivo } from "@/lib/supabase/client";

function suscribir(avisar: () => void) {
  window.addEventListener("storage", avisar);
  return () => window.removeEventListener("storage", avisar);
}
const enServidor = () => false;

/** ¿Está encendido «Mostrar archivados» en este navegador? */
export function useVerArchivados(): boolean {
  return useSyncExternalStore(suscribir, verArchivadosActivo, enServidor);
}

/** Guarda el modo y recarga la página para que todas las listas se vuelvan a pedir. */
export function cambiarVerArchivados(activo: boolean) {
  fijarVerArchivados(activo);
  window.location.reload();
}

/** Interruptor «Mostrar archivados». Solo lo ve el administrador. */
export function InterruptorArchivados({ oscuro = false, className }: { oscuro?: boolean; className?: string }) {
  const { esAdmin } = usePerfil();
  const activo = useVerArchivados();
  if (!esAdmin) return null;
  return (
    <Interruptor
      activo={activo} onCambio={cambiarVerArchivados} oscuro={oscuro} className={className}
      etiqueta="Mostrar archivados"
    />
  );
}

/** Altura de la franja (para que el menú y el contenido queden debajo): h-14 en móvil, h-10 desde sm. */
export function FranjaArchivados() {
  return (
    <div
      role="status"
      className="sticky top-0 z-[70] flex h-14 items-center justify-between gap-3 bg-amber-400 px-3 text-xs font-semibold leading-tight text-amber-950 shadow sm:h-10 sm:px-4 sm:text-sm"
    >
      <span className="min-w-0">Modo administrador: mostrando elementos archivados</span>
      <Boton
        variante="secundario" tamano="sm" className="shrink-0 whitespace-nowrap sm:py-1"
        onClick={() => cambiarVerArchivados(false)}
      >
        Dejar de mostrar
      </Boton>
    </div>
  );
}
