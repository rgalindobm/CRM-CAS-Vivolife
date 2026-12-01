"use client";

// Pestaña Cargas (gestor): historial de bases subidas a la campaña.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Aviso, Boton, Cargando, Insignia, Paginacion, Tabla, Td, Th, Vacio } from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { fechaHora, num } from "@/lib/formato";
import { supabase } from "@/lib/supabase/client";
import type { Carga, Usuario } from "@/lib/tipos";

const POR_PAGINA = 50;

export function CargasCampana({ campanaId, usuarios }: { campanaId: string; usuarios: Usuario[] }) {
  const router = useRouter();
  const [pagina, setPagina] = useState(1);
  const { datos, cargando, error } = useDatos(async () => {
    const desde = (pagina - 1) * POR_PAGINA;
    const { data, count, error: e } = await supabase()
      .from("crm_cargas")
      .select("*", { count: "exact" })
      .eq("campana_id", campanaId)
      .order("iniciado_en", { ascending: false })
      .range(desde, desde + POR_PAGINA - 1);
    if (e) throw e;
    return { filas: data as Carga[], total: count ?? 0 };
  }, [campanaId, pagina]);

  const nombres = new Map(usuarios.map((u) => [u.id, u.nombre]));
  const irACargar = () => router.push(`/campanas/${campanaId}/cargar`);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900">Historial de cargas</h2>
        <Boton onClick={irACargar}>Cargar base</Boton>
      </div>

      {error && <Aviso tipo="error" className="mb-3">{error}</Aviso>}
      {!datos && cargando && <Cargando />}

      {datos && datos.total === 0 && (
        <Vacio titulo="Aún no se ha cargado ninguna base">Suba el Excel o CSV de la campaña con el botón «Cargar base».</Vacio>
      )}

      {datos && datos.filas.length > 0 && (
        <>
          <Tabla className={cargando ? "opacity-60" : undefined}>
            <thead>
              <tr>
                <Th>Fecha</Th>
                <Th>Archivo</Th>
                <Th>Quién</Th>
                <Th className="text-right">Filas</Th>
                <Th className="text-right">Nuevos</Th>
                <Th className="text-right">Actualizados</Th>
                <Th className="text-right">Reactivados</Th>
                <Th className="text-right">Duplicados</Th>
                <Th className="text-right">Inválidos</Th>
                <Th className="text-right">Resueltos</Th>
                <Th>Base completa</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {datos.filas.map((c) => (
                <tr key={c.id}>
                  <Td className="whitespace-nowrap">
                    {fechaHora(c.iniciado_en)}
                    {c.estado === "en_proceso" && <div><Insignia tono="ambar">Sin terminar</Insignia></div>}
                    {c.estado === "cancelada" && <div><Insignia tono="rojo">Cancelada</Insignia></div>}
                  </Td>
                  <Td className="max-w-64 break-words">{c.archivo ?? "—"}</Td>
                  <Td>{(c.usuario_id && nombres.get(c.usuario_id)) || "—"}</Td>
                  <Td className="tabular text-right">{num(c.total_filas)}</Td>
                  <Td className="tabular text-right">{num(c.nuevos)}</Td>
                  <Td className="tabular text-right">{num(c.actualizados)}</Td>
                  <Td className="tabular text-right">{num(c.reactivados)}</Td>
                  <Td className="tabular text-right">{num(c.duplicados)}</Td>
                  <Td className="tabular text-right">{num(c.invalidos)}</Td>
                  <Td className="tabular text-right">{num(c.resueltos)}</Td>
                  <Td>{c.base_completa ? <Insignia tono="azul">Sí</Insignia> : "No"}</Td>
                </tr>
              ))}
            </tbody>
          </Tabla>
          <Paginacion pagina={pagina} porPagina={POR_PAGINA} total={datos.total} onCambio={setPagina} />
          <p className="mt-2 text-xs text-slate-500">
            Reactivados: casos resueltos que volvieron a venir como pendientes. Resueltos: casos que dejaron de venir en una base completa.
          </p>
        </>
      )}
    </div>
  );
}
