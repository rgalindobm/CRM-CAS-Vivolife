"use client";

// Componentes de interfaz compartidos. Botones grandes, pocos clics.
import { Fragment, cloneElement, createContext, isValidElement, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";

export function cx(...c: (string | false | null | undefined)[]): string {
  return c.filter(Boolean).join(" ");
}

// ---------------------------------------------------------------- Botón
type Variante = "primario" | "secundario" | "peligro" | "exito" | "fantasma";
type Tamano = "sm" | "md" | "lg";

const VARIANTES: Record<Variante, string> = {
  primario: "bg-blue-600 text-white hover:bg-blue-700 active:bg-blue-800 focus-visible:outline-sky-500",
  secundario: "bg-white text-blue-600 ring-[1.5px] ring-inset ring-blue-600 hover:bg-blue-50 active:bg-blue-100",
  peligro: "bg-red-600 text-white hover:bg-red-700 active:bg-red-800",
  exito: "bg-emerald-600 text-white hover:bg-emerald-700 active:bg-emerald-800",
  fantasma: "text-blue-600 hover:bg-blue-50 active:bg-blue-100",
};
const TAMANOS: Record<Tamano, string> = {
  // En pantallas táctiles (celular y tablet) todos los botones miden al menos 44 px de alto.
  // Solo se achican con mouse (pointer-fine) en pantallas anchas.
  sm: "min-h-11 px-3 py-1.5 text-sm sm:pointer-fine:min-h-9",
  md: "min-h-11 px-4 py-2.5 text-sm sm:pointer-fine:min-h-10",
  lg: "min-h-12 px-5 py-3.5 text-base",
};

export function Boton({
  variante = "primario", tamano = "md", cargando = false, className, children, disabled, type = "button", ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variante?: Variante; tamano?: Tamano; cargando?: boolean }) {
  return (
    <button
      type={type}
      disabled={disabled || cargando}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-full font-bold transition-colors",
        variante === "primario" && !disabled && !cargando && "sombra-cta",
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2",
        "disabled:cursor-not-allowed disabled:opacity-50",
        VARIANTES[variante], TAMANOS[tamano], className,
      )}
      {...props}
    >
      {cargando && <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />}
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- Contenedores
export function Tarjeta({ className, children, titulo, accion }: {
  className?: string; children: ReactNode; titulo?: ReactNode; accion?: ReactNode;
}) {
  return (
    <section className={cx("rounded-xl bg-white shadow-md", className)}>
      {(titulo || accion) && (
        <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <h2 className="text-lg font-black tracking-tight text-blue-800">{titulo}</h2>
          {accion}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function Encabezado({ titulo, descripcion, children }: {
  titulo: ReactNode; descripcion?: ReactNode; children?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-black tracking-tight text-blue-800">{titulo}</h1>
        {descripcion && <p className="mt-1 text-sm text-slate-600">{descripcion}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- Formularios
const CAMPO = "block min-h-12 w-full rounded-lg border-0 bg-white px-3.5 py-2.5 text-base text-slate-900 sm:pointer-fine:min-h-11 sm:text-sm ring-[1.5px] ring-inset ring-slate-300 placeholder:text-slate-400 aria-[invalid=true]:ring-2 aria-[invalid=true]:ring-red-600 focus:ring-2 focus:ring-inset focus:ring-blue-600 disabled:bg-slate-100 disabled:text-slate-500";

export function Campo({ etiqueta, ayuda, error, obligatorio, children, className }: {
  etiqueta: ReactNode; ayuda?: ReactNode; error?: ReactNode; obligatorio?: boolean; children: ReactNode; className?: string;
}) {
  const id = useId();
  const idAyuda = `${id}-ayuda`;
  const idError = `${id}-error`;
  // Si el contenido es un solo control, se le anuncia la ayuda o el error y se marca como inválido.
  const control = isValidElement<Record<string, unknown>>(children) && children.type !== Fragment
    ? cloneElement(children, {
        "aria-invalid": error ? true : (children.props["aria-invalid"] as boolean | undefined),
        "aria-describedby": [children.props["aria-describedby"], error ? idError : ayuda ? idAyuda : null]
          .filter(Boolean).join(" ") || undefined,
        "aria-required": obligatorio || undefined,
      })
    : children;
  return (
    <label className={cx("block", className)}>
      <span className="mb-1 block text-sm font-medium text-slate-700">
        {etiqueta}{obligatorio && <span className="text-red-700" aria-hidden> *</span>}
      </span>
      {control}
      {ayuda && !error && <span id={idAyuda} className="mt-1 block text-xs text-slate-600">{ayuda}</span>}
      {error && <span id={idError} role="alert" className="mt-1 block text-xs font-medium text-red-700">{error}</span>}
    </label>
  );
}

export function Entrada({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx(CAMPO, className)} {...props} />;
}

export function Selector({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cx(CAMPO, "pr-8", className)} {...props}>{children}</select>;
}

export function AreaTexto({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx(CAMPO, "min-h-20", className)} {...props} />;
}

export function Casilla({ etiqueta, className, ...props }: InputHTMLAttributes<HTMLInputElement> & { etiqueta: ReactNode }) {
  return (
    <label className={cx("flex min-h-11 items-center gap-2.5 text-sm text-slate-800 sm:pointer-fine:min-h-8 sm:gap-2", className)}>
      <input type="checkbox" className="h-5 w-5 shrink-0 rounded border-2 border-slate-300 text-sky-500 accent-sky-500 focus:ring-sky-500" {...props} />
      <span className="min-w-0">{etiqueta}</span>
    </label>
  );
}

// ---------------------------------------------------------------- Interruptor (encendido / apagado)
export function Interruptor({ activo, onCambio, etiqueta, disabled, oscuro = false, className }: {
  activo: boolean; onCambio: (nuevo: boolean) => void; etiqueta: ReactNode; disabled?: boolean; oscuro?: boolean; className?: string;
}) {
  return (
    <button
      type="button" role="switch" aria-checked={activo} disabled={disabled} onClick={() => onCambio(!activo)}
      className={cx(
        "flex min-h-11 items-center gap-3 rounded-md text-left text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50",
        oscuro ? "text-slate-200" : "text-slate-800", className,
      )}
    >
      <span
        aria-hidden
        className={cx("relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors", activo ? "bg-blue-600" : oscuro ? "bg-slate-600" : "bg-slate-300")}
      >
        <span className={cx("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all", activo ? "left-[22px]" : "left-0.5")} />
      </span>
      <span className="min-w-0">{etiqueta}</span>
    </button>
  );
}

// ---------------------------------------------------------------- Insignia
type Tono = "gris" | "azul" | "verde" | "ambar" | "rojo" | "morado";
const TONOS: Record<Tono, string> = {
  gris: "bg-slate-100 text-slate-600 ring-slate-200",
  azul: "bg-blue-50 text-blue-600 ring-blue-100",
  verde: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  ambar: "bg-amber-50 text-amber-800 ring-amber-200",
  rojo: "bg-red-50 text-red-700 ring-red-200",
  morado: "bg-sky-50 text-sky-700 ring-sky-200",
};

export function Insignia({ tono = "gris", children, className }: { tono?: Tono; children: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center whitespace-nowrap rounded-full px-3 py-1 text-xs font-bold ring-1 ring-inset", TONOS[tono], className)}>
      {children}
    </span>
  );
}

// ---------------------------------------------------------------- Indicador (número grande)
export function Indicador({ etiqueta, valor, detalle, tono }: {
  etiqueta: ReactNode; valor: ReactNode; detalle?: ReactNode; tono?: "verde" | "rojo" | "ambar";
}) {
  // Las cifras son argumento: en celeste. Solo cambian de color cuando el número es una alerta o un logro.
  const color = tono === "verde" ? "text-emerald-600" : tono === "rojo" ? "text-red-600" : tono === "ambar" ? "text-amber-500" : "text-sky-500";
  return (
    <div className="rounded-xl bg-white p-5 shadow-md">
      <p className="text-xs font-black uppercase tracking-wider text-blue-600">{etiqueta}</p>
      <p className={cx("tabular mt-1.5 text-3xl font-black leading-tight tracking-tight", color)}>{valor}</p>
      {detalle && <p className="mt-1 text-xs text-slate-600">{detalle}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- Tabla
export function Tabla({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx("relative overflow-x-auto rounded-xl bg-white ring-1 ring-slate-200", className)}>
      <table className="min-w-full divide-y divide-slate-200 text-sm">{children}</table>
    </div>
  );
}
export function Th({ children, className }: { children?: ReactNode; className?: string }) {
  return <th className={cx("whitespace-nowrap bg-blue-50 px-4 py-3 text-left text-xs font-black uppercase tracking-wider text-blue-600", className)}>{children}</th>;
}
export function Td({ children, className, colSpan }: { children?: ReactNode; className?: string; colSpan?: number }) {
  return <td colSpan={colSpan} className={cx("px-4 py-2.5 text-slate-800", className)}>{children}</td>;
}

// ---------------------------------------------------------------- Estados de pantalla
export function Cargando({ texto = "Cargando…" }: { texto?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-12 text-sm text-slate-600" role="status">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-blue-600" aria-hidden />
      {texto}
    </div>
  );
}

export function Vacio({ titulo, children }: { titulo: ReactNode; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
      <p className="text-sm font-semibold text-slate-800">{titulo}</p>
      {children && <div className="mt-1 text-sm text-slate-500">{children}</div>}
    </div>
  );
}

export function Aviso({ tipo = "info", children, className }: {
  tipo?: "info" | "exito" | "error" | "alerta"; children: ReactNode; className?: string;
}) {
  const estilos = {
    info: "bg-sky-50 text-blue-900 ring-sky-200",
    exito: "bg-emerald-50 text-slate-900 ring-emerald-200",
    error: "bg-red-50 text-slate-900 ring-red-200",
    alerta: "bg-amber-50 text-slate-900 ring-amber-200",
  }[tipo];
  return <div role={tipo === "error" ? "alert" : "status"} className={cx("rounded-xl px-4 py-3 text-sm leading-relaxed ring-1 ring-inset", estilos, className)}>{children}</div>;
}

// ---------------------------------------------------------------- Pestañas
export function Pestanas<T extends string>({ opciones, valor, onCambio, className }: {
  opciones: { valor: T; etiqueta: ReactNode; cuenta?: number }[]; valor: T; onCambio: (v: T) => void; className?: string;
}) {
  return (
    <div role="tablist" className={cx("flex flex-wrap gap-1 rounded-3xl bg-blue-50 p-1", className)}>
      {opciones.map((o) => (
        <button
          key={o.valor} role="tab" type="button" aria-selected={o.valor === valor} onClick={() => onCambio(o.valor)}
          className={cx(
            "min-h-11 rounded-full px-4 py-2 text-sm font-bold transition-colors sm:pointer-fine:min-h-9",
            o.valor === valor ? "bg-blue-600 text-white shadow-sm" : "text-blue-700 hover:bg-blue-100",
          )}
        >
          {o.etiqueta}
          {o.cuenta !== undefined && (
            <span className={cx("ml-2 rounded-full px-2 py-0.5 text-xs", o.valor === valor ? "bg-white/20 text-white" : "bg-blue-100 text-blue-700")}>
              {o.cuenta}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- Modal
// Último elemento enfocado FUERA de un diálogo: a él vuelve el foco al cerrar el modal
// (aunque un campo del modal tome el foco solo con autoFocus antes de que el modal lo guarde).
let ultimoFocoFuera: HTMLElement | null = null;
if (typeof document !== "undefined") {
  document.addEventListener("focusin", (e) => {
    const el = e.target as HTMLElement | null;
    if (el && !el.closest?.('[role="dialog"]')) ultimoFocoFuera = el;
  }, true);
}

export function Modal({ abierto, titulo, onCerrar, children, pie, ancho = "max-w-lg" }: {
  abierto: boolean; titulo: ReactNode; onCerrar: () => void; children: ReactNode; pie?: ReactNode; ancho?: string;
}) {
  const idTitulo = useId();
  const caja = useRef<HTMLDivElement>(null);
  const cerrarRef = useRef(onCerrar);
  useEffect(() => { cerrarRef.current = onCerrar; }, [onCerrar]);

  useEffect(() => {
    if (!abierto) return;
    // Guarda el foco anterior, lo pasa al diálogo y lo mantiene dentro mientras está abierto.
    const activo = document.activeElement as HTMLElement | null;
    const previo = activo && !caja.current?.contains(activo) && activo !== document.body ? activo : ultimoFocoFuera;
    const enfocables = () => Array.from(
      caja.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ) ?? [],
    ).filter((el) => el.offsetParent !== null || el === document.activeElement);
    const yaDentro = activo && caja.current?.contains(activo) ? activo : null;
    const inicial = yaDentro ?? caja.current?.querySelector<HTMLElement>("[autofocus], [data-autofocus]")
      ?? enfocables().find((el) => el.getAttribute("aria-label") !== "Cerrar")
      ?? caja.current;
    inicial?.focus();
    const desbordeAnterior = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); cerrarRef.current(); return; }
      if (e.key !== "Tab") return;
      const lista = enfocables();
      if (lista.length === 0) { e.preventDefault(); caja.current?.focus(); return; }
      const primero = lista[0];
      const ultimo = lista[lista.length - 1];
      const actual = document.activeElement;
      if (e.shiftKey && (actual === primero || !caja.current?.contains(actual))) { e.preventDefault(); ultimo.focus(); }
      else if (!e.shiftKey && (actual === ultimo || !caja.current?.contains(actual))) { e.preventDefault(); primero.focus(); }
    };
    document.addEventListener("keydown", tecla);
    return () => {
      document.removeEventListener("keydown", tecla);
      document.body.style.overflow = desbordeAnterior;
      if (previo && document.contains(previo)) previo.focus();
    };
  }, [abierto]);
  if (!abierto) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-blue-900/45 p-4 backdrop-blur-[3px] sm:items-center" onMouseDown={onCerrar}>
      <div
        ref={caja} tabIndex={-1}
        role="dialog" aria-modal="true" aria-labelledby={idTitulo}
        className={cx("flex max-h-[calc(100dvh-2rem)] w-full flex-col rounded-xl bg-white shadow-xl outline-none", ancho)}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 py-1.5 pl-5 pr-2">
          <h2 id={idTitulo} className="min-w-0 text-base font-semibold text-slate-900">{titulo}</h2>
          <button
            type="button" onClick={onCerrar} aria-label="Cerrar"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            ✕
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
        {pie && <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-slate-100 px-5 py-3.5">{pie}</footer>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Paginación
export function Paginacion({ pagina, porPagina, total, onCambio }: {
  pagina: number; porPagina: number; total: number; onCambio: (p: number) => void;
}) {
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  if (total <= porPagina) return <p className="mt-3 text-xs text-slate-600">{total} registros</p>;
  return (
    <div className="mt-3 flex items-center justify-between gap-3 text-sm text-slate-600">
      <span>{total} registros · página {pagina} de {paginas}</span>
      <div className="flex gap-2">
        <Boton variante="secundario" tamano="sm" disabled={pagina <= 1} onClick={() => onCambio(pagina - 1)}>Anterior</Boton>
        <Boton variante="secundario" tamano="sm" disabled={pagina >= paginas} onClick={() => onCambio(pagina + 1)}>Siguiente</Boton>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Avisos flotantes
type Mensaje = { id: number; texto: string; tipo: "exito" | "error" | "info" };
const ContextoAvisos = createContext<(texto: string, tipo?: Mensaje["tipo"]) => void>(() => {});

/** const avisar = useAvisar(); avisar("Guardado", "exito") */
export function useAvisar() {
  return useContext(ContextoAvisos);
}

export function ProveedorAvisos({ children }: { children: ReactNode }) {
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const avisar = useCallback((texto: string, tipo: Mensaje["tipo"] = "info") => {
    const id = Date.now() + Math.random();
    setMensajes((m) => [...m, { id, texto, tipo }]);
    setTimeout(() => setMensajes((m) => m.filter((x) => x.id !== id)), tipo === "error" ? 7000 : 3500);
  }, []);
  const valor = useMemo(() => avisar, [avisar]);
  return (
    <ContextoAvisos.Provider value={valor}>
      {children}
      {/* Arriba al centro: no tapa la barra de «Guardar gestión» ni los botones de abajo. */}
      <div className="pointer-events-none fixed left-1/2 top-3 z-[60] flex w-96 max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-col gap-2" aria-live="polite">
        {mensajes.map((m) => (
          <div
            key={m.id}
            role={m.tipo === "error" ? "alert" : "status"}
            className={cx(
              "pointer-events-auto rounded-3xl px-5 py-3 text-sm font-bold text-white shadow-lg",
              m.tipo === "exito" ? "bg-emerald-700" : m.tipo === "error" ? "bg-red-700" : "bg-slate-900",
            )}
          >
            {m.texto}
          </div>
        ))}
      </div>
    </ContextoAvisos.Provider>
  );
}
