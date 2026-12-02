"use client";

// Un administrador define su propio código fijo para entrar sin pedir accesos de un solo uso.
// Es la contraseña de Supabase Auth; el servidor rechaza el cambio si el usuario no es administrador.
import { useState } from "react";
import type { FormEvent } from "react";
import { Aviso, Boton, Campo, Entrada, Modal, useAvisar } from "@/components/ui";
import { mensajeError, supabase } from "@/lib/supabase/client";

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

/** Campo de código con botón «Mostrar» / «Ocultar» al lado. */
function CampoCodigo({ etiqueta, ayuda, valor, onCambio, autoFocus }: {
  etiqueta: string; ayuda?: string; valor: string; onCambio: (v: string) => void; autoFocus?: boolean;
}) {
  const [ver, setVer] = useState(false);
  return (
    <div>
      <div className="flex items-end gap-2">
        <Campo etiqueta={etiqueta} className="min-w-0 flex-1">
          <Entrada
            type={ver ? "text" : "password"} autoComplete="new-password" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            value={valor} onChange={(e) => onCambio(e.target.value)} autoFocus={autoFocus}
          />
        </Campo>
        <Boton
          variante="secundario" className="w-24 shrink-0" aria-pressed={ver}
          aria-label={ver ? `Ocultar ${etiqueta.toLowerCase()}` : `Mostrar ${etiqueta.toLowerCase()}`}
          onClick={() => setVer((v) => !v)}
        >
          {ver ? "Ocultar" : "Mostrar"}
        </Boton>
      </div>
      {ayuda && <p className="mt-1 text-xs text-slate-600">{ayuda}</p>}
    </div>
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
    // La pantalla de inicio recorta los espacios de los extremos: un código así nunca coincidiría.
    if (!codigo.trim()) return setError("El código no puede ser solo espacios.");
    if (codigo !== codigo.trim()) return setError("El código no puede empezar ni terminar con espacios.");
    if (codigo.length < MINIMO) return setError(`Use al menos ${MINIMO} caracteres.`);
    if (/^(\d)\1+$/.test(codigo) || /^(0123456789|1234567890)/.test(codigo)) return setError("Ese código es muy fácil de adivinar.");
    if (codigo !== repetir) return setError("Los dos códigos no coinciden.");
    setGuardando(true);
    let error: { message: string } | null;
    try {
      ({ error } = await supabase().auth.updateUser({ password: codigo }));
    } catch (e) {
      setGuardando(false);
      return setError(mensajeError(e));
    }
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
                : mensajeError(error),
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
        <CampoCodigo
          etiqueta="Nuevo código" valor={codigo} onCambio={setCodigo} autoFocus
          ayuda={`Mínimo ${MINIMO} caracteres, sin espacios al inicio ni al final. Puede combinar letras y números.`}
        />
        <CampoCodigo etiqueta="Repita el código" valor={repetir} onCambio={setRepetir} />
        {error && <Aviso tipo="error">{error}</Aviso>}
        <p className="text-xs text-slate-600">No lo comparta. Si alguien más lo conoce, cámbielo aquí. El cambio queda en el historial (sin el código).</p>
      </form>
    </Modal>
  );
}
