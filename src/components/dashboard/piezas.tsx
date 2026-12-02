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

// ---------------------------------------------------------------- tabla que se apila en pantallas angostas
export interface ColumnaDatos<T> {
  titulo: string;
  valor: (fila: T) => ReactNode;
  /** Números: alineados a la derecha en la tabla. */
  numero?: boolean;
}

/** Desde qué ancho se muestra la tabla; por debajo, cada fila es una tarjeta «etiqueta: valor». */
type Corte = "sm" | "md" | "lg" | "xl";
const CORTES: Record<Corte, { tabla: string; lista: string }> = {
  sm: { tabla: "hidden sm:block", lista: "sm:hidden" },
  md: { tabla: "hidden md:block", lista: "md:hidden" },
  lg: { tabla: "hidden lg:block", lista: "lg:hidden" },
  xl: { tabla: "hidden xl:block", lista: "xl:hidden" },
};

/**
 * Tabla de datos legible en celular: la primera columna es el título de cada tarjeta y el resto
 * se muestra como pares «etiqueta: valor». Desde `corte` se ve como tabla normal.
 */
export function TablaDatos<T>({ columnas, filas, clave, corte = "md", sinSombra = false, etiqueta }: {
  columnas: ColumnaDatos<T>[];
  filas: T[];
  clave: (fila: T) => string;
  corte?: Corte;
  sinSombra?: boolean;
  /** Nombre accesible de la tabla. */
  etiqueta?: string;
}) {
  const [primera, ...resto] = columnas;
  const c = CORTES[corte];
  return (
    <>
      <div className={c.tabla}>
        <Tabla className={sinSombra ? "shadow-none" : undefined}>
          {etiqueta && <caption className="sr-only">{etiqueta}</caption>}
          <thead>
            <tr>
              {columnas.map((col) => <Th key={col.titulo} className={col.numero ? "text-right" : undefined}>{col.titulo}</Th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filas.map((f) => (
              <tr key={clave(f)}>
                {columnas.map((col, i) => (
                  <Td key={col.titulo} className={cx(i === 0 && "font-medium", col.numero && "tabular whitespace-nowrap text-right")}>
                    {col.valor(f)}
                  </Td>
                ))}
              </tr>
            ))}
          </tbody>
        </Tabla>
      </div>
      <ul className={cx(c.lista, "grid gap-2 md:grid-cols-2")} aria-label={etiqueta}>
        {filas.map((f) => (
          <li key={clave(f)} className="min-w-0 rounded-lg bg-white px-4 py-3 ring-1 ring-slate-200">
            <p className="font-semibold text-slate-900">{primera.valor(f)}</p>
            <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2">
              {resto.map((col) => (
                <div key={col.titulo} className="min-w-0">
                  <dt className="text-xs text-slate-600">{col.titulo}</dt>
                  <dd className={cx("text-sm font-medium text-slate-900", col.numero && "tabular")}>{col.valor(f)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </>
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
const COLUMNAS_REFUERZO: ColumnaDatos<{ nombre: string; g: DashboardGrupoRefuerzo }>[] = [
  { titulo: "Grupo", valor: (f) => f.nombre },
  { titulo: "Casos", valor: (f) => num(f.g.casos), numero: true },
  {
    titulo: "Contactados", numero: true,
    valor: (f) => <>{num(f.g.contactados)} <span className="font-normal text-slate-600">({pct(f.g.contactados, f.g.casos)})</span></>,
  },
  {
    titulo: "Recuperados", numero: true,
    valor: (f) => <>{num(f.g.recuperados)} <span className="font-normal text-slate-600">({pct(f.g.recuperados, f.g.casos)})</span></>,
  },
  { titulo: "Q recuperado", valor: (f) => q(f.g.monto_recuperado), numero: true },
];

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
      <TablaDatos
        sinSombra corte="md" columnas={COLUMNAS_REFUERZO} clave={(f) => f.nombre} etiqueta="Resultados con y sin refuerzo de WhatsApp"
        filas={[
          { nombre: "Con refuerzo de WhatsApp", g: mora.con_refuerzo },
          { nombre: "Sin refuerzo", g: mora.sin_refuerzo },
        ]}
      />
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
      <div className="mt-4">
        <TablaDatos
          sinSombra corte="sm" clave={(f) => f.nombre} filas={filas} etiqueta="Tarjetas resueltas por situación"
          columnas={[
            { titulo: "Situación al cargar la base", valor: (f) => f.nombre },
            { titulo: "En la base", valor: (f) => num(f.base), numero: true },
            {
              titulo: "Resueltas", numero: true,
              valor: (f) => <>{num(f.hechas)} <span className="font-normal text-slate-600">{f.verbo}</span></>,
            },
            { titulo: "%", valor: (f) => pct(f.hechas, f.base), numero: true },
          ]}
        />
      </div>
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
