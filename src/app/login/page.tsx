"use client";

// Acceso sin contraseña. El camino principal es el acceso que genera el administrador o el
// supervisor en Usuarios (enlace o código de un solo uso, enviado por Teams o WhatsApp).
// El enlace por correo queda como alternativa: solo funciona si Supabase tiene correo configurado.
import { Marca } from "@/components/marca/Marca";
import { useEffect, useState } from "react";
import { Aviso, Boton, Campo, Entrada } from "@/components/ui";
import { mensajeError, supabase } from "@/lib/supabase/client";

const DOMINIO = "@mibluemedical.com";
const CORREO_VALIDO = /^[^@\s]+@mibluemedical\.com$/;
/** Forma general de un correo (algo@algo.algo), antes de revisar el dominio. */
const FORMA_CORREO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const BOTON_TEXTO = "inline-flex min-h-11 items-center text-sm font-medium text-blue-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600";

type Errores = { correo?: string; codigo?: string };

/** Mensaje propio (en español) para el correo; null si está bien. */
function errorCorreo(email: string): string | null {
  if (!email) return `Escriba su correo de trabajo, ej. nombre${DOMINIO}`;
  if (!FORMA_CORREO.test(email)) return `Escriba un correo válido, ej. nombre${DOMINIO}`;
  if (!CORREO_VALIDO.test(email)) return `Use su correo ${DOMINIO}`;
  return null;
}

export default function Login() {
  const [correo, setCorreo] = useState("");
  const [codigo, setCodigo] = useState("");
  const [modo, setModo] = useState<"codigo" | "correo">("codigo");
  const [enviado, setEnviado] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errores, setErrores] = useState<Errores>({});

  useEffect(() => {
    supabase().auth.getSession().then(({ data }) => {
      if (data.session) window.location.href = "/";
    });
  }, []);

  const email = correo.trim().toLowerCase();

  async function entrarConCodigo(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const nuevos: Errores = {};
    const eCorreo = errorCorreo(email);
    if (eCorreo) nuevos.correo = eCorreo;
    if (!codigo) nuevos.codigo = "Escriba el código de acceso que recibió";
    else if (codigo.length < 6) nuevos.codigo = "El código está incompleto: tiene al menos 6 caracteres. Revise el mensaje que recibió.";
    setErrores(nuevos);
    if (nuevos.correo || nuevos.codigo) return;
    setCargando(true);
    const sb = supabase();
    // Código de un solo uso (solo números) o código fijo de administrador.
    let ok = false;
    let ultimo: { message?: string } | null = null;
    try {
      if (/^\d{6,10}$/.test(codigo)) {
        ultimo = (await sb.auth.verifyOtp({ email, token: codigo, type: "email" })).error;
        ok = !ultimo;
      }
      if (!ok) {
        ultimo = (await sb.auth.signInWithPassword({ email, password: codigo })).error;
        ok = !ultimo;
      }
    } catch (err) {
      ultimo = err as { message?: string };
    }
    setCargando(false);
    if (!ok) {
      return setError(
        /fetch|network/i.test(ultimo?.message ?? "")
          ? "Sin conexión. Revise su internet e intente de nuevo."
          : "El código no es válido o ya venció. Pida uno nuevo a su supervisor.",
      );
    }
    window.location.href = "/";
  }

  async function enviarCorreo(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const eCorreo = errorCorreo(email);
    setErrores(eCorreo ? { correo: eCorreo } : {});
    if (eCorreo) return;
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
    setErrores({});
    setEnviado(false);
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
        <h1 aria-label="Blue Medical · CRM CAS"><Marca className="scale-125 origin-left" /></h1>
        <p className="mt-1 text-sm text-slate-600">Contact center · Blue Medical</p>

        {modo === "codigo" && (
          <form onSubmit={entrarConCodigo} className="mt-6 space-y-4" noValidate>
            <p className="text-sm text-slate-700">
              Entre con el <strong>código de acceso</strong> que le envió su supervisor. Si le enviaron un enlace,
              solo ábralo.
            </p>
            <Campo etiqueta="Correo de trabajo" obligatorio error={errores.correo}>
              <Entrada
                type="email" name="email" autoComplete="email" autoFocus inputMode="email"
                placeholder={`nombre${DOMINIO}`} value={correo}
                onChange={(e) => {
                  setCorreo(e.target.value);
                  if (errores.correo) setErrores((x) => ({ ...x, correo: undefined }));
                }}
              />
            </Campo>
            <Campo etiqueta="Código de acceso" obligatorio error={errores.codigo}>
              <Entrada
                type="password" autoComplete="current-password" placeholder="Código del mensaje" maxLength={72}
                className="tabular text-lg tracking-widest"
                value={codigo}
                onChange={(e) => {
                  setCodigo(e.target.value.trim());
                  if (errores.codigo) setErrores((x) => ({ ...x, codigo: undefined }));
                }}
              />
            </Campo>
            {error && <Aviso tipo="error">{error}</Aviso>}
            <Boton type="submit" tamano="lg" className="w-full" cargando={cargando}>Entrar</Boton>
            <p className="text-xs text-slate-600">
              ¿No tiene código? Pídalo a su supervisor o al administrador del CRM. No se usan contraseñas.
            </p>
            <button type="button" className={BOTON_TEXTO} onClick={() => cambiarModo("correo")}>
              Recibir enlace por correo
            </button>
          </form>
        )}

        {modo === "correo" && !enviado && (
          <form onSubmit={enviarCorreo} className="mt-6 space-y-4" noValidate>
            <Campo etiqueta="Correo de trabajo" obligatorio ayuda={`Solo correos ${DOMINIO}.`} error={errores.correo}>
              <Entrada
                type="email" name="email" autoComplete="email" autoFocus inputMode="email"
                placeholder={`nombre${DOMINIO}`} value={correo}
                onChange={(e) => {
                  setCorreo(e.target.value);
                  if (errores.correo) setErrores({});
                }}
              />
            </Campo>
            {error && <Aviso tipo="error">{error}</Aviso>}
            <Boton type="submit" tamano="lg" className="w-full" cargando={cargando}>Enviar enlace</Boton>
            <button type="button" className={BOTON_TEXTO} onClick={() => cambiarModo("codigo")}>
              Entrar con código
            </button>
          </form>
        )}

        {modo === "correo" && enviado && (
          <div className="mt-6 space-y-4">
            <Aviso tipo="exito">
              Enviamos un enlace a <strong>{email}</strong>. Ábralo desde este mismo navegador.
            </Aviso>
            <button type="button" className={BOTON_TEXTO} onClick={() => cambiarModo("codigo")}>
              Entrar con código
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
