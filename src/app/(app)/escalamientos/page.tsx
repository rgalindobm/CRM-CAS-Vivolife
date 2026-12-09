"use client";

// Bandeja de escalamientos: casos que un agente (o un ejecutivo) pasó a una persona.
// Cada quien ve los de sus casos y, si es supervisor o administrador, los de sus loops.
import Link from "next/link";
import { useState } from "react";
import {
  Aviso, AreaTexto, Boton, Campo, Cargando, Encabezado, Insignia, Modal, Paginacion, Pestanas, Tarjeta, Vacio, useAvisar,
} from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { TIPOS_DESTINO, fechaHora, telefono } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Destino, Escalamiento } from "@/lib/tipos";

const POR_PAGINA = 30;
type Vista = "pendiente" | "atendido";

interface Fila extends Escalamiento {
  persona: string;
  telefono: string | null;
  campana: string;
  campana_destino: string | null;
  destino: Destino | null;
  de: string;
  atendio: string | null;
}

interface Nombrado { id: string; nombre: string }

async function cargar(vista: Vista, pagina: number): Promise<{ filas: Fila[]; total: number; pendientes: number }> {
  const sb = supabase();
  const [lista, pendientes] = await Promise.all([
    sb.from("crm_escalamientos").select("*", { count: "exact" }).eq("estado", vista)
      .order("creado_en", { ascending: vista === "pendiente" })
      .range((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA - 1),
    sb.from("crm_escalamientos").select("id", { count: "exact", head: true }).eq("estado", "pendiente"),
  ]);
  if (lista.error) throw lista.error;
  if (pendientes.error) throw pendientes.error;
  const escalamientos = lista.data as Escalamiento[];
  const unicos = (ids: (string | null)[]) => [...new Set(ids.filter((x): x is string => !!x))];

  const [contactos, campanas, destinos, usuarios, canales] = await Promise.all([
    sb.from("crm_contactos").select("id, nombre, telefono").in("id", unicos(escalamientos.map((e) => e.contacto_id))),
    sb.from("crm_campanas").select("id, nombre").in("id", unicos(escalamientos.flatMap((e) => [e.campana_id, e.campana_destino_id]))),
    sb.from("crm_destinos").select("*").in("id", unicos(escalamientos.map((e) => e.destino_id))),
    sb.from("crm_usuarios").select("id, nombre").in("id", unicos(escalamientos.flatMap((e) => [e.de_usuario_id, e.atendido_por]))),
    sb.from("crm_canales").select("id, nombre").in("id", unicos(escalamientos.map((e) => e.de_canal_id))),
  ]);
  for (const r of [contactos, campanas, destinos, usuarios, canales]) if (r.error) throw r.error;
  const porId = <T extends { id: string }>(filas: unknown) => new Map((filas as T[]).map((f) => [f.id, f]));
  const mContactos = porId<Nombrado & { telefono: string | null }>(contactos.data);
  const mCampanas = porId<Nombrado>(campanas.data);
  const mDestinos = porId<Destino>(destinos.data);
  const mUsuarios = porId<Nombrado>(usuarios.data);
  const mCanales = porId<Nombrado>(canales.data);

  return {
    total: lista.count ?? 0,
    pendientes: pendientes.count ?? 0,
    filas: escalamientos.map((e) => ({
      ...e,
      persona: mContactos.get(e.contacto_id)?.nombre ?? "Contacto",
      telefono: mContactos.get(e.contacto_id)?.telefono ?? null,
      campana: mCampanas.get(e.campana_id)?.nombre ?? "—",
      campana_destino: e.campana_destino_id ? mCampanas.get(e.campana_destino_id)?.nombre ?? null : null,
      destino: e.destino_id ? mDestinos.get(e.destino_id) ?? null : null,
      de: (e.de_canal_id && mCanales.get(e.de_canal_id)?.nombre) || (e.de_usuario_id && mUsuarios.get(e.de_usuario_id)?.nombre) || "Sistema",
      atendio: e.atendido_por ? mUsuarios.get(e.atendido_por)?.nombre ?? null : null,
    })),
  };
}

/** Enlace para actuar según el destino: llamar, abrir WhatsApp o abrir el ticket. */
function AccionDestino({ destino }: { destino: Destino }) {
  const valor = destino.valor ?? "";
  const digitos = valor.replace(/\D/g, "");
  const clase = "inline-flex min-h-11 items-center font-semibold text-blue-700 hover:underline";
  if (destino.tipo === "telefono") return <a className={clase} href={`tel:${digitos}`}>Llamar al {telefono(digitos)}</a>;
  if (destino.tipo === "whatsapp") {
    return <a className={clase} href={`https://wa.me/${digitos}`} target="_blank" rel="noopener noreferrer">Escribir por WhatsApp al {digitos}</a>;
  }
  if (destino.tipo === "ticket" && /^https:\/\//i.test(valor)) {
    return <a className={clase} href={valor} target="_blank" rel="noopener noreferrer">Abrir el sistema de tickets</a>;
  }
  return destino.tipo === "ticket" ? <span className="break-all">Ticket en: {valor}</span> : null;
}

export default function PaginaEscalamientos() {
  const avisar = useAvisar();
  const [vista, setVista] = useState<Vista>("pendiente");
  const [pagina, setPagina] = useState(1);
  const [atendiendo, setAtendiendo] = useState<Fila | null>(null);
  const [nota, setNota] = useState("");
  const [guardando, setGuardando] = useState(false);
  const { datos, cargando, error, recargar } = useDatos(() => cargar(vista, pagina), [vista, pagina]);

  async function atender() {
    if (!atendiendo || guardando) return;
    setGuardando(true);
    const { error } = await supabase().rpc("crm_atender_escalamiento", { p_id: atendiendo.id, p_nota: nota.trim() || null });
    setGuardando(false);
    if (error) return avisar(mensajeError(error), "error");
    avisar("Escalamiento atendido", "exito");
    setAtendiendo(null);
    setNota("");
    recargar();
  }

  return (
    <>
      <Encabezado
        titulo="Escalamientos"
        descripcion="Casos que un agente o un ejecutivo pasó a una persona. Al registrar una llamada en el caso, el escalamiento se marca atendido solo."
      />
      <Pestanas
        opciones={[
          { valor: "pendiente", etiqueta: "Pendientes", cuenta: datos?.pendientes },
          { valor: "atendido", etiqueta: "Atendidos" },
        ]}
        valor={vista} onCambio={(v) => { setVista(v); setPagina(1); }} className="mb-4 w-full sm:w-fit"
      />

      {error ? (
        <Aviso tipo="error">{error}</Aviso>
      ) : !datos || cargando ? (
        <Cargando />
      ) : datos.filas.length === 0 ? (
        <Vacio titulo={vista === "pendiente" ? "No hay escalamientos pendientes" : "Todavía no hay escalamientos atendidos"}>
          {vista === "pendiente" && "Cuando un agente no pueda resolver un caso, aparecerá aquí."}
        </Vacio>
      ) : (
        <>
          <ul className="space-y-3">
            {datos.filas.map((e) => {
              const caso = e.caso_destino_id ?? e.caso_id;
              return (
                <li key={e.id}>
                  <Tarjeta>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="break-words text-base font-semibold text-slate-900">{e.persona}</p>
                        <p className="text-sm text-slate-600">
                          {e.campana}{e.campana_destino ? ` → ${e.campana_destino}` : ""} · escaló {e.de} · {fechaHora(e.creado_en)}
                        </p>
                      </div>
                      <Insignia tono={e.destino ? "morado" : "azul"}>
                        {e.destino ? `${e.destino.nombre} · ${TIPOS_DESTINO[e.destino.tipo]}` : "Supervisores del loop"}
                      </Insignia>
                    </div>
                    <p className="mt-3 break-words text-sm font-medium text-slate-900">{e.motivo}</p>
                    {e.resumen && e.resumen !== e.motivo && <p className="mt-1 break-words text-sm text-slate-700">{e.resumen}</p>}
                    {e.estado === "atendido" && (
                      <p className="mt-2 text-sm text-emerald-800">
                        Atendido{e.atendio ? ` por ${e.atendio}` : ""} · {fechaHora(e.atendido_en)}
                        {e.nota_atencion ? ` · ${e.nota_atencion}` : ""}
                      </p>
                    )}
                    <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
                      <Link href={`/contactos/${caso}`} className="inline-flex min-h-11 items-center font-semibold text-blue-700 hover:underline">
                        Abrir el caso
                      </Link>
                      {e.destino && e.destino.tipo !== "campana" && <AccionDestino destino={e.destino} />}
                      {e.estado === "pendiente" && (
                        <Boton variante="secundario" tamano="sm" className="ml-auto" onClick={() => { setNota(""); setAtendiendo(e); }}>
                          Marcar atendido
                        </Boton>
                      )}
                    </div>
                  </Tarjeta>
                </li>
              );
            })}
          </ul>
          <Paginacion pagina={pagina} porPagina={POR_PAGINA} total={datos.total} onCambio={setPagina} />
        </>
      )}

      <Modal
        abierto={atendiendo !== null} titulo="Marcar como atendido" onCerrar={() => setAtendiendo(null)}
        pie={
          <>
            <Boton variante="secundario" disabled={guardando} onClick={() => setAtendiendo(null)}>Cancelar</Boton>
            <Boton cargando={guardando} onClick={atender}>Marcar atendido</Boton>
          </>
        }
      >
        <p className="mb-3 text-sm text-slate-700">
          Úselo cuando ya se resolvió por fuera (llamada, WhatsApp o ticket). Si va a llamar a{" "}
          <strong>{atendiendo?.persona}</strong> desde el CRM, mejor abra el caso y registre la llamada.
        </p>
        <Campo etiqueta="Nota" ayuda="Opcional. Qué se hizo o el número del ticket.">
          <AreaTexto rows={2} maxLength={300} value={nota} onChange={(ev) => setNota(ev.target.value)} />
        </Campo>
      </Modal>
    </>
  );
}
