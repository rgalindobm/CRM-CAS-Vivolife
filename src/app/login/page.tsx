"use client";

import { useEffect, useState } from "react";
import { Aviso, Boton, Campo, Entrada } from "@/components/ui";
import { mensajeError, supabase } from "@/lib/supabase/client";

const DOMINIO = "@mibluemedical.com";

export default function Login() {
  const [correo, setCorreo] = useState("");
  const [codigo, setCodigo] = useState("");
  const [enviado, setEnviado] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase().auth.getSession().then(({ data }) => {
      if (data.session) window.location.href = "/";
    });
  }, []);

  const email = correo.trim().toLowerCase();
  const valido = /^[^@\s]+@mibluemedical\.com$/.test(email);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!valido) return setError(`Use su correo ${DOMINIO}`);
    setCargando(true);
    const { error } = await supabase().auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${window.location.origin}/auth/confirm`, shouldCreateUser: true },
    });
    setCargando(false);
    if (error) {
      return setError(
        /mibluemedical|Database error/i.test(error.message)
          ? `Solo se permiten correos ${DOMINIO}`
          : /rate limit|security purposes/i.test(error.message)
            ? "Ya se envió un correo hace poco. Espere un minuto e intente de nuevo."
            : mensajeError(error),
      );
    }
    setEnviado(true);
  }

  async function verificar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCargando(true);
    const { error } = await supabase().auth.verifyOtp({ email, token: codigo.trim(), type: "email" });
    setCargando(false);
    if (error) return setError("El código no es válido o ya venció. Pida uno nuevo.");
    window.location.href = "/";
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">CRM CAS</h1>
        <p className="mt-1 text-sm text-slate-600">Contact center · Blue Medical</p>

        {!enviado ? (
          <form onSubmit={enviar} className="mt-6 space-y-4">
            <Campo etiqueta="Correo de trabajo" ayuda={`Solo correos ${DOMINIO}. No se usa contraseña.`}>
              <Entrada
                type="email" name="email" autoComplete="email" autoFocus required
                placeholder={`nombre${DOMINIO}`} value={correo} onChange={(e) => setCorreo(e.target.value)}
              />
            </Campo>
            {error && <Aviso tipo="error">{error}</Aviso>}
            <Boton type="submit" tamano="lg" className="w-full" cargando={cargando}>Enviar enlace de acceso</Boton>
          </form>
        ) : (
          <div className="mt-6 space-y-4">
            <Aviso tipo="exito">
              Enviamos un enlace a <strong>{email}</strong>. Ábralo desde este mismo navegador.
            </Aviso>
            <form onSubmit={verificar} className="space-y-3">
              <Campo etiqueta="¿El correo trae un código? Escríbalo aquí">
                <Entrada
                  inputMode="numeric" autoComplete="one-time-code" placeholder="Código del correo"
                  value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))}
                />
              </Campo>
              {error && <Aviso tipo="error">{error}</Aviso>}
              <Boton type="submit" className="w-full" cargando={cargando} disabled={codigo.length < 6}>Entrar con código</Boton>
            </form>
            <button type="button" className="text-sm font-medium text-blue-700 hover:underline" onClick={() => { setEnviado(false); setError(null); setCodigo(""); }}>
              Usar otro correo o reenviar
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
