"use client";

// De dónde salen las personas de un loop: el modelo de Fabric y la consulta. Desde aquí se prueba
// (solo cuenta) y se busca (crea los casos). Solo administrador.
import { useState } from "react";
import { Aviso, AreaTexto, Boton, Campo, Entrada, Modal, useAvisar } from "@/components/ui";
import { num } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Regla } from "@/lib/tipos";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ResultadoFabric {
  regla_id: string;
  nombre: string;
  filas?: number;
  validas?: number;
  con_nombre_y_telefono?: number;
  con_monto?: number;
  con_identificador?: number;
  columnas?: string[];
  resumen?: Record<string, number>;
  error?: string;
}

/** Llama a la función crm-fabric. `sin_conectar` = faltan las credenciales de Fabric en Supabase. */
export async function buscarEnFabric(cuerpo: { regla_id?: string; probar?: boolean }): Promise<
  { estado: "ok"; loops: ResultadoFabric[]; aviso?: string } | { estado: "sin_conectar" } | { estado: "error"; mensaje: string }
> {
  const { data, error } = await supabase().functions.invoke("crm-fabric", { body: cuerpo });
  if (error) {
    let mensaje = mensajeError(error);
    try {
      const j = await (error as { context?: Response }).context?.json();
      if (j?.error) mensaje = String(j.error);
    } catch { /* se queda el mensaje general */ }
    return { estado: "error", mensaje };
  }
  if (data?.configurado === false) return { estado: "sin_conectar" };
  if (data?.error) return { estado: "error", mensaje: String(data.error) };
  return { estado: "ok", loops: (data?.loops ?? []) as ResultadoFabric[], aviso: data?.aviso };
}

/** «3 casos nuevos, 2 ya tenían caso…» a partir del resumen de una búsqueda. */
export function textoResumen(r: Record<string, number> | undefined): string {
  if (!r) return "sin cambios";
  const partes = [
    r.caso_creado && `${num(r.caso_creado)} casos nuevos`,
    r.caso_reabierto && `${num(r.caso_reabierto)} reabiertos`,
    r.caso_actualizado && `${num(r.caso_actualizado)} ya tenían caso abierto`,
    r.repetida && `${num(r.repetida)} ya vistas hoy`,
    r.no_contactar && `${num(r.no_contactar)} en «No contactar»`,
    r.descartada && `${num(r.descartada)} descartadas`,
    r.error && `${num(r.error)} con error`,
  ].filter(Boolean);
  return partes.length ? partes.join(" · ") : "sin personas nuevas";
}

export const SIN_CONECTAR =
  "Fabric todavía no está conectado. Falta guardar en Supabase las credenciales de la cuenta de servicio (ver docs/fabric-directo.md).";

export function OrigenFabric({ regla, onCerrar, onGuardado }: { regla: Regla; onCerrar: () => void; onGuardado: () => void }) {
  const avisar = useAvisar();
  const [workspace, setWorkspace] = useState(regla.fabric_workspace ?? "");
  const [modelo, setModelo] = useState(regla.fabric_modelo ?? "");
  const [consulta, setConsulta] = useState(regla.fabric_consulta ?? "");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<"guardar" | "probar" | null>(null);
  const [prueba, setPrueba] = useState<ResultadoFabric | null>(null);

  async function guardar(): Promise<boolean> {
    const hay = consulta.trim() !== "";
    if (hay && (!UUID.test(workspace.trim()) || !UUID.test(modelo.trim()))) {
      setError("El workspace y el modelo son identificadores con este formato: 48105e10-31f7-4086-8d67-646496c8c9aa.");
      return false;
    }
    const { error: e } = await supabase().rpc("crm_guardar_origen_fabric", {
      p_regla: regla.id, p_workspace: workspace.trim(), p_modelo: modelo.trim(), p_consulta: consulta,
    });
    if (e) {
      setError(mensajeError(e));
      return false;
    }
    return true;
  }

  async function alGuardar() {
    setError(null);
    setOcupado("guardar");
    const ok = await guardar();
    setOcupado(null);
    if (!ok) return;
    avisar("Origen guardado", "exito");
    onGuardado();
  }

  async function probar() {
    setError(null);
    setPrueba(null);
    setOcupado("probar");
    // Se prueba lo que está escrito: primero se guarda.
    if (!(await guardar())) return setOcupado(null);
    const r = await buscarEnFabric({ regla_id: regla.id, probar: true });
    setOcupado(null);
    if (r.estado === "sin_conectar") return setError(SIN_CONECTAR);
    if (r.estado === "error") return setError(r.mensaje);
    const uno = r.loops[0];
    if (!uno) return setError(r.aviso ?? "El loop no tiene consulta.");
    if (uno.error) return setError(uno.error);
    setPrueba(uno);
  }

  return (
    <Modal
      abierto titulo={`De dónde salen las personas · ${regla.nombre}`} onCerrar={onCerrar} ancho="max-w-2xl"
      pie={
        <>
          <Boton variante="secundario" disabled={ocupado !== null} onClick={onCerrar}>Cancelar</Boton>
          <Boton variante="secundario" cargando={ocupado === "probar"} disabled={ocupado !== null || !consulta.trim()} onClick={() => void probar()}>
            Guardar y probar
          </Boton>
          <Boton cargando={ocupado === "guardar"} disabled={ocupado !== null} onClick={() => void alGuardar()}>Guardar</Boton>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-slate-700">
          El CRM corre esta consulta en Fabric y cada fila que devuelve es una persona del loop. Debe devolver las
          columnas <code>nombre</code> y <code>telefono</code>; son opcionales <code>id_externo</code>, <code>dpi</code>{" "}
          (se guarda solo como hash), <code>monto</code> (lo que factura al mes), <code>telefono2</code>, <code>correo</code>{" "}
          y <code>ocurrida_en</code>. Cualquier otra columna la ve el ejecutivo en la ficha.
        </p>
        {error && <Aviso tipo="error">{error}</Aviso>}
        {prueba && (
          <Aviso tipo="exito">
            La consulta devuelve <strong>{num(prueba.filas ?? 0)}</strong> filas: {num(prueba.con_nombre_y_telefono ?? 0)} con nombre y
            teléfono, {num(prueba.con_monto ?? 0)} con monto y {num(prueba.con_identificador ?? 0)} con identificador. Columnas:{" "}
            {(prueba.columnas ?? []).join(", ") || "ninguna"}. No se creó ningún caso.
          </Aviso>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Campo etiqueta="Workspace de Fabric" ayuda="El identificador que aparece en la dirección del workspace.">
            <Entrada value={workspace} onChange={(e) => setWorkspace(e.target.value)} placeholder="48105e10-…" className="font-mono" />
          </Campo>
          <Campo etiqueta="Modelo semántico" ayuda="El identificador del modelo (dataset).">
            <Entrada value={modelo} onChange={(e) => setModelo(e.target.value)} placeholder="364225be-…" className="font-mono" />
          </Campo>
        </div>
        <Campo etiqueta="Consulta (DAX)" ayuda="Déjela vacía si las personas de este loop llegan por otra vía (notebook o Excel).">
          <AreaTexto
            rows={12} value={consulta} onChange={(e) => { setConsulta(e.target.value); setPrueba(null); }} spellCheck={false}
            className="font-mono text-xs" placeholder={'EVALUATE\nSELECTCOLUMNS(\n  FILTER(tabla, …),\n  "nombre", tabla[nombre_cliente],\n  "telefono", tabla[first_phone]\n)'}
          />
        </Campo>
      </div>
    </Modal>
  );
}
