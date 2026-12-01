"use client";

// Cupones por campaña. Solo supervisor y administrador.
import { useState } from "react";
import { SoloRol } from "@/components/SoloRol";
import { CuponesCampana } from "@/components/cupones/CuponesCampana";
import { Aviso, Campo, Cargando, Encabezado, Selector, Vacio } from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { ESTADOS_CAMPANA } from "@/lib/formato";
import { supabase } from "@/lib/supabase/client";
import type { Campana } from "@/lib/tipos";

type CampanaCupones = Pick<Campana, "id" | "nombre" | "estado">;

function Cupones() {
  const [elegida, setElegida] = useState<string | null>(null);

  const { datos, cargando, error, recargar } = useDatos(async () => {
    const { data, error: e } = await supabase()
      .from("crm_campanas").select("id, nombre, estado").eq("usa_cupones", true).order("nombre");
    if (e) throw e;
    return (data ?? []) as CampanaCupones[];
  }, []);

  if (!datos) {
    if (error) {
      return (
        <Aviso tipo="error">
          {error} <button type="button" className="ml-2 font-semibold underline" onClick={recargar}>Reintentar</button>
        </Aviso>
      );
    }
    return cargando ? <Cargando /> : null;
  }
  if (datos.length === 0) {
    return (
      <Vacio titulo="Ninguna campaña usa cupones">
        El administrador puede activar los cupones al crear o editar una campaña.
      </Vacio>
    );
  }

  const campana =
    datos.find((c) => c.id === elegida) ?? datos.find((c) => c.estado === "activa") ?? datos[0];

  return (
    <div className="space-y-5">
      {datos.length > 1 ? (
        <Campo etiqueta="Campaña" className="w-full sm:w-96">
          <Selector value={campana.id} onChange={(e) => setElegida(e.target.value)}>
            {datos.map((c) => (
              <option key={c.id} value={c.id}>
                {c.estado === "activa" ? c.nombre : `${c.nombre} (${ESTADOS_CAMPANA[c.estado].etiqueta.toLowerCase()})`}
              </option>
            ))}
          </Selector>
        </Campo>
      ) : (
        <p className="text-sm text-slate-600">
          Campaña: <strong className="text-slate-900">{campana.nombre}</strong>
        </p>
      )}
      {/* La clave reinicia búsqueda, filtro y página al cambiar de campaña. */}
      <CuponesCampana key={campana.id} campanaId={campana.id} />
    </div>
  );
}

export default function PaginaCupones() {
  return (
    <SoloRol roles={["supervisor", "admin"]}>
      <Encabezado titulo="Cupones" descripcion="Códigos entregados a los clientes, canjes reportados por Vivolife y exportación." />
      <Cupones />
    </SoloRol>
  );
}
