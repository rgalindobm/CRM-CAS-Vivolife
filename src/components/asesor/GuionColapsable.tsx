"use client";

// Guion de la campaña: abierto la primera vez que el usuario ve la campaña y colapsado después.
// Se recuerda por campaña en este navegador (solo comodidad: si no se puede guardar, queda abierto).
import { useEffect, useState } from "react";
import { Boton } from "@/components/ui";
import { guardarLocal, leerLocal } from "@/lib/campanas";

const clave = (campanaId: string) => `crm_guion_visto_${campanaId}`;

export function GuionColapsable({ campanaId, guion }: { campanaId: string; guion: string }) {
  // Sin marca guardada = primera vez que se ve esta campaña.
  const [abierto, setAbierto] = useState(() => leerLocal(clave(campanaId)) === null);

  // Desde ahora la campaña ya "se vio": la próxima vez el guion arranca colapsado.
  useEffect(() => {
    guardarLocal(clave(campanaId), "1");
  }, [campanaId]);

  return (
    <section aria-labelledby="titulo-guion" className="rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
      <header className="flex items-center justify-between gap-3 px-5 py-3">
        <h2 id="titulo-guion" className="text-base font-semibold text-slate-900">Guion de la campaña</h2>
        <Boton
          variante="secundario" className="min-h-11" aria-expanded={abierto} aria-controls="texto-guion"
          onClick={() => setAbierto((v) => !v)}
        >
          {abierto ? "Ocultar guion" : "Mostrar guion"}
        </Boton>
      </header>
      {abierto && (
        <div id="texto-guion" className="whitespace-pre-wrap break-words border-t border-slate-100 px-5 py-4 text-sm leading-relaxed text-slate-800">
          {guion}
        </div>
      )}
    </section>
  );
}
