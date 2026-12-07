"use client";

// Tablero de loops: por cada loop (preventivo, reactivo, por segmento) cuántas personas hay, cuánto
// facturan al mes y en qué va la gestión: llamados, contactados, denegados, recuperados.
import { EtiquetaLoop, NotaPrioridad } from "@/components/asesor/EtiquetaLoop";
import Link from "next/link";
import { useState } from "react";
import { SoloRol } from "@/components/SoloRol";
import {
  Aviso, Boton, Cargando, Encabezado, Indicador, Insignia, Paginacion, Tabla, Tarjeta, Td, Th, Vacio, cx,
} from "@/components/ui";
import { EditarFiltroLoop, NuevoLoop } from "@/components/senales/NuevoLoop";
import { PrioridadLoops } from "@/components/senales/PrioridadLoops";
import { useDatos } from "@/lib/datos";
import { usePerfil } from "@/lib/perfil";
import { ESTADOS_CASO, FAMILIAS_LOOP, fechaHora, num, pct, q, telefono } from "@/lib/formato";
import { supabase } from "@/lib/supabase/client";
import type { Caso, FamiliaLoop, LoopTablero } from "@/lib/tipos";

const ORDEN: FamiliaLoop[] = ["preventivo", "reactivo", "segmento", "operativo"];
const POR_PAGINA = 25;
const NUMERICOS = [
  "personas", "valor_mensual", "sin_gestionar", "gestionados", "contactados", "en_seguimiento", "denegados",
  "recuperados", "agotados", "escalados", "monto_recuperado", "con_canal", "calificados", "prioridad", "en_otro_loop",
] as const;

export default function PaginaLoops() {
  return (
    <SoloRol roles={["supervisor", "admin"]}>
      <Loops />
    </SoloRol>
  );
}

function Loops() {
  const [abierto, setAbierto] = useState<string | null>(null);
  const { esAdmin } = usePerfil();
  // "nuevo", "prioridad" o el id del loop cuyo filtro se edita.
  const [editor, setEditor] = useState<string | null>(null);
  const { datos: loops, cargando, error, recargar } = useDatos(async () => {
    const { data, error } = await supabase().rpc("crm_tablero_loops");
    if (error) throw error;
    // Los números grandes llegan como texto: se convierten una sola vez.
    return ((data ?? []) as LoopTablero[]).map((l) => {
      const fila = { ...l };
      for (const k of NUMERICOS) fila[k] = Number(l[k]) || 0;
      return fila;
    });
  }, []);

  const ventanas = editor === "nuevo"
    ? <NuevoLoop onCerrar={() => setEditor(null)} onCreado={recargar} />
    : editor === "prioridad" ? <PrioridadLoops onCerrar={() => setEditor(null)} onGuardado={() => { setEditor(null); recargar(); }} />
    : editor ? <EditarFiltroLoop reglaId={editor} onCerrar={() => setEditor(null)} onGuardado={() => { setEditor(null); recargar(); }} /> : null;
  if (error) return <><Encabezado titulo="Loops" /><Aviso tipo="error">{error}</Aviso></>;
  if (!loops) return <><Encabezado titulo="Loops" /><Cargando /></>;

  const suma = (k: (typeof NUMERICOS)[number]) => loops.reduce((t, l) => t + l[k], 0);
  const personas = suma("personas");
  const variosProductos = new Set(loops.map((l) => l.producto_id)).size > 1;

  return (
    <>
      <Encabezado
        titulo="Loops"
        descripcion="Cada loop es un grupo de personas a contactar, definido con un filtro sobre la base del producto. Aquí se ve cuántas son, cuánto facturan al mes y cómo va la gestión."
      >
        <Boton variante="secundario" className="min-h-11" cargando={cargando} onClick={recargar}>Actualizar</Boton>
        {esAdmin && loops.length > 1 && <Boton variante="secundario" className="min-h-11" onClick={() => setEditor("prioridad")}>Ordenar prioridad</Boton>}
        {esAdmin && <Boton className="min-h-11" onClick={() => setEditor("nuevo")}>Nuevo loop</Boton>}
      </Encabezado>
      {ventanas}

      {loops.length === 0 ? (
        <Vacio titulo="Todavía no hay loops">
          Use «Nuevo loop»: le pone nombre, elige la campaña cuyo equipo lo atiende y arma el filtro con las columnas
          de la base del producto. Antes hay que cargar la base en Base de clientes.
        </Vacio>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Indicador etiqueta="Personas en loops" valor={num(personas)} />
            <Indicador etiqueta="Facturación mensual en juego" valor={q(suma("valor_mensual"))} />
            <Indicador etiqueta="Ya gestionadas" valor={pct(suma("gestionados"), personas)} detalle={`${num(suma("gestionados"))} con al menos una llamada`} />
            <Indicador etiqueta="Contactadas" valor={pct(suma("contactados"), personas)} detalle={`${num(suma("contactados"))} hablaron con nosotros`} />
            <Indicador etiqueta="Recuperadas" valor={pct(suma("recuperados"), personas)} tono="verde" detalle={`${q(suma("monto_recuperado"))} recuperados`} />
          </div>

          <div className="space-y-5">
            {ORDEN.filter((f) => loops.some((l) => l.familia === f)).map((f) => {
              const delGrupo = loops.filter((l) => l.familia === f);
              const total = delGrupo.reduce((t, l) => t + l.personas, 0);
              return (
                <Tarjeta
                  key={f}
                  titulo={<>{FAMILIAS_LOOP[f].etiqueta} <span className="font-normal text-slate-600">· {num(total)} personas · {q(delGrupo.reduce((t, l) => t + l.valor_mensual, 0))} al mes</span></>}
                >
                  <p className="mb-3 text-sm text-slate-600">{FAMILIAS_LOOP[f].ayuda}</p>
                  <ul className="divide-y divide-slate-100">
                    {delGrupo.map((l) => (
                      <FilaLoop
                        key={l.regla_id} loop={l} mostrarProducto={variosProductos}
                        abierto={abierto === l.regla_id} onAlternar={() => setAbierto(abierto === l.regla_id ? null : l.regla_id)}
                        onEditar={esAdmin ? () => setEditor(l.regla_id) : undefined}
                      />
                    ))}
                  </ul>
                </Tarjeta>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}

/** Barra con las etapas de la gestión del loop, en proporción a las personas. */
function Avance({ loop }: { loop: LoopTablero }) {
  const partes: { clave: string; etiqueta: string; n: number; color: string }[] = [
    { clave: "rec", etiqueta: "Recuperadas", n: loop.recuperados, color: "bg-emerald-600" },
    { clave: "seg", etiqueta: "En seguimiento o compromiso", n: loop.en_seguimiento, color: "bg-blue-600" },
    { clave: "den", etiqueta: "Denegadas", n: loop.denegados, color: "bg-red-500" },
    { clave: "ago", etiqueta: "Agotadas sin respuesta", n: loop.agotados, color: "bg-slate-500" },
  ];
  const otras = Math.max(loop.gestionados - loop.recuperados - loop.en_seguimiento - loop.denegados - loop.agotados, 0);
  partes.push({ clave: "ges", etiqueta: "Llamadas, sin resultado aún", n: otras, color: "bg-amber-400" });
  if (loop.personas === 0) return <div className="h-2.5 rounded-full bg-slate-100" />;
  return (
    <div
      className="flex h-2.5 overflow-hidden rounded-full bg-slate-200" role="img"
      aria-label={partes.filter((p) => p.n > 0).map((p) => `${p.etiqueta}: ${p.n}`).join(", ") || "Sin gestionar"}
    >
      {partes.filter((p) => p.n > 0).map((p) => (
        <div key={p.clave} className={p.color} style={{ width: `${(p.n / loop.personas) * 100}%` }} title={`${p.etiqueta}: ${num(p.n)}`} />
      ))}
    </div>
  );
}

function Cifra({ etiqueta, valor, detalle, tono }: { etiqueta: string; valor: string; detalle?: string; tono?: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-600">{etiqueta}</dt>
      <dd className={cx("tabular text-sm font-semibold", tono ?? "text-slate-900")}>
        {valor}{detalle && <span className="ml-1 font-normal text-slate-600">{detalle}</span>}
      </dd>
    </div>
  );
}

function FilaLoop({ loop, mostrarProducto, abierto, onAlternar, onEditar }: {
  loop: LoopTablero; mostrarProducto: boolean; abierto: boolean; onAlternar: () => void; onEditar?: () => void;
}) {
  const p = loop.personas;
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 break-words text-base font-semibold text-slate-900">
            <NotaPrioridad prioridad={loop.prioridad} />
            <EtiquetaLoop loop={{ id: loop.regla_id, nombre: loop.nombre, color: loop.color }} className="text-sm!" />
            {!loop.activa && <Insignia className="ml-2 align-middle">Pausado</Insignia>}
          </p>
          <p className="text-sm text-slate-600">
            {mostrarProducto && <>{loop.producto} · </>}
            Atiende: <Link href={`/campanas/${loop.campana_id}`} className="font-medium text-blue-700 hover:underline">{loop.campana}</Link>
            {" · "}{loop.asignacion !== "canal"
              ? "solo personas"
              : loop.traspaso_a_humano ? <>primero {loop.canal}, luego personas</> : <>solo {loop.canal}</>}
            {" · dentro del loop: "}{loop.orden_modo === "valores" && loop.orden_valores?.length
              ? <>primero {loop.orden_valores.join(", luego ")}</>
              : loop.orden_modo === "monto" ? "mayor monto primero" : loop.orden_modo === "mayor" ? "mayor valor primero" : "menor valor primero"}
            {loop.en_otro_loop > 0 && <> · {num(loop.en_otro_loop)} más cumplen, pero se atienden en un loop de mayor prioridad</>}
            {loop.ultima_senal && <> · última señal {fechaHora(loop.ultima_senal)}</>}
          </p>
          {loop.descripcion && <p className="mt-1 break-words text-sm text-slate-700">{loop.descripcion}</p>}
        </div>
        <div className="text-right">
          <p className="tabular text-2xl font-bold text-slate-900">{num(p)}</p>
          <p className="text-xs text-slate-600">personas · {q(loop.valor_mensual)} al mes</p>
        </div>
      </div>

      <div className="mt-3"><Avance loop={loop} /></div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:grid-cols-6">
        <Cifra etiqueta="Sin gestionar" valor={num(loop.sin_gestionar)} detalle={p ? pct(loop.sin_gestionar, p) : undefined} />
        {loop.asignacion === "canal" && (
          <Cifra
            etiqueta={`Con ${loop.canal ?? "el canal"}`} valor={num(loop.con_canal)}
            detalle={loop.traspaso_a_humano ? `· ${num(loop.calificados)} pasaron a personas` : undefined}
          />
        )}
        <Cifra etiqueta="Llamadas" valor={num(loop.gestionados)} detalle={p ? pct(loop.gestionados, p) : undefined} />
        <Cifra etiqueta="Contactadas" valor={num(loop.contactados)} detalle={p ? pct(loop.contactados, p) : undefined} />
        <Cifra etiqueta="En seguimiento" valor={num(loop.en_seguimiento)} detalle={p ? pct(loop.en_seguimiento, p) : undefined} />
        <Cifra etiqueta="Denegadas" valor={num(loop.denegados)} detalle={p ? pct(loop.denegados, p) : undefined} tono={loop.denegados ? "text-red-700" : undefined} />
        <Cifra etiqueta="Recuperadas" valor={num(loop.recuperados)} detalle={p ? `${pct(loop.recuperados, p)} · ${q(loop.monto_recuperado)}` : undefined} tono={loop.recuperados ? "text-emerald-700" : undefined} />
      </dl>

      {p > 0 && (
        <button
          type="button" aria-expanded={abierto} onClick={onAlternar}
          className="mt-2 inline-flex min-h-11 items-center gap-1 rounded text-sm font-semibold text-blue-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
        >
          {abierto ? "Ocultar personas" : `Ver las ${num(p)} personas`}
          <span aria-hidden className={cx("transition-transform", abierto && "rotate-180")}>▾</span>
        </button>
      )}
      {onEditar && (
        <button type="button" onClick={onEditar}
          className="ml-4 mt-2 inline-flex min-h-11 items-center rounded text-sm font-semibold text-blue-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
          Filtro y orden
        </button>
      )}
      {abierto && <PersonasLoop reglaId={loop.regla_id} />}
    </li>
  );
}

/** Personas del loop con su teléfono y estado, primero las que faltan por gestionar. */
function PersonasLoop({ reglaId }: { reglaId: string }) {
  const [pagina, setPagina] = useState(1);
  const { datos, error } = useDatos(async () => {
    const { data, error, count } = await supabase()
      .from("crm_v_casos")
      .select("id, nombre, telefono, estado, intentos, asesor, segmento, monto_pendiente, ultimo_resultado, proximo_contacto_en", { count: "exact" })
      .eq("regla_id", reglaId)
      .order("intentos").order("nombre")
      .range((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA - 1);
    if (error) throw error;
    return { filas: data as Pick<Caso, "id" | "nombre" | "telefono" | "estado" | "intentos" | "asesor" | "segmento" | "monto_pendiente" | "ultimo_resultado" | "proximo_contacto_en">[], total: count ?? 0 };
  }, [reglaId, pagina]);

  if (error) return <Aviso tipo="error" className="mt-2">{error}</Aviso>;
  if (!datos) return <Cargando />;
  return (
    <div className="mt-2">
      <Tabla>
        <thead><tr><Th>Persona</Th><Th>Teléfono</Th><Th className="hidden sm:table-cell">Al mes</Th><Th>Estado</Th><Th className="hidden md:table-cell">Ejecutivo</Th><Th /></tr></thead>
        <tbody>
          {datos.filas.map((c) => (
            <tr key={c.id}>
              <Td>
                <span className="font-medium text-slate-900">{c.nombre}</span>
                {c.segmento && <span className="block text-xs text-slate-600">{c.segmento}</span>}
              </Td>
              <Td className="tabular whitespace-nowrap">
                {c.telefono ? <a href={`tel:${c.telefono}`} className="font-semibold text-blue-800 hover:underline">{telefono(c.telefono)}</a> : "—"}
              </Td>
              <Td className="tabular hidden sm:table-cell">{c.monto_pendiente === null ? "—" : q(c.monto_pendiente)}</Td>
              <Td>
                <Insignia tono={ESTADOS_CASO[c.estado]?.tono}>{ESTADOS_CASO[c.estado]?.etiqueta ?? c.estado}</Insignia>
                <span className="block text-xs text-slate-600">
                  {c.intentos === 0 ? "Sin llamar" : `${c.intentos} ${c.intentos === 1 ? "intento" : "intentos"}${c.ultimo_resultado ? ` · ${c.ultimo_resultado}` : ""}`}
                </span>
              </Td>
              <Td className="hidden md:table-cell">{c.asesor ?? "Sin asignar"}</Td>
              <Td className="text-right">
                <Link href={`/contactos/${c.id}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-blue-700 hover:underline">Abrir</Link>
              </Td>
            </tr>
          ))}
        </tbody>
      </Tabla>
      <Paginacion pagina={pagina} porPagina={POR_PAGINA} total={datos.total} onCambio={setPagina} />
    </div>
  );
}
