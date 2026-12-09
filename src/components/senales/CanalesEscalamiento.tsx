"use client";

// Canales agénticos (agente de voz, de WhatsApp, marcador), destinos de escalamiento y motivos que
// escalan siempre. Solo administrador.
import { useState } from "react";
import type { FormEvent } from "react";
import {
  Aviso, Boton, Campo, Cargando, Casilla, Entrada, Insignia, Modal, Selector, Tabla, Tarjeta, Td, Th, Vacio, useAvisar,
} from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { TIPOS_CANAL, TIPOS_DESTINO, fechaHora } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Campana, Canal, Destino, Motivo, TipoCanal, TipoDestino } from "@/lib/tipos";

const URL_AGENTES = `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}/functions/v1/crm-agentes`;
/** Valor del selector de destino que significa «a la cola del equipo». */
const COLA = "cola";

interface BorradorCanal {
  id: string | null;
  nombre: string;
  tipo: TipoCanal;
  hora_inicio: string;
  hora_fin: string;
  domingos: boolean;
  minutos_bloqueo: string;
}

interface BorradorDestino {
  id: string | null;
  nombre: string;
  tipo: TipoDestino;
  campana_id: string;
  valor: string;
}

const hhmm = (t: string) => t.slice(0, 5);

function Copiable({ texto, etiqueta }: { texto: string; etiqueta: string }) {
  const avisar = useAvisar();
  async function copiar() {
    try {
      await navigator.clipboard.writeText(texto);
      avisar(`${etiqueta} copiada`, "exito");
    } catch {
      avisar("No se pudo copiar; selecciónela y cópiela a mano", "error");
    }
  }
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 break-all rounded-md bg-slate-100 px-3 py-2 text-xs text-slate-900">{texto}</code>
      <Boton variante="secundario" tamano="sm" onClick={copiar}>Copiar</Boton>
    </div>
  );
}

/** `soloLectura`: el supervisor ve canales, destinos y motivos; crearlos o cambiarlos es del administrador. */
export function CanalesEscalamiento({ soloLectura = false }: { soloLectura?: boolean }) {
  const avisar = useAvisar();
  const [canal, setCanal] = useState<BorradorCanal | null>(null);
  const [destino, setDestino] = useState<BorradorDestino | null>(null);
  const [errorForm, setErrorForm] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [porRenovar, setPorRenovar] = useState<Canal | null>(null);
  const [llave, setLlave] = useState<{ canal: string; valor: string } | null>(null);

  const { datos, cargando, error, recargar } = useDatos(async () => {
    const sb = supabase();
    const [canales, destinos, motivos, campanas] = await Promise.all([
      sb.from("crm_canales").select("*").order("nombre"),
      sb.from("crm_destinos").select("*").order("nombre"),
      sb.from("crm_motivos").select("id, nombre, activo, orden, escala_siempre, escala_destino_id").eq("activo", true).order("orden").order("nombre"),
      sb.from("crm_campanas").select("id, nombre, estado").neq("estado", "cerrada").order("nombre"),
    ]);
    for (const r of [canales, destinos, motivos, campanas]) if (r.error) throw r.error;
    return {
      canales: canales.data as Canal[],
      destinos: destinos.data as Destino[],
      motivos: motivos.data as Motivo[],
      campanas: campanas.data as Pick<Campana, "id" | "nombre" | "estado">[],
    };
  }, []);

  if (error) return <Aviso tipo="error">{error}</Aviso>;
  if (!datos || cargando) return <Cargando />;
  const { canales, destinos, motivos, campanas } = datos;
  const nombreCampana = (id: string | null) => campanas.find((c) => c.id === id)?.nombre ?? "—";

  // ------------------------------------------------------------ canales
  async function generarLlave(c: Pick<Canal, "id" | "nombre">) {
    setOcupado(c.id);
    const { data, error } = await supabase().rpc("crm_generar_llave_canal", { p_canal: c.id });
    setOcupado(null);
    setPorRenovar(null);
    if (error) return avisar(mensajeError(error), "error");
    setLlave({ canal: c.nombre, valor: data as string });
    recargar();
  }

  async function guardarCanal(ev: FormEvent) {
    ev.preventDefault();
    if (!canal || guardando) return;
    const nombre = canal.nombre.trim();
    const minutos = Number(canal.minutos_bloqueo);
    if (!nombre) return setErrorForm("Escriba un nombre para el canal.");
    if (!canal.hora_inicio || !canal.hora_fin || canal.hora_fin <= canal.hora_inicio) {
      return setErrorForm("La hora de fin debe ser posterior a la de inicio.");
    }
    if (!Number.isInteger(minutos) || minutos < 1 || minutos > 240) return setErrorForm("El tiempo por caso va de 1 a 240 minutos.");
    setGuardando(true);
    const { data, error } = await supabase().rpc("crm_guardar_canal", {
      p: {
        ...(canal.id ? { id: canal.id } : { tipo: canal.tipo }),
        nombre, hora_inicio: canal.hora_inicio, hora_fin: canal.hora_fin, domingos: canal.domingos, minutos_bloqueo: minutos,
      },
    });
    setGuardando(false);
    if (error) {
      return setErrorForm(/duplicate key/i.test(error.message) ? "Ya existe un canal con ese nombre." : mensajeError(error));
    }
    const esNuevo = !canal.id;
    setCanal(null);
    if (esNuevo) await generarLlave({ id: data as string, nombre });
    else {
      avisar("Canal guardado", "exito");
      recargar();
    }
  }

  async function cambiarCanal(c: Canal) {
    setOcupado(c.id);
    const { error } = await supabase().rpc("crm_guardar_canal", { p: { id: c.id, nombre: c.nombre, activo: !c.activo } });
    setOcupado(null);
    if (error) return avisar(mensajeError(error), "error");
    avisar(c.activo ? `«${c.nombre}» ya no recibe casos` : `«${c.nombre}» recibe casos de nuevo`, "exito");
    recargar();
  }

  // ------------------------------------------------------------ destinos
  async function guardarDestino(ev: FormEvent) {
    ev.preventDefault();
    if (!destino || guardando) return;
    const nombre = destino.nombre.trim();
    if (!nombre) return setErrorForm("Escriba un nombre para el destino.");
    if (destino.tipo === "campana" && !destino.campana_id) return setErrorForm("Elija la campaña del equipo que recibe.");
    if (destino.tipo !== "campana" && !destino.valor.trim()) {
      return setErrorForm(destino.tipo === "ticket" ? "Escriba la dirección o la cola del sistema de tickets." : "Escriba el número.");
    }
    if ((destino.tipo === "telefono" || destino.tipo === "whatsapp") && destino.valor.replace(/\D/g, "").length < 8) {
      return setErrorForm("El número debe tener al menos 8 dígitos.");
    }
    setGuardando(true);
    const { error } = await supabase().rpc("crm_guardar_destino", {
      p: {
        ...(destino.id ? { id: destino.id } : { tipo: destino.tipo }),
        nombre, campana_id: destino.campana_id || null, valor: destino.valor.trim() || null,
      },
    });
    setGuardando(false);
    if (error) {
      return setErrorForm(/duplicate key/i.test(error.message) ? "Ya existe un destino con ese nombre." : mensajeError(error));
    }
    avisar("Destino guardado", "exito");
    setDestino(null);
    recargar();
  }

  async function cambiarDestino(d: Destino) {
    setOcupado(d.id);
    const { error } = await supabase().rpc("crm_guardar_destino", { p: { id: d.id, nombre: d.nombre, activo: !d.activo } });
    setOcupado(null);
    if (error) return avisar(mensajeError(error), "error");
    recargar();
  }

  // ------------------------------------------------------------ motivos que escalan
  async function cambiarMotivo(m: Motivo, valor: string) {
    setOcupado(m.id);
    const { error } = await supabase().rpc("crm_motivo_escalamiento", {
      p_motivo: m.id, p_escala: valor !== "", p_destino: valor === "" || valor === COLA ? null : valor,
    });
    setOcupado(null);
    if (error) return avisar(mensajeError(error), "error");
    avisar(valor === "" ? `«${m.nombre}» ya no escala` : `«${m.nombre}» escala siempre`, "exito");
    recargar();
  }

  return (
    <div className="space-y-5">
      {soloLectura && <Aviso tipo="info">Puede ver los canales, los destinos y los motivos que escalan. Crearlos o cambiarlos lo hace el administrador.</Aviso>}
      <Tarjeta
        titulo="Canales agénticos"
        accion={soloLectura ? undefined : (
          <Boton tamano="sm" onClick={() => {
            setErrorForm(null);
            setCanal({ id: null, nombre: "", tipo: "voz_agente", hora_inicio: "08:00", hora_fin: "18:00", domingos: false, minutos_bloqueo: "15" });
          }}>
            Agregar canal
          </Boton>
        )}
      >
        <p className="mb-3 text-sm text-slate-700">
          Un canal es un agente de voz, un agente de WhatsApp o un marcador que atiende casos igual que un ejecutivo: pide el
          siguiente, registra el resultado y, si no puede resolver, escala a una persona. Se conecta a:
        </p>
        <Copiable texto={URL_AGENTES} etiqueta="Dirección" />
        <div className="mt-4">
          {canales.length === 0 ? (
            <Vacio titulo="Todavía no hay canales">
              Agregue uno cuando tenga el proveedor del agente. Luego, en Reglas, elija qué señales atiende.
            </Vacio>
          ) : (
            <Tabla>
              <thead><tr><Th>Canal</Th><Th>Horario</Th><Th>Llave</Th><Th>Última actividad</Th><Th>Estado</Th>{!soloLectura && <Th />}</tr></thead>
              <tbody>
                {canales.map((c) => (
                  <tr key={c.id}>
                    <Td>
                      <span className="font-medium text-slate-900">{c.nombre}</span>
                      <span className="block text-xs text-slate-600">{TIPOS_CANAL[c.tipo]}</span>
                    </Td>
                    <Td className="tabular">
                      {hhmm(c.hora_inicio)} a {hhmm(c.hora_fin)}
                      <span className="block text-xs text-slate-600">{c.domingos ? "Todos los días" : "Lunes a sábado"}</span>
                    </Td>
                    <Td className="tabular">{c.llave_pista ? <>termina en <code>{c.llave_pista}</code></> : "Sin llave"}</Td>
                    <Td className="tabular">{c.ultimo_uso_en ? fechaHora(c.ultimo_uso_en) : "Nunca"}</Td>
                    <Td><Insignia tono={c.activo ? "verde" : "gris"}>{c.activo ? "Activo" : "Desactivado"}</Insignia></Td>
                    {!soloLectura && <Td className="whitespace-nowrap text-right">
                      <Boton variante="secundario" tamano="sm" onClick={() => {
                        setErrorForm(null);
                        setCanal({
                          id: c.id, nombre: c.nombre, tipo: c.tipo, hora_inicio: hhmm(c.hora_inicio), hora_fin: hhmm(c.hora_fin),
                          domingos: c.domingos, minutos_bloqueo: String(c.minutos_bloqueo),
                        });
                      }}>
                        Editar
                      </Boton>{" "}
                      <Boton variante="secundario" tamano="sm" onClick={() => (c.llave_pista ? setPorRenovar(c) : void generarLlave(c))}>
                        {c.llave_pista ? "Cambiar llave" : "Generar llave"}
                      </Boton>{" "}
                      <Boton variante="fantasma" tamano="sm" disabled={ocupado === c.id} onClick={() => cambiarCanal(c)}>
                        {c.activo ? "Desactivar" : "Activar"}
                      </Boton>
                    </Td>}
                  </tr>
                ))}
              </tbody>
            </Tabla>
          )}
        </div>
      </Tarjeta>

      <Tarjeta
        titulo="A quién se escala"
        accion={soloLectura ? undefined : (
          <Boton variante="secundario" tamano="sm" onClick={() => {
            setErrorForm(null);
            setDestino({ id: null, nombre: "", tipo: "campana", campana_id: "", valor: "" });
          }}>
            Agregar destino
          </Boton>
        )}
      >
        <p className="mb-3 text-sm text-slate-700">
          Siempre se puede escalar a <strong>los supervisores del loop</strong>: el caso sigue con su ejecutivo, sube de
          prioridad y aparece en «Escalamientos» para que los supervisores le den seguimiento (si lo escala un agente, el
          caso pasa a una persona del equipo). Agregue destinos para escalar además a otro equipo (médico, back office) o
          dejar el caso en la bandeja con un teléfono, un WhatsApp o un ticket.
        </p>
        {destinos.length === 0 ? (
          <Vacio titulo="No hay destinos adicionales">Por ahora todo lo escalado va a los supervisores del loop.</Vacio>
        ) : (
          <Tabla>
            <thead><tr><Th>Destino</Th><Th>Tipo</Th><Th>A dónde</Th><Th>Estado</Th>{!soloLectura && <Th />}</tr></thead>
            <tbody>
              {destinos.map((d) => (
                <tr key={d.id}>
                  <Td><span className="font-medium text-slate-900">{d.nombre}</span></Td>
                  <Td>{TIPOS_DESTINO[d.tipo]}</Td>
                  <Td className="break-all">{d.tipo === "campana" ? nombreCampana(d.campana_id) : d.valor}</Td>
                  <Td><Insignia tono={d.activo ? "verde" : "gris"}>{d.activo ? "Activo" : "Inactivo"}</Insignia></Td>
                  {!soloLectura && <Td className="whitespace-nowrap text-right">
                    <Boton variante="secundario" tamano="sm" onClick={() => {
                      setErrorForm(null);
                      setDestino({ id: d.id, nombre: d.nombre, tipo: d.tipo, campana_id: d.campana_id ?? "", valor: d.valor ?? "" });
                    }}>
                      Editar
                    </Boton>{" "}
                    <Boton variante="fantasma" tamano="sm" disabled={ocupado === d.id} onClick={() => cambiarDestino(d)}>
                      {d.activo ? "Desactivar" : "Activar"}
                    </Boton>
                  </Td>}
                </tr>
              ))}
            </tbody>
          </Tabla>
        )}
      </Tarjeta>

      <Tarjeta titulo="Motivos que escalan siempre">
        <p className="mb-3 text-sm text-slate-700">
          Regla fija, no la decide el agente: cuando se registra uno de estos motivos, el caso se escala solo. Por
          ejemplo, «Efectos secundarios» siempre va al médico. «A la cola del equipo» aplica cuando lo registra un agente:
          el caso pasa a una persona. Los motivos se crean en Configuración.
        </p>
        {motivos.length === 0 ? (
          <Vacio titulo="No hay motivos activos">Créelos en Configuración → Motivos.</Vacio>
        ) : (
          <Tabla>
            <thead><tr><Th>Motivo</Th><Th>Al registrarlo</Th></tr></thead>
            <tbody>
              {motivos.map((m) => (
                <tr key={m.id}>
                  <Td><span className="font-medium text-slate-900">{m.nombre}</span></Td>
                  <Td>
                    <Selector
                      aria-label={`Escalamiento de ${m.nombre}`} className="max-w-sm" disabled={soloLectura || ocupado === m.id}
                      value={!m.escala_siempre ? "" : m.escala_destino_id ?? COLA}
                      onChange={(e) => cambiarMotivo(m, e.target.value)}
                    >
                      <option value="">No escala</option>
                      <option value={COLA}>Escala a la cola del equipo</option>
                      {destinos.filter((d) => d.activo || d.id === m.escala_destino_id).map((d) => (
                        <option key={d.id} value={d.id}>Escala a: {d.nombre}</option>
                      ))}
                    </Selector>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Tabla>
        )}
      </Tarjeta>

      <Modal
        abierto={canal !== null} titulo={canal?.id ? "Editar canal" : "Nuevo canal"} onCerrar={() => setCanal(null)}
        pie={
          <>
            <Boton variante="secundario" disabled={guardando} onClick={() => setCanal(null)}>Cancelar</Boton>
            <Boton type="submit" form="form-canal" cargando={guardando}>{canal?.id ? "Guardar" : "Crear y generar llave"}</Boton>
          </>
        }
      >
        {canal && (
          <form id="form-canal" onSubmit={guardarCanal} noValidate className="space-y-4">
            {errorForm && <Aviso tipo="error">{errorForm}</Aviso>}
            <Campo etiqueta="Nombre" obligatorio ayuda="Así aparece en el historial y los reportes, junto a los ejecutivos.">
              <Entrada value={canal.nombre} maxLength={80} autoFocus placeholder="Agente de voz Bluemeds" onChange={(e) => setCanal({ ...canal, nombre: e.target.value })} />
            </Campo>
            {!canal.id && (
              <Campo etiqueta="Tipo" obligatorio>
                <Selector value={canal.tipo} onChange={(e) => setCanal({ ...canal, tipo: e.target.value as TipoCanal })}>
                  {(Object.keys(TIPOS_CANAL) as TipoCanal[]).map((t) => <option key={t} value={t}>{TIPOS_CANAL[t]}</option>)}
                </Selector>
              </Campo>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo etiqueta="Puede contactar desde" ayuda="Hora de Guatemala.">
                <Entrada type="time" value={canal.hora_inicio} onChange={(e) => setCanal({ ...canal, hora_inicio: e.target.value })} />
              </Campo>
              <Campo etiqueta="Hasta">
                <Entrada type="time" value={canal.hora_fin} onChange={(e) => setCanal({ ...canal, hora_fin: e.target.value })} />
              </Campo>
            </div>
            <Casilla etiqueta="También los domingos" checked={canal.domingos} onChange={(e) => setCanal({ ...canal, domingos: e.target.checked })} />
            <Campo etiqueta="Minutos reservados por caso" ayuda="Mientras el agente atiende un caso, nadie más lo toma. Si no reporta en este tiempo, vuelve a la fila.">
              <Entrada type="number" min={1} max={240} value={canal.minutos_bloqueo} onChange={(e) => setCanal({ ...canal, minutos_bloqueo: e.target.value })} />
            </Campo>
          </form>
        )}
      </Modal>

      <Modal
        abierto={destino !== null} titulo={destino?.id ? "Editar destino" : "Nuevo destino"} onCerrar={() => setDestino(null)}
        pie={
          <>
            <Boton variante="secundario" disabled={guardando} onClick={() => setDestino(null)}>Cancelar</Boton>
            <Boton type="submit" form="form-destino" cargando={guardando}>Guardar destino</Boton>
          </>
        }
      >
        {destino && (
          <form id="form-destino" onSubmit={guardarDestino} noValidate className="space-y-4">
            {errorForm && <Aviso tipo="error">{errorForm}</Aviso>}
            <Campo etiqueta="Nombre" obligatorio>
              <Entrada value={destino.nombre} maxLength={80} autoFocus placeholder="Médico de guardia" onChange={(e) => setDestino({ ...destino, nombre: e.target.value })} />
            </Campo>
            {!destino.id && (
              <Campo etiqueta="Tipo" obligatorio>
                <Selector value={destino.tipo} onChange={(e) => setDestino({ ...destino, tipo: e.target.value as TipoDestino })}>
                  {(Object.keys(TIPOS_DESTINO) as TipoDestino[]).map((t) => <option key={t} value={t}>{TIPOS_DESTINO[t]}</option>)}
                </Selector>
              </Campo>
            )}
            {destino.tipo === "campana" ? (
              <Campo etiqueta="Campaña del equipo que recibe" obligatorio ayuda="El caso entra de primero en la cola de ese equipo.">
                <Selector value={destino.campana_id} onChange={(e) => setDestino({ ...destino, campana_id: e.target.value })}>
                  <option value="">Seleccione…</option>
                  {campanas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                </Selector>
              </Campo>
            ) : (
              <Campo
                etiqueta={destino.tipo === "ticket" ? "Dirección o cola del sistema de tickets" : "Número (con código de país)"} obligatorio
                ayuda="El caso queda en la bandeja de Escalamientos con este dato. El envío automático llegará cuando se conecte el proveedor."
              >
                <Entrada
                  value={destino.valor} maxLength={300} placeholder={destino.tipo === "ticket" ? "https://…" : "50255551234"}
                  onChange={(e) => setDestino({ ...destino, valor: e.target.value })}
                />
              </Campo>
            )}
          </form>
        )}
      </Modal>

      <Modal
        abierto={porRenovar !== null} titulo="Cambiar la llave" onCerrar={() => setPorRenovar(null)}
        pie={
          <>
            <Boton variante="secundario" onClick={() => setPorRenovar(null)}>Cancelar</Boton>
            <Boton variante="peligro" cargando={ocupado === porRenovar?.id} onClick={() => porRenovar && generarLlave(porRenovar)}>Cambiar llave</Boton>
          </>
        }
      >
        <p className="text-sm text-slate-700">
          La llave actual de <strong>{porRenovar?.nombre}</strong> dejará de funcionar de inmediato. El agente no podrá
          pedir ni registrar casos hasta que le ponga la llave nueva.
        </p>
      </Modal>

      <Modal
        abierto={llave !== null} titulo="Llave del canal" onCerrar={() => setLlave(null)}
        pie={<Boton onClick={() => setLlave(null)}>Ya la guardé</Boton>}
      >
        {llave && (
          <div className="space-y-3">
            <Aviso tipo="alerta">
              Copie la llave ahora: <strong>no se vuelve a mostrar</strong>. Guárdela como secreto en el proveedor del
              agente; no la envíe por chat ni por correo.
            </Aviso>
            <p className="text-sm text-slate-700">Llave de <strong>{llave.canal}</strong>:</p>
            <Copiable texto={llave.valor} etiqueta="Llave" />
            <p className="text-xs text-slate-600">
              Se envía en el encabezado <code>x-crm-llave</code> de cada llamada a <code className="break-all">{URL_AGENTES}</code>.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
