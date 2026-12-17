"use client";

// Tarjeta de un caso para pantallas angostas (reemplaza la tabla en el celular).
// Toda la tarjeta es un enlace (el del nombre se estira); teléfono, casilla y botón quedan por encima.
import Link from "next/link";
import type { ReactNode } from "react";
import { Insignia, cx } from "@/components/ui";
import { ESTADOS_CASO, q, telefono } from "@/lib/formato";
import type { Caso } from "@/lib/tipos";
import { colorDeLoop } from "@/lib/loops";
import { EnlaceBoton } from "./EnlaceBoton";
import { promocionDe } from "@/lib/promocion";
import { LoopsDeCaso } from "./EtiquetaLoop";
import { EtiquetaPromocion } from "./PromocionCaso";

export function TarjetaCaso({ caso, detalle, mostrarAsesor, seleccion, resaltar, datos, lugares, textoBoton = "Gestionar" }: {
  caso: Caso;
  /** Línea extra bajo los datos (próximo contacto, compromiso…). */
  detalle?: ReactNode;
  mostrarAsesor?: boolean;
  /** Si se pasa, la tarjeta lleva una casilla para selección múltiple. */
  seleccion?: { marcado: boolean; onCambio: () => void };
  resaltar?: boolean;
  /** Datos extra de la base que se muestran en la tarjeta (los mismos que las columnas de la tabla). */
  datos?: { etiqueta: string; valor: string }[];
  /** Lugar de cada loop en el barrido; si se pasa, la tarjeta muestra el loop y su prioridad. */
  lugares?: Map<string, number>;
  textoBoton?: string;
}) {
  const href = `/contactos/${caso.id}`;
  const estado = ESTADOS_CASO[caso.estado];
  const promocion = promocionDe(caso.datos_extra);
  return (
    <li
      className={cx(
        "relative rounded-xl p-4 shadow-sm ring-1 ring-inset focus-within:ring-2 focus-within:ring-blue-500",
        lugares && cx("border-l-8", colorDeLoop(caso.loops?.[0]).borde),
        seleccion?.marcado ? "bg-blue-50 ring-blue-300" : resaltar ? "bg-amber-50 ring-amber-200" : "bg-white ring-slate-200",
      )}
    >
      {lugares && <div className="mb-2"><LoopsDeCaso loops={caso.loops} lugares={lugares} /></div>}
      <div className="flex items-start gap-3">
        {seleccion && (
          <label className="relative z-10 -m-2.5 flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center p-2.5">
            <input
              type="checkbox" aria-label={`Seleccionar a ${caso.nombre}`}
              className="h-6 w-6 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              checked={seleccion.marcado} onChange={seleccion.onCambio}
            />
          </label>
        )}
        <div className="min-w-0 flex-1">
          <Link
            href={href}
            className="block break-words text-base font-semibold leading-snug text-slate-900 focus-visible:outline-none after:absolute after:inset-0 after:rounded-xl"
          >
            {caso.nombre}
          </Link>
          {caso.id_suscripcion && <p className="text-xs text-slate-600">ID {caso.id_suscripcion}</p>}
        </div>
        <Insignia tono={estado?.tono}>{estado?.etiqueta ?? caso.estado}</Insignia>
      </div>

      {caso.telefono ? (
        <a
          href={`tel:${caso.telefono}`}
          className="tabular relative z-10 mt-2 inline-flex min-h-11 items-center text-2xl font-bold text-blue-800"
        >
          {telefono(caso.telefono)}
        </a>
      ) : (
        <p className="mt-2 text-sm font-medium text-amber-800">Sin teléfono registrado</p>
      )}
      {caso.telefono2 && (
        <a href={`tel:${caso.telefono2}`} className="tabular relative z-10 ml-4 inline-flex min-h-11 items-center text-base font-semibold text-blue-800">
          {telefono(caso.telefono2)}
        </a>
      )}

      {promocion && <div className="mt-1"><EtiquetaPromocion promocion={promocion} /></div>}
      <dl className="mt-1 space-y-0.5 text-sm text-slate-600">
        <div className="flex flex-wrap gap-x-2">
          <dt className="sr-only">Loop</dt>
          <dd className="font-medium text-slate-800">{caso.campana}</dd>
          <dt className="sr-only">Intentos</dt>
          <dd className="tabular">· Intentos {caso.intentos}/{caso.max_intentos}</dd>
          {lugares && caso.monto_pendiente !== null && <dd className="tabular font-bold text-slate-800">· {q(caso.monto_pendiente)}</dd>}
        </div>
        {caso.ultimo_resultado && (
          <div><dt className="inline">Último resultado: </dt><dd className="inline">{caso.ultimo_resultado}</dd></div>
        )}
        {datos?.filter((d) => d.valor !== "—").map((d) => (
          <div key={d.etiqueta}><dt className="inline">{d.etiqueta}: </dt><dd className="inline font-medium text-slate-800">{d.valor}</dd></div>
        ))}
        {detalle && <div>{detalle}</div>}
        {mostrarAsesor && (
          <div>
            <dt className="inline">Ejecutivo: </dt>
            <dd className="inline">{caso.asesor ?? <span className="font-medium text-amber-700">Sin asignar</span>}</dd>
          </div>
        )}
        {caso.no_contactar && caso.estado !== "no_contactar" && (
          <div><Insignia tono="rojo">No contactar</Insignia></div>
        )}
      </dl>

      <EnlaceBoton href={href} tamano="lg" className="relative z-10 mt-3 w-full">{textoBoton}</EnlaceBoton>
    </li>
  );
}
