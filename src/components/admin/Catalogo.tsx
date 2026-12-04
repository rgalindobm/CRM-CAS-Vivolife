"use client";

// Catálogos que administra el admin: resultados de llamada y motivos.
import { useState } from "react";
import type { FormEvent } from "react";
import {
  Aviso, Boton, Campo, Cargando, Casilla, Entrada, Insignia, Modal, Selector, Tabla, Tarjeta, Td, Th, Vacio, cx, useAvisar,
} from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { CATEGORIAS } from "@/lib/formato";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Categoria } from "@/lib/tipos";
import { codigoError, mensajeAdmin } from "./errores";

/** Nombre para comparar: sin mayúsculas ni espacios en los extremos (igual que el índice único del servidor). */
const claveNombre = (t: string) => t.trim().toLowerCase();

export type TipoCatalogo = "resultados" | "motivos";

/** Fila de crm_resultados o crm_motivos (los motivos no traen categoría ni "requiere motivo"). */
interface Fila {
  id: string;
  nombre: string;
  activo: boolean;
  orden: number;
  categoria?: Categoria;
  requiere_motivo?: boolean;
  requiere_fecha?: boolean;
}

interface Borrador {
  id: string | null;
  nombre: string;
  categoria: Categoria;
  requiere_motivo: boolean;
  requiere_fecha: boolean;
  orden: string;
  activo: boolean;
}

const CONFIG: Record<TipoCatalogo, {
  tabla: string; columnas: string; titulo: string; singular: string; nuevo: string; repetido: string; vacio: string;
  inactivo: string;
}> = {
  resultados: {
    tabla: "crm_resultados",
    columnas: "id, nombre, categoria, requiere_motivo, requiere_fecha, activo, orden",
    titulo: "Resultados de llamada",
    singular: "resultado",
    nuevo: "Agregar resultado",
    repetido: "Ya existe un resultado con ese nombre (sin importar mayúsculas). Use otro nombre o edite el existente.",
    vacio: "Todavía no hay resultados de llamada",
    inactivo: "Un resultado inactivo deja de aparecer al registrar llamadas. Las llamadas ya registradas lo conservan.",
  },
  motivos: {
    tabla: "crm_motivos",
    columnas: "id, nombre, activo, orden",
    titulo: "Motivos",
    singular: "motivo",
    nuevo: "Agregar motivo",
    repetido: "Ya existe un motivo con ese nombre (sin importar mayúsculas). Use otro nombre o edite el existente.",
    vacio: "Todavía no hay motivos",
    inactivo: "Un motivo inactivo deja de aparecer al registrar llamadas. Las llamadas ya registradas lo conservan.",
  },
};

const EN_USO = "No se puede eliminar porque ya se usó en gestiones; desactívelo.";
const CATEGORIAS_ORDEN = Object.keys(CATEGORIAS) as Categoria[];

/** Resultados finales: el servidor nunca les pide fecha de próximo contacto (el compromiso pide su propia fecha). */
const SIN_FECHA_PROXIMA: Categoria[] = ["compromiso", "exito", "actualizo_pago", "no_interesado", "cancelado", "no_contactar"];

const AYUDA_FECHA =
  "Si está marcada, el ejecutivo debe indicar fecha y hora del próximo contacto al registrar este resultado. " +
  "Los resultados finales (pagó, no interesado, cancelado, no contactar) nunca la piden.";

/** Lo que se muestra en la columna «Exige fecha de próximo contacto». */
function exigeFecha(f: Fila): "Sí" | "No" | "No aplica" {
  if (f.categoria && SIN_FECHA_PROXIMA.includes(f.categoria)) return "No aplica";
  return f.categoria === "seguimiento" || f.requiere_fecha ? "Sí" : "No";
}

export function Catalogo({ tipo }: { tipo: TipoCatalogo }) {
  const cfg = CONFIG[tipo];
  const esResultados = tipo === "resultados";
  const avisar = useAvisar();
  const [borrador, setBorrador] = useState<Borrador | null>(null);
  const [porEliminar, setPorEliminar] = useState<Fila | null>(null);
  const [cambiando, setCambiando] = useState<string | null>(null);

  const { datos: filas, cargando, error, recargar } = useDatos(async () => {
    const { data, error } = await supabase().from(cfg.tabla).select(cfg.columnas).order("orden").order("nombre");
    if (error) throw error;
    return data as unknown as Fila[];
  }, [tipo]);

  function abrirNuevo() {
    const mayor = (filas ?? []).reduce((m, f) => Math.max(m, f.orden), 0);
    setBorrador({
      id: null, nombre: "", categoria: "contactado", requiere_motivo: false, requiere_fecha: false,
      // El orden máximo permitido es 9999.
      orden: String(Math.min(mayor + 10, 9999)), activo: true,
    });
  }

  function abrirEditar(f: Fila) {
    setBorrador({
      id: f.id,
      nombre: f.nombre,
      categoria: f.categoria ?? "contactado",
      requiere_motivo: f.requiere_motivo ?? false,
      requiere_fecha: f.requiere_fecha ?? false,
      orden: String(f.orden),
      activo: f.activo,
    });
  }

  async function cambiarActivo(f: Fila) {
    setCambiando(f.id);
    const { error } = await supabase().from(cfg.tabla).update({ activo: !f.activo }).eq("id", f.id);
    setCambiando(null);
    if (error) return avisar(mensajeAdmin(error, mensajeError), "error");
    avisar(f.activo ? `«${f.nombre}» quedó inactivo` : `«${f.nombre}» quedó activo`, "exito");
    recargar();
  }

  function acciones(f: Fila, compactas = false) {
    return (
      <>
        <Boton variante="secundario" tamano="sm" className={compactas ? "px-2.5" : undefined} onClick={() => abrirEditar(f)}>Editar</Boton>
        <Boton
          variante={f.activo ? "fantasma" : "secundario"} tamano="sm" className={compactas ? "min-w-22 px-2.5" : "min-w-24"}
          cargando={cambiando === f.id} onClick={() => cambiarActivo(f)}
        >
          {f.activo ? "Desactivar" : "Activar"}
        </Boton>
        <Boton
          variante="fantasma" tamano="sm" className={cx("text-red-700 hover:bg-red-50", compactas && "px-2.5")}
          onClick={() => setPorEliminar(f)}
        >
          Eliminar
        </Boton>
      </>
    );
  }

  return (
    <>
      <Tarjeta
        titulo={cfg.titulo}
        accion={<Boton tamano="sm" onClick={abrirNuevo}>{cfg.nuevo}</Boton>}
      >
        {error && <Aviso tipo="error" className="mb-3">{error}</Aviso>}
        {!filas && cargando && <Cargando />}
        {filas && filas.length === 0 && <Vacio titulo={cfg.vacio}>Use el botón «{cfg.nuevo}».</Vacio>}
        {filas && filas.length > 0 && (
          <>
            {/* Escritorio ancho: tabla */}
            <div className="hidden xl:block">
              <Tabla className="shadow-none">
                <thead>
                  <tr>
                    <Th className="w-16">Orden</Th>
                    <Th>Nombre</Th>
                    {esResultados && <Th>Categoría</Th>}
                    {esResultados && <Th>Reglas</Th>}
                    <Th>Estado</Th>
                    <Th className="text-right">Acciones</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filas.map((f) => {
                    const cat = f.categoria ? CATEGORIAS[f.categoria] : undefined;
                    return (
                      <tr key={f.id} className={f.activo ? undefined : "bg-slate-50/70"}>
                        <Td className="tabular text-slate-600">{f.orden}</Td>
                        <Td className={cx("break-words font-medium", f.activo ? "text-slate-900" : "text-slate-600")}>{f.nombre}</Td>
                        {esResultados && (
                          <Td>{cat ? <Insignia tono={cat.tono}>{cat.etiqueta}</Insignia> : (f.categoria ?? "—")}</Td>
                        )}
                        {esResultados && (
                          <Td className="whitespace-nowrap text-xs">
                            <span className="block">Pide motivo: <strong className="font-semibold">{f.requiere_motivo ? "Sí" : "No"}</strong></span>
                            <span className="block" title={AYUDA_FECHA}>
                              Pide fecha: <strong className="font-semibold">{exigeFecha(f)}</strong>
                            </span>
                          </Td>
                        )}
                        <Td><Insignia tono={f.activo ? "verde" : "gris"}>{f.activo ? "Activo" : "Inactivo"}</Insignia></Td>
                        <Td>
                          <div className="flex flex-nowrap justify-end gap-1.5">{acciones(f, true)}</div>
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Tabla>
            </div>

            {/* Móvil y pantallas medianas: tarjetas */}
            <ul className="grid gap-3 md:grid-cols-2 xl:hidden">
              {filas.map((f) => {
                const cat = f.categoria ? CATEGORIAS[f.categoria] : undefined;
                return (
                  <li key={f.id} className={cx("rounded-xl p-4 ring-1 ring-slate-200", f.activo ? "bg-white" : "bg-slate-50")}>
                    <div className="flex items-start justify-between gap-3">
                      <p className={cx("min-w-0 font-semibold", f.activo ? "text-slate-900" : "text-slate-600")}>{f.nombre}</p>
                      <span className="tabular shrink-0 text-xs text-slate-600">Orden {f.orden}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {cat && <Insignia tono={cat.tono}>{cat.etiqueta}</Insignia>}
                      <Insignia tono={f.activo ? "verde" : "gris"}>{f.activo ? "Activo" : "Inactivo"}</Insignia>
                    </div>
                    {esResultados && (
                      <dl className="mt-3 space-y-1 text-sm">
                        <div className="flex justify-between gap-3"><dt className="text-slate-600">Requiere motivo</dt><dd>{f.requiere_motivo ? "Sí" : "No"}</dd></div>
                        <div className="flex justify-between gap-3"><dt className="text-slate-600">Exige fecha de próximo contacto</dt><dd>{exigeFecha(f)}</dd></div>
                      </dl>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">{acciones(f)}</div>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-xs text-slate-600">
              {filas.length} en total · {filas.filter((f) => f.activo).length} activos. {cfg.inactivo}
            </p>
          </>
        )}
      </Tarjeta>

      {borrador && (
        <ModalEdicion
          key={borrador.id ?? "nuevo"}
          tipo={tipo}
          inicial={borrador}
          existentes={(filas ?? []).filter((f) => f.id !== borrador.id).map((f) => f.nombre)}
          onCerrar={() => setBorrador(null)}
          onGuardado={() => {
            setBorrador(null);
            recargar();
          }}
        />
      )}

      {porEliminar && (
        <ModalEliminar
          key={porEliminar.id}
          tipo={tipo}
          fila={porEliminar}
          onCerrar={() => setPorEliminar(null)}
          onHecho={() => {
            setPorEliminar(null);
            recargar();
          }}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------- Agregar / editar
function ModalEdicion({ tipo, inicial, existentes, onCerrar, onGuardado }: {
  tipo: TipoCatalogo; inicial: Borrador; existentes: string[]; onCerrar: () => void; onGuardado: () => void;
}) {
  const cfg = CONFIG[tipo];
  const esResultados = tipo === "resultados";
  const avisar = useAvisar();
  const [b, setB] = useState<Borrador>(inicial);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idForm = `form-${tipo}`;
  const finalSinFecha = esResultados && SIN_FECHA_PROXIMA.includes(b.categoria);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    const nombre = b.nombre.trim();
    const orden = Number(b.orden);
    if (!nombre) return setError("Escriba el nombre.");
    if (existentes.some((x) => claveNombre(x) === claveNombre(nombre))) return setError(cfg.repetido);
    if (b.orden.trim() === "" || !Number.isInteger(orden) || orden < 0 || orden > 9999) {
      return setError("El orden debe ser un número entero entre 0 y 9999.");
    }
    setError(null);
    setGuardando(true);
    const valores: Record<string, string | number | boolean> = esResultados
      ? {
          nombre, categoria: b.categoria, requiere_motivo: b.requiere_motivo,
          // Los resultados finales nunca piden fecha: se guarda en «No».
          requiere_fecha: SIN_FECHA_PROXIMA.includes(b.categoria) ? false : b.requiere_fecha,
          orden, activo: b.activo,
        }
      : { nombre, orden, activo: b.activo };
    const consulta = b.id
      ? supabase().from(cfg.tabla).update(valores).eq("id", b.id)
      : supabase().from(cfg.tabla).insert(valores);
    const { error: err } = await consulta;
    setGuardando(false);
    if (err) return setError(codigoError(err) === "23505" ? cfg.repetido : mensajeAdmin(err, mensajeError));
    avisar(b.id ? "Cambios guardados" : `Se agregó el ${cfg.singular}`, "exito");
    onGuardado();
  }

  return (
    <Modal
      abierto
      titulo={b.id ? `Editar ${cfg.singular}` : cfg.nuevo}
      onCerrar={onCerrar}
      pie={
        <>
          <Boton variante="secundario" onClick={onCerrar}>Cancelar</Boton>
          <Boton type="submit" form={idForm} cargando={guardando}>Guardar</Boton>
        </>
      }
    >
      <form id={idForm} onSubmit={guardar} className="space-y-4" noValidate>
        <Campo etiqueta="Nombre" obligatorio ayuda={esResultados ? "Así lo ve el ejecutivo al registrar la llamada." : undefined}>
          <Entrada
            value={b.nombre} onChange={(e) => setB({ ...b, nombre: e.target.value })}
            maxLength={80} autoComplete="off" autoFocus required
          />
        </Campo>

        {esResultados && (
          <>
            <Campo etiqueta="Categoría" obligatorio ayuda="Define cómo cuenta en el dashboard y qué reglas aplica.">
              <Selector value={b.categoria} onChange={(e) => setB({ ...b, categoria: e.target.value as Categoria })}>
                {CATEGORIAS_ORDEN.map((c) => <option key={c} value={c}>{CATEGORIAS[c].etiqueta}</option>)}
              </Selector>
            </Campo>
            <Casilla
              etiqueta="Requiere motivo (el ejecutivo debe elegir un motivo al usar este resultado)"
              checked={b.requiere_motivo}
              onChange={(e) => setB({ ...b, requiere_motivo: e.target.checked })}
            />
            <div>
              <Casilla
                etiqueta="Exige fecha de próximo contacto"
                checked={!finalSinFecha && b.requiere_fecha}
                disabled={finalSinFecha}
                onChange={(e) => setB({ ...b, requiere_fecha: e.target.checked })}
              />
              <p className="mt-1 text-xs text-slate-500">
                {AYUDA_FECHA}
                {finalSinFecha && " Esta categoría es final, así que no la pide."}
                {b.categoria === "seguimiento" && " La categoría «Seguimiento agendado» siempre la pide."}
              </p>
              <p className="mt-1 text-xs text-slate-500">El comentario es siempre obligatorio, con cualquier resultado.</p>
            </div>
          </>
        )}

        <Campo etiqueta="Orden" obligatorio ayuda="Los números más bajos aparecen primero en la lista." className="max-w-40">
          <Entrada
            type="number" inputMode="numeric" min={0} max={9999} step={1}
            value={b.orden} onChange={(e) => setB({ ...b, orden: e.target.value })} required
          />
        </Campo>

        <Casilla
          etiqueta="Activo (disponible al registrar llamadas)"
          checked={b.activo}
          onChange={(e) => setB({ ...b, activo: e.target.checked })}
        />

        {error && <Aviso tipo="error">{error}</Aviso>}
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- Eliminar (solo si nunca se usó)
function ModalEliminar({ tipo, fila, onCerrar, onHecho }: {
  tipo: TipoCatalogo; fila: Fila; onCerrar: () => void; onHecho: () => void;
}) {
  const cfg = CONFIG[tipo];
  const avisar = useAvisar();
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enUso, setEnUso] = useState(false);

  async function eliminar() {
    setTrabajando(true);
    setError(null);
    const { error: err } = await supabase().from(cfg.tabla).delete().eq("id", fila.id);
    setTrabajando(false);
    if (err) {
      const usado = codigoError(err) === "23503";
      setEnUso(usado);
      return setError(usado ? EN_USO : mensajeError(err));
    }
    avisar(`Se eliminó «${fila.nombre}»`, "exito");
    onHecho();
  }

  async function desactivar() {
    setTrabajando(true);
    const { error: err } = await supabase().from(cfg.tabla).update({ activo: false }).eq("id", fila.id);
    setTrabajando(false);
    if (err) return setError(mensajeError(err));
    avisar(`«${fila.nombre}» quedó inactivo`, "exito");
    onHecho();
  }

  return (
    <Modal
      abierto
      titulo={`Eliminar ${cfg.singular}`}
      onCerrar={onCerrar}
      pie={
        enUso ? (
          <>
            <Boton variante="secundario" onClick={onCerrar}>Cerrar</Boton>
            {fila.activo && <Boton cargando={trabajando} onClick={desactivar}>Desactivar</Boton>}
          </>
        ) : (
          <>
            <Boton variante="secundario" onClick={onCerrar}>Cancelar</Boton>
            <Boton variante="peligro" cargando={trabajando} onClick={eliminar}>Sí, eliminar</Boton>
          </>
        )
      }
    >
      <p className="text-sm text-slate-700">
        ¿Eliminar <strong>«{fila.nombre}»</strong>? Solo se puede eliminar si nunca se usó en una gestión; si ya se usó,
        desactívelo.
        {tipo === "resultados" && " Al eliminarlo también se quita de las campañas donde esté marcado."}
      </p>
      {error && <Aviso tipo="error" className="mt-3">{error}</Aviso>}
      {enUso && !fila.activo && <p className="mt-3 text-sm text-slate-600">Este {cfg.singular} ya está inactivo.</p>}
    </Modal>
  );
}
