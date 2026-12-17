"use client";

// Pestaña Asignación (gestor): resumen por ejecutivo, cuotas del reparto automático y reparto parejo de pendientes.
import { useState } from "react";
import { ReasignarAsesor } from "@/components/admin/ReasignarAsesor";
import type { UsuarioArchivable } from "@/components/admin/tiposArchivado";
import { Aviso, Boton, Cargando, Casilla, Entrada, Modal, Selector, Tabla, Tarjeta, Td, Th, useAvisar } from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { ESTADOS_ACTIVOS, ROLES, num } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";

interface Conteo {
  total: number;
  pendientes: number;
}

/** Cuenta casos del loop. asesor: id, null = sin asignar, undefined = todos. */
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
  /** Ids de los usuarios del equipo del loop. */
  equipo: string[];
  /** Se llama después de repartir, para refrescar el equipo del loop. */
  alCambiar: () => void;
}) {
  const avisar = useAvisar();
  const { esGestor, esAdmin } = usePerfil();
  const porId = new Map(usuarios.map((u) => [u.id, u]));
  const miembros = equipo.map((id) => porId.get(id)).filter((u): u is UsuarioArchivable => !!u);

  const { datos, cargando, error, recargar } = useDatos(async () => {
    const ids = equipo;
    const [cuotas, todos, sinAsignar, ...porAsesor] = await Promise.all([
      supabase().from("crm_campana_equipo").select("usuario_id, cuota").eq("campana_id", campanaId),
      contar(campanaId, undefined),
      contar(campanaId, null),
      ...ids.map((id) => contar(campanaId, id)),
    ]);
    if (cuotas.error) throw cuotas.error;
    const cuotaDe = new Map((cuotas.data as { usuario_id: string; cuota: number }[]).map((c) => [c.usuario_id, c.cuota]));
    const asesores = ids.map((id, i) => ({ id, cuota: cuotaDe.get(id) ?? 1, ...porAsesor[i] }));
    const suma = asesores.reduce((a, x) => ({ total: a.total + x.total, pendientes: a.pendientes + x.pendientes }), { total: 0, pendientes: 0 });
    return {
      todos,
      sinAsignar,
      asesores,
      // Casos de personas que ya no están en el equipo del loop.
      fuera: {
        total: Math.max(0, todos.total - sinAsignar.total - suma.total),
        pendientes: Math.max(0, todos.pendientes - sinAsignar.pendientes - suma.pendientes),
      },
    };
  }, [campanaId, equipo.join(",")]);

  // Reparto: por defecto, los ejecutivos activos del equipo.
  const [marcados, setMarcados] = useState<Set<string>>(
    () => new Set(miembros.filter((u) => u.activo && !u.archivado && u.rol === "asesor").map((u) => u.id)),
  );
  const [agregados, setAgregados] = useState<string[]>([]);
  const [soloSinAsignar, setSoloSinAsignar] = useState(true);
  const [repartiendo, setRepartiendo] = useState(false);
  const [errorRepartir, setErrorRepartir] = useState<string | null>(null);
  const [resultado, setResultado] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  // Cuotas en edición (texto de cada casilla); null = sin cambios.
  const [cuotasEdit, setCuotasEdit] = useState<Record<string, string> | null>(null);
  const [guardandoCuotas, setGuardandoCuotas] = useState(false);

  const recibeReparto = (id: string) => {
    const u = porId.get(id);
    return !!u && u.activo && !u.archivado && u.rol === "asesor";
  };
  const cuotaDe = (a: { id: string; cuota: number }) => {
    const t = cuotasEdit?.[a.id];
    if (t === undefined) return a.cuota;
    const n = Number(t);
    return Number.isInteger(n) && n >= 0 && n <= 1000 ? n : NaN;
  };
  const sumaCuotas = datos
    ? datos.asesores.filter((a) => recibeReparto(a.id)).reduce((t, a) => t + (cuotaDe(a) || 0), 0)
    : 0;
  const cuotasInvalidas = !!datos && datos.asesores.some((a) => Number.isNaN(cuotaDe(a)));

  async function guardarCuotas() {
    if (!datos || !cuotasEdit || guardandoCuotas) return;
    if (cuotasInvalidas) return avisar("Cada cuota es un número entero de 0 a 1000", "error");
    setGuardandoCuotas(true);
    const p = Object.fromEntries(datos.asesores.map((a) => [a.id, cuotaDe(a)]));
    const { error: e } = await supabase().rpc("crm_guardar_cuotas", { p_campana: campanaId, p_cuotas: p });
    setGuardandoCuotas(false);
    if (e) return avisar(mensajeError(e), "error");
    avisar("Cuotas guardadas", "exito");
    setCuotasEdit(null);
    recargar();
  }

  // Solo el administrador agrega personas de fuera del equipo (al repartir quedan en el equipo).
  const candidatos = [
    ...miembros.filter((u) => u.activo && !u.archivado),
    ...(esAdmin ? agregados : [])
      .filter((id) => !equipo.includes(id)).map((id) => porId.get(id))
      .filter((u): u is UsuarioArchivable => !!u && u.activo && !u.archivado),
  ];
  const disponibles = esAdmin ? usuarios.filter((u) => u.activo && !u.archivado && !candidatos.some((c) => c.id === u.id)) : [];
  const elegidos = candidatos.filter((u) => marcados.has(u.id));
  const porRepartir = datos ? (soloSinAsignar ? datos.sinAsignar.pendientes : datos.todos.pendientes) : null;
  // Reparto previsto: el servidor reparte por turnos en el orden de la lista, así que los primeros reciben uno más.
  const reparto = elegidos.map((u, i) => {
    const n = porRepartir ?? 0;
    const base = Math.floor(n / elegidos.length);
    return { usuario: u, casos: base + (i < n % elegidos.length ? 1 : 0) };
  });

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
    setConfirmando(false);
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
        <h2 className="mb-2 text-base font-semibold text-slate-900">Resumen por ejecutivo</h2>
        {error && <Aviso tipo="error" className="mb-3">{error}</Aviso>}
        {!datos && cargando && <Cargando />}
        {datos && (
          <Tabla className={cargando ? "opacity-60" : undefined}>
            <thead>
              <tr>
                <Th>Ejecutivo</Th>
                <Th className="text-right">Casos</Th>
                <Th className="text-right">Pendientes</Th>
                <Th className="text-right">Cuota</Th>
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
                    <Td className="text-right">
                      <span className="inline-flex items-center justify-end gap-2">
                        {esGestor ? (
                          <Entrada
                            type="number" min={0} max={1000} step={1} aria-label={`Cuota de ${u?.nombre ?? "ejecutivo"}`}
                            className="w-20 text-right" value={cuotasEdit?.[a.id] ?? String(a.cuota)} disabled={guardandoCuotas}
                            onChange={(e) => setCuotasEdit((p) => ({ ...(p ?? {}), [a.id]: e.target.value }))}
                          />
                        ) : <span className="tabular">{a.cuota}</span>}
                        <span className="tabular w-12 text-xs text-slate-600">
                          {recibeReparto(a.id) && sumaCuotas > 0 && !Number.isNaN(cuotaDe(a))
                            ? `${Math.round((cuotaDe(a) / sumaCuotas) * 100)} %`
                            : "—"}
                        </span>
                      </span>
                    </Td>
                  </tr>
                );
              })}
              {datos.asesores.length === 0 && (
                <tr>
                  <Td colSpan={4} className="text-slate-600">
                    {esAdmin
                      ? "El loop aún no tiene equipo. Se agrega al repartir o asignar, o desde «Editar»."
                      : "El loop aún no tiene equipo. Pida a un administrador que agregue personas."}
                  </Td>
                </tr>
              )}
              {datos.fuera.total > 0 && (
                <tr>
                  <Td className="text-slate-600">Personas fuera del equipo</Td>
                  <Td className="tabular text-right">{num(datos.fuera.total)}</Td>
                  <Td className="tabular text-right">{num(datos.fuera.pendientes)}</Td>
                  <Td />
                </tr>
              )}
              <tr className={datos.sinAsignar.pendientes > 0 ? "bg-amber-50" : undefined}>
                <Td className="font-medium">Sin asignar</Td>
                <Td className="tabular text-right">{num(datos.sinAsignar.total)}</Td>
                <Td className="tabular text-right font-semibold">{num(datos.sinAsignar.pendientes)}</Td>
                <Td />
              </tr>
              <tr className="bg-slate-50 font-semibold">
                <Td>Total</Td>
                <Td className="tabular text-right">{num(datos.todos.total)}</Td>
                <Td className="tabular text-right">{num(datos.todos.pendientes)}</Td>
                <Td />
              </tr>
            </tbody>
          </Tabla>
        )}
        <p className="mt-2 text-xs text-slate-600">Pendientes: casos nuevos, en gestión, en seguimiento o con compromiso.</p>
        <p className="mt-1 text-xs text-slate-600">
          Cuota: peso de cada ejecutivo en el reparto automático de los casos que entran por señales (regla «reparto
          automático»). 1 a todos = parejo; 2 recibe el doble que 1; 0 no recibe casos automáticos. Cada caso nuevo va a
          quien está más lejos de su proporción, contando sus pendientes. Solo cuentan ejecutivos activos.
        </p>
        {esGestor && cuotasEdit && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Boton tamano="sm" cargando={guardandoCuotas} disabled={cuotasInvalidas} onClick={() => void guardarCuotas()}>Guardar cuotas</Boton>
            <Boton tamano="sm" variante="secundario" disabled={guardandoCuotas} onClick={() => setCuotasEdit(null)}>Descartar</Boton>
            {cuotasInvalidas && <span className="text-xs text-red-700">Cada cuota es un número entero de 0 a 1000.</span>}
          </div>
        )}
      </div>

      <Tarjeta titulo="Repartir parejo">
        <p className="text-sm text-slate-600">Reparte los contactos pendientes en partes iguales entre las personas que marque.</p>

        <fieldset className="mt-4">
          <legend className="mb-2 text-sm font-medium text-slate-700">Entre quiénes</legend>
          {candidatos.length === 0 ? (
            <p className="text-sm text-slate-600">
              {esAdmin
                ? "El loop no tiene equipo activo. Agregue personas con el selector de abajo."
                : "El loop no tiene equipo activo. Pida a un administrador que agregue personas al equipo."}
            </p>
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
          className="mt-4" etiqueta="Solo los que no tienen ejecutivo" checked={soloSinAsignar} disabled={repartiendo}
          onChange={(e) => { setSoloSinAsignar(e.target.checked); setResultado(null); }}
        />
        {!soloSinAsignar && (
          <Aviso tipo="alerta" className="mt-3">
            Se reasignarán todos los pendientes, también los que ya tienen ejecutivo. El historial de llamadas no cambia.
          </Aviso>
        )}

        {porRepartir !== null && (
          <p className="mt-4 text-sm text-slate-700">
            {porRepartir === 0
              ? soloSinAsignar ? "No hay contactos pendientes sin ejecutivo." : "No hay contactos pendientes."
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
          onClick={() => { setErrorRepartir(null); setConfirmando(true); }}
        >
          {elegidos.length === 0 ? "Marque al menos una persona" : `Repartir parejo entre ${elegidos.length}`}
        </Boton>
      </Tarjeta>

      {confirmando && porRepartir !== null && (
        <Modal
          abierto titulo="Confirmar reparto" onCerrar={() => { if (!repartiendo) setConfirmando(false); }}
          pie={
            <>
              <Boton variante="secundario" disabled={repartiendo} onClick={() => setConfirmando(false)}>Cancelar</Boton>
              <Boton variante={soloSinAsignar ? "primario" : "peligro"} cargando={repartiendo} onClick={() => void repartir()}>
                Sí, repartir {num(porRepartir)}
              </Boton>
            </>
          }
        >
          <div className="space-y-3 text-sm text-slate-800">
            <p>
              Se repartirán <strong>{num(porRepartir)} {porRepartir === 1 ? "contacto pendiente" : "contactos pendientes"}</strong>
              {soloSinAsignar ? " que no tienen ejecutivo" : ", incluidos los que ya tienen ejecutivo,"} entre{" "}
              {elegidos.length} {elegidos.length === 1 ? "persona" : "personas"}:
            </p>
            <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
              {reparto.map((r) => (
                <li key={r.usuario.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span className="min-w-0">
                    {r.usuario.nombre} <span className="text-slate-600">· {ROLES[r.usuario.rol] ?? r.usuario.rol}</span>
                  </span>
                  <span className="tabular shrink-0 font-semibold">{num(r.casos)} {r.casos === 1 ? "caso" : "casos"}</span>
                </li>
              ))}
            </ul>
            {!soloSinAsignar && (
              <Aviso tipo="alerta">Los casos que ya tenían ejecutivo también cambian de persona. El historial de llamadas no cambia.</Aviso>
            )}
            {errorRepartir && <Aviso tipo="error">{errorRepartir}</Aviso>}
          </div>
        </Modal>
      )}

      {esGestor && (
        <ReasignarAsesor
          campanaId={campanaId} usuarios={usuarios} equipo={equipo}
          alTerminar={() => { recargar(); alCambiar(); }}
        />
      )}
    </div>
  );
}
