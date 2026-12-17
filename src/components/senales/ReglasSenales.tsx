"use client";

// Reglas: «cuando llegue la señal X del producto Y, crear el caso en la campaña Z».
// La campaña es la cola del equipo. Las crea el administrador; el supervisor ve las de sus campañas.
import Link from "next/link";
import { useState } from "react";
import type { FormEvent } from "react";
import {
  Aviso, Boton, Campo, Cargando, Casilla, Entrada, Insignia, Modal, Selector, Tabla, Tarjeta, Td, Th, Vacio, useAvisar,
} from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import { FAMILIAS_LOOP, fechaHora } from "@/lib/formato";
import type { AccionRegla, AsignacionRegla, Campana, Canal, FamiliaLoop, Producto, Regla } from "@/lib/tipos";
import { nombreSenal } from "./BitacoraSenales";
import { FiltroLoop } from "./FiltroLoop";
import { OrigenFabric, SIN_CONECTAR, buscarEnFabric, textoResumen } from "./OrigenFabric";

type CampanaLista = Pick<Campana, "id" | "nombre" | "estado" | "producto_id">;

interface Borrador {
  id: string | null;
  nombre: string;
  producto_id: string;
  senal_tipo: string;
  segmento: string;
  campana_id: string;
  prioridad: string;
  asignacion: AsignacionRegla;
  accion: AccionRegla;
  canal_id: string;
  familia: FamiliaLoop;
  descripcion: string;
  traspaso: boolean;
  agotados: boolean;
  reabrir: boolean;
  dias_reapertura: string;
  activa: boolean;
}

const TIPO_VALIDO = /^[a-z0-9][a-z0-9_]{1,59}$/;

/** «Cancelación reciente» → «cancelacion_reciente» (así la debe enviar la fuente). */
function claveSenal(texto: string): string {
  return texto
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
}

export function ReglasSenales() {
  const { esAdmin } = usePerfil();
  const avisar = useAvisar();
  const [borrador, setBorrador] = useState<Borrador | null>(null);
  const [errorForm, setErrorForm] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [cambiando, setCambiando] = useState<string | null>(null);
  const [origenDe, setOrigenDe] = useState<Regla | null>(null);
  const [filtroDe, setFiltroDe] = useState<Regla | null>(null);
  const [buscando, setBuscando] = useState<string | null>(null);

  const { datos, cargando, error, recargar } = useDatos(async () => {
    const sb = supabase();
    const [reglas, productos, campanas, tipos, canales] = await Promise.all([
      sb.from("crm_reglas").select("*").order("prioridad").order("nombre"),
      sb.from("crm_productos").select("id, clave, nombre, activo").order("nombre"),
      sb.from("crm_campanas").select("id, nombre, estado, producto_id").order("nombre"),
      sb.rpc("crm_senales_resumen", { p_dias: 90 }),
      sb.from("crm_canales").select("id, nombre, tipo, activo").order("nombre"),
    ]);
    if (canales.error) throw canales.error;
    if (reglas.error) throw reglas.error;
    if (productos.error) throw productos.error;
    if (campanas.error) throw campanas.error;
    if (tipos.error) throw tipos.error;
    return {
      reglas: reglas.data as Regla[],
      productos: productos.data as Producto[],
      campanas: campanas.data as CampanaLista[],
      canales: canales.data as Pick<Canal, "id" | "nombre" | "tipo" | "activo">[],
      // Señales que ya llegaron alguna vez: se sugieren al escribir el tipo.
      vistas: (tipos.data ?? []) as { producto_id: string; tipo: string }[],
    };
  }, []);

  if (error) return <Aviso tipo="error">{error}</Aviso>;
  if (!datos || cargando) return <Cargando />;

  const { reglas, productos, campanas, vistas, canales } = datos;
  const canal = (id: string | null) => canales.find((c) => c.id === id);
  const producto = (id: string) => productos.find((p) => p.id === id);
  const campana = (id: string) => campanas.find((c) => c.id === id);

  function abrirNueva() {
    const activos = productos.filter((p) => p.activo);
    setErrorForm(null);
    setBorrador({
      id: null, nombre: "", producto_id: activos.length === 1 ? activos[0].id : "", senal_tipo: "", segmento: "",
      campana_id: "", prioridad: "100", asignacion: "cola", accion: "abrir", canal_id: "", familia: "reactivo",
      descripcion: "", traspaso: true, agotados: false, reabrir: true,
      dias_reapertura: "30", activa: true,
    });
  }

  function abrirEditar(r: Regla) {
    setErrorForm(null);
    setBorrador({
      id: r.id, nombre: r.nombre, producto_id: r.producto_id, senal_tipo: r.senal_tipo, segmento: r.segmento ?? "",
      campana_id: r.campana_id, prioridad: String(r.prioridad), asignacion: r.asignacion, accion: r.accion,
      canal_id: r.canal_id ?? "", familia: r.familia, descripcion: r.descripcion ?? "",
      traspaso: r.traspaso_a_humano, agotados: r.agotados_a_humano,
      reabrir: r.dias_reapertura !== null, dias_reapertura: String(r.dias_reapertura ?? 30), activa: r.activa,
    });
  }

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (!borrador || guardando) return;
    const b = borrador;
    // Sin tipo de señal, el loop se alimenta de la base del producto con un filtro: se le pone uno propio.
    const tipo = claveSenal(b.senal_tipo) || `filtro_${claveSenal(b.nombre)}`.slice(0, 60);
    const prioridad = Number(b.prioridad);
    const dias = Number(b.dias_reapertura);
    if (!b.nombre.trim()) return setErrorForm("Escriba un nombre para la regla.");
    if (!b.producto_id) return setErrorForm("Elija el producto.");
    if (!TIPO_VALIDO.test(tipo)) return setErrorForm("El nombre del loop debe tener letras o números.");
    if (!b.campana_id) return setErrorForm("Elija la campaña.");
    const abre = b.accion === "abrir";
    if (abre && b.descripcion.trim().length < 10) {
      return setErrorForm("Escriba la descripción del loop: a quién se llama y para qué. Es lo que ve el equipo en el tablero.");
    }
    if (abre && b.asignacion === "canal" && !b.canal_id) return setErrorForm("Elija el canal que atenderá los casos.");
    if (!Number.isInteger(prioridad) || prioridad < 1 || prioridad > 999) return setErrorForm("La prioridad va de 1 a 999.");
    if (abre && b.reabrir && (!Number.isInteger(dias) || dias < 0 || dias > 3650)) return setErrorForm("Los días para reabrir van de 0 a 3650.");

    setGuardando(true);
    const { error } = await supabase().rpc("crm_guardar_regla", {
      p: {
        ...(b.id ? { id: b.id } : {}),
        nombre: b.nombre.trim(), senal_tipo: tipo, segmento: b.segmento.trim() || null, campana_id: b.campana_id,
        prioridad, accion: b.accion, asignacion: abre ? b.asignacion : "cola",
        familia: b.familia, descripcion: b.descripcion.trim() || null,
        traspaso_a_humano: abre && b.asignacion === "canal" && b.traspaso,
        agotados_a_humano: abre && b.asignacion === "canal" && b.agotados,
        canal_id: abre && b.asignacion === "canal" ? b.canal_id : null,
        dias_reapertura: abre && b.reabrir ? dias : null, activa: b.activa,
      },
    });
    setGuardando(false);
    if (error) {
      return setErrorForm(
        /crm_reglas_unica_idx|duplicate key/i.test(error.message)
          ? "Ya existe una regla para esa señal, segmento y campaña."
          : mensajeError(error),
      );
    }
    avisar("Regla guardada", "exito");
    setBorrador(null);
    recargar();
  }

  /** Aplica a la base cargada el filtro de todos los loops: entran los que cumplen y salen los que ya no. */
  async function actualizarLoops() {
    setBuscando("filtros");
    const { data, error } = await supabase().rpc("crm_loops_recalcular", { p_regla: null, p_producto: null });
    setBuscando(null);
    if (error) return avisar(mensajeError(error), "error");
    const lista = (data ?? []) as { personas?: number; error?: string }[];
    const conError = lista.filter((l) => l.error).length;
    avisar(
      lista.length === 0 ? "No hay loops por filtro activos" : `Se actualizaron ${lista.length} loops${conError ? `; ${conError} con error (vea cada loop)` : ""}`,
      conError ? "error" : "exito",
    );
    recargar();
  }

  /** Corre en Fabric la consulta de un loop (o de todos) y trae a las personas. */
  async function buscar(r: Regla | null) {
    setBuscando(r?.id ?? "todos");
    const res = await buscarEnFabric(r ? { regla_id: r.id } : {});
    setBuscando(null);
    if (res.estado === "sin_conectar") return avisar(SIN_CONECTAR, "error");
    if (res.estado === "error") return avisar(res.mensaje, "error");
    if (res.loops.length === 0) return avisar(res.aviso ?? "No hay loops con consulta de Fabric", "info");
    const conError = res.loops.filter((l) => l.error);
    if (r) {
      const uno = res.loops[0];
      avisar(uno.error ? `${uno.nombre}: ${uno.error}` : `${uno.nombre}: ${textoResumen(uno.resumen)}`, uno.error ? "error" : "exito");
    } else {
      const nuevos = res.loops.reduce((t, l) => t + (l.resumen?.caso_creado ?? 0) + (l.resumen?.caso_reabierto ?? 0), 0);
      avisar(
        `Se buscó en ${res.loops.length} loops: ${nuevos} casos nuevos${conError.length ? `, ${conError.length} con error (vea cada loop)` : ""}`,
        conError.length ? "error" : "exito",
      );
    }
    recargar();
  }

  async function cambiarActiva(r: Regla) {
    setCambiando(r.id);
    const { error } = await supabase().rpc("crm_guardar_regla", {
      p: {
        id: r.id, nombre: r.nombre, senal_tipo: r.senal_tipo, segmento: r.segmento, campana_id: r.campana_id,
        prioridad: r.prioridad, asignacion: r.asignacion, accion: r.accion, canal_id: r.canal_id,
        traspaso_a_humano: r.traspaso_a_humano, agotados_a_humano: r.agotados_a_humano,
        dias_reapertura: r.dias_reapertura, activa: !r.activa,
      },
    });
    setCambiando(null);
    if (error) return avisar(mensajeError(error), "error");
    avisar(r.activa ? `«${r.nombre}» quedó pausada` : `«${r.nombre}» quedó activa`, "exito");
    recargar();
  }

  const campanasDelProducto = borrador ? campanas.filter((c) => c.producto_id === borrador.producto_id && c.estado !== "cerrada") : [];
  const sugeridas = borrador ? [...new Set(vistas.filter((v) => v.producto_id === borrador.producto_id).map((v) => v.tipo))].sort() : [];

  return (
    <>
      <Aviso className="mb-4">
        <p>
          Cada regla es un <strong>loop</strong>: «cuando llegue esta señal de este producto, crear el caso en esta campaña». El
          equipo de la campaña es quien lo atiende. Si la persona ya tiene un caso abierto en la campaña, no se duplica.
        </p>
        <p className="mt-1">
          Si una señal trae un segmento con regla propia (por ejemplo «Mes 6 lípidos»), gana esa regla; si no, la regla
          general de la señal. Una persona marcada «No contactar» nunca entra.
        </p>
      </Aviso>

      <Tarjeta
        titulo="Reglas"
        accion={esAdmin ? (
          <span className="flex flex-wrap justify-end gap-2">
            {reglas.some((r) => r.filtro && r.activa) && (
              <Boton variante="secundario" tamano="sm" cargando={buscando === "filtros"} disabled={buscando !== null} onClick={() => void actualizarLoops()}>
                Actualizar loops
              </Boton>
            )}
            {reglas.some((r) => r.fabric_consulta && r.activa) && (
              <Boton variante="secundario" tamano="sm" cargando={buscando === "todos"} disabled={buscando !== null} onClick={() => void buscar(null)}>
                Buscar señales en Fabric
              </Boton>
            )}
            <Boton tamano="sm" onClick={abrirNueva}>Agregar regla</Boton>
          </span>
        ) : undefined}
      >
        {reglas.length === 0 ? (
          <Vacio titulo="Todavía no hay reglas">
            {esAdmin
              ? "Sin reglas, las señales llegan pero no caen en ninguna campaña."
              : "El administrador crea las reglas. Aquí verá las de sus campañas."}
          </Vacio>
        ) : (
          <Tabla>
            <thead>
              <tr><Th>Regla</Th><Th>Cuando llegue</Th><Th>Qué hace</Th><Th>Prioridad</Th><Th>Estado</Th>{esAdmin && <Th />}</tr>
            </thead>
            <tbody>
              {reglas.map((r) => {
                const c = campana(r.campana_id);
                return (
                  <tr key={r.id}>
                    <Td>
                      <span className="font-medium text-slate-900">{r.nombre}</span>
                      {r.accion === "abrir" && (
                        <Insignia tono={FAMILIAS_LOOP[r.familia].tono} className="mt-1 block w-fit">{FAMILIAS_LOOP[r.familia].etiqueta}</Insignia>
                      )}
                    </Td>
                    <Td>
                      <span className="font-medium text-slate-900">{nombreSenal(r.senal_tipo)}</span>
                      <span className="block text-xs text-slate-600">
                        {producto(r.producto_id)?.nombre ?? "—"} · {r.segmento ? `solo «${r.segmento}»` : "cualquier segmento"}
                      </span>
                    </Td>
                    <Td>
                      {r.accion === "cerrar" && <Insignia tono="verde" className="mr-1.5">Cierra el caso</Insignia>}
                      {c ? <Link href={`/campanas/${c.id}`} className="font-medium text-blue-700 hover:underline">{c.nombre}</Link> : "—"}
                      <span className="block text-xs text-slate-600">
                        {r.accion === "cerrar"
                          ? "Cierra como recuperado el caso abierto de la persona"
                          : <>
                              {r.asignacion === "canal"
                                ? `${r.traspaso_a_humano ? "Primero el canal" : "Solo el canal"} ${canal(r.canal_id)?.nombre ?? "—"}${r.traspaso_a_humano ? "; los exitosos pasan a personas" : ""}`
                                : r.asignacion === "reparto" ? "Reparto automático según la cuota de cada ejecutivo" : "Queda en la cola del equipo"}
                              {r.dias_reapertura !== null ? ` · reabre tras ${r.dias_reapertura} días` : " · no reabre"}
                            </>}
                      </span>
                      {r.accion === "abrir" && (
                        <span className="mt-1 block text-xs text-slate-600">
                          {r.filtro
                            ? <>Personas: filtro sobre la base ({r.filtro.length} {r.filtro.length === 1 ? "condición" : "condiciones"}){r.recalculado_en
                                ? <> · actualizado {fechaHora(r.recalculado_en)}: {r.recalculo_resumen?.error
                                    ? <span className="font-semibold text-red-700">{r.recalculo_resumen.error}</span>
                                    : <>{r.recalculo_resumen?.personas ?? 0} cumplen, {r.recalculo_resumen?.salieron ?? 0} salieron</>}</>
                                : " · todavía no se ha aplicado"}</>
                            : r.fabric_consulta
                            ? <>Personas: consulta de Fabric{r.busqueda_en
                                ? <> · última búsqueda {fechaHora(r.busqueda_en)}: {r.busqueda_resumen?.error
                                    ? <span className="font-semibold text-red-700">{r.busqueda_resumen.error}</span>
                                    : textoResumen(r.busqueda_resumen?.resumen)}</>
                                : " · todavía no se ha buscado"}</>
                            : <span className="font-semibold text-amber-800">Sin filtro todavía: pulse «Filtro» para definir quién entra</span>}
                        </span>
                      )}
                      {r.accion === "abrir" && r.asignacion === "canal" && canal(r.canal_id)?.activo === false && (
                        <Insignia tono="ambar" className="mt-1">El canal está desactivado: los casos quedan en la cola del equipo</Insignia>
                      )}
                      {c && c.estado !== "activa" && c.estado !== "pausada" && (
                        <Insignia tono="ambar" className="mt-1">La campaña no está activa: las señales quedan sin regla</Insignia>
                      )}
                    </Td>
                    <Td className="tabular">{r.prioridad}</Td>
                    <Td><Insignia tono={r.activa ? "verde" : "gris"}>{r.activa ? "Activa" : "Pausada"}</Insignia></Td>
                    {esAdmin && (
                      <Td className="whitespace-nowrap text-right">
                        <Boton variante="secundario" tamano="sm" onClick={() => abrirEditar(r)}>Editar</Boton>{" "}
                        {r.accion === "abrir" && (
                          <>
                            <Boton variante="secundario" tamano="sm" onClick={() => setFiltroDe(r)}>Filtro</Boton>{" "}
                            {r.fabric_consulta && <><Boton variante="secundario" tamano="sm" onClick={() => setOrigenDe(r)}>Origen</Boton>{" "}</>}
                            {r.fabric_consulta && (
                              <>
                                <Boton variante="secundario" tamano="sm" cargando={buscando === r.id} disabled={buscando !== null} onClick={() => void buscar(r)}>
                                  Buscar ahora
                                </Boton>{" "}
                              </>
                            )}
                          </>
                        )}
                        <Boton variante="fantasma" tamano="sm" cargando={cambiando === r.id} onClick={() => cambiarActiva(r)}>
                          {r.activa ? "Pausar" : "Activar"}
                        </Boton>
                      </Td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </Tabla>
        )}
      </Tarjeta>

      {filtroDe && (
        <FiltroLoop
          key={filtroDe.id} regla={filtroDe} onCerrar={() => setFiltroDe(null)}
          onGuardado={() => { setFiltroDe(null); recargar(); }}
        />
      )}

      {origenDe && (
        <OrigenFabric
          key={origenDe.id} regla={origenDe} onCerrar={() => setOrigenDe(null)}
          onGuardado={() => { setOrigenDe(null); recargar(); }}
        />
      )}

      <Modal
        abierto={borrador !== null} titulo={borrador?.id ? "Editar regla" : "Nueva regla"} onCerrar={() => setBorrador(null)}
        pie={
          <>
            <Boton variante="secundario" disabled={guardando} onClick={() => setBorrador(null)}>Cancelar</Boton>
            <Boton type="submit" form="form-regla" cargando={guardando}>Guardar regla</Boton>
          </>
        }
      >
        {borrador && (
          <form id="form-regla" onSubmit={guardar} noValidate className="space-y-4">
            {errorForm && <Aviso tipo="error">{errorForm}</Aviso>}
            <Campo etiqueta="Nombre" obligatorio>
              <Entrada value={borrador.nombre} maxLength={120} autoFocus onChange={(e) => setBorrador({ ...borrador, nombre: e.target.value })} />
            </Campo>
            <Campo etiqueta="Producto" obligatorio>
              <Selector value={borrador.producto_id} onChange={(e) => setBorrador({ ...borrador, producto_id: e.target.value, campana_id: "" })}>
                <option value="">Seleccione…</option>
                {productos.filter((p) => p.activo || p.id === borrador.producto_id).map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </Selector>
            </Campo>
            <Campo
              etiqueta="Tipo de señal"
              ayuda="Déjelo vacío si las personas salen de la base cargada (filtro). Llénelo solo si las envía una fuente externa. Use «sin_clasificar» para recibir los errores que aún no tienen loop propio."
            >
              <Entrada
                value={borrador.senal_tipo} list="senales-vistas" maxLength={60} placeholder="cancelacion_reciente"
                onChange={(e) => setBorrador({ ...borrador, senal_tipo: e.target.value })}
              />
            </Campo>
            <datalist id="senales-vistas">{sugeridas.map((t) => <option key={t} value={t} />)}</datalist>
            <Campo etiqueta="Segmento" ayuda="Opcional. Si lo deja vacío, la regla aplica a cualquier segmento de esa señal.">
              <Entrada value={borrador.segmento} maxLength={120} placeholder="Mes 6 lípidos" onChange={(e) => setBorrador({ ...borrador, segmento: e.target.value })} />
            </Campo>
            <Campo etiqueta="Qué hace la señal" obligatorio>
              <Selector value={borrador.accion} onChange={(e) => setBorrador({ ...borrador, accion: e.target.value as AccionRegla })}>
                <option value="abrir">Abre un caso: hay que contactar a la persona</option>
                <option value="cerrar">Cierra el caso: ya se resolvió (por ejemplo, ya pagó)</option>
              </Selector>
            </Campo>
            <Campo
              etiqueta={borrador.accion === "cerrar" ? "Campaña cuyos casos se cierran" : "Campaña donde caen los casos"} obligatorio
              ayuda={borrador.producto_id && campanasDelProducto.length === 0 ? "Este producto no tiene campañas abiertas. Cree una primero en Campañas." : "El equipo de esta campaña atiende los casos."}
            >
              <Selector value={borrador.campana_id} disabled={!borrador.producto_id} onChange={(e) => setBorrador({ ...borrador, campana_id: e.target.value })}>
                <option value="">Seleccione…</option>
                {campanasDelProducto.map((c) => <option key={c.id} value={c.id}>{c.nombre}{c.estado !== "activa" ? ` (${c.estado})` : ""}</option>)}
              </Selector>
            </Campo>
            {borrador.accion === "abrir" && (<>
            <Campo etiqueta="Familia del loop" ayuda={FAMILIAS_LOOP[borrador.familia].ayuda}>
              <Selector value={borrador.familia} onChange={(e) => setBorrador({ ...borrador, familia: e.target.value as FamiliaLoop })}>
                {(Object.keys(FAMILIAS_LOOP) as FamiliaLoop[]).map((f) => <option key={f} value={f}>{FAMILIAS_LOOP[f].etiqueta}</option>)}
              </Selector>
            </Campo>
            <Campo etiqueta="Descripción" obligatorio ayuda="A quién se llama y para qué. Se muestra en el tablero de Loops.">
              <Entrada value={borrador.descripcion} maxLength={300} onChange={(e) => setBorrador({ ...borrador, descripcion: e.target.value })} />
            </Campo>
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo etiqueta="Prioridad" ayuda="1 se atiende primero; 999 al final.">
                <Entrada type="number" min={1} max={999} value={borrador.prioridad} onChange={(e) => setBorrador({ ...borrador, prioridad: e.target.value })} />
              </Campo>
              <Campo etiqueta="Ruta de atención">
                <Selector value={borrador.asignacion} onChange={(e) => setBorrador({ ...borrador, asignacion: e.target.value as AsignacionRegla })}>
                  <option value="cola">Solo personas: cola del equipo</option>
                  <option value="reparto">Solo personas: reparto automático por cuotas</option>
                  <option value="canal">Un canal (voz o WhatsApp)</option>
                </Selector>
              </Campo>
            </div>
            {borrador.asignacion === "reparto" && (
              <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-700 ring-1 ring-inset ring-slate-200">
                Cada caso nuevo se asigna solo, al ejecutivo activo del equipo de la campaña que está más lejos de su cuota
                (contando sus casos abiertos). Las cuotas se ajustan en la campaña, pestaña «Asignación». Si el equipo no
                tiene ejecutivos activos, el caso queda sin asignar.
              </p>
            )}
            {borrador.asignacion === "canal" && (
              <Campo
                etiqueta="Canal" obligatorio
                ayuda={canales.length === 0 ? "Todavía no hay canales. Créelos en la pestaña «Canales y escalamiento»." : "El canal contacta primero. Si no puede resolver, escala el caso a la cola del equipo."}
              >
                <Selector value={borrador.canal_id} onChange={(e) => setBorrador({ ...borrador, canal_id: e.target.value })}>
                  <option value="">Seleccione…</option>
                  {canales.filter((c) => c.activo || c.id === borrador.canal_id).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                </Selector>
              </Campo>
            )}
            {borrador.asignacion === "canal" && (
              <div className="space-y-2 rounded-lg bg-slate-50 p-3 ring-1 ring-inset ring-slate-200">
                <Casilla
                  etiqueta="Los que el canal contacta con éxito pasan a la bandeja de personas, de primero"
                  checked={borrador.traspaso} onChange={(e) => setBorrador({ ...borrador, traspaso: e.target.checked })}
                />
                <Casilla
                  etiqueta="Los que el canal agota sin lograr contacto también pasan a personas"
                  checked={borrador.agotados} onChange={(e) => setBorrador({ ...borrador, agotados: e.target.checked })}
                />
                <p className="text-xs text-slate-600">
                  Sin marcar ninguna, el loop es «solo canal»: las personas solo reciben lo que el canal escale.
                </p>
              </div>
            )}
            <Casilla
              etiqueta="Si la persona ya tuvo un caso cerrado en esta campaña, volver a abrirlo"
              checked={borrador.reabrir} onChange={(e) => setBorrador({ ...borrador, reabrir: e.target.checked })}
            />
            {borrador.reabrir && (
              <Campo etiqueta="Solo si pasaron al menos (días)" ayuda="Cuenta desde la última llamada registrada.">
                <Entrada type="number" min={0} max={3650} value={borrador.dias_reapertura} onChange={(e) => setBorrador({ ...borrador, dias_reapertura: e.target.value })} />
              </Campo>
            )}
            </>)}
          </form>
        )}
      </Modal>
    </>
  );
}
