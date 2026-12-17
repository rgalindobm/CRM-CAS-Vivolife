"use client";

// Convierte el `detalle` (jsonb) de crm_auditoria en texto legible.
// Formas que escribe el servidor (ver supabase/migrations):
//   crear    → { despues: fila completa }
//   editar   → { antes: {solo campos cambiados}, despues: {solo campos cambiados} }
//   eliminar → { antes: fila completa }
//   exportar → { tipo, campana, desde, hasta, asesor_id, filas }
//   cargar_base → { carga_id, archivo, filas, nuevos, actualizados, reactivados, duplicados, invalidos, resueltos, base_completa }
//   asignar → { asesor_id, casos } · repartir → { asesores: uuid[], casos, solo_sin_asignar }
//   reasignar_asesor → { origen, origen_nombre, destinos: uuid[], casos, reparto: [{ asesor_id, nombre, rol, casos, ya_tiene }] }
//   archivar/desarchivar_campana → { nombre } · archivar/desarchivar_usuario → { para: correo }
//   otras → pares clave/valor sueltos.
import type { ReactNode } from "react";
import {
  CATEGORIAS, ESTADOS_CAMPANA, ESTADOS_CASO, ESTADOS_CUPON, ESTADOS_TARJETA, ROLES, TIPOS_CAMPANA,
  fecha, fechaHora, num, q, telefono,
} from "@/lib/formato";
import type { Auditoria } from "@/lib/tipos";

/**
 * id (uuid) → nombre, para mostrar personas, loops, resultados, motivos y contactos en vez de identificadores.
 * Personas: «Nombre (correo)»; contactos y casos: «Nombre (ID de suscripción)» (los resuelve crm_nombres).
 */
export type Nombres = Record<string, string>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Todos los identificadores (uuid) que aparecen en un valor de auditoría, para pedir sus nombres en lote. */
export function uuidsEn(v: unknown, salida: Set<string> = new Set(), profundidad = 0): string[] {
  if (profundidad > 4) return Array.from(salida);
  if (typeof v === "string") {
    if (UUID.test(v)) salida.add(v.toLowerCase());
  } else if (Array.isArray(v)) {
    for (const x of v.slice(0, 200)) uuidsEn(x, salida, profundidad + 1);
  } else if (v && typeof v === "object") {
    for (const x of Object.values(v as Record<string, unknown>)) uuidsEn(x, salida, profundidad + 1);
  }
  return Array.from(salida);
}

/** Textos largos (guion, descripción): en el resumen solo se dice cuánto cambió. */
const TEXTO_LARGO = 120;
function esTextoLargo(v: unknown): v is string {
  return typeof v === "string" && v.length > TEXTO_LARGO;
}
function largo(v: unknown): number {
  return typeof v === "string" ? v.length : 0;
}

/** Parte que cambió entre dos textos: lo común al inicio y al final se recorta a un poco de contexto. */
function diferencia(a: string, b: string, contexto = 60) {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a[i] === b[i]) i++;
  let j = 0;
  while (j < max - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return {
    antes: a.slice(Math.max(0, i - contexto), i),
    quitado: a.slice(i, a.length - j),
    agregado: b.slice(i, b.length - j),
    despues: a.slice(a.length - j, a.length - j + contexto),
    cortaInicio: i > contexto,
    cortaFin: j > contexto,
  };
}

function TextoLargoCambio({ antes, despues }: { antes: unknown; despues: unknown }) {
  const a = typeof antes === "string" ? antes : "";
  const b = typeof despues === "string" ? despues : "";
  const d = diferencia(a, b);
  const limitar = (t: string) => (t.length > 600 ? `${t.slice(0, 600)}…` : t);
  return (
    <div className="space-y-2">
      <p className="text-slate-700">Cambió ({num(largo(antes))} → {num(largo(despues))} caracteres)</p>
      {(d.quitado || d.agregado) && (
        <p className="whitespace-pre-wrap break-words rounded bg-white p-2 text-xs text-slate-700 ring-1 ring-slate-200">
          {d.cortaInicio && "…"}{d.antes}
          {d.quitado && <del className="bg-red-100 text-red-900" title="Se quitó">{limitar(d.quitado)}</del>}
          {d.agregado && <ins className="bg-emerald-100 text-emerald-900 no-underline" title="Se agregó">{limitar(d.agregado)}</ins>}
          {d.despues}{d.cortaFin && "…"}
        </p>
      )}
      <details className="text-xs">
        <summary className="min-h-11 cursor-pointer py-2 font-semibold text-blue-700 sm:pointer-fine:min-h-0">Ver los dos textos completos</summary>
        <p className="mt-1 font-semibold text-slate-600">Antes</p>
        <p className="whitespace-pre-wrap break-words text-slate-700">{a || VACIO}</p>
        <p className="mt-2 font-semibold text-slate-600">Después</p>
        <p className="whitespace-pre-wrap break-words text-slate-900">{b || VACIO}</p>
      </details>
    </div>
  );
}

type Objeto = Record<string, unknown>;

const CAMPOS: Record<string, string> = {
  id: "Identificador",
  nombre: "Nombre",
  email: "Correo",
  correo: "Correo",
  rol: "Rol",
  activo: "Activo",
  auth_user_id: "Cuenta de acceso",
  creado_en: "Creado",
  creado_por: "Creado por",
  actualizado_en: "Actualizado",
  categoria: "Categoría",
  requiere_motivo: "Requiere motivo",
  requiere_fecha: "Exige fecha de próximo contacto",
  archivada: "Archivada",
  archivado: "Archivado",
  archivada_en: "Archivada el",
  archivado_en: "Archivado el",
  origen_nombre: "Ejecutivo de origen",
  destinos: "Destinos",
  reparto: "Reparto",
  ya_tiene: "Ya tenía",
  para: "Para",
  orden: "Orden",
  tipo: "Tipo",
  descripcion: "Descripción",
  fecha_inicio: "Fecha de inicio",
  fecha_fin: "Fecha de fin",
  meta_diaria: "Meta diaria",
  meta_total: "Meta total",
  max_intentos: "Máximo de intentos",
  dias_entre_intentos: "Días entre intentos",
  guion: "Guion",
  estado: "Estado",
  estado_anterior: "Estado anterior",
  comparte_base: "Comparte base",
  campos_extra: "Campos extra",
  usa_cupones: "Usa cupones",
  usa_refuerzo_whatsapp: "Usa refuerzo de WhatsApp",
  equipo: "Equipo",
  resultados: "Resultados",
  id_suscripcion: "ID de suscripción",
  telefono: "Teléfono",
  telefono2: "Teléfono 2",
  plan: "Plan",
  vencimiento: "Vencimiento",
  estado_tarjeta: "Estado de tarjeta",
  monto_pendiente: "Monto pendiente",
  fuente: "Fuente",
  no_contactar: "No contactar",
  no_contactar_en: "No contactar desde",
  no_contactar_por: "No contactar marcado por",
  codigo: "Código",
  numero: "Número",
  contacto_id: "Contacto",
  campana_id: "Loop",
  campana: "Loop",
  campana_contacto_id: "Caso",
  asignado_por: "Asignado por",
  asignado_en: "Asignado el",
  canjeado_en: "Canjeado el",
  canje_sede: "Sede del canje",
  canje_referencia: "Referencia del canje",
  fecha_envio: "Fecha de envío",
  origen: "Origen",
  nota: "Nota",
  desde: "Desde",
  hasta: "Hasta",
  filas: "Filas",
  asesor_id: "Ejecutivo",
  asesores: "Ejecutivos",
  casos: "Casos",
  solo_sin_asignar: "Solo sin asignar",
  carga_id: "Carga",
  archivo: "Archivo",
  nuevos: "Nuevos",
  actualizados: "Actualizados",
  reactivados: "Reactivados",
  duplicados: "Duplicados",
  invalidos: "Inválidos",
  resueltos: "Resueltos",
  base_completa: "Base completa",
  canjeados: "Canjeados",
  ya_canjeados: "Ya canjeados",
  sin_canjear: "Sin canjear",
  no_encontrados: "No encontrados",
  prefijo: "Prefijo",
  creados: "Creados",
  registrados: "Registrados",
  sin_coincidencia: "Sin coincidencia",
};

const TIPOS_EXPORTACION: Record<string, string> = {
  gestiones: "Gestiones",
  casos: "Contactos",
  cupones: "Cupones",
  reporte_diario: "Reporte por periodo",
  markelo: "Base para Markelo",
};

const ORIGENES: Record<string, string> = { manual: "Manual", excel: "Excel" };
const VACIO = "(vacío)";

function esObjeto(v: unknown): v is Objeto {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function objeto(v: unknown): Objeto {
  return esObjeto(v) ? v : {};
}

function numero(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function plural(n: number, uno: string, varios: string): string {
  return `${num(n)} ${n === 1 ? uno : varios}`;
}

function recortar(t: string, max = 40): string {
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

export function etiquetaCampo(clave: string): string {
  if (CAMPOS[clave]) return CAMPOS[clave];
  const t = clave.replace(/_/g, " ").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : clave;
}

/** Traduce valores de catálogo (rol, estado, categoría…) según el campo y la tabla. */
function etiquetaCatalogo(clave: string, v: string, entidad: string): string | undefined {
  switch (clave) {
    case "rol":
      return (ROLES as Record<string, string>)[v];
    case "categoria":
      return (CATEGORIAS as Record<string, { etiqueta: string }>)[v]?.etiqueta;
    case "estado_tarjeta":
      return (ESTADOS_TARJETA as Record<string, string>)[v];
    case "estado_anterior":
      return (ESTADOS_CASO as Record<string, { etiqueta: string }>)[v]?.etiqueta;
    case "origen":
      return ORIGENES[v];
    case "estado": {
      const mapa: Record<string, { etiqueta: string }> =
        entidad === "crm_campanas" ? ESTADOS_CAMPANA : entidad === "crm_cupones" ? ESTADOS_CUPON : ESTADOS_CASO;
      return mapa[v]?.etiqueta;
    }
    case "tipo":
      return (TIPOS_CAMPANA as Record<string, string>)[v] ?? TIPOS_EXPORTACION[v];
    default:
      return undefined;
  }
}

/** Un valor suelto como texto corto (para resúmenes y celdas). */
function texto(clave: string, v: unknown, entidad: string, nombres: Nombres): string {
  if (v === null || v === undefined || v === "") return VACIO;
  if (typeof v === "boolean") return v ? "Sí" : "No";
  if (typeof v === "number") return clave.startsWith("monto") ? q(v) : String(v);
  if (typeof v === "string") {
    const catalogo = etiquetaCatalogo(clave, v, entidad);
    if (catalogo) return catalogo;
    if (nombres[v]) return nombres[v];
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return fecha(v);
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v)) return fechaHora(v);
    if (clave.startsWith("telefono")) return telefono(v);
    return v;
  }
  if (Array.isArray(v)) return v.length === 0 ? "ninguno" : plural(v.length, "elemento", "elementos");
  return plural(Object.keys(objeto(v)).length, "dato", "datos");
}

function pares(o: Objeto, entidad: string, nombres: Nombres, max: number, omitir: string[] = []): string {
  const claves = Object.keys(o).filter((k) => !omitir.includes(k));
  if (claves.length === 0) return "—";
  const partes = claves.slice(0, max).map((k) => `${etiquetaCampo(k)}: ${recortar(texto(k, o[k], entidad, nombres))}`);
  if (claves.length > max) partes.push(`+${claves.length - max} más`);
  return partes.join(" · ");
}

function rangoFechas(desde: unknown, hasta: unknown): string | null {
  const d = typeof desde === "string" && desde ? fecha(desde) : null;
  const h = typeof hasta === "string" && hasta ? fecha(hasta) : null;
  if (d && h) return d === h ? d : `del ${d} al ${h}`;
  if (d) return `desde ${d}`;
  if (h) return `hasta ${h}`;
  return null;
}

/** Nombres de los destinos de una reasignación, desde `detalle.reparto` (o `detalle.destinos` si no hay reparto). */
function nombresDestinos(d: Objeto): string {
  const nombres: string[] = [];
  if (Array.isArray(d.reparto)) {
    for (const r of d.reparto) {
      const nombre = objeto(r).nombre;
      if (typeof nombre === "string" && nombre) nombres.push(nombre);
    }
  }
  if (nombres.length === 0 && Array.isArray(d.destinos)) return plural(d.destinos.length, "asesor", "asesores");
  return nombres.join(", ");
}

// ---------------------------------------------------------------- Resumen (una celda)
export function ResumenDetalle({ fila, nombres }: { fila: Auditoria; nombres: Nombres }) {
  const d = objeto(fila.detalle);
  const { accion, entidad } = fila;

  if (accion === "editar") {
    const antes = objeto(d.antes);
    const despues = objeto(d.despues);
    const claves = Object.keys(despues);
    if (claves.length === 0) return <>—</>;
    return (
      <ul className="space-y-0.5">
        {claves.slice(0, 3).map((k) => esTextoLargo(antes[k]) || esTextoLargo(despues[k]) ? (
          <li key={k}>
            <span className="text-slate-500">{etiquetaCampo(k)}:</span> cambió ({num(largo(antes[k]))} → {num(largo(despues[k]))} caracteres)
          </li>
        ) : (
          <li key={k}>
            <span className="text-slate-500">{etiquetaCampo(k)}:</span>{" "}
            {recortar(texto(k, antes[k], entidad, nombres))} <span aria-hidden>→</span>
            <span className="sr-only"> cambió a </span>{" "}
            <span className="font-medium text-slate-900">{recortar(texto(k, despues[k], entidad, nombres))}</span>
          </li>
        ))}
        {claves.length > 3 && <li className="text-xs text-slate-500">+{claves.length - 3} más</li>}
      </ul>
    );
  }

  if (accion === "crear" || accion === "eliminar") {
    const o = objeto(accion === "crear" ? d.despues : d.antes);
    const principales = ["nombre", "email", "codigo"]
      .map((k) => o[k])
      .filter((v): v is string => typeof v === "string" && v !== "");
    if (principales.length > 0) return <>{principales.map((p) => recortar(p, 60)).join(" · ")}</>;
    return <>{pares(o, entidad, nombres, 3, ["id", "creado_en", "actualizado_en", "creado_por"])}</>;
  }

  if (accion === "exportar") {
    const tipo = typeof d.tipo === "string" ? (TIPOS_EXPORTACION[d.tipo] ?? d.tipo) : "Exportación";
    const campana = typeof d.campana === "string" && d.campana ? d.campana : "Todas los loops";
    const filas = numero(d.filas);
    const partes = [tipo, campana, rangoFechas(d.desde, d.hasta), filas === null ? null : plural(filas, "fila", "filas")];
    return <>{partes.filter(Boolean).join(" · ")}</>;
  }

  if (accion === "cargar_base") {
    const cuenta = (clave: string, uno: string, varios: string) => {
      const n = numero(d[clave]);
      return n === null ? null : plural(n, uno, varios);
    };
    const partes = [
      typeof d.archivo === "string" && d.archivo ? recortar(d.archivo, 50) : "Archivo sin nombre",
      cuenta("filas", "fila", "filas"),
      cuenta("nuevos", "nuevo", "nuevos"),
      cuenta("actualizados", "actualizado", "actualizados"),
      cuenta("resueltos", "resuelto", "resueltos"),
    ];
    return <>{partes.filter(Boolean).join(" · ")}</>;
  }

  if (accion === "generar_acceso") {
    const nombre = typeof d.nombre === "string" ? d.nombre : null;
    const para = typeof d.para === "string" ? d.para : "un usuario";
    return <>Para {nombre ? `${nombre} (${para})` : para}</>;
  }

  if (accion === "reasignar_asesor") {
    const casos = plural(numero(d.casos) ?? 0, "caso", "casos");
    const origen = typeof d.origen_nombre === "string" && d.origen_nombre
      ? d.origen_nombre
      : typeof d.origen === "string" ? (nombres[d.origen] ?? "un ejecutivo") : "un ejecutivo";
    const destinos = nombresDestinos(d);
    return <>{casos} de {origen}{destinos ? ` a ${destinos}` : ""}</>;
  }

  if (accion === "archivar_campana" || accion === "desarchivar_campana") {
    const nombre = typeof d.nombre === "string" && d.nombre ? d.nombre : fila.entidad_id ? nombres[fila.entidad_id] : undefined;
    return <>{nombre ?? "Loop"}</>;
  }

  if (accion === "inicio_sesion") {
    return <>{fila.ip ? `Desde ${fila.ip}` : "Entró al CRM"}{fila.dispositivo ? ` · ${dispositivoLegible(fila.dispositivo)}` : ""}</>;
  }

  if (accion === "atender_escalamiento") {
    const motivo = typeof d.motivo === "string" ? d.motivo : null;
    const nota = typeof d.nota === "string" ? d.nota : null;
    return <>{motivo ? `Motivo: ${motivo}` : "Escalamiento"}{nota ? ` · Nota: ${nota}` : ""}</>;
  }

  if (accion === "eliminar_carga") {
    const archivo = typeof d.archivo === "string" ? d.archivo : "Carga";
    const omitidos = numero(d.omitidos_con_llamadas) ?? 0;
    return <>{archivo} · {plural(numero(d.casos) ?? 0, "caso eliminado", "casos eliminados")}
      {omitidos > 0 ? ` · ${plural(omitidos, "conservado con llamadas", "conservados con llamadas")}` : ""}</>;
  }

  if (accion === "mover_carga") {
    const archivo = typeof d.archivo === "string" ? d.archivo : "Carga";
    const destino = typeof d.destino === "string" ? d.destino : "otro loop";
    const quedan = (numero(d.ya_en_destino) ?? 0) + (numero(d.con_actividad) ?? 0);
    return <>{archivo} → {destino} · {plural(numero(d.movidos) ?? 0, "caso movido", "casos movidos")}
      {quedan > 0 ? ` · ${plural(quedan, "se quedó", "se quedaron")}` : ""}</>;
  }

  if (accion === "eliminar_campanas") {
    const loops = Array.isArray(d.loops) ? d.loops : [];
    const nombresLoops = loops
      .map((l) => (l && typeof l === "object" && typeof (l as { nombre?: unknown }).nombre === "string" ? (l as { nombre: string }).nombre : null))
      .filter(Boolean) as string[];
    const extra = [
      plural(numero(d.casos) ?? 0, "caso", "casos"),
      plural(numero(d.gestiones) ?? 0, "gestión", "gestiones"),
    ].join(" · ");
    return <>{nombresLoops.length > 0 ? nombresLoops.join(", ") : plural(loops.length, "loop", "loops")} · {extra}</>;
  }

  if (accion === "archivar_usuario" || accion === "desarchivar_usuario") {
    const correo = typeof d.para === "string" && d.para ? d.para : null;
    const nombre = fila.entidad_id ? nombres[fila.entidad_id] : undefined;
    const partes = [nombre, correo].filter(Boolean);
    return <>{partes.length > 0 ? partes.join(" · ") : "Usuario"}</>;
  }

  if (accion === "asignar" || accion === "repartir") {
    const casos = plural(numero(d.casos) ?? 0, "caso", "casos");
    if (accion === "repartir") {
      const asesores = Array.isArray(d.asesores) ? d.asesores.length : 0;
      return <>{casos} entre {plural(asesores, "asesor", "asesores")}</>;
    }
    const asesor = typeof d.asesor_id === "string" ? (nombres[d.asesor_id] ?? "un ejecutivo") : null;
    return <>{casos} {asesor ? `para ${asesor}` : "quedaron sin ejecutivo"}</>;
  }

  return <>{pares(d, entidad, nombres, 4)}</>;
}

// ---------------------------------------------------------------- Detalle completo (fila expandida)
function Valor({ clave, valor, entidad, nombres }: { clave: string; valor: unknown; entidad: string; nombres: Nombres }): ReactNode {
  if (Array.isArray(valor)) {
    if (valor.length === 0) return <span className="text-slate-500">ninguno</span>;
    return (
      <ul className="list-disc space-y-0.5 pl-5">
        {valor.map((v, i) => (
          <li key={i}><Valor clave={clave} valor={v} entidad={entidad} nombres={nombres} /></li>
        ))}
      </ul>
    );
  }
  if (esObjeto(valor)) {
    const claves = Object.keys(valor);
    if (claves.length === 0) return <span className="text-slate-500">{VACIO}</span>;
    return <Lista datos={valor} entidad={entidad} nombres={nombres} compacta />;
  }
  if (esTextoLargo(valor) && valor.length > 300) {
    return (
      <details className="text-sm">
        <summary className="cursor-pointer text-slate-800">
          {recortar(valor, 120)} <span className="text-xs font-semibold text-blue-700">Ver completo ({num(valor.length)} caracteres)</span>
        </summary>
        <p className="mt-1 whitespace-pre-wrap break-words">{valor}</p>
      </details>
    );
  }
  const t = texto(clave, valor, entidad, nombres);
  return <span className={t === VACIO ? "text-slate-500" : "whitespace-pre-wrap break-words"}>{t}</span>;
}

function Lista({ datos, entidad, nombres, compacta = false }: {
  datos: Objeto; entidad: string; nombres: Nombres; compacta?: boolean;
}) {
  const claves = Object.keys(datos);
  if (claves.length === 0) return <p className="text-sm text-slate-500">Sin más datos.</p>;
  return (
    <dl className={compacta ? "space-y-0.5" : "grid gap-x-6 gap-y-2 sm:grid-cols-2"}>
      {claves.map((k) => (
        <div key={k} className={compacta ? "flex flex-wrap gap-x-2" : "min-w-0"}>
          <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{etiquetaCampo(k)}</dt>
          <dd className="min-w-0 text-sm text-slate-800"><Valor clave={k} valor={datos[k]} entidad={entidad} nombres={nombres} /></dd>
        </div>
      ))}
    </dl>
  );
}

export function DetalleCompleto({ fila, nombres, sinIdentificador = false }: {
  fila: Auditoria; nombres: Nombres; sinIdentificador?: boolean;
}) {
  const d = objeto(fila.detalle);
  const { accion, entidad } = fila;
  let cuerpo: ReactNode;

  if (accion === "editar") {
    const antes = objeto(d.antes);
    const despues = objeto(d.despues);
    const claves = Array.from(new Set([...Object.keys(antes), ...Object.keys(despues)]));
    cuerpo = claves.length === 0 ? (
      <p className="text-sm text-slate-500">Sin cambios registrados.</p>
    ) : (
      <div className="overflow-x-auto rounded-lg bg-white ring-1 ring-slate-200">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead>
            <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-600">
              <th scope="col" className="bg-slate-50 px-3 py-2">Campo</th>
              <th scope="col" className="bg-slate-50 px-3 py-2">Antes</th>
              <th scope="col" className="bg-slate-50 px-3 py-2">Después</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {claves.map((k) => (
              <tr key={k} className="align-top">
                <th scope="row" className="whitespace-nowrap px-3 py-2 text-left font-medium text-slate-700">{etiquetaCampo(k)}</th>
                {esTextoLargo(antes[k]) || esTextoLargo(despues[k]) ? (
                  <td colSpan={2} className="max-w-3xl px-3 py-2"><TextoLargoCambio antes={antes[k]} despues={despues[k]} /></td>
                ) : (
                  <>
                    <td className="px-3 py-2 text-slate-600"><Valor clave={k} valor={antes[k]} entidad={entidad} nombres={nombres} /></td>
                    <td className="px-3 py-2 font-medium text-slate-900"><Valor clave={k} valor={despues[k]} entidad={entidad} nombres={nombres} /></td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  } else if (accion === "crear" || accion === "eliminar") {
    const o = objeto(accion === "crear" ? d.despues : d.antes);
    cuerpo = (
      <>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
          {accion === "crear" ? "Datos con los que se creó" : "Datos que tenía al eliminarse"}
        </p>
        <Lista datos={o} entidad={entidad} nombres={nombres} />
      </>
    );
  } else {
    cuerpo = <Lista datos={d} entidad={entidad} nombres={nombres} />;
  }

  return (
    <div className="space-y-3">
      {cuerpo}
      {fila.entidad_id && !sinIdentificador && (
        <p className="text-xs text-slate-500">
          Identificador del registro: <span className="font-mono">{fila.entidad_id}</span>
        </p>
      )}
    </div>
  );
}

/** Resume el «user agent» del navegador en algo legible: «Chrome en Windows». */
export function dispositivoLegible(ua: string): string {
  const navegador = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox"
    : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  const sistema = /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows"
    : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : null;
  if (navegador && sistema) return `${navegador} en ${sistema}`;
  return navegador ?? sistema ?? ua.slice(0, 60);
}
