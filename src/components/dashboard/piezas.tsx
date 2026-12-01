"use client";

// Piezas compartidas por el dashboard de campaña y el reporte diario.
import type { ReactNode } from "react";
import { Indicador, Tabla, Tarjeta, Td, Th, cx } from "@/components/ui";
import { num, pct, q } from "@/lib/formato";
import type { Dashboard, DashboardGrupoRefuerzo } from "@/lib/tipos";
import { n, razon } from "./calculos";

/** Barra de avance: valor contra un total. */
export function BarraAvance({ etiqueta, valor, total, textoValor, textoTotal, nota }: {
  etiqueta: ReactNode;
  valor: number;
  total: number;
  textoValor?: string;
  textoTotal?: string;
  nota?: ReactNode;
}) {
  const porcentaje = razon(valor, total);
  const cumplida = total > 0 && valor >= total;
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <p className="text-sm font-medium text-slate-700">{etiqueta}</p>
        <p className="tabular text-sm text-slate-600">
          <span className="text-base font-bold text-slate-900">{textoValor ?? num(valor)}</span>
          {" de "}{textoTotal ?? num(total)} · {pct(valor, total)}
          {cumplida && <span className="ml-1.5 font-semibold text-emerald-700">✓ Meta cumplida</span>}
        </p>
      </div>
      <div
        className="mt-1.5 h-3 overflow-hidden rounded-full bg-slate-100"
        role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(100, porcentaje))}
      >
        <div
          className={cx("h-full rounded-full", cumplida ? "bg-emerald-600" : "bg-blue-600")}
          style={{ width: `${Math.min(100, porcentaje)}%` }}
        />
      </div>
      {nota && <p className="mt-1 text-xs text-slate-500">{nota}</p>}
    </div>
  );
}

export function Rejilla({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6", className)}>{children}</div>;
}

// ---------------------------------------------------------------- cupones
export function BloqueCupones({ cupones }: { cupones: NonNullable<Dashboard["cupones"]> }) {
  const c = cupones;
  return (
    <Tarjeta titulo="Cupones">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Indicador
          etiqueta="Usados" valor={`${num(c.usados)} de ${num(c.total)}`}
          detalle={`${pct(c.usados, c.total)} del total · asignados o canjeados`}
        />
        <Indicador etiqueta="Disponibles" valor={num(c.disponibles)} tono={c.total > 0 && c.disponibles === 0 ? "rojo" : undefined} />
        <Indicador etiqueta="Asignados" valor={num(c.asignados)} detalle="Entregados, aún sin canjear" />
        <Indicador etiqueta="Canjeados" valor={num(c.canjeados)} tono="verde" />
        <Indicador etiqueta="Tasa de canje" valor={pct(c.canjeados, c.usados)} detalle="Canjeados / usados" />
      </div>
    </Tarjeta>
  );
}

// ---------------------------------------------------------------- mora y refuerzo de WhatsApp
function FilaRefuerzo({ nombre, g }: { nombre: string; g: DashboardGrupoRefuerzo }) {
  return (
    <tr>
      <Td className="font-medium">{nombre}</Td>
      <Td className="tabular text-right">{num(g.casos)}</Td>
      <Td className="tabular text-right">
        {num(g.contactados)} <span className="text-slate-500">({pct(g.contactados, g.casos)})</span>
      </Td>
      <Td className="tabular text-right">
        {num(g.recuperados)} <span className="text-slate-500">({pct(g.recuperados, g.casos)})</span>
      </Td>
      <Td className="tabular text-right">{q(g.monto_recuperado)}</Td>
    </tr>
  );
}

export function BloqueMora({ mora }: { mora: NonNullable<Dashboard["mora"]> }) {
  const enMora = n(mora.monto_en_mora);
  const recuperado = n(mora.monto_recuperado);
  return (
    <Tarjeta titulo="Mora y refuerzo de WhatsApp">
      <BarraAvance
        etiqueta="Monto recuperado contra monto en mora"
        valor={recuperado} total={enMora} textoValor={q(recuperado)} textoTotal={q(enMora)}
      />
      <h3 className="mb-2 mt-5 text-sm font-semibold text-slate-800">¿Ayuda el refuerzo de WhatsApp?</h3>
      <Tabla className="shadow-none">
        <thead>
          <tr>
            <Th>Grupo</Th>
            <Th className="text-right">Casos</Th>
            <Th className="text-right">Contactados</Th>
            <Th className="text-right">Recuperados</Th>
            <Th className="text-right">Q recuperado</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          <FilaRefuerzo nombre="Con refuerzo de WhatsApp" g={mora.con_refuerzo} />
          <FilaRefuerzo nombre="Sin refuerzo" g={mora.sin_refuerzo} />
        </tbody>
      </Tabla>
      <p className="mt-2 text-xs text-slate-500">
        Los porcentajes son sobre los casos de cada grupo. Un caso cuenta &quot;con refuerzo&quot; si Vivolife le envió al menos un WhatsApp.
      </p>
    </Tarjeta>
  );
}

// ---------------------------------------------------------------- tarjetas (método de pago)
export function BloqueTarjetas({ tarjetas }: { tarjetas: NonNullable<Dashboard["tarjetas"]> }) {
  const t = tarjetas;
  const filas: { nombre: string; base: number; hechas: number; verbo: string }[] = [
    { nombre: "Tarjeta vencida", base: n(t.vencida.base), hechas: n(t.vencida.actualizadas), verbo: "actualizaron" },
    { nombre: "Sin tarjeta", base: n(t.sin_tarjeta.base), hechas: n(t.sin_tarjeta.registraron), verbo: "registraron una" },
  ];
  if (n(t.otros.base) > 0) {
    filas.push({ nombre: "Otros (sin dato de tarjeta)", base: n(t.otros.base), hechas: n(t.otros.actualizadas), verbo: "actualizaron" });
  }
  return (
    <Tarjeta titulo="Tarjetas y cobros">
      <div className="grid grid-cols-2 gap-3">
        <Indicador etiqueta="Tarjetas actualizadas" valor={num(t.tarjetas_actualizadas)} tono="verde" detalle="Total de la campaña" />
        <Indicador etiqueta="Cobros recuperados" valor={q(t.cobros_recuperados)} tono="verde" />
      </div>
      <Tabla className="mt-4 shadow-none">
        <thead>
          <tr>
            <Th>Situación al cargar la base</Th>
            <Th className="text-right">En la base</Th>
            <Th className="text-right">Resueltas</Th>
            <Th className="text-right">%</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {filas.map((f) => (
            <tr key={f.nombre}>
              <Td className="font-medium">{f.nombre}</Td>
              <Td className="tabular text-right">{num(f.base)}</Td>
              <Td className="tabular text-right">
                {num(f.hechas)} <span className="text-slate-500">{f.verbo}</span>
              </Td>
              <Td className="tabular text-right">{pct(f.hechas, f.base)}</Td>
            </tr>
          ))}
        </tbody>
      </Tabla>
    </Tarjeta>
  );
}

/** Bloques propios de la campaña: solo aparecen los que aplican. */
export function BloquesCampana({ d }: { d: Dashboard }) {
  if (!d.cupones && !d.mora && !d.tarjetas) return null;
  return (
    <div className="space-y-5">
      {d.cupones && <BloqueCupones cupones={d.cupones} />}
      {d.mora && <BloqueMora mora={d.mora} />}
      {d.tarjetas && <BloqueTarjetas tarjetas={d.tarjetas} />}
    </div>
  );
}
