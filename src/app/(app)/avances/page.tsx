"use client";

// Tablero central de avances: la misma información vista por producto, campaña, loop o ejecutivo.
// «Cartera» es la foto de hoy; «en el periodo» es lo que se hizo entre las dos fechas.
import { useState } from "react";
import { SoloRol } from "@/components/SoloRol";
import {
  Aviso, Boton, Campo, Cargando, Encabezado, Entrada, Indicador, Insignia, Pestanas, Tabla, Tarjeta, Td, Th, Vacio, cx,
} from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { FAMILIAS_LOOP, fecha, hoyGT, num, pct, q, sumarDias } from "@/lib/formato";
import { supabase } from "@/lib/supabase/client";
import type { FamiliaLoop } from "@/lib/tipos";

type Dimension = "producto" | "campana" | "loop" | "ejecutivo";

interface Comun {
  producto_id: string; producto: string; campana_id: string; campana: string;
  regla_id: string | null; loop: string | null; familia: FamiliaLoop | null;
  asesor_id: string | null; ejecutivo: string | null; es_canal: boolean;
}
interface FilaCartera extends Comun {
  personas: number; valor: number; sin_gestionar: number; gestionados: number; contactados: number;
  en_seguimiento: number; denegados: number; recuperados: number; agotados: number; monto_recuperado: number;
}
interface FilaActividad extends Comun {
  llamadas: number; personas_llamadas: number; contactos: number; seguimientos: number; denegados: number; exitos: number;
  monto_recuperado: number;
}
interface Avance { desde: string; hasta: string; cartera: FilaCartera[]; actividad: FilaActividad[] }

interface Grupo {
  clave: string; nombre: string; detalle: string | null; canal: boolean; familia: FamiliaLoop | null;
  personas: number; valor: number; sin_gestionar: number; gestionados: number; contactados: number; en_seguimiento: number;
  denegados: number; recuperados: number; agotados: number; monto_recuperado: number;
  llamadas: number; contactos: number; exitos: number; monto_periodo: number;
}

const DIMENSIONES: { valor: Dimension; etiqueta: string }[] = [
  { valor: "producto", etiqueta: "Por producto" },
  { valor: "campana", etiqueta: "Por campaña" },
  { valor: "loop", etiqueta: "Por loop" },
  { valor: "ejecutivo", etiqueta: "Por ejecutivo" },
];

function identidad(f: Comun, d: Dimension): { clave: string; nombre: string; detalle: string | null } {
  if (d === "producto") return { clave: f.producto_id, nombre: f.producto, detalle: null };
  if (d === "campana") return { clave: f.campana_id, nombre: f.campana, detalle: f.producto };
  if (d === "loop") {
    return f.regla_id
      ? { clave: f.regla_id, nombre: f.loop ?? "Loop", detalle: `${f.producto} · ${f.campana}` }
      : { clave: `sin-${f.campana_id}`, nombre: "Sin loop (base cargada a la campaña)", detalle: `${f.producto} · ${f.campana}` };
  }
  return f.asesor_id
    ? { clave: f.asesor_id, nombre: f.ejecutivo ?? "Ejecutivo", detalle: f.es_canal ? "Canal" : null }
    : { clave: "sin-asignar", nombre: "Sin asignar (en cola)", detalle: null };
}

function agrupar(a: Avance, d: Dimension): Grupo[] {
  const grupos = new Map<string, Grupo>();
  const tomar = (f: Comun): Grupo => {
    const id = identidad(f, d);
    let g = grupos.get(id.clave);
    if (!g) {
      g = {
        ...id, canal: d === "ejecutivo" && f.es_canal, familia: d === "loop" ? f.familia : null,
        personas: 0, valor: 0, sin_gestionar: 0, gestionados: 0, contactados: 0, en_seguimiento: 0, denegados: 0,
        recuperados: 0, agotados: 0, monto_recuperado: 0, llamadas: 0, contactos: 0, exitos: 0, monto_periodo: 0,
      };
      grupos.set(id.clave, g);
    }
    return g;
  };
  for (const f of a.cartera) {
    const g = tomar(f);
    g.personas += Number(f.personas) || 0; g.valor += Number(f.valor) || 0; g.sin_gestionar += Number(f.sin_gestionar) || 0;
    g.gestionados += Number(f.gestionados) || 0; g.contactados += Number(f.contactados) || 0;
    g.en_seguimiento += Number(f.en_seguimiento) || 0; g.denegados += Number(f.denegados) || 0;
    g.recuperados += Number(f.recuperados) || 0; g.agotados += Number(f.agotados) || 0;
    g.monto_recuperado += Number(f.monto_recuperado) || 0;
  }
  for (const f of a.actividad) {
    const g = tomar(f);
    g.llamadas += Number(f.llamadas) || 0; g.contactos += Number(f.contactos) || 0; g.exitos += Number(f.exitos) || 0;
    g.monto_periodo += Number(f.monto_recuperado) || 0;
  }
  return [...grupos.values()].sort((x, y) => y.personas - x.personas || y.llamadas - x.llamadas || x.nombre.localeCompare(y.nombre));
}

export default function PaginaAvances() {
  return (
    <SoloRol roles={["supervisor", "admin"]}>
      <Avances />
    </SoloRol>
  );
}

function Avances() {
  const hoy = hoyGT();
  const [desde, setDesde] = useState(() => sumarDias(hoy, -29));
  const [hasta, setHasta] = useState(hoy);
  const [dimension, setDimension] = useState<Dimension>("producto");

  const rangoValido = !!desde && !!hasta && desde <= hasta;
  const { datos, cargando, error, recargar } = useDatos(async () => {
    if (!rangoValido) return null;
    const { data, error } = await supabase().rpc("crm_avance", { p_desde: desde, p_hasta: hasta });
    if (error) throw error;
    return data as Avance;
  }, [desde, hasta, rangoValido]);

  const grupos = datos ? agrupar(datos, dimension) : [];
  const total = grupos.reduce(
    (t, g) => ({
      personas: t.personas + g.personas, valor: t.valor + g.valor, gestionados: t.gestionados + g.gestionados,
      contactados: t.contactados + g.contactados, recuperados: t.recuperados + g.recuperados,
      monto_recuperado: t.monto_recuperado + g.monto_recuperado, llamadas: t.llamadas + g.llamadas,
      contactos: t.contactos + g.contactos, sin_gestionar: t.sin_gestionar + g.sin_gestionar,
    }),
    { personas: 0, valor: 0, gestionados: 0, contactados: 0, recuperados: 0, monto_recuperado: 0, llamadas: 0, contactos: 0, sin_gestionar: 0 },
  );

  return (
    <>
      <Encabezado
        titulo="Avances"
        descripcion="El avance de toda la operación, visto por producto, campaña, loop o ejecutivo."
      >
        <Boton variante="secundario" className="min-h-11" cargando={cargando} onClick={recargar}>Actualizar</Boton>
      </Encabezado>

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Campo etiqueta="Actividad desde" className="w-full sm:w-44">
          <Entrada type="date" value={desde} max={hasta || undefined} onChange={(e) => setDesde(e.target.value)} />
        </Campo>
        <Campo etiqueta="Hasta" className="w-full sm:w-44">
          <Entrada type="date" value={hasta} min={desde || undefined} max={hoy} onChange={(e) => setHasta(e.target.value)} />
        </Campo>
        <div className="flex flex-wrap gap-2 pb-0.5">
          <Boton variante="fantasma" tamano="sm" onClick={() => { setDesde(hoy); setHasta(hoy); }}>Hoy</Boton>
          <Boton variante="fantasma" tamano="sm" onClick={() => { setDesde(sumarDias(hoy, -6)); setHasta(hoy); }}>7 días</Boton>
          <Boton variante="fantasma" tamano="sm" onClick={() => { setDesde(sumarDias(hoy, -29)); setHasta(hoy); }}>30 días</Boton>
        </div>
      </div>

      {!rangoValido ? (
        <Aviso tipo="alerta">La fecha inicial debe ser anterior o igual a la final.</Aviso>
      ) : error ? (
        <Aviso tipo="error">{error}</Aviso>
      ) : !datos ? (
        <Cargando />
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Indicador etiqueta="Personas en cartera" valor={num(total.personas)} detalle={`${q(total.valor)} en juego`} />
            <Indicador etiqueta="Ya gestionadas" valor={pct(total.gestionados, total.personas)} detalle={`${num(total.sin_gestionar)} sin gestionar`} />
            <Indicador etiqueta="Contactadas" valor={pct(total.contactados, total.personas)} detalle={`${num(total.contactados)} personas`} />
            <Indicador etiqueta="Recuperadas" valor={pct(total.recuperados, total.personas)} tono="verde" detalle={`${q(total.monto_recuperado)} recuperados`} />
            <Indicador
              etiqueta="Llamadas en el periodo" valor={num(total.llamadas)}
              detalle={`${pct(total.contactos, total.llamadas)} con contacto · ${fecha(datos.desde)} a ${fecha(datos.hasta)}`}
            />
          </div>

          <Pestanas opciones={DIMENSIONES} valor={dimension} onCambio={setDimension} className="mb-4 w-full sm:w-fit" />

          <Tarjeta>
            {grupos.length === 0 ? (
              <Vacio titulo="Todavía no hay nada que medir">Cuando haya personas en las campañas o loops, aquí aparecerá su avance.</Vacio>
            ) : (
              <Tabla>
                <thead>
                  <tr>
                    <Th>{DIMENSIONES.find((x) => x.valor === dimension)?.etiqueta.replace("Por ", "").replace(/^./, (c) => c.toUpperCase())}</Th>
                    <Th>Personas</Th>
                    <Th className="hidden lg:table-cell">Valor</Th>
                    <Th>Avance</Th>
                    <Th>Gestionadas</Th>
                    <Th>Contactadas</Th>
                    <Th className="hidden md:table-cell">Denegadas</Th>
                    <Th>Recuperadas</Th>
                    <Th className="hidden sm:table-cell">Llamadas</Th>
                  </tr>
                </thead>
                <tbody>
                  {grupos.map((g) => (
                    <tr key={g.clave}>
                      <Td>
                        <span className="font-medium text-slate-900">{g.nombre}</span>
                        {g.familia && <Insignia tono={FAMILIAS_LOOP[g.familia].tono} className="ml-2">{FAMILIAS_LOOP[g.familia].etiqueta}</Insignia>}
                        {g.canal && <Insignia tono="morado" className="ml-2">Canal</Insignia>}
                        {g.detalle && !g.canal && <span className="block text-xs text-slate-600">{g.detalle}</span>}
                      </Td>
                      <Td className="tabular font-semibold">{num(g.personas)}</Td>
                      <Td className="tabular hidden lg:table-cell">{q(g.valor)}</Td>
                      <Td className="min-w-28"><Barra g={g} /></Td>
                      <Td className="tabular">{num(g.gestionados)} <span className="text-slate-600">{g.personas ? pct(g.gestionados, g.personas) : ""}</span></Td>
                      <Td className="tabular">{num(g.contactados)} <span className="text-slate-600">{g.personas ? pct(g.contactados, g.personas) : ""}</span></Td>
                      <Td className={cx("tabular hidden md:table-cell", g.denegados > 0 && "text-red-700")}>{num(g.denegados)}</Td>
                      <Td className="tabular">
                        <span className={cx(g.recuperados > 0 && "font-semibold text-emerald-700")}>{num(g.recuperados)}</span>{" "}
                        <span className="text-slate-600">{g.personas ? pct(g.recuperados, g.personas) : ""}</span>
                        {g.monto_recuperado > 0 && <span className="block text-xs text-slate-600">{q(g.monto_recuperado)}</span>}
                      </Td>
                      <Td className="tabular hidden sm:table-cell">
                        {num(g.llamadas)}
                        {g.llamadas > 0 && <span className="block whitespace-nowrap text-xs text-slate-600">{pct(g.contactos, g.llamadas)} contacto · {num(g.exitos)} cierres</span>}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Tabla>
            )}
            <p className="mt-3 text-xs text-slate-600">
              Personas, valor y porcentajes son la foto de hoy de la cartera (sin contar los casos que ya salieron de un
              loop). «Llamadas» cuenta lo registrado entre las fechas elegidas.
              {dimension === "ejecutivo" && " La cartera se cuenta por quien tiene asignado el caso; las llamadas, por quien las hizo."}
            </p>
          </Tarjeta>
        </>
      )}
    </>
  );
}

/** Barra del avance de la cartera: recuperadas, en seguimiento, denegadas, agotadas y llamadas sin resultado. */
function Barra({ g }: { g: Grupo }) {
  if (g.personas === 0) return <div className="h-2.5 rounded-full bg-slate-100" />;
  const otras = Math.max(g.gestionados - g.recuperados - g.en_seguimiento - g.denegados - g.agotados, 0);
  const partes = [
    { k: "rec", n: g.recuperados, c: "bg-emerald-600", t: "Recuperadas" },
    { k: "seg", n: g.en_seguimiento, c: "bg-blue-600", t: "En seguimiento" },
    { k: "den", n: g.denegados, c: "bg-red-600", t: "Denegadas" },
    { k: "ago", n: g.agotados, c: "bg-slate-500", t: "Agotadas" },
    { k: "otr", n: otras, c: "bg-amber-400", t: "Llamadas, sin resultado aún" },
  ].filter((p) => p.n > 0);
  return (
    <div
      className="flex h-2.5 overflow-hidden rounded-full bg-slate-200" role="img"
      aria-label={partes.map((p) => `${p.t}: ${p.n}`).join(", ") || "Sin gestionar"}
    >
      {partes.map((p) => <div key={p.k} className={p.c} style={{ width: `${(p.n / g.personas) * 100}%` }} title={`${p.t}: ${num(p.n)}`} />)}
    </div>
  );
}
