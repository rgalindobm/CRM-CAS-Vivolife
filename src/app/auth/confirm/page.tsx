"use client";

// Llegada desde el correo. Con token_hash pide un clic ("Entrar") para que los
// filtros de correo que abren enlaces no gasten el acceso. Con ?code= canjea la sesión.
import { Marca } from "@/components/marca/Marca";
import { useEffect, useState } from "react";
import { Aviso, Boton, Cargando } from "@/components/ui";
import { supabase } from "@/lib/supabase/client";

type Fase = "revisando" | "confirmar" | "entrando" | "error";

const VENCIDO =
  "Este enlace de acceso no es válido o ya se usó (cada enlace sirve una sola vez y vence pronto). "
  + "Pida uno nuevo a su supervisor, o entre con su código de acceso.";

export default function Confirmar() {
  const [fase, setFase] = useState<Fase>("revisando");
  const [error, setError] = useState("");
  const [tokenHash, setTokenHash] = useState<string | null>(null);

  /* eslint-disable react-hooks/set-state-in-effect -- la URL solo existe en el navegador */
  useEffect(() => {
    const url = new URL(window.location.href);
    const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
    const descripcion = url.searchParams.get("error_description") ?? hash.get("error_description");
    if (descripcion) {
      setError(VENCIDO);
      return setFase("error");
    }
    const th = url.searchParams.get("token_hash");
    if (th) {
      setTokenHash(th);
      return setFase("confirmar");
    }
    const sb = supabase();
    const code = url.searchParams.get("code");
    (async () => {
      // El cliente canjea ?code= automáticamente; si no lo hizo, se intenta aquí.
      let { data } = await sb.auth.getSession();
      if (!data.session && code) {
        const r = await sb.auth.exchangeCodeForSession(code);
        if (!r.error) data = { session: r.data.session };
      }
      if (data.session) window.location.replace("/");
      else {
        setError("No se pudo iniciar sesión con este enlace. Ábralo en el mismo navegador donde lo pidió, o pida uno nuevo a su supervisor.");
        setFase("error");
      }
    })();
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  async function entrar() {
    if (!tokenHash) return;
    setFase("entrando");
    setError("");
    const tipo = (new URL(window.location.href).searchParams.get("type") ?? "email") as "email" | "magiclink" | "signup";
    const { error } = await supabase().auth.verifyOtp({ token_hash: tokenHash, type: tipo });
    if (error) {
      if (/fetch|network/i.test(error.message)) {
        // Sin conexión: el enlace sigue sirviendo, se puede volver a intentar.
        setError("Sin conexión. Revise su internet y pulse «Entrar» de nuevo.");
        return setFase("confirmar");
      }
      setError(VENCIDO);
      return setFase("error");
    }
    window.location.replace("/");
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 text-center shadow-sm ring-1 ring-slate-200">
        <h1 aria-label="Blue Medical · CRM CAS"><Marca className="scale-125 origin-left" /></h1>
        {fase === "revisando" && <Cargando texto="Verificando enlace…" />}
        {(fase === "confirmar" || fase === "entrando") && (
          <>
            <p className="mt-3 text-sm text-slate-600">Pulse «Entrar» para abrir el CRM con este enlace.</p>
            {error && <Aviso tipo="error" className="mt-4 text-left">{error}</Aviso>}
            <Boton tamano="lg" className="mt-5 w-full" cargando={fase === "entrando"} onClick={entrar}>Entrar</Boton>
          </>
        )}
        {fase === "error" && (
          <>
            <Aviso tipo="error" className="mt-4 text-left">{error}</Aviso>
            <Boton variante="secundario" className="mt-4 w-full" onClick={() => (window.location.href = "/login")}>Volver al inicio de sesión</Boton>
          </>
        )}
      </div>
    </main>
  );
}
