"use client";

// Refuerzos de WhatsApp de una campaña (mora): lista, registro a mano e importación desde Excel.
import Link from "next/link";
import { useState } from "react";
import { Aviso, Boton, Cargando, Insignia, Modal, Paginacion, Tabla, Td, Th, Vacio, cx, useAvisar } from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { fecha, telefono } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Refuerzo } from "@/lib/tipos";
import { ImportarRefuerzos } from "./ImportarRefuerzos";
import { RegistrarRefuerzo } from "./RegistrarRefuerzo";

const POR_PAGINA = 50;

interface ContactoRefuerzo {
  id: string;
  nombre: string;
  id_suscripcion: string | null;
  telefono: string | null;
}

export function RefuerzosCampana({ campanaId }: { campanaId: string }) {
  const { esGestor } = usePerfil();
  const avisar = useAvisar();
  const [pagina, setPagina] = useState(1);
  const [registrando, setRegistrando] = useState(false);
  const [importando, setImportando] = useState(false);
  const [aEliminar, setAEliminar] = useState<{ refuerzo: Refuerzo; nombre: string } | null>(null);
  const [eliminando, setEliminando] = useState(false);

  const { datos, cargando, error, recargar } = useDatos(async () => {
    const sb = supabase();
    const inicio = (pagina - 1) * POR_PAGINA;
    const { data, count, error: e } = await sb
      .from("crm_refuerzos_whatsapp").select("*", { count: "exact" })
      .eq("campana_id", campanaId)
      .order("fecha_envio", { ascending: false }).order("creado_en", { ascending: false }).order("id")
      .range(inicio, inicio + POR_PAGINA - 1);
    if (e) {
      // La página pedida ya no existe (por ejemplo, tras eliminar el último de la lista).
      if (e.code === "PGRST103" && pagina > 1) {
        setPagina(1);
        return { campanaId, filas: [] as Refuerzo[], total: 0, contactos: {}, casos: {} };
      }
      throw e;
    }
    const filas = (data ?? []) as Refuerzo[];
    const ids = [...new Set(filas.map((f) => f.contacto_id))];
    const contactos: Record<string, ContactoRefuerzo> = {};
    const casos: Record<string, string> = {};
    if (ids.length) {
      const [rc, rv] = await Promise.all([
        sb.from("crm_contactos").select("id, nombre, id_suscripcion, telefono").in("id", ids),
        sb.from("crm_v_casos").select("id, contacto_id").eq("campana_id", campanaId).in("contacto_id", ids),
      ]);
      if (rc.error) throw rc.error;
      if (rv.error) throw rv.error;
      for (const k of (rc.data ?? []) as ContactoRefuerzo[]) contactos[k.id] = k;
      for (const v of (rv.data ?? []) as { id: string; contacto_id: string }[]) casos[v.contacto_id] = v.id;
    }
    return { campanaId, filas, total: count ?? 0, contactos, casos };
  }, [campanaId, pagina]);

  async function eliminar() {
    if (!aEliminar) return;
    setEliminando(true);
    try {
      const { error: e } = await supabase().from("crm_refuerzos_whatsapp").delete().eq("id", aEliminar.refuerzo.id);
      if (e) throw e;
      avisar("Refuerzo eliminado", "exito");
      setAEliminar(null);
      recargar();
    } catch (e) {
      avisar(mensajeError(e), "error");
    } finally {
      setEliminando(false);
    }
  }

  function alRegistrar() {
    if (pagina !== 1) setPagina(1);
    else recargar();
  }

  const l = datos && datos.campanaId === campanaId ? datos : undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-sm text-slate-600">
          Registre aquí a qué contactos les envió Vivolife un WhatsApp de refuerzo. Con eso el dashboard compara los casos con y
          sin refuerzo.
        </p>
        {esGestor && (
          <div className="flex flex-wrap gap-2">
            <Boton onClick={() => setImportando(true)}>Importar Excel</Boton>
            <Boton variante="secundario" onClick={() => setRegistrando(true)}>Registrar a mano</Boton>
          </div>
        )}
      </div>

      {error && (
        <Aviso tipo="error">
          {error} <button type="button" className="ml-2 font-semibold underline" onClick={recargar}>Reintentar</button>
        </Aviso>
      )}

      {!l ? (
        !error && <Cargando texto="Cargando refuerzos…" />
      ) : l.filas.length === 0 ? (
        <Vacio titulo="Todavía no hay refuerzos registrados">
          {esGestor ? "Importe el Excel de envíos de Vivolife o registre uno a mano." : "Un supervisor los registra cuando Vivolife envía los mensajes."}
        </Vacio>
      ) : (
        <div className={cx("transition-opacity", cargando && "opacity-60")} aria-busy={cargando}>
          <Tabla>
            <thead>
              <tr>
                <Th>Contacto</Th>
                <Th>Teléfono</Th>
                <Th>Fecha de envío</Th>
                <Th>Origen</Th>
                <Th>Nota</Th>
                {esGestor && <Th className="text-right">Acciones</Th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {l.filas.map((f) => {
                const k = l.contactos[f.contacto_id];
                const caso = l.casos[f.contacto_id];
                const nombre = k?.nombre ?? "Contacto";
                return (
                  <tr key={f.id}>
                    <Td>
                      {caso ? (
                        <Link href={`/contactos/${caso}`} className="inline-flex min-h-11 items-center font-medium text-blue-700 hover:underline lg:pointer-fine:min-h-0">{nombre}</Link>
                      ) : (
                        <span className="font-medium">{nombre}</span>
                      )}
                      {k?.id_suscripcion && <span className="block text-xs text-slate-500">ID {k.id_suscripcion}</span>}
                    </Td>
                    <Td className="tabular whitespace-nowrap">{telefono(k?.telefono)}</Td>
                    <Td className="tabular whitespace-nowrap">{fecha(f.fecha_envio)}</Td>
                    <Td>
                      <Insignia tono={f.origen === "excel" ? "azul" : "gris"}>{f.origen === "excel" ? "Excel" : "A mano"}</Insignia>
                    </Td>
                    <Td className="max-w-xs text-slate-600">{f.nota ?? <span className="text-slate-500">—</span>}</Td>
                    {esGestor && (
                      <Td className="text-right">
                        <Boton variante="fantasma" tamano="sm" className="text-red-700 hover:bg-red-50" onClick={() => setAEliminar({ refuerzo: f, nombre })}>
                          Eliminar
                        </Boton>
                      </Td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </Tabla>
          <Paginacion pagina={pagina} porPagina={POR_PAGINA} total={l.total} onCambio={setPagina} />
        </div>
      )}

      <Modal
        abierto={aEliminar !== null} titulo="Eliminar refuerzo"
        onCerrar={() => { if (!eliminando) setAEliminar(null); }}
        pie={
          <>
            <Boton variante="secundario" onClick={() => setAEliminar(null)} disabled={eliminando}>Cancelar</Boton>
            <Boton variante="peligro" cargando={eliminando} onClick={eliminar}>Eliminar refuerzo</Boton>
          </>
        }
      >
        {aEliminar && (
          <p className="text-sm text-slate-700">
            Se eliminará el refuerzo de WhatsApp de <strong>{aEliminar.nombre}</strong> del {fecha(aEliminar.refuerzo.fecha_envio)}.
            Si era su único refuerzo, el contacto volverá a contar como &quot;sin refuerzo&quot; en el dashboard.
          </p>
        )}
      </Modal>

      {registrando && <RegistrarRefuerzo campanaId={campanaId} onCerrar={() => setRegistrando(false)} onRegistrado={alRegistrar} />}
      {importando && <ImportarRefuerzos campanaId={campanaId} onCerrar={() => setImportando(false)} onImportado={alRegistrar} />}
    </div>
  );
}
