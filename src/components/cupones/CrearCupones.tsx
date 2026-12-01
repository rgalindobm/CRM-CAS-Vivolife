"use client";

// Crea un rango de cupones para la campaña (solo administrador).
import { useState } from "react";
import { Aviso, Boton, Campo, Entrada, Modal, useAvisar } from "@/components/ui";
import { num } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";

const MAXIMO = 5000;

export function CrearCupones({ campanaId, siguiente, onCerrar, onCreado }: {
  campanaId: string;
  /** Número sugerido para empezar (el siguiente al último cupón de la campaña). */
  siguiente: number;
  onCerrar: () => void;
  onCreado: () => void;
}) {
  const avisar = useAvisar();
  const [prefijo, setPrefijo] = useState("");
  const [desde, setDesde] = useState(String(siguiente));
  const [hasta, setHasta] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const p = prefijo.trim();
  const a = Number(desde);
  const b = Number(hasta);
  const numerosValidos = Number.isInteger(a) && Number.isInteger(b) && desde !== "" && hasta !== "";
  let problema: string | null = null;
  if (numerosValidos) {
    if (a < 1) problema = "El número inicial debe ser 1 o mayor.";
    else if (b < a) problema = "El número final no puede ser menor que el inicial.";
    else if (b - a > MAXIMO) problema = `Se pueden crear como máximo ${num(MAXIMO + 1)} cupones a la vez.`;
  }
  const listo = p !== "" && numerosValidos && !problema;

  async function crear() {
    setGuardando(true);
    setError(null);
    try {
      const { data, error: e } = await supabase().rpc("crm_crear_cupones", {
        p_campana: campanaId, p_prefijo: p, p_desde: a, p_hasta: b,
      });
      if (e) throw e;
      const creados = Number(data ?? 0);
      const pedidos = b - a + 1;
      avisar(
        creados === pedidos
          ? `Se crearon ${num(creados)} cupones`
          : `Se crearon ${num(creados)} cupones; ${num(pedidos - creados)} ya existían`,
        creados > 0 ? "exito" : "info",
      );
      onCreado();
      onCerrar();
    } catch (e) {
      setError(mensajeError(e));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Modal
      abierto titulo="Crear cupones" onCerrar={guardando ? () => {} : onCerrar}
      pie={
        <>
          <Boton variante="secundario" onClick={onCerrar} disabled={guardando}>Cancelar</Boton>
          <Boton onClick={crear} cargando={guardando} disabled={!listo}>
            {listo ? `Crear ${num(b - a + 1)} cupones` : "Crear cupones"}
          </Boton>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          Cada código se forma con el prefijo seguido del número. Los códigos que ya existan no se duplican.
        </p>
        <Campo etiqueta="Prefijo" obligatorio ayuda="Tal como lo entrega Vivolife, sin el número final.">
          <Entrada value={prefijo} onChange={(e) => setPrefijo(e.target.value)} placeholder="Vivolifemedicina2026interna" autoFocus />
        </Campo>
        <div className="grid grid-cols-2 gap-3">
          <Campo etiqueta="Desde el número" obligatorio>
            <Entrada type="number" min={1} step={1} inputMode="numeric" value={desde} onChange={(e) => setDesde(e.target.value)} />
          </Campo>
          <Campo etiqueta="Hasta el número" obligatorio>
            <Entrada type="number" min={1} step={1} inputMode="numeric" value={hasta} onChange={(e) => setHasta(e.target.value)} />
          </Campo>
        </div>
        {problema && <Aviso tipo="alerta">{problema}</Aviso>}
        {listo && (
          <Aviso>
            Se crearán {num(b - a + 1)} códigos: <span className="break-all font-mono">{p}{a}</span>
            {b > a && <> … <span className="break-all font-mono">{p}{b}</span></>}
          </Aviso>
        )}
        {error && <Aviso tipo="error">{error}</Aviso>}
      </div>
    </Modal>
  );
}
