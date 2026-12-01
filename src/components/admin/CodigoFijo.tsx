"use client";

// Un administrador define su propio código fijo para entrar sin pedir accesos de un solo uso.
// Es la contraseña de Supabase Auth; el servidor rechaza el cambio si el usuario no es administrador.
import { useState } from "react";
import type { FormEvent } from "react";
import { Aviso, Boton, Campo, Entrada, Modal, useAvisar } from "@/components/ui";
import { supabase } from "@/lib/supabase/client";

const MINIMO = 10;

/** Qué es el código fijo, en palabras simples. */
const AYUDA =
  "Es una clave que usted elige para entrar siempre con su correo y esa clave, sin pedir un enlace o código de un solo uso cada vez. " +
  "Solo los administradores pueden tenerla. Si deja de ser administrador o se desactiva, se borra. " +
  "Cámbiela aquí cuando quiera; no la comparta.";

export function BotonCodigoFijo() {
  const [abierto, setAbierto] = useState(false);
  const [verAyuda, setVerAyuda] = useState(false);
  return (
    <>
      <div className="mt-1 flex items-center gap-1">
        <button
          type="button" onClick={() => setAbierto(true)}
          className="min-h-11 text-sm font-medium text-slate-200 underline-offset-2 hover:underline"
        >
          Mi código fijo
        </button>
        <button
          type="button" onClick={() => setVerAyuda((v) => !v)} aria-expanded={verAyuda}
          aria-label="¿Qué es el código fijo?" title={AYUDA}
          className="flex h-11 w-11 items-center justify-center rounded-md text-base text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          ⓘ
        </button>
      </div>
      {verAyuda && <p className="mb-2 rounded-md bg-slate-800 px-3 py-2 text-xs leading-relaxed text-slate-200">{AYUDA}</p>}
      {abierto && <ModalCodigoFijo onCerrar={() => setAbierto(false)} />}
    </>
  );
}

function ModalCodigoFijo({ onCerrar }: { onCerrar: () => void }) {
  const avisar = useAvisar();
  const [codigo, setCodigo] = useState("");
  const [repetir, setRepetir] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (codigo.length < MINIMO) return setError(`Use al menos ${MINIMO} caracteres.`);
    if (/^(\d)\1+$/.test(codigo) || /^(0123456789|1234567890)/.test(codigo)) return setError("Ese código es muy fácil de adivinar.");
    if (codigo !== repetir) return setError("Los dos códigos no coinciden.");
    setGuardando(true);
    const { error } = await supabase().auth.updateUser({ password: codigo });
    setGuardando(false);
    if (error) {
      return setError(
        /administrador/i.test(error.message) || /Database error/i.test(error.message)
          ? "Solo los administradores pueden tener código fijo."
          : /same|different/i.test(error.message)
            ? "Ese ya es su código actual."
            : /weak|pwned|leaked/i.test(error.message)
              ? "Ese código es muy débil o aparece en listas públicas. Elija otro."
              : /reauth/i.test(error.message)
                ? "Por seguridad, cierre sesión, vuelva a entrar y repita este paso."
                : error.message,
      );
    }
    avisar("Código fijo guardado", "exito");
    onCerrar();
  }

  return (
    <Modal
      abierto titulo="Mi código fijo" onCerrar={onCerrar}
      pie={
        <>
          <Boton variante="secundario" onClick={onCerrar}>Cancelar</Boton>
          <Boton type="submit" form="form-codigo-fijo" cargando={guardando}>Guardar código</Boton>
        </>
      }
    >
      <form id="form-codigo-fijo" onSubmit={guardar} className="space-y-4 text-sm">
        <Aviso tipo="info">
          <p className="font-semibold">¿Qué es el código fijo?</p>
          <p className="mt-1">{AYUDA}</p>
          <p className="mt-1">Al guardar un código nuevo, este reemplaza al anterior.</p>
        </Aviso>
        <Campo etiqueta="Nuevo código" ayuda={`Mínimo ${MINIMO} caracteres. Puede combinar letras y números.`}>
          <Entrada type="password" autoComplete="new-password" value={codigo} onChange={(e) => setCodigo(e.target.value)} autoFocus />
        </Campo>
        <Campo etiqueta="Repita el código">
          <Entrada type="password" autoComplete="new-password" value={repetir} onChange={(e) => setRepetir(e.target.value)} />
        </Campo>
        {error && <Aviso tipo="error">{error}</Aviso>}
        <p className="text-xs text-slate-500">No lo comparta. Si alguien más lo conoce, cámbielo aquí. El cambio queda en el historial (sin el código).</p>
      </form>
    </Modal>
  );
}
