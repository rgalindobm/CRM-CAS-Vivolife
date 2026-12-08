"use client";

// Panel de resultados (solo administradores): productividad del equipo con las medidas habituales de cobranza y
// venta telefónica. «Periodo» es lo hecho entre las dos fechas; «cartera» es la foto de hoy.
// Toda la cuenta la hace la base (crm_panel_resultados); aquí solo se muestra.
import { useState } from "react";
import type { ReactNode } from "react";
import { EtiquetaLoop, NotaPrioridad } from "@/components/asesor/EtiquetaLoop";
import { SoloRol } from "@/components/SoloRol";
import { Aviso, Boton, Campo, Cargando, Encabezado, Entrada, Indicador, Insignia, Tabla, Tarjeta, Td, Th, Vacio, cx } from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { fecha, hoyGT, num, pct, q, sumarDias } from "@/lib/formato";
import { supabase } from "@/lib/supabase/client";
import type { ColorLoop } from "@/lib/tipos";

interface Periodo {
  llamadas: number; clientes: number; contactos: number; clientes_contactados: number; compromisos: number; monto_comprometido: number;
  exitos: number; clientes_exito: number; monto_recuperado: number; dias_trabajados: number; ejecutivos: number;
}
interface Cartera {
  asignados: number; valor: number; gestionados: number; contactados: number; con_compromiso: number; recuperados: number;
  monto_recuperado: number; sin_tocar: number; valor_sin_tocar: number; agotados: number; denegados: number; abiertos: number;
  vencidos: number; promesas_cumplidas: number; promesas_vencidas: number; promesas_vigentes: number; monto_promesas_vencidas: number;
}
interface Ejecutivo {
  id: string; nombre: string; es_canal: boolean; llamadas: number; dias: number; clientes: number; contactos: number;
  clientes_contactados: number; compromisos: number; monto_comprometido: number; exitos: number; monto_recuperado: number;
  pendientes: number; vencidos: number; promesas_vencidas: number; promesas_cumplidas: number; promesas: number;
}
interface FilaLoop {
  id: string; nombre: string; color: ColorLoop | null; prioridad: number; producto: string; asignados: number; valor: number;
  gestionados: number; contactados: number; recuperados: number; monto_recuperado: number; sin_tocar: number; agotados: number;
  llamadas: number; contactos: number; compromisos: number; exitos: number; monto_periodo: number;
}
interface Panel {
  desde: string; hasta: string; periodo: Periodo; cartera: Cartera; ejecutivos: Ejecutivo[]; loops: FilaLoop[];
  dias: { dia: string; llamadas: number; contactos: number; exitos: number; monto: number }[];
  horas: { hora: number; llamadas: number; contactos: number; exitos: number }[];
  intentos: { intento: number; llamadas: number; contactos: number; exitos: number }[];
  resultados: { nombre: string; categoria: string; n: number }[];
  motivos: { nombre: string; n: number }[];
  antiguedad: { tramo: string; casos: number; valor: number }[];
}

/** Los números grandes llegan como texto: se convierten una sola vez, en todo el árbol. */
function aNumeros<T>(v: T): T {
  if (Array.isArray(v)) return v.map(aNumeros) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, aNumeros(x)])) as T;
  return (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v) as T;
}
const razon = (a: number, b: number) => (b ? (a / b).toFixed(1).replace(/\.0$/, "") : "0");
const TONO_CATEGORIA: Record<string, string> = {
  sin_contacto: "bg-slate-400", contactado: "bg-blue-600", seguimiento: "bg-sky-500", compromiso: "bg-amber-500",
  exito: "bg-emerald-600", actualizo_pago: "bg-emerald-600", no_interesado: "bg-red-600", cancelado: "bg-red-600", no_contactar: "bg-red-600",
};

export default function PaginaResultados() {
  return (
    <SoloRol roles={["admin"]}>
      <Resultados />
    </SoloRol>
  );
}

/** Barra horizontal con su valor al lado; `parte` pinta dentro la porción lograda (ej. llamadas con contacto). */
function Barra({ etiqueta, valor, maximo, parte, color = "bg-blue-600", colorParte = "bg-sky-400", detalle }: {
  etiqueta: ReactNode; valor: number; maximo: number; parte?: number; color?: string; colorParte?: string; detalle?: ReactNode;
}) {
  const ancho = maximo ? Math.max((valor / maximo) * 100, valor ? 1.5 : 0) : 0;
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 text-sm sm:grid-cols-[9.5rem_minmax(0,1fr)_auto]">
      <span className="break-words leading-tight text-slate-700">{etiqueta}</span>
      <span className="relative h-5 overflow-hidden rounded-full bg-slate-100">
        <span className={cx("absolute inset-y-0 left-0 rounded-full", color)} style={{ width: `${ancho}%` }} />
        {parte !== undefined && valor > 0 && (
          <span className={cx("absolute inset-y-0 left-0 rounded-full", colorParte)} style={{ width: `${ancho * (parte / valor)}%` }} />
        )}
      </span>
      <span className="tabular col-span-2 text-right text-xs text-slate-800 sm:col-span-1 sm:whitespace-nowrap sm:text-sm">{detalle ?? num(valor)}</span>
    </div>
  );
}

function Resultados() {
  const hoy = hoyGT();
  const [desde, setDesde] = useState(() => sumarDias(hoy, -29));
  const [hasta, setHasta] = useState(hoy);
  const rangoValido = !!desde && !!hasta && desde <= hasta;
  const { datos, cargando, error, recargar } = useDatos(async () => {
    if (!rangoValido) return null;
    const { data, error } = await supabase().rpc("crm_panel_resultados", { p_desde: desde, p_hasta: hasta });
    if (error) throw error;
    return aNumeros(data as Panel);
  }, [desde, hasta, rangoValido]);

  return (
    <>
      <Encabezado
        titulo="Resultados"
        descripcion="Productividad del equipo y resultado de la cartera. Solo para administradores."
      >
        <Boton variante="secundario" className="min-h-11" cargando={cargando} onClick={recargar}>Actualizar</Boton>
      </Encabezado>

      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Campo etiqueta="Periodo desde" className="w-full sm:w-44">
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

      {!rangoValido ? <Aviso tipo="alerta">La fecha inicial debe ser anterior o igual a la final.</Aviso>
        : error ? <Aviso tipo="error">{error}</Aviso>
        : !datos ? <Cargando />
        : <Contenido d={datos} />}
    </>
  );
}

function Contenido({ d }: { d: Panel }) {
  const p = d.periodo, c = d.cartera;
  const promesasResueltas = c.promesas_cumplidas + c.promesas_vencidas;
  const embudo = [
    { etiqueta: "Asignados", n: c.asignados }, { etiqueta: "Gestionados", n: c.gestionados }, { etiqueta: "Contactados", n: c.contactados },
    { etiqueta: "Con compromiso", n: c.con_compromiso }, { etiqueta: "Recuperados", n: c.recuperados },
  ];
  const maxDia = Math.max(1, ...d.dias.map((x) => x.llamadas));
  const maxHora = Math.max(1, ...d.horas.map((x) => x.llamadas));
  const maxIntento = Math.max(1, ...d.intentos.map((x) => x.llamadas));
  const maxResultado = Math.max(1, ...d.resultados.map((x) => x.n));
  const maxMotivo = Math.max(1, ...d.motivos.map((x) => x.n));
  const maxAntig = Math.max(1, ...d.antiguedad.map((x) => x.casos));
  // La mejor hora necesita volumen para no premiar una hora con dos llamadas.
  const horasConVolumen = d.horas.filter((h) => h.llamadas >= Math.max(5, p.llamadas * 0.03));
  const mejorHora = horasConVolumen.length ? horasConVolumen.reduce((a, b) => (b.contactos / b.llamadas > a.contactos / a.llamadas ? b : a)) : null;
  const personas = d.ejecutivos.filter((e) => !e.es_canal);

  return (
    <div className="space-y-5">
      <p className="text-sm text-slate-600">
        Periodo: <strong className="text-slate-900">{fecha(d.desde)} a {fecha(d.hasta)}</strong> · {num(p.dias_trabajados)} {p.dias_trabajados === 1 ? "día" : "días"} con
        llamadas · {num(p.ejecutivos)} {p.ejecutivos === 1 ? "ejecutivo activo" : "ejecutivos activos"}
      </p>

      {/* 1. Lo hecho en el periodo */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Indicador etiqueta="Llamadas" valor={num(p.llamadas)} detalle={`${razon(p.llamadas, p.dias_trabajados)} por día · ${razon(p.llamadas, p.dias_trabajados * Math.max(p.ejecutivos, 1))} por ejecutivo al día`} />
        <Indicador etiqueta="Clientes gestionados" valor={num(p.clientes)} detalle={`${razon(p.llamadas, p.clientes)} intentos por cliente`} />
        <Indicador etiqueta="Tasa de contacto" valor={pct(p.contactos, p.llamadas)} detalle={`${num(p.contactos)} llamadas con contacto`} />
        <Indicador etiqueta="Compromisos" valor={num(p.compromisos)} tono={p.compromisos ? "ambar" : undefined} detalle={`${pct(p.compromisos, p.contactos)} de los contactos · ${q(p.monto_comprometido)}`} />
        <Indicador etiqueta="Conversión" valor={pct(p.clientes_exito, p.clientes_contactados)} tono="verde" detalle={`${num(p.clientes_exito)} de ${num(p.clientes_contactados)} clientes contactados`} />
        <Indicador etiqueta="Monto recuperado" valor={q(p.monto_recuperado)} tono="verde" detalle={`${q(p.ejecutivos ? p.monto_recuperado / p.ejecutivos : 0)} por ejecutivo`} />
        <Indicador etiqueta="Penetración de cartera" valor={pct(c.gestionados, c.asignados)} detalle={`${num(c.gestionados)} de ${num(c.asignados)} con al menos una llamada`} />
        <Indicador etiqueta="Recuperación de cartera" valor={pct(c.monto_recuperado, c.valor)} tono="verde" detalle={`${q(c.monto_recuperado)} de ${q(c.valor)} asignados`} />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        {/* 2. Embudo */}
        <Tarjeta titulo="Embudo de la cartera">
          <div className="space-y-2.5">
            {embudo.map((e, i) => (
              <Barra
                key={e.etiqueta} etiqueta={e.etiqueta} valor={e.n} maximo={c.asignados} color={i === embudo.length - 1 ? "bg-emerald-600" : "bg-blue-600"}
                detalle={<><strong>{num(e.n)}</strong> · {pct(e.n, c.asignados)}{i > 0 && <span className="text-slate-500"> ({pct(e.n, embudo[i - 1].n)} del paso anterior)</span>}</>}
              />
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-600">Foto de hoy de todos los clientes asignados, sin importar la fecha.</p>
        </Tarjeta>

        {/* 3. Lo que requiere atención */}
        <Tarjeta titulo="Requiere atención">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-4">
            <Alerta etiqueta="Sin tocar" valor={num(c.sin_tocar)} detalle={`${q(c.valor_sin_tocar)} que nadie ha llamado`} activa={c.sin_tocar > 0} />
            <Alerta etiqueta="Seguimientos vencidos" valor={num(c.vencidos)} detalle="Llamadas atrasadas" activa={c.vencidos > 0} />
            <Alerta etiqueta="Promesas incumplidas" valor={num(c.promesas_vencidas)} detalle={`${q(c.monto_promesas_vencidas)} prometidos y no pagados`} activa={c.promesas_vencidas > 0} />
            <Alerta etiqueta="Agotados" valor={num(c.agotados)} detalle="Llegaron al tope de intentos" activa={false} />
            <Alerta etiqueta="Promesas cumplidas" valor={pct(c.promesas_cumplidas, promesasResueltas)} detalle={`${num(c.promesas_cumplidas)} de ${num(promesasResueltas)} ya vencidas o pagadas`} activa={false} />
            <Alerta etiqueta="Promesas vigentes" valor={num(c.promesas_vigentes)} detalle="Aún no llega su fecha" activa={false} />
          </dl>
        </Tarjeta>
      </div>

      {/* 4. Por ejecutivo */}
      <Tarjeta titulo="Productividad por ejecutivo">
        {d.ejecutivos.length === 0 ? <Vacio titulo="Sin actividad">Nadie registró llamadas en el periodo ni tiene clientes asignados.</Vacio> : (
          <Tabla>
            <thead><tr>
              <Th>Ejecutivo</Th><Th>Llamadas</Th><Th>Por día</Th><Th>Clientes</Th><Th>Contacto</Th><Th>Compromisos</Th><Th>Recuperados</Th>
              <Th>Conversión</Th><Th>Monto recuperado</Th><Th>Promesas cumplidas</Th><Th>Pendientes</Th><Th>Vencidos</Th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {d.ejecutivos.map((e) => (
                <tr key={e.id}>
                  <Td className="whitespace-nowrap font-semibold text-slate-900">{e.nombre}{e.es_canal && <Insignia className="ml-2">Canal</Insignia>}</Td>
                  <Td className="tabular">{num(e.llamadas)}</Td>
                  <Td className="tabular">{razon(e.llamadas, e.dias)}</Td>
                  <Td className="tabular">{num(e.clientes)}</Td>
                  <Td className="tabular">{pct(e.contactos, e.llamadas)}</Td>
                  <Td className="tabular whitespace-nowrap">{num(e.compromisos)}{e.compromisos > 0 && <span className="text-xs text-slate-600"> · {q(e.monto_comprometido)}</span>}</Td>
                  <Td className="tabular">{num(e.exitos)}</Td>
                  <Td className="tabular">{pct(e.exitos, e.clientes_contactados)}</Td>
                  <Td className="tabular whitespace-nowrap font-bold text-emerald-700">{q(e.monto_recuperado)}</Td>
                  <Td className="tabular whitespace-nowrap">{e.promesas ? `${pct(e.promesas_cumplidas, e.promesas)} (${num(e.promesas_cumplidas)}/${num(e.promesas)})` : "—"}</Td>
                  <Td className="tabular">{num(e.pendientes)}</Td>
                  <Td className={cx("tabular", e.vencidos > 0 && "font-bold text-red-700")}>{num(e.vencidos)}</Td>
                </tr>
              ))}
            </tbody>
          </Tabla>
        )}
        {personas.length > 1 && (
          <p className="mt-3 text-xs text-slate-600">
            Promedio del equipo: {razon(p.llamadas, p.dias_trabajados * Math.max(p.ejecutivos, 1))} llamadas por ejecutivo al día · {pct(p.contactos, p.llamadas)} de contacto ·{" "}
            {pct(p.clientes_exito, p.clientes_contactados)} de conversión.
          </p>
        )}
      </Tarjeta>

      {/* 5. Por loop */}
      <Tarjeta titulo="Resultado por loop">
        {d.loops.length === 0 ? <Vacio titulo="Sin loops con clientes" /> : (
          <Tabla>
            <thead><tr>
              <Th>Loop</Th><Th>Asignados</Th><Th>Valor</Th><Th>Penetración</Th><Th>Contactados</Th><Th>Recuperados</Th><Th>Recuperación</Th>
              <Th>Sin tocar</Th><Th>Agotados</Th><Th>Llamadas del periodo</Th><Th>Contacto</Th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {d.loops.map((l) => (
                <tr key={l.id}>
                  <Td><span className="flex items-center gap-1.5"><NotaPrioridad prioridad={l.prioridad} /><EtiquetaLoop loop={{ id: l.id, nombre: l.nombre, color: l.color }} /></span>
                    <span className="text-xs text-slate-600">{l.producto}</span></Td>
                  <Td className="tabular">{num(l.asignados)}</Td>
                  <Td className="tabular whitespace-nowrap">{q(l.valor)}</Td>
                  <Td className="tabular">{pct(l.gestionados, l.asignados)}</Td>
                  <Td className="tabular">{pct(l.contactados, l.asignados)}</Td>
                  <Td className="tabular whitespace-nowrap">{num(l.recuperados)} <span className="text-xs text-slate-600">· {pct(l.recuperados, l.asignados)}</span></Td>
                  <Td className="tabular whitespace-nowrap font-bold text-emerald-700">{pct(l.monto_recuperado, l.valor)} <span className="text-xs font-normal text-slate-600">· {q(l.monto_recuperado)}</span></Td>
                  <Td className={cx("tabular", l.sin_tocar > 0 && "font-bold text-amber-700")}>{num(l.sin_tocar)}</Td>
                  <Td className="tabular">{num(l.agotados)}</Td>
                  <Td className="tabular">{num(l.llamadas)}</Td>
                  <Td className="tabular">{pct(l.contactos, l.llamadas)}</Td>
                </tr>
              ))}
            </tbody>
          </Tabla>
        )}
      </Tarjeta>

      <div className="grid gap-5 xl:grid-cols-2">
        {/* 6. Tendencia */}
        <Tarjeta titulo="Llamadas por día">
          {d.dias.length === 0 ? <p className="text-sm text-slate-600">Sin llamadas en el periodo.</p> : (
            <div className="space-y-1.5">
              {d.dias.map((x) => (
                <Barra key={x.dia} etiqueta={<span className="tabular">{fecha(x.dia)}</span>} valor={x.llamadas} maximo={maxDia} parte={x.contactos}
                  detalle={<><strong>{num(x.llamadas)}</strong> · {pct(x.contactos, x.llamadas)} contacto{x.exitos > 0 && <span className="text-emerald-700"> · {num(x.exitos)} recuperados</span>}</>} />
              ))}
              <Leyenda />
            </div>
          )}
        </Tarjeta>

        {/* 7. Mejor hora */}
        <Tarjeta titulo="Mejor hora para llamar">
          {d.horas.length === 0 ? <p className="text-sm text-slate-600">Sin llamadas en el periodo.</p> : (
            <div className="space-y-1.5">
              {mejorHora && (
                <p className="mb-2 text-sm text-slate-700">
                  La hora con más contacto es <strong>{mejorHora.hora}:00</strong>: contestan en {pct(mejorHora.contactos, mejorHora.llamadas)} de las llamadas.
                </p>
              )}
              {d.horas.map((x) => (
                <Barra key={x.hora} etiqueta={<span className="tabular">{String(x.hora).padStart(2, "0")}:00</span>} valor={x.llamadas} maximo={maxHora} parte={x.contactos}
                  detalle={<><strong>{num(x.llamadas)}</strong> · {pct(x.contactos, x.llamadas)} contacto</>} />
              ))}
              <Leyenda />
            </div>
          )}
        </Tarjeta>

        {/* 8. Por intento */}
        <Tarjeta titulo="Resultado según el número de intento">
          {d.intentos.length === 0 ? <p className="text-sm text-slate-600">Sin llamadas en el periodo.</p> : (
            <div className="space-y-1.5">
              {d.intentos.map((x) => (
                <Barra key={x.intento} etiqueta={`${x.intento === 6 ? "6.º o más" : `${x.intento}.º intento`}`} valor={x.llamadas} maximo={maxIntento} parte={x.contactos}
                  detalle={<><strong>{num(x.llamadas)}</strong> · {pct(x.contactos, x.llamadas)} contacto · {num(x.exitos)} recuperados</>} />
              ))}
              <Leyenda />
              <p className="pt-1 text-xs text-slate-600">Sirve para decidir el tope de intentos: si después del 3.º casi nadie contesta, insistir más no rinde.</p>
            </div>
          )}
        </Tarjeta>

        {/* 9. Antigüedad sin tocar */}
        <Tarjeta titulo="Clientes sin tocar, por antigüedad">
          {d.antiguedad.length === 0 ? <p className="text-sm text-slate-600">No hay clientes sin llamar. Todo lo asignado ya tiene al menos un intento.</p> : (
            <div className="space-y-1.5">
              {d.antiguedad.map((x) => (
                <Barra key={x.tramo} etiqueta={x.tramo} valor={x.casos} maximo={maxAntig} color="bg-amber-500" detalle={<><strong>{num(x.casos)}</strong> · {q(x.valor)}</>} />
              ))}
              <p className="pt-1 text-xs text-slate-600">Días desde que el cliente entró al loop sin recibir ninguna llamada.</p>
            </div>
          )}
        </Tarjeta>

        {/* 10. Resultados y motivos */}
        <Tarjeta titulo="Qué pasó en las llamadas">
          {d.resultados.length === 0 ? <p className="text-sm text-slate-600">Sin llamadas en el periodo.</p> : (
            <div className="space-y-1.5">
              {d.resultados.map((x) => (
                <Barra key={x.nombre} etiqueta={x.nombre} valor={x.n} maximo={maxResultado} color={TONO_CATEGORIA[x.categoria] ?? "bg-slate-400"}
                  detalle={<><strong>{num(x.n)}</strong> · {pct(x.n, p.llamadas)}</>} />
              ))}
            </div>
          )}
        </Tarjeta>
        <Tarjeta titulo="Motivos de rechazo">
          {d.motivos.length === 0 ? <p className="text-sm text-slate-600">No se registraron motivos en el periodo.</p> : (
            <div className="space-y-1.5">
              {d.motivos.map((x) => <Barra key={x.nombre} etiqueta={x.nombre} valor={x.n} maximo={maxMotivo} color="bg-slate-500" />)}
            </div>
          )}
        </Tarjeta>
      </div>

      <details className="rounded-xl bg-white p-5 shadow-md">
        <summary className="cursor-pointer text-base font-black text-blue-800">Cómo se calcula cada medida</summary>
        <dl className="mt-3 grid gap-x-8 gap-y-3 text-sm md:grid-cols-2">
          {[
            ["Tasa de contacto", "Llamadas en las que se habló con el cliente, entre todas las llamadas."],
            ["Compromisos", "Promesas de pago o renovación registradas. El porcentaje es sobre las llamadas con contacto."],
            ["Conversión", "Clientes que pagaron, renovaron o actualizaron su pago, entre los clientes con los que se habló."],
            ["Penetración de cartera", "Clientes con al menos una llamada, entre todos los asignados."],
            ["Recuperación de cartera", "Monto recuperado entre el monto total asignado."],
            ["Promesas cumplidas", "Promesas que terminaron en pago, entre las que ya vencieron o ya se pagaron."],
            ["Sin tocar", "Clientes abiertos a los que nadie ha llamado todavía."],
            ["Seguimientos vencidos", "Clientes con una llamada programada cuya hora ya pasó."],
            ["Por día", "Llamadas del ejecutivo entre los días en que registró al menos una llamada."],
            ["Lo que no se mide", "La duración de cada llamada: el CRM no la registra porque la llamada se hace fuera del sistema."],
          ].map(([t, x]) => (<div key={t}><dt className="font-bold text-slate-900">{t}</dt><dd className="text-slate-600">{x}</dd></div>))}
        </dl>
      </details>
    </div>
  );
}

function Alerta({ etiqueta, valor, detalle, activa }: { etiqueta: string; valor: string; detalle: string; activa: boolean }) {
  return (
    <div>
      <dt className="text-xs font-black uppercase tracking-wider text-blue-600">{etiqueta}</dt>
      <dd className={cx("tabular text-2xl font-black leading-tight", activa ? "text-amber-600" : "text-slate-900")}>{valor}</dd>
      <dd className="text-xs text-slate-600">{detalle}</dd>
    </div>
  );
}

function Leyenda() {
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-slate-600">
      <span className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-blue-600" />Llamadas</span>
      <span className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-sky-400" />Con contacto</span>
    </p>
  );
}
