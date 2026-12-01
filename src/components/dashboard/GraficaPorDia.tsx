"use client";

// Gestiones por día: barras de gestiones y líneas de contactados y recuperados (un solo eje: cantidades).
import { useState } from "react";
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TooltipContentProps } from "recharts";
import { Pestanas, Tabla, Td, Th, Vacio } from "@/components/ui";
import { fecha, num, q } from "@/lib/formato";
import type { Dashboard } from "@/lib/tipos";

type Dia = Dashboard["por_dia"][number];

// Colores de serie (validados para daltonismo). El texto siempre va en tinta neutra.
const SERIES = {
  gestiones: { nombre: "Gestiones", color: "#257de0" },
  contactados: { nombre: "Contactados", color: "#f47230" },
  recuperados: { nombre: "Recuperados", color: "#00b894" },
} as const;

function TooltipDia({ active, payload, label }: TooltipContentProps) {
  if (!active || !payload?.length) return null;
  const dia = payload[0]?.payload as Dia | undefined;
  return (
    <div className="rounded-lg bg-white px-3 py-2 text-xs shadow-lg ring-1 ring-slate-200">
      <p className="mb-1 font-semibold text-slate-900">{fecha(String(label ?? ""))}</p>
      {payload.map((p) => (
        <p key={String(p.dataKey)} className="flex items-center justify-between gap-4 text-slate-700">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: p.color }} aria-hidden />
            {p.name}
          </span>
          <span className="tabular font-semibold text-slate-900">{num(Number(p.value))}</span>
        </p>
      ))}
      {dia && (
        <>
          <p className="mt-1 flex justify-between gap-4 border-t border-slate-100 pt-1 text-slate-700">
            <span>Compromisos</span>
            <span className="tabular font-semibold text-slate-900">{num(dia.compromisos)}</span>
          </p>
          <p className="flex justify-between gap-4 text-slate-700">
            <span>Q recuperado</span>
            <span className="tabular font-semibold text-slate-900">{q(dia.monto_recuperado)}</span>
          </p>
        </>
      )}
    </div>
  );
}

function TablaDias({ dias }: { dias: Dia[] }) {
  return (
    <Tabla className="shadow-none">
      <thead>
        <tr>
          <Th>Día</Th>
          <Th className="text-right">Gestiones</Th>
          <Th className="text-right">Contactados</Th>
          <Th className="text-right">Compromisos</Th>
          <Th className="text-right">Recuperados</Th>
          <Th className="text-right">Q recuperado</Th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {dias.map((d) => (
          <tr key={d.fecha}>
            <Td className="whitespace-nowrap font-medium">{fecha(d.fecha)}</Td>
            <Td className="tabular text-right">{num(d.gestiones)}</Td>
            <Td className="tabular text-right">{num(d.contactados)}</Td>
            <Td className="tabular text-right">{num(d.compromisos)}</Td>
            <Td className="tabular text-right">{num(d.recuperados)}</Td>
            <Td className="tabular text-right">{q(d.monto_recuperado)}</Td>
          </tr>
        ))}
      </tbody>
    </Tabla>
  );
}

export function GraficaPorDia({ dias }: { dias: Dia[] }) {
  const [vista, setVista] = useState<"grafica" | "tabla">("grafica");

  if (dias.length === 0) {
    return <Vacio titulo="Sin gestiones en este rango">Cuando se registren llamadas aparecerán aquí por día.</Vacio>;
  }
  // Con un solo día no hay tendencia que dibujar: se muestra la tabla.
  if (dias.length === 1) return <TablaDias dias={dias} />;

  return (
    <div>
      <div className="mb-3 flex justify-end">
        <Pestanas
          valor={vista} onCambio={setVista}
          opciones={[{ valor: "grafica", etiqueta: "Gráfica" }, { valor: "tabla", etiqueta: "Tabla" }]}
        />
      </div>
      {vista === "tabla" ? (
        <TablaDias dias={[...dias].reverse()} />
      ) : (
        <figure className="h-80 w-full">
          <figcaption className="sr-only">
            Gestiones, contactados y recuperados por día. Los mismos datos están en la pestaña Tabla.
          </figcaption>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={dias} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} barCategoryGap="25%">
              <CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="fecha" tickFormatter={(v: string) => fecha(v).slice(0, 5)} minTickGap={16}
                tick={{ fontSize: 12, fill: "#64748b" }} tickLine={false} axisLine={{ stroke: "#cbd5e1" }}
              />
              <YAxis
                allowDecimals={false} width={44} tickFormatter={(v: number) => num(v)}
                tick={{ fontSize: 12, fill: "#64748b" }} tickLine={false} axisLine={false}
              />
              <Tooltip content={TooltipDia} cursor={{ fill: "#f1f5f9" }} />
              <Legend
                verticalAlign="top" align="left" height={32} iconSize={10}
                formatter={(valor: string) => <span className="text-sm text-slate-700">{valor}</span>}
              />
              <Bar
                dataKey="gestiones" name={SERIES.gestiones.nombre} fill={SERIES.gestiones.color}
                radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false}
              />
              <Line
                dataKey="contactados" name={SERIES.contactados.nombre} stroke={SERIES.contactados.color}
                type="linear" strokeWidth={2} isAnimationActive={false}
                dot={{ r: 4, strokeWidth: 2, stroke: "#ffffff", fill: SERIES.contactados.color }}
                activeDot={{ r: 5 }}
              />
              <Line
                dataKey="recuperados" name={SERIES.recuperados.nombre} stroke={SERIES.recuperados.color}
                type="linear" strokeWidth={2} isAnimationActive={false}
                dot={{ r: 4, strokeWidth: 2, stroke: "#ffffff", fill: SERIES.recuperados.color }}
                activeDot={{ r: 5 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </figure>
      )}
    </div>
  );
}
