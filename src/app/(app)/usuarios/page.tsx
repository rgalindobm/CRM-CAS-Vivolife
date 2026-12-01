"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { SoloRol } from "@/components/SoloRol";
import {
  Aviso, Boton, Campo, Cargando, Encabezado, Entrada, Insignia, Modal, Selector, Tabla, Tarjeta, Td, Th, Vacio, useAvisar,
} from "@/components/ui";
import { codigoError } from "@/components/admin/errores";
import { BotonGenerarAcceso } from "@/components/admin/ModalAcceso";
import { useDatos } from "@/lib/datos";
import { ROLES } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Rol, Usuario } from "@/lib/tipos";

const CORREO_VALIDO = /^[^@\s]+@mibluemedical\.com$/;
const ROLES_ORDEN: Rol[] = ["asesor", "supervisor", "admin"];

const DESCRIPCION_ROLES: Record<Rol, string> = {
  asesor: "ve y registra solo sus contactos asignados.",
  supervisor: "ve todo, carga bases, asigna, exporta, maneja cupones y ve el avance por asesor.",
  admin: "todo lo anterior, más campañas, usuarios, resultados y motivos.",
};

const TONO_ROL: Record<Rol, "gris" | "azul" | "morado"> = { asesor: "gris", supervisor: "azul", admin: "morado" };

export default function PaginaUsuarios() {
  return (
    <SoloRol roles={["supervisor", "admin"]}>
      <Usuarios />
    </SoloRol>
  );
}

function Usuarios() {
  const { perfil, esAdmin } = usePerfil();
  const avisar = useAvisar();
  const [editando, setEditando] = useState<Usuario | null>(null);
  const [cambiando, setCambiando] = useState<string | null>(null);

  const { datos: usuarios, cargando, error, recargar } = useDatos(async () => {
    const { data, error } = await supabase()
      .from("crm_usuarios")
      .select("id, email, nombre, rol, activo, auth_user_id, creado_en")
      .order("nombre");
    if (error) throw error;
    return data as Usuario[];
  }, []);

  async function cambiarActivo(u: Usuario) {
    setCambiando(u.id);
    const { error } = await supabase().from("crm_usuarios").update({ activo: !u.activo }).eq("id", u.id);
    setCambiando(null);
    if (error) return avisar(mensajeError(error), "error");
    avisar(u.activo ? `${u.nombre} ya no tiene acceso` : `${u.nombre} tiene acceso de nuevo`, "exito");
    recargar();
  }

  const activos = usuarios?.filter((u) => u.activo).length ?? 0;

  return (
    <>
      <Encabezado
        titulo="Usuarios y roles"
        descripcion={
          esAdmin
            ? "Quién puede entrar al CRM y qué puede hacer. Solo se aceptan correos @mibluemedical.com."
            : "Genere aquí el acceso de los asesores. Solo un administrador agrega usuarios o cambia roles."
        }
      />

      <ul className="mb-5 grid gap-2 text-sm text-slate-700 sm:grid-cols-3">
        {ROLES_ORDEN.map((r) => (
          <li key={r} className="rounded-lg bg-white px-4 py-3 ring-1 ring-slate-200">
            <strong className="text-slate-900">{ROLES[r]}:</strong> {DESCRIPCION_ROLES[r]}
          </li>
        ))}
      </ul>

      {esAdmin && <FormularioAgregar onAgregado={recargar} />}

      <Aviso tipo="info" className="mt-5">
        <strong>Cómo entra cada persona:</strong> pulse <em>Generar acceso</em> y envíele el mensaje por Teams o WhatsApp.
        Trae un enlace y un código de un solo uso (vencen en 1 hora). No se usan contraseñas ni correo.
      </Aviso>

      <div className="mt-5">
        {error && <Aviso tipo="error" className="mb-3">{error}</Aviso>}
        {!usuarios && cargando && <Cargando />}
        {usuarios && usuarios.length === 0 && <Vacio titulo="Todavía no hay usuarios">Agregue el primero con el formulario de arriba.</Vacio>}
        {usuarios && usuarios.length > 0 && (
          <>
            <Tabla>
              <thead>
                <tr>
                  <Th>Nombre</Th>
                  <Th>Correo</Th>
                  <Th>Rol</Th>
                  <Th>Estado</Th>
                  <Th>Ya ingresó</Th>
                  <Th className="text-right">Acciones</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {usuarios.map((u) => {
                  const soyYo = u.id === perfil.id;
                  return (
                    <tr key={u.id} className={u.activo ? undefined : "bg-slate-50/70"}>
                      <Td className="font-medium text-slate-900">
                        {u.nombre}
                        {soyYo && <span className="ml-2 text-xs font-normal text-slate-500">(usted)</span>}
                      </Td>
                      <Td className="whitespace-nowrap">{u.email}</Td>
                      <Td><Insignia tono={TONO_ROL[u.rol]}>{ROLES[u.rol]}</Insignia></Td>
                      <Td>
                        <Insignia tono={u.activo ? "verde" : "rojo"}>{u.activo ? "Activo" : "Inactivo"}</Insignia>
                      </Td>
                      <Td>
                        {u.auth_user_id
                          ? <span className="text-slate-800">Sí</span>
                          : <span className="text-amber-700">Pendiente de primer ingreso</span>}
                      </Td>
                      <Td>
                        <div className="flex justify-end gap-2">
                          {(esAdmin || u.rol === "asesor") && <BotonGenerarAcceso usuario={u} />}
                          {esAdmin && <>
                          <Boton variante="secundario" tamano="sm" onClick={() => setEditando(u)}>Editar</Boton>
                          <Boton
                            variante={u.activo ? "fantasma" : "secundario"}
                            tamano="sm"
                            className="min-w-24"
                            disabled={soyYo}
                            title={soyYo ? "No puede desactivar su propio usuario" : undefined}
                            cargando={cambiando === u.id}
                            onClick={() => cambiarActivo(u)}
                          >
                            {u.activo ? "Desactivar" : "Activar"}
                          </Boton>
                          </>}
                        </div>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Tabla>
            <p className="mt-3 text-xs text-slate-500">
              {usuarios.length} usuarios · {activos} activos. Los usuarios no se borran: para quitar el acceso, desactívelos
              (su historial de llamadas se conserva).
            </p>
          </>
        )}
      </div>

      {editando && (
        <ModalEditar
          key={editando.id}
          usuario={editando}
          soyYo={editando.id === perfil.id}
          onCerrar={() => setEditando(null)}
          onGuardado={() => {
            setEditando(null);
            recargar();
          }}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------- Agregar
function FormularioAgregar({ onAgregado }: { onAgregado: () => void }) {
  const avisar = useAvisar();
  const [email, setEmail] = useState("");
  const [nombre, setNombre] = useState("");
  const [rol, setRol] = useState<Rol>("asesor");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [agregado, setAgregado] = useState<string | null>(null);

  async function agregar(e: FormEvent) {
    e.preventDefault();
    const correo = email.trim().toLowerCase();
    const nombreLimpio = nombre.trim();
    setAgregado(null);
    if (!CORREO_VALIDO.test(correo)) return setError("El correo debe ser @mibluemedical.com, sin espacios.");
    if (!nombreLimpio) return setError("Escriba el nombre de la persona.");
    setError(null);
    setGuardando(true);
    const { error: err } = await supabase().from("crm_usuarios").insert({ email: correo, nombre: nombreLimpio, rol });
    setGuardando(false);
    if (err) {
      return setError(codigoError(err) === "23505" ? "Ese correo ya está registrado" : mensajeError(err));
    }
    setEmail("");
    setNombre("");
    setRol("asesor");
    setAgregado(nombreLimpio);
    avisar("Usuario agregado", "exito");
    onAgregado();
  }

  return (
    <Tarjeta titulo="Agregar usuario">
      <form onSubmit={agregar} className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-[1.3fr_1.3fr_1fr_auto]" noValidate>
        <Campo etiqueta="Correo" obligatorio ayuda="Solo @mibluemedical.com">
          <Entrada
            type="email" value={email} onChange={(e) => setEmail(e.target.value)}
            placeholder="nombre@mibluemedical.com" autoComplete="off" autoCapitalize="none" spellCheck={false} required
          />
        </Campo>
        <Campo etiqueta="Nombre" obligatorio>
          <Entrada value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre y apellido" autoComplete="off" required />
        </Campo>
        <Campo etiqueta="Rol" obligatorio>
          <Selector value={rol} onChange={(e) => setRol(e.target.value as Rol)}>
            {ROLES_ORDEN.map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}
          </Selector>
        </Campo>
        <div className="sm:pt-6">
          <Boton type="submit" cargando={guardando} className="w-full whitespace-nowrap">Agregar usuario</Boton>
        </div>
      </form>
      {error && <Aviso tipo="error" className="mt-3">{error}</Aviso>}
      {agregado && !error && (
        <Aviso tipo="exito" className="mt-3">
          <strong>{agregado}</strong> ya está en la lista. La persona entra con su correo en la pantalla de inicio de sesión;
          recibirá un enlace. No se crea contraseña.
        </Aviso>
      )}
    </Tarjeta>
  );
}

// ---------------------------------------------------------------- Editar
function ModalEditar({ usuario, soyYo, onCerrar, onGuardado }: {
  usuario: Usuario; soyYo: boolean; onCerrar: () => void; onGuardado: () => void;
}) {
  const avisar = useAvisar();
  const [nombre, setNombre] = useState(usuario.nombre);
  const [rol, setRol] = useState<Rol>(usuario.rol);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    const nombreLimpio = nombre.trim();
    if (!nombreLimpio) return setError("Escriba el nombre de la persona.");
    setError(null);
    setGuardando(true);
    // En la fila propia nunca se envía el rol: nadie se quita a sí mismo el rol de administrador.
    const cambios = soyYo ? { nombre: nombreLimpio } : { nombre: nombreLimpio, rol };
    const { error: err } = await supabase().from("crm_usuarios").update(cambios).eq("id", usuario.id);
    setGuardando(false);
    if (err) return setError(mensajeError(err));
    avisar("Usuario actualizado", "exito");
    onGuardado();
  }

  return (
    <Modal
      abierto
      titulo="Editar usuario"
      onCerrar={onCerrar}
      pie={
        <>
          <Boton variante="secundario" onClick={onCerrar}>Cancelar</Boton>
          <Boton type="submit" form="form-editar-usuario" cargando={guardando}>Guardar</Boton>
        </>
      }
    >
      <form id="form-editar-usuario" onSubmit={guardar} className="space-y-4" noValidate>
        <Campo etiqueta="Correo" ayuda="El correo no se cambia. Si está mal, desactive este usuario y agregue uno nuevo.">
          <Entrada value={usuario.email} disabled readOnly />
        </Campo>
        <Campo etiqueta="Nombre" obligatorio>
          <Entrada value={nombre} onChange={(e) => setNombre(e.target.value)} autoComplete="off" autoFocus required />
        </Campo>
        <Campo
          etiqueta="Rol"
          obligatorio
          ayuda={soyYo ? "No puede cambiar su propio rol. Pídalo a otro administrador." : undefined}
        >
          <Selector value={rol} onChange={(e) => setRol(e.target.value as Rol)} disabled={soyYo}>
            {ROLES_ORDEN.map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}
          </Selector>
        </Campo>
        {error && <Aviso tipo="error">{error}</Aviso>}
      </form>
    </Modal>
  );
}
