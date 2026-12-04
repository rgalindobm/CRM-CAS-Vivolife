"use client";

// Ficha del contacto dentro de una campaña (el "caso") y registro de la llamada.
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { CuponCaso } from "@/components/asesor/CuponCaso";
import { DatosContacto } from "@/components/asesor/DatosContacto";
import { EnlaceBoton } from "@/components/asesor/EnlaceBoton";
import { EscalarCaso } from "@/components/asesor/EscalarCaso";
import { GuionColapsable } from "@/components/asesor/GuionColapsable";
import { HistorialGestiones } from "@/components/asesor/HistorialGestiones";
import type { Nombres } from "@/components/asesor/HistorialGestiones";
import { RegistroLlamada } from "@/components/asesor/RegistroLlamada";
import { UltimaGestion } from "@/components/asesor/UltimaGestion";
import { useBloqueo } from "@/components/asesor/useBloqueo";
import { ESTADOS_FINALES, datosDe, esUuid, hora } from "@/components/asesor/util";
import type { ResultadoLlamada } from "@/components/asesor/util";
import { Aviso, Boton, Cargando, Encabezado, Insignia, Modal, Tarjeta, Vacio, useAvisar } from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { ESTADOS_ACTIVOS, ESTADOS_CAMPANA, ESTADOS_CASO, TIPOS_CAMPANA, fecha, fechaHora, hoyGT } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Campana, Caso, Categoria, Cupon, EstadoCupon, Gestion, Motivo, Refuerzo } from "@/lib/tipos";

interface DatosFicha {
  caso: Caso;
  campana: Campana | null;
  /** Resultados activos disponibles en la campaña, en orden. */
  resultados: ResultadoLlamada[];
  /** Motivos activos, en orden. */
  motivos: Motivo[];
  /** Otros casos del mismo contacto (otras campañas). */
  otros: Caso[];
  cupon: Cupon | null;
  refuerzos: Refuerzo[];
  gestiones: Gestion[];
  nombres: Nombres;
  hoy: string;
}

interface Nombrado {
  id: string;
  nombre: string;
}

function indice(filas: Nombrado[]): Record<string, string> {
  const o: Record<string, string> = {};
  for (const f of filas) o[f.id] = f.nombre;
  return o;
}

async function cargarFicha(id: string): Promise<DatosFicha | null> {
  if (!esUuid(id)) return null;
  const sb = supabase();
  const caso = datosDe<Caso | null>(await sb.from("crm_v_casos").select("*").eq("id", id).maybeSingle());
  if (!caso) return null;

  const [campana, permitidos, resultados, motivos, otros, cupon, refuerzos, gestiones, usuarios, campanas] = await Promise.all([
    sb.from("crm_campanas").select("*").eq("id", caso.campana_id).maybeSingle(),
    sb.from("crm_campana_resultados").select("resultado_id").eq("campana_id", caso.campana_id),
    sb.from("crm_resultados").select("*").order("orden").order("nombre"),
    sb.from("crm_motivos").select("id, nombre, activo, orden").order("orden").order("nombre"),
    sb.from("crm_v_casos").select("*").eq("contacto_id", caso.contacto_id).neq("id", id).order("creado_en", { ascending: false }),
    sb.from("crm_cupones").select("*").eq("campana_contacto_id", id).maybeSingle(),
    sb.from("crm_refuerzos_whatsapp").select("*")
      .eq("contacto_id", caso.contacto_id).eq("campana_id", caso.campana_id).order("fecha_envio", { ascending: false }),
    sb.from("crm_gestiones").select("*").eq("contacto_id", caso.contacto_id).order("fecha_hora", { ascending: false }).limit(300),
    sb.from("crm_usuarios").select("id, nombre"),
    sb.from("crm_campanas").select("id, nombre"),
  ]);

  const todosResultados = datosDe<ResultadoLlamada[]>(resultados);
  const todosMotivos = datosDe<Motivo[]>(motivos);
  const enCampana = new Set(datosDe<{ resultado_id: string }[]>(permitidos).map((p) => p.resultado_id));

  return {
    caso,
    campana: datosDe<Campana | null>(campana),
    resultados: todosResultados.filter((r) => r.activo && enCampana.has(r.id)),
    motivos: todosMotivos.filter((m) => m.activo),
    otros: datosDe<Caso[]>(otros),
    cupon: datosDe<Cupon | null>(cupon),
    refuerzos: datosDe<Refuerzo[]>(refuerzos),
    gestiones: datosDe<Gestion[]>(gestiones),
    nombres: {
      usuarios: indice(datosDe<Nombrado[]>(usuarios)),
      resultados: indice(todosResultados),
      motivos: indice(todosMotivos),
      campanas: indice(datosDe<Nombrado[]>(campanas)),
    },
    hoy: hoyGT(),
  };
}

export default function PaginaFicha() {
  const { id } = useParams<{ id: string }>();
  // La clave reinicia todo (formulario, bloqueo y datos) al pasar de un caso a otro.
  return <Ficha key={id} id={id} />;
}

function Ficha({ id }: { id: string }) {
  const { perfil, esGestor, esAdmin } = usePerfil();
  const avisar = useAvisar();
  const { datos, cargando, error, recargar } = useDatos(() => cargarFicha(id), [id]);
  const caso = datos?.caso ?? null;
  const activo = !!caso && ESTADOS_ACTIVOS.includes(caso.estado);
  // Supervisor o administrador que no es el ejecutivo asignado: abre la ficha en modo lectura y
  // toma el bloqueo solo al empezar a registrar (al elegir un resultado), para no frenar al ejecutivo.
  const lectura = esGestor && !!caso && caso.asesor_id !== perfil.id;
  const { bloqueo, liberar, reintentar, solicitar } = useBloqueo(id, activo, !lectura);

  const [version, setVersion] = useState(0);
  const [guardada, setGuardada] = useState<Categoria | null>(null);
  const [codigoCupon, setCodigoCupon] = useState<string | null>(null);
  const [asignando, setAsignando] = useState(false);
  const [errorCupon, setErrorCupon] = useState<string | null>(null);
  const [accion, setAccion] = useState<"reabrir" | "quitar" | null>(null);
  const [confirmar, setConfirmar] = useState<"reabrir" | "quitar" | null>(null);
  const [escalando, setEscalando] = useState(false);

  if (datos === undefined) {
    if (!error) return <Cargando texto="Abriendo ficha…" />;
    return (
      <Aviso tipo="error">
        <p>{error}</p>
        <Boton variante="secundario" className="mt-3 min-h-11" onClick={recargar}>Reintentar</Boton>
      </Aviso>
    );
  }
  if (datos === null || !caso) {
    return (
      <Vacio titulo="Contacto no encontrado o no asignado a usted">
        <p>Es posible que lo hayan reasignado a otro ejecutivo.</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <EnlaceBoton href="/">Volver a mi cola</EnlaceBoton>
          <EnlaceBoton href="/contactos" variante="secundario">Ver contactos</EnlaceBoton>
        </div>
      </Vacio>
    );
  }

  const { campana, cupon, refuerzos, otros } = datos;
  const estado = ESTADOS_CASO[caso.estado];
  const esFinal = ESTADOS_FINALES.includes(caso.estado);
  const noContactar = caso.no_contactar || caso.estado === "no_contactar";
  const bloqueadoPorOtro = activo && bloqueo.fase === "ajeno";
  const intento = caso.intentos + 1;
  const codigo = cupon?.codigo ?? codigoCupon;
  const usaCupones = !!campana?.usa_cupones;
  const puedeAsignarCupon = caso.estado === "recuperado" && bloqueo.fase !== "ajeno";
  // Última gestión de este contacto en ESTA campaña (las gestiones vienen de la más reciente a la más antigua).
  const ultimaGestion = datos.gestiones.find((g) => g.campana_contacto_id === caso.id) ?? null;

  function alGuardar(categoria: Categoria) {
    liberar();
    setGuardada(categoria);
    setVersion((v) => v + 1);
    avisar("Gestión guardada", "exito");
    recargar();
  }

  async function asignarCupon() {
    setErrorCupon(null);
    setAsignando(true);
    const { data, error: e } = await supabase().rpc("crm_asignar_cupon", { p_caso: id });
    setAsignando(false);
    if (e) {
      const m = mensajeError(e);
      setErrorCupon(m);
      avisar(m, "error");
      return;
    }
    const r = data as { codigo: string; estado: EstadoCupon; nuevo: boolean };
    setCodigoCupon(r.codigo);
    avisar(r.nuevo ? `Cupón asignado: ${r.codigo}` : `Este contacto ya tenía el cupón ${r.codigo}`, "exito");
    recargar();
  }

  async function reabrir() {
    setConfirmar(null);
    setAccion("reabrir");
    const { error: e } = await supabase().rpc("crm_reabrir_caso", { p_caso: id });
    setAccion(null);
    if (e) {
      avisar(mensajeError(e), "error");
      return;
    }
    avisar("Caso reabierto", "exito");
    setGuardada(null);
    recargar();
  }

  async function quitarNoContactar() {
    if (!caso) return;
    setConfirmar(null);
    setAccion("quitar");
    const { error: e } = await supabase().rpc("crm_quitar_no_contactar", { p_contacto: caso.contacto_id });
    setAccion(null);
    if (e) {
      avisar(mensajeError(e), "error");
      return;
    }
    avisar("Se quitó «No contactar»", "exito");
    setGuardada(null);
    recargar();
  }

  return (
    <>
      <Encabezado
        titulo={caso.nombre}
        descripcion={
          <>
            {caso.campana} · {TIPOS_CAMPANA[caso.campana_tipo]}
            <Insignia tono={estado.tono} className="ml-2 align-middle">{estado.etiqueta}</Insignia>
          </>
        }
      >
        {esGestor && esFinal && !noContactar && (
          <Boton variante="secundario" className="min-h-11" onClick={() => setConfirmar("reabrir")} cargando={accion === "reabrir"} disabled={accion !== null}>
            Reabrir caso
          </Boton>
        )}
        {esAdmin && noContactar && (
          <Boton variante="peligro" className="min-h-11" onClick={() => setConfirmar("quitar")} cargando={accion === "quitar"} disabled={accion !== null}>
            Quitar No contactar
          </Boton>
        )}
        {activo && !noContactar && (esGestor || caso.asesor_id === perfil.id) && (
          <Boton variante="secundario" className="min-h-11" onClick={() => setEscalando(true)}>Escalar</Boton>
        )}
        <EnlaceBoton href="/" variante="secundario" className="min-h-11">Volver a mi cola</EnlaceBoton>
      </Encabezado>
      <EscalarCaso
        caso={caso} abierto={escalando} onCerrar={() => setEscalando(false)}
        onEscalado={() => { setEscalando(false); recargar(); }}
      />

      {error && <Aviso tipo="error" className="mb-4">No se pudo actualizar la ficha: {error}</Aviso>}
      {noContactar && (
        <Aviso tipo="error" className="mb-4">
          <strong>No contactar.</strong> Este contacto pidió que no se le llame. No lo llame ni registre gestiones.
        </Aviso>
      )}
      {caso.calificado_en && (
        <Aviso tipo="exito" className="mb-4">
          <strong>Ya habló con {caso.calificado_por ?? "un canal"}</strong> el {fechaHora(caso.calificado_en)} y quedó
          como contacto exitoso.{caso.calificado_resumen ? <> Resumen: {caso.calificado_resumen}</> : null}
        </Aviso>
      )}
      {caso.escalado_en && (
        <Aviso tipo={activo ? "alerta" : "info"} className="mb-4">
          <strong>{caso.origen === "escalamiento" ? "Llegó escalado" : "Escalado"}</strong> el {fechaHora(caso.escalado_en)}
          {caso.escalado_motivo ? <>: {caso.escalado_motivo}</> : null}
          {activo && caso.origen !== "escalamiento" && !caso.asesor_es_canal && " Necesita que lo atienda una persona."}
        </Aviso>
      )}
      {caso.asesor_es_canal && activo && (
        <Aviso tipo="info" className="mb-4">
          Este caso lo está atendiendo el canal <strong>{caso.asesor}</strong>. Si lo va a atender una persona, reasígnelo
          desde la campaña.
        </Aviso>
      )}
      {caso.campana_estado !== "activa" && (
        <Aviso tipo="alerta" className="mb-4">
          La campaña está en estado «{ESTADOS_CAMPANA[caso.campana_estado].etiqueta}»: este contacto no aparece en las colas.
        </Aviso>
      )}

      {/*
        Celular y tablet (una columna): datos con el teléfono, registro de la llamada, última gestión y el resto.
        Así «Registrar llamada» se ve sin desplazarse. Pantallas anchas: registro a la derecha, siempre a la vista.
      */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_26rem] lg:grid-rows-[auto_auto_1fr] xl:grid-cols-[minmax(0,1fr)_29rem]">
        {/* Izquierda, arriba: última gestión */}
        <div className="order-3 min-w-0 lg:order-none lg:col-start-1 lg:row-start-1">
          <UltimaGestion gestion={ultimaGestion} nombres={datos.nombres} />
        </div>

        {/* Izquierda: datos del contacto (en celular, primero: el teléfono) */}
        <div className="order-1 min-w-0 lg:order-none lg:col-start-1 lg:row-start-2">
          <DatosContacto caso={caso} campana={campana} hoy={datos.hoy} mostrarAsesor={esGestor} onCambio={recargar} />
        </div>

        {/* Derecha: registro de la llamada, siempre a la vista */}
        <div className="order-2 min-w-0 lg:order-none lg:col-start-2 lg:row-span-3 lg:row-start-1">
          <div className="lg:sticky lg:top-4 lg:-m-1 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto lg:p-1">
            <Tarjeta
              titulo="Registrar llamada"
              accion={
                <span className="tabular whitespace-nowrap text-sm font-semibold text-slate-600">
                  {intento > caso.max_intentos ? `Intento ${intento} · máximo ${caso.max_intentos}` : `Intento ${intento} de ${caso.max_intentos}`}
                </span>
              }
            >
              <div className="space-y-4">
                {esFinal && !noContactar && (
                  <Aviso tipo="alerta">
                    Este caso ya está en un estado final: <strong>{estado.etiqueta}</strong>.
                    {!guardada && " Registre otra gestión solo si hubo una nueva llamada."}
                  </Aviso>
                )}
                {lectura && activo && !guardada && !noContactar && bloqueo.fase === "ninguno" && (
                  <Aviso tipo="info">
                    {caso.asesor_id
                      ? <>Está revisando un contacto de <strong>{caso.asesor ?? "otro ejecutivo"}</strong>. Mientras solo mire la ficha, el ejecutivo puede seguir gestionándolo.</>
                      : <>Está revisando un contacto sin asignar.</>}
                    {" "}El contacto se bloqueará para usted solo cuando elija un resultado.
                  </Aviso>
                )}
                {bloqueadoPorOtro && bloqueo.fase === "ajeno" && (
                  <Aviso tipo="alerta">
                    <p>
                      Lo está gestionando <strong>{bloqueo.tomadoPor ?? "otro usuario"}</strong>
                      {bloqueo.hasta ? ` hasta las ${hora(bloqueo.hasta)}` : ""}. No puede registrar la llamada por ahora.
                      {" "}Si esa persona ya cerró la ficha, pulse «Reintentar».
                    </p>
                    <Boton variante="secundario" tamano="sm" className="mt-2" onClick={reintentar}>Reintentar</Boton>
                  </Aviso>
                )}
                {activo && bloqueo.fase === "error" && (
                  <Aviso tipo="error">
                    <p>{bloqueo.mensaje}</p>
                    <Boton variante="secundario" tamano="sm" className="mt-2" onClick={reintentar}>Reintentar</Boton>
                  </Aviso>
                )}

                {guardada ? (
                  <div role="status" className="rounded-lg bg-emerald-50 p-4 ring-1 ring-inset ring-emerald-200">
                    <p className="text-base font-semibold text-emerald-900">Gestión guardada</p>
                    {!cargando && (
                      <p className="mt-0.5 text-sm text-emerald-900">
                        Estado del caso: <strong>{estado.etiqueta}</strong>
                        {caso.proximo_contacto_en && <> · próximo contacto {fechaHora(caso.proximo_contacto_en)}</>}
                      </p>
                    )}
                    {guardada === "exito" && usaCupones && (
                      codigo ? (
                        <p className="mt-3 text-sm text-emerald-900">
                          Cupón del cliente:
                          <span className="mt-1 block select-all break-all font-mono text-xl font-bold">{codigo}</span>
                        </p>
                      ) : (
                        <div className="mt-3">
                          <p className="text-sm text-emerald-900">El cliente pagó o renovó: entréguele su cupón.</p>
                          <Boton
                            variante="exito" tamano="lg" className="mt-2 w-full" onClick={asignarCupon} cargando={asignando}
                            disabled={cargando || !puedeAsignarCupon}
                          >
                            Asignar cupón
                          </Boton>
                          {errorCupon && <Aviso tipo="error" className="mt-2">{errorCupon}</Aviso>}
                        </div>
                      )
                    )}
                    <div className="mt-4 flex flex-col gap-2">
                      <EnlaceBoton href="/" tamano="lg">Volver a mi cola</EnlaceBoton>
                      {!noContactar && (
                        <Boton variante="secundario" className="min-h-11" onClick={() => setGuardada(null)} disabled={cargando}>Registrar otra gestión</Boton>
                      )}
                    </div>
                  </div>
                ) : noContactar ? (
                  <Aviso tipo="error">Contacto marcado como «No contactar»: no se pueden registrar llamadas.</Aviso>
                ) : (
                  <RegistroLlamada
                    key={version}
                    caso={caso}
                    campana={campana}
                    resultados={datos.resultados}
                    motivos={datos.motivos}
                    deshabilitado={bloqueadoPorOtro}
                    onEmpezar={solicitar}
                    onGuardada={alGuardar}
                  />
                )}
              </div>
            </Tarjeta>
          </div>
        </div>

        {/* Izquierda, abajo: cupón, refuerzos, guion (colapsable), otras campañas e historial */}
        <div className="order-4 min-w-0 space-y-5 lg:order-none lg:col-start-1 lg:row-start-3">
          {usaCupones && (
            <CuponCaso
              cupon={cupon} codigoNuevo={codigoCupon} estadoCaso={caso.estado} bloqueadoPorOtro={bloqueo.fase === "ajeno"}
              asignando={asignando} cargando={cargando} error={errorCupon} onAsignar={asignarCupon}
            />
          )}

          {campana?.usa_refuerzo_whatsapp && (
            <Tarjeta titulo="Refuerzos de WhatsApp">
              {refuerzos.length === 0 ? (
                <p className="text-sm text-slate-600">Vivolife todavía no le ha enviado WhatsApp en esta campaña.</p>
              ) : (
                <ul className="space-y-1.5 text-sm text-slate-800">
                  {refuerzos.map((r) => (
                    <li key={r.id}>
                      Vivolife envió WhatsApp el <strong className="tabular">{fecha(r.fecha_envio)}</strong>
                      {r.nota && <span className="text-slate-600"> — {r.nota}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </Tarjeta>
          )}

          {campana?.guion && <GuionColapsable campanaId={caso.campana_id} guion={campana.guion} />}

          {otros.length > 0 && (
            <Tarjeta titulo="Otras campañas de este contacto">
              <ul className="divide-y divide-slate-100">
                {otros.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 first:pt-0 last:pb-0">
                    <Link href={`/contactos/${o.id}`} className="inline-flex min-h-11 items-center font-semibold text-blue-700 hover:underline">{o.campana}</Link>
                    <Insignia tono={ESTADOS_CASO[o.estado].tono}>{ESTADOS_CASO[o.estado].etiqueta}</Insignia>
                    <span className="tabular text-xs text-slate-600">
                      Intentos {o.intentos}/{o.max_intentos}
                      {o.ultimo_resultado && ` · ${o.ultimo_resultado}`}
                      {o.asesor && ` · ${o.asesor}`}
                    </span>
                  </li>
                ))}
              </ul>
            </Tarjeta>
          )}

          <HistorialGestiones gestiones={datos.gestiones} nombres={datos.nombres} casoId={caso.id} />
        </div>
      </div>

      <Modal
        abierto={confirmar === "reabrir"}
        titulo="¿Reabrir este caso?"
        onCerrar={() => setConfirmar(null)}
        pie={
          <>
            <Boton variante="secundario" className="min-h-11" onClick={() => setConfirmar(null)}>Cancelar</Boton>
            <Boton className="min-h-11" onClick={reabrir}>Sí, reabrir</Boton>
          </>
        }
      >
        <p className="text-sm text-slate-800">
          <strong>{caso.nombre}</strong> pasará de «{estado.etiqueta}» a la cola de {caso.asesor ?? "su ejecutivo"} para llamarlo de nuevo.
        </p>
      </Modal>

      <Modal
        abierto={confirmar === "quitar"}
        titulo="¿Quitar «No contactar»?"
        onCerrar={() => setConfirmar(null)}
        pie={
          <>
            <Boton variante="secundario" className="min-h-11" onClick={() => setConfirmar(null)}>Cancelar</Boton>
            <Boton variante="peligro" className="min-h-11" onClick={quitarNoContactar}>Sí, quitar la marca</Boton>
          </>
        }
      >
        <p className="text-sm text-slate-800">
          <strong>{caso.nombre}</strong> volverá a las colas de todas sus campañas y los ejecutivos podrán llamarlo otra vez.
          Hágalo solo si el cliente lo pidió.
        </p>
      </Modal>
    </>
  );
}
