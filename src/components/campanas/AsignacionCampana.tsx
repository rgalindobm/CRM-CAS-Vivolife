"use client";

// Pestaña Asignación (gestor): resumen por asesor y reparto parejo de pendientes.
import { useState } from "react";
import { ReasignarAsesor } from "@/components/admin/ReasignarAsesor";
import type { UsuarioArchivable } from "@/components/admin/tiposArchivado";
import { Aviso, Boton, Cargando, Casilla, Selector, Tabla, Tarjeta, Td, Th, useAvisar } from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { ESTADOS_ACTIVOS, ROLES, num } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";

interface Conteo {
  total: number;
  pendientes: number;
}

/** Cuenta casos de la campaña. asesor: id, null = sin asignar, undefined = todos. */
async function contar(campanaId: string, asesor: string | null | undefined): Promise<Conteo> {
  const una = async (soloPendientes: boolean) => {
    let consulta = supabase().from("crm_v_casos").select("id", { count: "exact", head: true }).eq("campana_id", campanaId);
    if (asesor === null) consulta = consulta.is("asesor_id", null);
    else if (asesor) consulta = consulta.eq("asesor_id", asesor);
    if (soloPendientes) consulta = consulta.in("estado", ESTADOS_ACTIVOS);
    const { count, error } = await consulta;
    if (error) throw error;
    return count ?? 0;
  };
  const [total, pendientes] = await Promise.all([una(false), una(true)]);
  return { total, pendientes };
}

export function AsignacionCampana({ campanaId, usuarios, equipo, alCambiar }: {
  campanaId: string;
  /** Todos los usuarios del CRM visibles (activos e inactivos). */
  usuarios: UsuarioArchivable[];
  /** Ids de los usuarios del equipo de la campaña. */
  equipo: string[];
  /** Se llama después de repartir, para refrescar el equipo de la campaña. */
  alCambiar: () => void;
}) {
  const avisar = useAvisar();
  const { esGestor } = usePerfil();
  const porId = new Map(usuarios.map((u) => [u.id, u]));
  const miembros = equipo.map((id) => porId.get(id)).filter((u): u is UsuarioArchivable => !!u);

  const { datos, cargando, error, recargar } = useDatos(async () => {
    const ids = equipo;
    const [todos, sinAsignar, ...porAsesor] = await Promise.all([
      contar(campanaId, undefined),
      contar(campanaId, null),
      ...ids.map((id) => contar(campanaId, id)),
    ]);
    const asesores = ids.map((id, i) => ({ id, ...porAsesor[i] }));
    const suma = asesores.reduce((a, x) => ({ total: a.total + x.total, pendientes: a.pendientes + x.pendientes }), { total: 0, pendientes: 0 });
    return {
      todos,
      sinAsignar,
      asesores,
      // Casos de personas que ya no están en el equipo de la campaña.
      fuera: {
        total: Math.max(0, todos.total - sinAsignar.total - suma.total),
        pendientes: Math.max(0, todos.pendientes - sinAsignar.pendientes - suma.pendientes),
      },
    };
  }, [campanaId, equipo.join(",")]);

  // Reparto: por defecto, los asesores activos del equipo.
  const [marcados, setMarcados] = useState<Set<string>>(
    () => new Set(miembros.filter((u) => u.activo && !u.archivado && u.rol === "asesor").map((u) => u.id)),
  );
  const [agregados, setAgregados] = useState<string[]>([]);
  const [soloSinAsignar, setSoloSinAsignar] = useState(true);
  const [repartiendo, setRepartiendo] = useState(false);
  const [errorRepartir, setErrorRepartir] = useState<string | null>(null);
  const [resultado, setResultado] = useState<string | null>(null);

  const candidatos = [
    ...miembros.filter((u) => u.activo && !u.archivado),
    ...agregados.filter((id) => !equipo.includes(id)).map((id) => porId.get(id)).filter((u): u is UsuarioArchivable => !!u && u.activo && !u.archivado),
  ];
  const disponibles = usuarios.filter((u) => u.activo && !u.archivado && !candidatos.some((c) => c.id === u.id));
  const elegidos = candidatos.filter((u) => marcados.has(u.id));
  const porRepartir = datos ? (soloSinAsignar ? datos.sinAsignar.pendientes : datos.todos.pendientes) : null;

  function alternar(id: string) {
    setResultado(null);
    setMarcados((p) => {
      const s = new Set(p);
      if (s.has(id)) s.delete(id);
      else s.add(id);
      return s;
    });
  }

  function agregar(id: string) {
    if (!id) return;
    setResultado(null);
    setAgregados((p) => (p.includes(id) ? p : [...p, id]));
    setMarcados((p) => new Set(p).add(id));
  }

  async function repartir() {
    if (elegidos.length === 0 || repartiendo) return;
    if (!soloSinAsignar && !window.confirm(
      "Se repartirán TODOS los contactos pendientes de la campaña, incluidos los que ya tienen asesor. ¿Desea continuar?",
    )) return;
    setRepartiendo(true);
    setErrorRepartir(null);
    setResultado(null);
    const { data, error: e } = await supabase().rpc("crm_repartir", {
      p_campana: campanaId, p_asesores: elegidos.map((u) => u.id), p_solo_sin_asignar: soloSinAsignar,
    });
    setRepartiendo(false);
    if (e) {
      setErrorRepartir(mensajeError(e));
      return;
    }
    const n = (data as number | null) ?? 0;
    const texto = n === 0
      ? "No había contactos pendientes por repartir."
      : `Se ${n === 1 ? "repartió 1 contacto" : `repartieron ${num(n)} contactos`} entre ${elegidos.length} ${elegidos.length === 1 ? "persona" : "personas"}.`;
    setResultado(texto);
    avisar(texto, n === 0 ? "info" : "exito");
    recargar();
    alCambiar();
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div>
        <h2 className="mb-2 text-base font-semibold text-slate-900">Resumen por asesor</h2>
        {error && <Aviso tipo="error" className="mb-3">{error}</Aviso>}
        {!datos && cargando && <Cargando />}
        {datos && (
          <Tabla className={cargando ? "opacity-60" : undefined}>
            <thead>
              <tr>
                <Th>Asesor</Th>
                <Th className="text-right">Casos</Th>
                <Th className="text-right">Pendientes</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {datos.asesores.map((a) => {
                const u = porId.get(a.id);
                return (
                  <tr key={a.id}>
                    <Td>
                      <span className="font-medium">{u?.nombre ?? "Usuario eliminado"}</span>
                      {u && <span className="text-slate-500"> · {ROLES[u.rol] ?? u.rol}{u.archivado ? " (archivado)" : !u.activo && " (inactivo)"}</span>}
                    </Td>
                    <Td className="tabular text-right">{num(a.total)}</Td>
                    <Td className="tabular text-right">{num(a.pendientes)}</Td>
                  </tr>
                );
              })}
              {datos.asesores.length === 0 && (
                <tr><Td colSpan={3} className="text-slate-500">La campaña aún no tiene equipo. Se agrega al repartir o asignar.</Td></tr>
              )}
              {datos.fuera.total > 0 && (
                <tr>
                  <Td className="text-slate-600">Personas fuera del equipo</Td>
                  <Td className="tabular text-right">{num(datos.fuera.total)}</Td>
                  <Td className="tabular text-right">{num(datos.fuera.pendientes)}</Td>
                </tr>
              )}
              <tr className={datos.sinAsignar.pendientes > 0 ? "bg-amber-50" : undefined}>
                <Td className="font-medium">Sin asignar</Td>
                <Td className="tabular text-right">{num(datos.sinAsignar.total)}</Td>
                <Td className="tabular text-right font-semibold">{num(datos.sinAsignar.pendientes)}</Td>
              </tr>
              <tr className="bg-slate-50 font-semibold">
                <Td>Total</Td>
                <Td className="tabular text-right">{num(datos.todos.total)}</Td>
                <Td className="tabular text-right">{num(datos.todos.pendientes)}</Td>
              </tr>
            </tbody>
          </Tabla>
        )}
        <p className="mt-2 text-xs text-slate-500">Pendientes: casos nuevos, en gestión, en seguimiento o con compromiso.</p>
      </div>

      <Tarjeta titulo="Repartir parejo">
        <p className="text-sm text-slate-600">Reparte los contactos pendientes en partes iguales entre las personas que marque.</p>

        <fieldset className="mt-4">
          <legend className="mb-2 text-sm font-medium text-slate-700">Entre quiénes</legend>
          {candidatos.length === 0 ? (
            <p className="text-sm text-slate-500">La campaña no tiene equipo activo. Agregue personas con el selector de abajo.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {candidatos.map((u) => (
                <Casilla
                  key={u.id} checked={marcados.has(u.id)} disabled={repartiendo} onChange={() => alternar(u.id)}
                  etiqueta={<span>{u.nombre} <span className="text-slate-500">· {ROLES[u.rol] ?? u.rol}</span></span>}
                />
              ))}
            </div>
          )}
        </fieldset>

        {disponibles.length > 0 && (
          <label className="mt-4 block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Agregar a otra persona</span>
            <Selector value="" disabled={repartiendo} onChange={(e) => agregar(e.target.value)}>
              <option value="">Elija un usuario activo…</option>
              {disponibles.map((u) => <option key={u.id} value={u.id}>{u.nombre} · {ROLES[u.rol] ?? u.rol}</option>)}
            </Selector>
          </label>
        )}

        <Casilla
          className="mt-4" etiqueta="Solo los que no tienen asesor" checked={soloSinAsignar} disabled={repartiendo}
          onChange={(e) => { setSoloSinAsignar(e.target.checked); setResultado(null); }}
        />
        {!soloSinAsignar && (
          <Aviso tipo="alerta" className="mt-3">
            Se reasignarán todos los pendientes, también los que ya tienen asesor. El historial de llamadas no cambia.
          </Aviso>
        )}

        {porRepartir !== null && (
          <p className="mt-4 text-sm text-slate-700">
            {porRepartir === 0
              ? soloSinAsignar ? "No hay contactos pendientes sin asesor." : "No hay contactos pendientes."
              : <>
                  Se repartirán <strong>{num(porRepartir)}</strong> {porRepartir === 1 ? "contacto" : "contactos"}
                  {elegidos.length > 0 && <> (unos {num(Math.ceil(porRepartir / elegidos.length))} por persona)</>}.
                </>}
          </p>
        )}

        {errorRepartir && <Aviso tipo="error" className="mt-3">{errorRepartir}</Aviso>}
        {resultado && <Aviso tipo="exito" className="mt-3">{resultado}</Aviso>}

        <Boton
          tamano="lg" className="mt-4 w-full" cargando={repartiendo}
          disabled={elegidos.length === 0 || porRepartir === 0}
          onClick={() => void repartir()}
        >
          {elegidos.length === 0 ? "Marque al menos una persona" : `Repartir parejo entre ${elegidos.length}`}
        </Boton>
      </Tarjeta>

      {esGestor && (
        <ReasignarAsesor
          campanaId={campanaId} usuarios={usuarios} equipo={equipo}
          alTerminar={() => { recargar(); alCambiar(); }}
        />
      )}
    </div>
  );
}
