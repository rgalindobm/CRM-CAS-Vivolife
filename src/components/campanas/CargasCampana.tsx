"use client";

// Pestaña Cargas (gestor): historial de bases subidas al loop.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Aviso, Boton, Cargando, Insignia, Paginacion, Tabla, Td, Th, Vacio, cx } from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { fechaHora, num } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { supabase } from "@/lib/supabase/client";
import type { Carga, Usuario } from "@/lib/tipos";
import { ModalEliminarCarga, ModalMoverCarga, type LoopDestino } from "./CorregirCarga";

const POR_PAGINA = 50;

/** "25 nuevos · 10 actualizados · 15 resueltos": solo los números distintos de cero. */
function resumenCarga(c: Carga): string {
  const partes: [number, string, string][] = [
    [c.nuevos, "nuevo", "nuevos"],
    [c.actualizados, "actualizado", "actualizados"],
    [c.reactivados, "reactivado", "reactivados"],
    [c.resueltos, "resuelto", "resueltos"],
    [c.duplicados, "duplicado", "duplicados"],
    [c.invalidos, "con error", "con error"],
    [c.bloqueados ?? 0, "bloqueado", "bloqueados"],
  ];
  const texto = partes.filter(([n]) => n > 0).map(([n, uno, varios]) => `${num(n)} ${n === 1 ? uno : varios}`).join(" · ");
  return texto || "Sin cambios";
}

export function CargasCampana({ campanaId, usuarios, archivada = false }: {
  campanaId: string;
  usuarios: Usuario[];
  /** Loop archivado: no se ofrece cargar (el servidor lo rechaza). */
  archivada?: boolean;
}) {
  const router = useRouter();
  const { esAdmin } = usePerfil();
  const [pagina, setPagina] = useState(1);
  const [corrigiendo, setCorrigiendo] = useState<{ carga: Carga; accion: "mover" | "eliminar" } | null>(null);
  const [version, setVersion] = useState(0);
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
  }, [campanaId, pagina, version]);

  // Loops del mismo producto (destinos para «Mover») y nombres para «Movida desde».
  const { datos: loops } = useDatos(async () => {
    const { data: actual } = await supabase().from("crm_campanas").select("producto_id").eq("id", campanaId).maybeSingle();
    const { data, error: e } = await supabase().from("crm_campanas").select("id, nombre, producto_id, archivada").order("nombre");
    if (e) throw e;
    const todos = (data ?? []) as (LoopDestino & { producto_id: string | null; archivada: boolean | null })[];
    return {
      nombres: new Map(todos.map((l) => [l.id, l.nombre])),
      destinos: todos.filter((l) => !l.archivada && l.id !== campanaId && l.producto_id === actual?.producto_id),
    };
  }, [campanaId]);

  const nombres = new Map(usuarios.map((u) => [u.id, u.nombre]));
  const corregible = (c: Carga) => !c.eliminada_en && c.nuevos > 0;
  const estado = (c: Carga) => (
    <>
      {c.eliminada_en && <Insignia tono="rojo">Eliminada {fechaHora(c.eliminada_en)}</Insignia>}
      {c.movida_desde && (
        <Insignia tono="morado">Movida desde «{loops?.nombres.get(c.movida_desde) ?? "otro loop"}»</Insignia>
      )}
    </>
  );
  const acciones = (c: Carga) => corregible(c) ? (
    <div className="flex flex-wrap gap-2">
      <Boton tamano="sm" variante="secundario" onClick={() => setCorrigiendo({ carga: c, accion: "mover" })}>Mover</Boton>
      <Boton tamano="sm" variante="peligro" onClick={() => setCorrigiendo({ carga: c, accion: "eliminar" })}>Eliminar</Boton>
    </div>
  ) : null;
  const alTerminar = () => { setCorrigiendo(null); setVersion((v) => v + 1); };
  const irACargar = () => router.push(`/campanas/${campanaId}/cargar`);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900">Historial de cargas</h2>
        {!archivada && <Boton onClick={irACargar}>Cargar base</Boton>}
      </div>
      {archivada && (
        <Aviso tipo="alerta" className="mb-3">Este loop está archivado; restáurelo antes de cargar una base.</Aviso>
      )}

      {error && <Aviso tipo="error" className="mb-3">{error}</Aviso>}
      {!datos && cargando && <Cargando />}

      {datos && datos.total === 0 && (
        <Vacio titulo="Aún no se ha cargado ninguna base">
          {archivada ? "El loop está archivado." : "Suba el Excel o CSV del loop con el botón «Cargar base»."}
        </Vacio>
      )}

      {datos && datos.filas.length > 0 && (
        <>
          {/* Celular, tablet y pantallas medianas: una tarjeta por carga. Pantalla ancha: tabla completa. */}
          <ul className={cx("space-y-3 md:grid md:grid-cols-2 md:gap-3 md:space-y-0 2xl:hidden", cargando && "opacity-60")}>
            {datos.filas.map((c) => (
              <li key={c.id} className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="tabular font-semibold text-slate-900">{fechaHora(c.iniciado_en)}</span>
                  {c.base_completa && <Insignia tono="azul">Base completa</Insignia>}
                  {c.estado === "en_proceso" && <Insignia tono="ambar">Sin terminar</Insignia>}
                  {c.estado === "cancelada" && <Insignia tono="rojo">Cancelada</Insignia>}
                  {estado(c)}
                </div>
                <p className="mt-1 break-words text-sm text-slate-800">{c.archivo ?? "Archivo sin nombre"}</p>
                <p className="text-sm text-slate-600">{(c.usuario_id && nombres.get(c.usuario_id)) || "—"} · {num(c.total_filas)} filas</p>
                <p className={cx("tabular mt-2 text-sm font-medium text-slate-900", c.eliminada_en && "line-through")}>{resumenCarga(c)}</p>
                {corregible(c) && <div className="mt-3">{acciones(c)}</div>}
              </li>
            ))}
          </ul>
          <Tabla className={cx("hidden 2xl:block", cargando && "opacity-60")}>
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
                <Th className="text-right">Con error</Th>
                <Th className="text-right">Bloqueados</Th>
                <Th className="text-right">Resueltos</Th>
                <Th>Base completa</Th>
                <Th><span className="sr-only">Acciones</span></Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {datos.filas.map((c) => (
                <tr key={c.id}>
                  <Td className="whitespace-nowrap">
                    {fechaHora(c.iniciado_en)}
                    {c.estado === "en_proceso" && <div><Insignia tono="ambar">Sin terminar</Insignia></div>}
                    {c.estado === "cancelada" && <div><Insignia tono="rojo">Cancelada</Insignia></div>}
                    <div className="flex flex-col items-start gap-1">{estado(c)}</div>
                  </Td>
                  <Td className="max-w-64 break-words">{c.archivo ?? "—"}</Td>
                  <Td>{(c.usuario_id && nombres.get(c.usuario_id)) || "—"}</Td>
                  <Td className="tabular text-right">{num(c.total_filas)}</Td>
                  <Td className="tabular text-right">{num(c.nuevos)}</Td>
                  <Td className="tabular text-right">{num(c.actualizados)}</Td>
                  <Td className="tabular text-right">{num(c.reactivados)}</Td>
                  <Td className="tabular text-right">{num(c.duplicados)}</Td>
                  <Td className="tabular text-right">{num(c.invalidos)}</Td>
                  <Td className="tabular text-right">{num(c.bloqueados ?? 0)}</Td>
                  <Td className="tabular text-right">{num(c.resueltos)}</Td>
                  <Td>{c.base_completa ? <Insignia tono="azul">Sí</Insignia> : "No"}</Td>
                  <Td>{acciones(c)}</Td>
                </tr>
              ))}
            </tbody>
          </Tabla>
          <Paginacion pagina={pagina} porPagina={POR_PAGINA} total={datos.total} onCambio={setPagina} />
          <p className="mt-2 text-xs text-slate-600">
            Reactivados: casos resueltos que volvieron a venir como pendientes. Resueltos: casos que dejaron de venir en una base completa.
            Bloqueados: contactos que ya están en otro loop que quien cargó no administra; no se cargaron.
            ¿Se subió en el loop equivocado? Use «Mover» para pasar sus casos al loop correcto, o «Eliminar» para quitarlos.
          </p>
        </>
      )}

      {corrigiendo?.accion === "mover" && (
        <ModalMoverCarga
          carga={corrigiendo.carga} destinos={loops?.destinos ?? []}
          onCerrar={() => setCorrigiendo(null)} onHecho={alTerminar}
        />
      )}
      {corrigiendo?.accion === "eliminar" && (
        <ModalEliminarCarga
          carga={corrigiendo.carga} esAdmin={esAdmin}
          onCerrar={() => setCorrigiendo(null)} onHecho={alTerminar}
        />
      )}
    </div>
  );
}
