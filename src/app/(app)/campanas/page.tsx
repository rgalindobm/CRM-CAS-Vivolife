"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ordenarCampanas, rangoFechas } from "@/components/campanas/datos";
import { Aviso, Boton, Cargando, Encabezado, Insignia, Vacio } from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { ESTADOS_CAMPANA, TIPOS_CAMPANA, num, pct } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { supabase } from "@/lib/supabase/client";
import type { Campana, Dashboard } from "@/lib/tipos";

function Numero({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{etiqueta}</dt>
      <dd className="tabular mt-0.5 text-lg font-bold text-slate-900">{valor}</dd>
    </div>
  );
}

function TarjetaCampana({ campana, esAsesor }: { campana: Campana; esAsesor: boolean }) {
  // Cada tarjeta pide sus números por separado para que la lista aparezca de inmediato.
  const { datos, cargando, error } = useDatos(async () => {
    const { data, error: e } = await supabase().rpc("crm_dashboard", {
      p_campana: campana.id, p_asesor: null, p_desde: null, p_hasta: null,
    });
    if (e) throw e;
    return data as Dashboard;
  }, [campana.id]);

  const estado = ESTADOS_CAMPANA[campana.estado];
  const pendiente = cargando && !datos ? "…" : "—";

  return (
    <Link
      href={`/campanas/${campana.id}`}
      className="flex flex-col rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200 transition hover:shadow-md hover:ring-blue-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Insignia tono="azul">{TIPOS_CAMPANA[campana.tipo] ?? campana.tipo}</Insignia>
        <Insignia tono={estado?.tono}>{estado?.etiqueta ?? campana.estado}</Insignia>
      </div>
      <h2 className="mt-2 text-lg font-semibold leading-snug text-slate-900">{campana.nombre}</h2>
      <p className="mt-1 text-sm text-slate-500">{rangoFechas(campana.fecha_inicio, campana.fecha_fin)}</p>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-slate-100 pt-4 sm:grid-cols-4">
        <Numero etiqueta={esAsesor ? "Mi base" : "Base"} valor={datos ? num(datos.foto.base) : pendiente} />
        <Numero etiqueta="Pendientes" valor={datos ? num(datos.foto.pendientes) : pendiente} />
        <Numero etiqueta="Gestionados" valor={datos ? pct(datos.foto.gestionados, datos.foto.base) : pendiente} />
        <Numero etiqueta="Recuperados" valor={datos ? num(datos.meta.recuperados) : pendiente} />
      </dl>
      {error && <p className="mt-3 text-xs font-medium text-red-600">No se pudieron cargar los números: {error}</p>}
    </Link>
  );
}

export default function PaginaCampanas() {
  const router = useRouter();
  const { esAdmin, esAsesor } = usePerfil();
  const { datos, cargando, error, recargar } = useDatos(async () => {
    const { data, error: e } = await supabase().from("crm_campanas").select("*");
    if (e) throw e;
    return ordenarCampanas(data as Campana[]);
  }, []);

  return (
    <>
      <Encabezado titulo="Campañas" descripcion="Elija una campaña para ver su avance, sus contactos y su guion.">
        {esAdmin && <Boton onClick={() => router.push("/campanas/nueva")}>Nueva campaña</Boton>}
      </Encabezado>

      {error && (
        <Aviso tipo="error" className="mb-4">
          {error} <button type="button" className="font-semibold underline" onClick={recargar}>Reintentar</button>
        </Aviso>
      )}

      {!datos && cargando && <Cargando texto="Cargando campañas…" />}

      {datos && datos.length === 0 && (
        <Vacio titulo="Aún no hay campañas">
          {esAdmin ? "Cree la primera con el botón «Nueva campaña»." : "El administrador todavía no ha creado ninguna."}
        </Vacio>
      )}

      {datos && datos.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {datos.map((c) => <TarjetaCampana key={c.id} campana={c} esAsesor={esAsesor} />)}
        </div>
      )}
    </>
  );
}
