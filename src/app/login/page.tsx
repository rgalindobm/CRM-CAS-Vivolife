"use client";

// Acceso sin contraseña. El camino principal es el acceso que genera el administrador o el
// supervisor en Usuarios (enlace o código de un solo uso, enviado por Teams o WhatsApp).
// El enlace por correo queda como alternativa: solo funciona si Supabase tiene correo configurado.
import { useEffect, useState } from "react";
import { Aviso, Boton, Campo, Entrada } from "@/components/ui";
import { mensajeError, supabase } from "@/lib/supabase/client";

const DOMINIO = "@mibluemedical.com";
const CORREO_VALIDO = /^[^@\s]+@mibluemedical\.com$/;

export default function Login() {
  const [correo, setCorreo] = useState("");
  const [codigo, setCodigo] = useState("");
  const [modo, setModo] = useState<"codigo" | "correo">("codigo");
  const [enviado, setEnviado] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase().auth.getSession().then(({ data }) => {
      if (data.session) window.location.href = "/";
    });
  }, []);

  const email = correo.trim().toLowerCase();

  async function entrarConCodigo(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!CORREO_VALIDO.test(email)) return setError(`Use su correo ${DOMINIO}`);
    if (codigo.length < 6) return setError("Escriba el código completo");
    setCargando(true);
    const sb = supabase();
    // Código de un solo uso (solo números) o código fijo de administrador.
    let ok = false;
    if (/^\d{6,10}$/.test(codigo)) ok = !(await sb.auth.verifyOtp({ email, token: codigo, type: "email" })).error;
    if (!ok) ok = !(await sb.auth.signInWithPassword({ email, password: codigo })).error;
    setCargando(false);
    if (!ok) return setError("El código no es válido o ya venció. Pida uno nuevo a su supervisor.");
    window.location.href = "/";
  }

  async function enviarCorreo(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!CORREO_VALIDO.test(email)) return setError(`Use su correo ${DOMINIO}`);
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
            : /not authorized|authorized/i.test(error.message)
              ? "El envío por correo no está disponible para este usuario. Pida su acceso a su supervisor."
              : mensajeError(error),
      );
    }
    setEnviado(true);
  }

  function cambiarModo(m: "codigo" | "correo") {
    setModo(m);
    setError(null);
    setEnviado(false);
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">CRM CAS</h1>
        <p className="mt-1 text-sm text-slate-600">Contact center · Blue Medical</p>

        {modo === "codigo" && (
          <form onSubmit={entrarConCodigo} className="mt-6 space-y-4">
            <p className="text-sm text-slate-700">
              Entre con el <strong>código de acceso</strong> que le envió su supervisor. Si le enviaron un enlace,
              solo ábralo.
            </p>
            <Campo etiqueta="Correo de trabajo">
              <Entrada
                type="email" name="email" autoComplete="email" autoFocus required
                placeholder={`nombre${DOMINIO}`} value={correo} onChange={(e) => setCorreo(e.target.value)}
              />
            </Campo>
            <Campo etiqueta="Código de acceso">
              <Entrada
                type="password" autoComplete="current-password" placeholder="Código del mensaje" maxLength={72}
                className="tabular text-lg tracking-widest"
                value={codigo} onChange={(e) => setCodigo(e.target.value.trim())}
              />
            </Campo>
            {error && <Aviso tipo="error">{error}</Aviso>}
            <Boton type="submit" tamano="lg" className="w-full" cargando={cargando}>Entrar</Boton>
            <p className="text-xs text-slate-500">
              ¿No tiene código? Pídalo a su supervisor o al administrador del CRM. No se usan contraseñas.
            </p>
            <button type="button" className="text-sm font-medium text-blue-700 hover:underline" onClick={() => cambiarModo("correo")}>
              Recibir enlace por correo
            </button>
          </form>
        )}

        {modo === "correo" && !enviado && (
          <form onSubmit={enviarCorreo} className="mt-6 space-y-4">
            <Campo etiqueta="Correo de trabajo" ayuda={`Solo correos ${DOMINIO}.`}>
              <Entrada
                type="email" name="email" autoComplete="email" autoFocus required
                placeholder={`nombre${DOMINIO}`} value={correo} onChange={(e) => setCorreo(e.target.value)}
              />
            </Campo>
            {error && <Aviso tipo="error">{error}</Aviso>}
            <Boton type="submit" tamano="lg" className="w-full" cargando={cargando}>Enviar enlace</Boton>
            <button type="button" className="text-sm font-medium text-blue-700 hover:underline" onClick={() => cambiarModo("codigo")}>
              Entrar con código
            </button>
          </form>
        )}

        {modo === "correo" && enviado && (
          <div className="mt-6 space-y-4">
            <Aviso tipo="exito">
              Enviamos un enlace a <strong>{email}</strong>. Ábralo desde este mismo navegador.
            </Aviso>
            <button type="button" className="text-sm font-medium text-blue-700 hover:underline" onClick={() => cambiarModo("codigo")}>
              Entrar con código
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
