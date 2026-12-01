"use client";

import Link from "next/link";
import { Aviso, Cargando, Insignia, Vacio } from "@/components/ui";
import { useMisCampanas } from "@/lib/campanas";
import { useDatos } from "@/lib/datos";
import { TIPOS_CAMPANA, hoyGT, num } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { supabase } from "@/lib/supabase/client";
import type { Campana, Dashboard } from "@/lib/tipos";
import { datosDe } from "./util";

type CampanaBreve = Pick<Campana, "id" | "nombre" | "tipo">;

function Dato({ etiqueta, valor, tono }: { etiqueta: string; valor: number; tono?: "ambar" }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{etiqueta}</dt>
      <dd className={tono === "ambar" && valor > 0 ? "tabular text-xl font-bold text-amber-700" : "tabular text-xl font-bold text-slate-900"}>
        {num(valor)}
      </dd>
    </div>
  );
}

/**
 * Resumen de hoy de "Mis campañas" activas (solo supervisor y administrador).
 * El administrador que no está en ningún equipo ve todas las activas.
 */
export function CampanasActivas() {
  const { esAdmin } = usePerfil();
  const mis = useMisCampanas();
  const misActivas = (mis.campanas ?? []).filter((c) => c.estado === "activa").map((c) => c.id);
  const todas = esAdmin && !!mis.campanas && misActivas.length === 0;
  const listaLista = !!mis.campanas || !!mis.error;
  // Si "Mis campañas" falló, se muestra lo que la base de datos deje ver (para el supervisor, solo las suyas).
  const ids = mis.campanas ? misActivas.join(",") : null;

  const { datos, cargando, error } = useDatos(async () => {
    if (!listaLista) return null;
    if (!todas && ids === "") return [];
    const sb = supabase();
    let consulta = sb.from("crm_campanas").select("id, nombre, tipo").eq("estado", "activa");
    if (!todas && ids) consulta = consulta.in("id", ids.split(","));
    const campanas = datosDe<CampanaBreve[]>(await consulta.order("nombre"));
    const hoy = hoyGT();
    return Promise.all(
      campanas.map(async (c) => ({
        ...c,
        tablero: datosDe<Dashboard>(
          await sb.rpc("crm_dashboard", { p_campana: c.id, p_asesor: null, p_desde: hoy, p_hasta: hoy }),
        ),
      })),
    );
  }, [listaLista, todas, ids]);

  const titulo = todas ? "Campañas activas" : "Mis campañas";

  return (
    <section aria-labelledby="campanas-activas" className="mt-8">
      <h2 id="campanas-activas" className="mb-3 text-lg font-semibold text-slate-900">{titulo}</h2>
      {error && <Aviso tipo="error" className="mb-3">{error}</Aviso>}
      {!datos && (cargando || !listaLista) && <Cargando />}
      {datos && datos.length === 0 && (
        <Vacio titulo={todas ? "No hay campañas activas" : "No tiene campañas activas"}>
          {!todas && (mis.campanas ?? []).length === 0 && "Pida al administrador que lo agregue al equipo de la campaña."}
        </Vacio>
      )}
      {datos && datos.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {datos.map((c) => (
            <Link
              key={c.id}
              href={`/campanas/${c.id}`}
              className="block rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200 transition hover:ring-2 hover:ring-blue-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
            >
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-base font-semibold text-slate-900">{c.nombre}</h3>
                <Insignia tono="azul">{TIPOS_CAMPANA[c.tipo]}</Insignia>
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
                <Dato etiqueta="Base" valor={c.tablero.foto.base} />
                <Dato etiqueta="Pendientes" valor={c.tablero.foto.pendientes} />
                <Dato etiqueta="Sin asignar" valor={c.tablero.foto.sin_asignar} tono="ambar" />
                <Dato etiqueta="Gestiones hoy" valor={c.tablero.periodo.gestiones} />
              </dl>
              <p className="mt-4 text-sm font-semibold text-blue-700">Ver campaña →</p>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
