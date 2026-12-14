"use client";

// Reporte por periodo (diario, semanal, mensual o rango, con comparativo) y exportaciones a Excel.
// Solo supervisor y administrador.
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { SoloRol } from "@/components/SoloRol";
import { hojaCasos, hojaCupones, hojaGestiones, paraArchivo, pedirExportacion } from "@/components/dashboard/exportaciones";
import { OpcionesCampana } from "@/components/navegacion/OpcionesCampana";
import { ReportePeriodo, type CampanaReporte } from "@/components/reportes/ReportePeriodo";
import { Aviso, Boton, Campo, Cargando, Encabezado, Entrada, Modal, Selector, Tarjeta, Vacio, useAvisar } from "@/components/ui";
import { campanaPreferida, idsDe, miasPrimero, useMisCampanas } from "@/lib/campanas";
import { useDatos } from "@/lib/datos";
import { descargarExcel } from "@/lib/excel";
import type { HojaExcel } from "@/lib/excel";
import { ESTADOS_CAMPANA, fecha, hoyGT, num } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";

type CampanaLista = CampanaReporte;
interface OpcionAsesor {
  id: string;
  nombre: string;
}

function etiquetaCampana(c: CampanaLista): string {
  return c.estado === "activa" ? c.nombre : `${c.nombre} (${ESTADOS_CAMPANA[c.estado].etiqueta.toLowerCase()})`;
}

// ---------------------------------------------------------------- exportar a Excel
type TipoExport = "gestiones" | "casos" | "cupones";
const TIPOS: { valor: TipoExport; etiqueta: string; archivo: string }[] = [
  { valor: "gestiones", etiqueta: "Gestiones", archivo: "Gestiones" },
  { valor: "casos", etiqueta: "Contactos de loop", archivo: "Contactos" },
  { valor: "cupones", etiqueta: "Cupones", archivo: "Cupones" },
];

function Exportar({ campanas, mias, asesores, campanaInicial }: {
  campanas: CampanaLista[]; mias: Set<string>; asesores: OpcionAsesor[]; campanaInicial: string;
}) {
  const avisar = useAvisar();
  const { esAdmin } = usePerfil();
  const [hoy] = useState(() => hoyGT());
  const [confirmarTodas, setConfirmarTodas] = useState(false);
  const [tipo, setTipo] = useState<TipoExport>("gestiones");
  const [campana, setCampana] = useState(campanaInicial); // "" = todas
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [asesor, setAsesor] = useState("");
  const [trabajando, setTrabajando] = useState(false);
  const [ultima, setUltima] = useState<{ filas: number; archivo: string | null; etiqueta: string } | null>(null);

  const esCupones = tipo === "cupones";
  const conCupones = campanas.filter((c) => c.usa_cupones);
  const opciones = esCupones ? conCupones : campanas;
  // Los cupones siempre se exportan de un loop concreta.
  const campanaId = esCupones ? (conCupones.some((c) => c.id === campana) ? campana : conCupones[0]?.id ?? "") : campana;
  const rangoInvalido = Boolean(desde && hasta && desde > hasta);
  const bloqueado = rangoInvalido || (esCupones && !campanaId);

  /** El administrador que exporta «Todas» confirma primero: el archivo trae datos de todas los loops. */
  function pedirExportar() {
    if (esAdmin && !campanaId) setConfirmarTodas(true);
    else void exportar();
  }

  async function exportar() {
    setConfirmarTodas(false);
    setTrabajando(true);
    setUltima(null);
    try {
      const exp = await pedirExportacion({
        campana: campanaId || null,
        tipo,
        desde: esCupones ? null : desde,
        hasta: esCupones ? null : hasta,
        asesor: esCupones ? null : asesor,
      });
      const def = TIPOS.find((t) => t.valor === tipo) ?? TIPOS[0];
      if (exp.filas.length === 0) {
        setUltima({ filas: 0, archivo: null, etiqueta: def.etiqueta });
        return;
      }
      let hoja: HojaExcel;
      if (tipo === "gestiones") hoja = hojaGestiones(exp.filas);
      else if (tipo === "cupones") hoja = hojaCupones(exp.filas);
      else {
        const etiquetas: Record<string, string> = {};
        for (const c of campanas) {
          if (campanaId && c.id !== campanaId) continue;
          for (const x of c.campos_extra ?? []) etiquetas[x.clave] ??= x.etiqueta;
        }
        hoja = hojaCasos(exp.filas, etiquetas);
      }
      const archivo = `${def.archivo}-${paraArchivo(exp.campana ?? "Todas")}-${hoy}.xlsx`;
      await descargarExcel(archivo, [hoja]);
      setUltima({ filas: exp.filas.length, archivo, etiqueta: def.etiqueta });
    } catch (e) {
      avisar(mensajeError(e), "error");
    } finally {
      setTrabajando(false);
    }
  }

  return (
    <Tarjeta titulo="Exportar a Excel">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Campo etiqueta="Qué exportar">
          <Selector value={tipo} onChange={(e) => { setTipo(e.target.value as TipoExport); setUltima(null); }}>
            {TIPOS.map((t) => <option key={t.valor} value={t.valor}>{t.etiqueta}</option>)}
          </Selector>
        </Campo>
        <Campo etiqueta="Loop">
          <Selector value={campanaId} onChange={(e) => setCampana(e.target.value)} disabled={esCupones && conCupones.length === 0}>
            {!esCupones && <option value="">Todas</option>}
            {esCupones && conCupones.length === 0 && <option value="">Ninguna loop usa cupones</option>}
            <OpcionesCampana campanas={opciones} mias={mias} etiqueta={etiquetaCampana} />
          </Selector>
        </Campo>
        {!esCupones && (
          <>
            <Campo etiqueta="Desde (opcional)" ayuda={desde ? fecha(desde) : undefined}>
              <Entrada type="date" value={desde} max={hasta || undefined} onChange={(e) => setDesde(e.target.value)} />
            </Campo>
            <Campo etiqueta="Hasta (opcional)" ayuda={hasta ? fecha(hasta) : undefined}>
              <Entrada type="date" value={hasta} min={desde || undefined} onChange={(e) => setHasta(e.target.value)} />
            </Campo>
            <Campo etiqueta="Ejecutivo (opcional)">
              <Selector value={asesor} onChange={(e) => setAsesor(e.target.value)}>
                <option value="">Todos</option>
                {asesores.map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}
              </Selector>
            </Campo>
          </>
        )}
      </div>

      <p className="mt-2 text-xs text-slate-500">
        {tipo === "gestiones" && "Una fila por llamada registrada. Sin fechas se exportan todas las gestiones."}
        {tipo === "casos" && "Una fila por contacto en el loop, con su estado y los datos adicionales de la base. Las fechas filtran por la última gestión; sin fechas se exportan todos."}
        {tipo === "cupones" && "Todos los cupones del loop con su estado, contacto y canje."}
      </p>
      {rangoInvalido && <Aviso tipo="error" className="mt-3">La fecha &quot;desde&quot; no puede ser posterior a la fecha &quot;hasta&quot;.</Aviso>}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Boton cargando={trabajando} disabled={bloqueado} onClick={pedirExportar}>Exportar a Excel</Boton>
        <p className="text-xs text-slate-500">Cada exportación queda registrada en el historial (quién, qué y cuándo).</p>
      </div>

      {ultima && ultima.filas > 0 && (
        <Aviso tipo="exito" className="mt-4">
          Se exportaron <strong>{num(ultima.filas)}</strong> {ultima.filas === 1 ? "fila" : "filas"} de {ultima.etiqueta.toLowerCase()} en{" "}
          <span className="font-medium">{ultima.archivo}</span>.
        </Aviso>
      )}
      {ultima && ultima.filas === 0 && (
        <Aviso tipo="alerta" className="mt-4">
          Se exportaron 0 filas: no hay {ultima.etiqueta.toLowerCase()} con esos filtros, así que no se generó ningún archivo.
        </Aviso>
      )}

      <Modal
        abierto={confirmarTodas} titulo="¿Exportar todas los loops?" onCerrar={() => setConfirmarTodas(false)}
        pie={
          <>
            <Boton variante="secundario" onClick={() => setConfirmarTodas(false)}>Cancelar</Boton>
            <Boton onClick={() => void exportar()}>Sí, exportar todas</Boton>
          </>
        }
      >
        <p className="text-sm text-slate-800">
          Va a exportar <strong>{(TIPOS.find((t) => t.valor === tipo)?.etiqueta ?? "datos").toLowerCase()}</strong> de{" "}
          <strong>todas los loops</strong>
          {desde || hasta ? ` (${[desde && `desde ${fecha(desde)}`, hasta && `hasta ${fecha(hasta)}`].filter(Boolean).join(" ")})` : " sin filtro de fechas"}
          {asesor ? `, solo de ${asesores.find((a) => a.id === asesor)?.nombre ?? "el ejecutivo elegido"}` : ""}.
        </p>
        <p className="mt-2 text-sm text-slate-700">
          El archivo puede ser grande y trae datos personales de clientes (nombres y teléfonos). La exportación queda
          registrada en el historial. Si solo necesita un loop, cancele y elíjala en «Loop».
        </p>
      </Modal>
    </Tarjeta>
  );
}

// ---------------------------------------------------------------- pantalla
function Reportes() {
  const campanaUrl = useSearchParams().get("campana");
  const mis = useMisCampanas();

  const { datos, cargando, error, recargar } = useDatos(async () => {
    const sb = supabase();
    const [campanas, usuarios] = await Promise.all([
      sb.from("crm_campanas").select("id, nombre, tipo, estado, campos_extra, usa_cupones").order("nombre"),
      sb.from("crm_usuarios").select("id, nombre").eq("activo", true).order("nombre"),
    ]);
    if (campanas.error) throw campanas.error;
    if (usuarios.error) throw usuarios.error;
    return {
      campanas: (campanas.data ?? []) as CampanaLista[],
      asesores: (usuarios.data ?? []) as OpcionAsesor[],
    };
  }, []);

  // Se espera también a "Mis loops" para elegir bien el loop inicial.
  if (!datos || (mis.cargando && !mis.error)) {
    if (error) {
      return (
        <Aviso tipo="error">
          {error} <button type="button" className="ml-2 font-semibold underline" onClick={recargar}>Reintentar</button>
        </Aviso>
      );
    }
    return cargando ? <Cargando /> : null;
  }
  if (datos.campanas.length === 0) {
    return <Vacio titulo="Todavía no hay loops">Cuando exista un loop podrá generar su reporte y sus exportaciones.</Vacio>;
  }

  const mias = idsDe(mis.campanas);
  const campanas = miasPrimero(datos.campanas, mias);
  // Si solo ve un loop, esa; si no, la de la dirección, luego una suya activa.
  const inicial =
    campanas.find((c) => c.id === campanaUrl) ??
    campanaPreferida(campanas, mias) ??
    campanas[0];

  return (
    <div className="space-y-5">
      {/* La clave reinicia la selección si se llega con otro loop en la dirección. */}
      <ReportePeriodo key={`r-${inicial.id}`} campanas={campanas} mias={mias} campanaInicial={inicial.id} etiqueta={etiquetaCampana} />
      <Exportar key={`e-${inicial.id}`} campanas={campanas} mias={mias} asesores={datos.asesores} campanaInicial={inicial.id} />
    </div>
  );
}

export default function PaginaReportes() {
  return (
    <SoloRol roles={["supervisor", "admin"]}>
      <Encabezado titulo="Reportes" descripcion="Reportes diarios, semanales o mensuales para Vivolife, con comparativo contra otros periodos, y exportaciones a Excel." />
      <Suspense fallback={<Cargando />}>
        <Reportes />
      </Suspense>
    </SoloRol>
  );
}
