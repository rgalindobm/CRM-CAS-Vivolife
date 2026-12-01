"use client";

// Pestaña Guion: guion de llamada y configuración de la campaña (solo lectura).
import type { ReactNode } from "react";
import { Insignia, Tarjeta } from "@/components/ui";
import { ROLES, num } from "@/lib/formato";
import type { Campana, Usuario } from "@/lib/tipos";
import { TIPOS_CAMPO_EXTRA } from "./datos";

function Dato({ etiqueta, children }: { etiqueta: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{etiqueta}</dt>
      <dd className="mt-0.5 text-sm text-slate-900">{children}</dd>
    </div>
  );
}

export function GuionCampana({ campana, equipo }: { campana: Campana; equipo: Usuario[] }) {
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <Tarjeta titulo="Guion de llamada" className="lg:col-span-2">
        {campana.guion ? (
          <p className="whitespace-pre-wrap text-base leading-relaxed text-slate-900">{campana.guion}</p>
        ) : (
          <p className="text-sm text-slate-500">Esta campaña no tiene guion.</p>
        )}
      </Tarjeta>

      <div className="space-y-5">
        <Tarjeta titulo="Sobre la campaña">
          {campana.descripcion && <p className="mb-4 whitespace-pre-wrap text-sm text-slate-700">{campana.descripcion}</p>}
          <dl className="grid grid-cols-2 gap-4">
            <Dato etiqueta="Máximo de intentos">{num(campana.max_intentos)}</Dato>
            <Dato etiqueta="Días entre intentos">{num(campana.dias_entre_intentos)}</Dato>
            <Dato etiqueta="Meta diaria">
              {campana.meta_diaria === null ? "Sin meta" : `${num(campana.meta_diaria)} gestiones por día`}
            </Dato>
            <Dato etiqueta="Meta total">
              {campana.meta_total === null ? "Sin meta" : `${num(campana.meta_total)} casos recuperados`}
            </Dato>
          </dl>
        </Tarjeta>

        <Tarjeta titulo="Campos extra">
          {campana.campos_extra.length === 0 ? (
            <p className="text-sm text-slate-500">Sin campos extra.</p>
          ) : (
            <ul className="space-y-2">
              {campana.campos_extra.map((c) => (
                <li key={c.clave} className="flex items-center justify-between gap-3 text-sm text-slate-900">
                  <span>{c.etiqueta}</span>
                  <Insignia>{TIPOS_CAMPO_EXTRA[c.tipo] ?? c.tipo}</Insignia>
                </li>
              ))}
            </ul>
          )}
        </Tarjeta>

        <Tarjeta titulo="Equipo">
          {equipo.length === 0 ? (
            <p className="text-sm text-slate-500">Aún no hay equipo asignado.</p>
          ) : (
            <ul className="space-y-2">
              {equipo.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-3 text-sm text-slate-900">
                  <span>{u.nombre}{!u.activo && <span className="text-slate-500"> (inactivo)</span>}</span>
                  <span className="text-xs text-slate-500">{ROLES[u.rol] ?? u.rol}</span>
                </li>
              ))}
            </ul>
          )}
        </Tarjeta>
      </div>
    </div>
  );
}
