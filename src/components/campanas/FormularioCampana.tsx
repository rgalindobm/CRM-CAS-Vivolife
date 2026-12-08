"use client";

// Crear y editar loops (solo admin). Una sola pantalla para ambos casos.
import { CLAVES_COLOR, COLORES_LOOP } from "@/lib/loops";
import type { ColorLoop } from "@/lib/tipos";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  AreaTexto, Aviso, Boton, Campo, Cargando, Casilla, Encabezado, Entrada, Insignia, Selector, Tarjeta, Vacio, useAvisar,
} from "@/components/ui";
import { recargarMisCampanas } from "@/lib/campanas";
import { useDatos } from "@/lib/datos";
import { CATEGORIAS, ESTADOS_CAMPANA, TIPOS_CAMPANA } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
import { mensajeError, supabase } from "@/lib/supabase/client";
import type { Campana, CampoExtra, EstadoCampana, Producto, Resultado, TipoCampana, Usuario } from "@/lib/tipos";
import { CLAVE_BLOQUEADA, TIPOS_CAMPO_EXTRA, claveDeEtiqueta, leerCampana } from "./datos";

interface DatosFormulario {
  campana: Campana | null;
  productos: Producto[];
  resultados: Resultado[];
  usuarios: Usuario[];
  resultadosCampana: string[];
  equipoCampana: string[];
}

interface CampoEditable {
  uid: number;
  /** Clave ya guardada (no cambia) o null si el campo es nuevo. */
  clave: string | null;
  etiqueta: string;
  tipo: CampoExtra["tipo"];
}

interface Valores {
  nombre: string;
  producto_id: string;
  tipo: TipoCampana | "";
  descripcion: string;
  fecha_inicio: string;
  fecha_fin: string;
  meta_diaria: string;
  meta_total: string;
  max_intentos: string;
  dias_entre_intentos: string;
  guion: string;
  comparte_base: string;
  usa_cupones: boolean;
  usa_refuerzo_whatsapp: boolean;
  estado: EstadoCampana;
}

type Accion = "borrador" | "guardar" | "activar";
type CampoConError = keyof Valores | "resultados" | "campos_extra";
type Errores = Partial<Record<CampoConError, string>>;

/**
 * Campos que se validan, en el orden en que aparecen en pantalla, con su nombre para el resumen de errores.
 * El id es el del control (o el del grupo) que se enfoca al fallar la validación.
 */
const CAMPOS_VALIDADOS: { campo: CampoConError; nombre: string }[] = [
  { campo: "nombre", nombre: "Nombre" },
  { campo: "producto_id", nombre: "Producto" },
  { campo: "tipo", nombre: "Tipo" },
  { campo: "fecha_fin", nombre: "Fecha de fin" },
  { campo: "meta_diaria", nombre: "Meta diaria" },
  { campo: "meta_total", nombre: "Meta total" },
  { campo: "max_intentos", nombre: "Máximo de intentos" },
  { campo: "dias_entre_intentos", nombre: "Días entre intentos" },
  { campo: "resultados", nombre: "Resultados disponibles" },
  { campo: "campos_extra", nombre: "Campos extra" },
];
const idCampo = (campo: CampoConError) => `campana-${campo.replace(/_/g, "-")}`;

/** Lleva la vista al campo y le pone el foco (o al grupo, si no es un control). */
function irACampo(campo: CampoConError) {
  const el = document.getElementById(idCampo(campo));
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.focus({ preventScroll: true });
}

const META_NO_VALIDA = "Use un número entero de 0 o más (deje vacío si no hay meta)";

function entero(texto: string): number | null {
  const t = texto.trim();
  if (!/^\d+$/.test(t)) return null;
  return Number(t);
}

export function FormularioCampana({ campanaId }: { campanaId?: string }) {
  const { datos, cargando, error } = useDatos<DatosFormulario | "no_existe">(async () => {
    const sb = supabase();
    const [resultados, usuarios, productos] = await Promise.all([
      sb.from("crm_resultados").select("*").order("orden").order("nombre"),
      sb.from("crm_usuarios").select("*").order("nombre"),
      sb.from("crm_productos").select("id, clave, nombre, activo").order("nombre"),
    ]);
    if (resultados.error) throw resultados.error;
    if (usuarios.error) throw usuarios.error;
    if (productos.error) throw productos.error;
    const base = {
      resultados: resultados.data as Resultado[],
      usuarios: usuarios.data as Usuario[],
      productos: productos.data as Producto[],
    };
    if (!campanaId) return { ...base, campana: null, resultadosCampana: [], equipoCampana: [] };

    const campana = await leerCampana(campanaId);
    if (!campana) return "no_existe";
    const [delaCampana, equipo] = await Promise.all([
      sb.from("crm_campana_resultados").select("resultado_id").eq("campana_id", campanaId),
      sb.from("crm_campana_equipo").select("usuario_id").eq("campana_id", campanaId),
    ]);
    if (delaCampana.error) throw delaCampana.error;
    if (equipo.error) throw equipo.error;
    return {
      ...base,
      campana,
      resultadosCampana: (delaCampana.data as { resultado_id: string }[]).map((r) => r.resultado_id),
      equipoCampana: (equipo.data as { usuario_id: string }[]).map((e) => e.usuario_id),
    };
  }, [campanaId ?? null]);

  const titulo = campanaId ? "Editar loop" : "Nuevo loop";

  if (error) return <><Encabezado titulo={titulo} /><Aviso tipo="error">{error}</Aviso></>;
  if (!datos || cargando) return <><Encabezado titulo={titulo} /><Cargando /></>;
  if (datos === "no_existe") {
    return <><Encabezado titulo={titulo} /><Vacio titulo="Loop no encontrada">Revise el enlace o vuelva a la lista de loops.</Vacio></>;
  }
  return <Formulario key={campanaId ?? "nueva"} datos={datos} />;
}

function Formulario({ datos }: { datos: DatosFormulario }) {
  const router = useRouter();
  const avisar = useAvisar();
  const { perfil } = usePerfil();
  const { campana } = datos;
  const esNueva = !campana;

  const [v, setV] = useState<Valores>(() => ({
    nombre: campana?.nombre ?? "",
    // Con un solo producto activo no hay nada que elegir.
    producto_id: campana?.producto_id ?? (datos.productos.filter((p) => p.activo).length === 1 ? datos.productos.filter((p) => p.activo)[0].id : ""),
    tipo: campana?.tipo ?? "",
    descripcion: campana?.descripcion ?? "",
    fecha_inicio: campana?.fecha_inicio ?? "",
    fecha_fin: campana?.fecha_fin ?? "",
    meta_diaria: campana?.meta_diaria?.toString() ?? "",
    meta_total: campana?.meta_total?.toString() ?? "",
    max_intentos: (campana?.max_intentos ?? 5).toString(),
    dias_entre_intentos: (campana?.dias_entre_intentos ?? 1).toString(),
    guion: campana?.guion ?? "",
    comparte_base: campana?.comparte_base ?? "",
    usa_cupones: campana?.usa_cupones ?? false,
    usa_refuerzo_whatsapp: campana?.usa_refuerzo_whatsapp ?? false,
    estado: campana?.estado ?? "borrador",
  }));
  const [resultados, setResultados] = useState<Set<string>>(
    () => new Set(esNueva ? datos.resultados.filter((r) => r.activo).map((r) => r.id) : datos.resultadosCampana),
  );
  const [equipo, setEquipo] = useState<Set<string>>(() => new Set(datos.equipoCampana));
  const [extras, setExtras] = useState<CampoEditable[]>(
    () => (campana?.campos_extra ?? []).map((c, i) => ({ uid: i, clave: c.clave, etiqueta: c.etiqueta, tipo: c.tipo ?? "texto" })),
  );
  const siguienteUid = useRef(campana?.campos_extra.length ?? 0);
  const [errores, setErrores] = useState<Errores>({});
  const [prioridad, setPrioridad] = useState((campana?.prioridad ?? 100).toString());
  const [color, setColor] = useState<ColorLoop | "">(campana?.color ?? "");
  const [errorGuardar, setErrorGuardar] = useState<string | null>(null);
  const [guardando, setGuardando] = useState<Accion | null>(null);

  // Se muestran los activos y, al editar, también los que el loop ya tenía aunque estén inactivos.
  const listaResultados = datos.resultados.filter((r) => r.activo || datos.resultadosCampana.includes(r.id));
  const listaUsuarios = datos.usuarios.filter((u) => u.activo || datos.equipoCampana.includes(u.id));
  const gruposEquipo: { titulo: string; ayuda?: string; usuarios: Usuario[] }[] = [
    { titulo: "Supervisores", usuarios: listaUsuarios.filter((u) => u.rol === "supervisor") },
    { titulo: "Ejecutivos", usuarios: listaUsuarios.filter((u) => u.rol === "asesor" && !u.es_sistema) },
    {
      titulo: "Canales agénticos",
      ayuda: "Agentes de voz o WhatsApp. Agréguelos para que el supervisor también pueda asignarles contactos a mano.",
      usuarios: listaUsuarios.filter((u) => u.es_sistema),
    },
    {
      titulo: "Administradores (opcional)",
      ayuda: "Ya ven y administran todas los loops. Agréguelos solo si también van a llamar en esta.",
      usuarios: listaUsuarios.filter((u) => u.rol === "admin"),
    },
  ];

  function cambiar<K extends keyof Valores>(campo: K, valor: Valores[K]) {
    setV((p) => ({ ...p, [campo]: valor }));
    if (errores[campo]) setErrores((p) => ({ ...p, [campo]: undefined }));
  }

  function alternar(conjunto: Set<string>, id: string): Set<string> {
    const s = new Set(conjunto);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    return s;
  }

  function agregarExtra() {
    const uid = siguienteUid.current++;
    setExtras((p) => [...p, { uid, clave: null, etiqueta: "", tipo: "texto" }]);
  }

  function cambiarExtra(uid: number, cambio: Partial<Pick<CampoEditable, "etiqueta" | "tipo">>) {
    setExtras((p) => p.map((c) => (c.uid === uid ? { ...c, ...cambio } : c)));
    if (errores.campos_extra) setErrores((p) => ({ ...p, campos_extra: undefined }));
  }

  /** Convierte la lista editable en los campos a guardar, o devuelve el motivo por el que no se puede. */
  function prepararExtras(): { campos: CampoExtra[]; error?: string } {
    const campos: CampoExtra[] = [];
    const claves = new Set<string>();
    for (const c of extras) {
      const etiqueta = c.etiqueta.trim();
      if (!etiqueta) return { campos, error: "Escriba la etiqueta de cada campo extra o quite los que estén vacíos." };
      const clave = c.clave ?? claveDeEtiqueta(etiqueta);
      if (!clave) return { campos, error: `La etiqueta «${etiqueta}» debe tener letras o números.` };
      if (claves.has(clave)) return { campos, error: `Hay dos campos extra iguales («${etiqueta}»). Cambie una de las etiquetas.` };
      if (CLAVE_BLOQUEADA.test(clave)) {
        return { campos, error: `Quite el campo «${etiqueta}»: el CRM no guarda números de tarjeta ni códigos de seguridad.` };
      }
      claves.add(clave);
      campos.push({ clave, etiqueta, tipo: c.tipo });
    }
    return { campos };
  }

  async function guardar(accion: Accion) {
    if (guardando) return;
    const e: Errores = {};
    const nombre = v.nombre.trim();
    if (!nombre) e.nombre = "Escriba el nombre del loop";
    if (!v.producto_id) e.producto_id = "Elija el producto del loop";
    if (!v.tipo) e.tipo = "Elija el tipo de loop";
    if (v.fecha_inicio && v.fecha_fin && v.fecha_fin < v.fecha_inicio) {
      e.fecha_fin = "La fecha de fin no puede ser anterior a la de inicio";
    }
    const metaDiaria = v.meta_diaria.trim() === "" ? null : entero(v.meta_diaria);
    if (v.meta_diaria.trim() !== "" && metaDiaria === null) e.meta_diaria = META_NO_VALIDA;
    const metaTotal = v.meta_total.trim() === "" ? null : entero(v.meta_total);
    if (v.meta_total.trim() !== "" && metaTotal === null) e.meta_total = META_NO_VALIDA;
    const maxIntentos = entero(v.max_intentos);
    if (maxIntentos === null || maxIntentos < 1 || maxIntentos > 50) e.max_intentos = "Use un número entre 1 y 50";
    const diasEntre = entero(v.dias_entre_intentos);
    if (diasEntre === null || diasEntre > 60) e.dias_entre_intentos = "Use un número entre 0 y 60";
    if (resultados.size === 0) e.resultados = "Marque al menos un resultado";
    const extra = prepararExtras();
    if (extra.error) e.campos_extra = extra.error;

    setErrores(e);
    setErrorGuardar(null);
    const primero = CAMPOS_VALIDADOS.find((c) => e[c.campo]);
    if (primero) {
      // Se espera a que React pinte los errores antes de mover la vista al primero.
      requestAnimationFrame(() => irACampo(primero.campo));
      return;
    }

    const estado: EstadoCampana = accion === "borrador" ? "borrador" : accion === "activar" ? "activa" : v.estado;
    setGuardando(accion);
    const { data, error } = await supabase().rpc("crm_guardar_campana", {
      p: {
        ...(campana ? { id: campana.id } : {}),
        nombre,
        producto_id: v.producto_id,
        tipo: v.tipo,
        descripcion: v.descripcion.trim() || null,
        fecha_inicio: v.fecha_inicio || null,
        fecha_fin: v.fecha_fin || null,
        meta_diaria: metaDiaria,
        meta_total: metaTotal,
        max_intentos: maxIntentos,
        dias_entre_intentos: diasEntre,
        guion: v.guion.trim() ? v.guion : null,
        estado,
        comparte_base: v.comparte_base.trim() || null,
        campos_extra: extra.campos,
        usa_cupones: v.usa_cupones,
        usa_refuerzo_whatsapp: v.usa_refuerzo_whatsapp,
        equipo: [...equipo],
        resultados: [...resultados],
      },
    });
    if (error) {
      setGuardando(null);
      if (/duplicate key|crm_campanas_nombre_key/i.test(error.message)) {
        setErrores({ nombre: "Ya existe un loop con ese nombre. Use otro nombre." });
        setErrorGuardar("Ya existe un loop con ese nombre. Cámbielo y guarde de nuevo.");
        requestAnimationFrame(() => irACampo("nombre"));
      } else {
        setErrorGuardar(mensajeError(error));
      }
      return;
    }
    const id = data as string;
    // La nota de prioridad y el color van aparte: solo el administrador los cambia.
    const pr = await supabase().rpc("crm_guardar_prioridad_loop", { p_campana: id, p_prioridad: Number(prioridad) || 100, p_color: color || null });
    if (pr.error) avisar(`El loop se guardó, pero no su prioridad: ${mensajeError(pr.error)}`, "error");
    avisar(estado === "activa" ? "Loop guardado y activo" : "Loop guardado", "exito");
    // El menú «Mis loops» se actualiza sin recargar la página (nombre, estado o equipo pudieron cambiar).
    void recargarMisCampanas(perfil.id);
    // Tras crear, el siguiente paso es subir la base.
    router.push(esNueva ? `/campanas/${id}/cargar` : `/campanas/${id}`);
  }

  // Enter dentro de un campo no guarda: en un formulario largo se guarda solo con los botones.
  function alEnviar(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
  }

  const conError = CAMPOS_VALIDADOS.filter((c) => errores[c.campo]);
  const hayErrores = conError.length > 0;
  const ocupado = guardando !== null;

  return (
    <form onSubmit={alEnviar} noValidate>
      <Encabezado
        titulo={esNueva ? "Nuevo loop" : "Editar loop"}
        descripcion={esNueva ? "Al guardar pasará a subir la base de contactos." : campana.nombre}
      >
        <Boton variante="secundario" disabled={ocupado} onClick={() => router.push(campana ? `/campanas/${campana.id}` : "/campanas")}>
          Cancelar
        </Boton>
      </Encabezado>

      <div className="space-y-5">
        <Tarjeta titulo="Datos generales">
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo etiqueta="Nombre" obligatorio error={errores.nombre} className="sm:col-span-2">
              <Entrada id={idCampo("nombre")} name="nombre" value={v.nombre} onChange={(e) => cambiar("nombre", e.target.value)} maxLength={120} autoFocus={esNueva} />
            </Campo>
            <Campo
              etiqueta="Producto" obligatorio error={errores.producto_id} className="sm:col-span-2"
              ayuda="Las señales y las bases de este producto caen en este loop."
            >
              <Selector id={idCampo("producto_id")} name="producto_id" value={v.producto_id} onChange={(e) => cambiar("producto_id", e.target.value)}>
                <option value="">Seleccione…</option>
                {datos.productos.filter((p) => p.activo || p.id === campana?.producto_id).map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </Selector>
            </Campo>
            <Campo etiqueta="Tipo" obligatorio error={errores.tipo}>
              <Selector id={idCampo("tipo")} name="tipo" value={v.tipo} onChange={(e) => cambiar("tipo", e.target.value as TipoCampana | "")}>
                <option value="">Seleccione…</option>
                {(Object.keys(TIPOS_CAMPANA) as TipoCampana[]).map((t) => <option key={t} value={t}>{TIPOS_CAMPANA[t]}</option>)}
              </Selector>
            </Campo>
            <Campo etiqueta="Estado" ayuda="Los ejecutivos solo reciben contactos de loops activos.">
              <Selector id={idCampo("estado")} name="estado" value={v.estado} onChange={(e) => cambiar("estado", e.target.value as EstadoCampana)}>
                {(Object.keys(ESTADOS_CAMPANA) as EstadoCampana[]).map((s) => <option key={s} value={s}>{ESTADOS_CAMPANA[s].etiqueta}</option>)}
              </Selector>
            </Campo>
            <Campo etiqueta="Fecha de inicio">
              <Entrada id={idCampo("fecha_inicio")} name="fecha_inicio" type="date" value={v.fecha_inicio} onChange={(e) => cambiar("fecha_inicio", e.target.value)} />
            </Campo>
            <Campo etiqueta="Fecha de fin" error={errores.fecha_fin}>
              <Entrada
                id={idCampo("fecha_fin")} name="fecha_fin" type="date" value={v.fecha_fin} min={v.fecha_inicio || undefined}
                onChange={(e) => cambiar("fecha_fin", e.target.value)}
              />
            </Campo>
            <Campo etiqueta="Descripción" className="sm:col-span-2">
              <AreaTexto id={idCampo("descripcion")} name="descripcion" value={v.descripcion} onChange={(e) => cambiar("descripcion", e.target.value)} rows={3} />
            </Campo>
            <Campo etiqueta="Quién comparte la base" ayuda="Persona o equipo que envía la base. Ejemplo: Vivolife (base diaria de mora)." className="sm:col-span-2">
              <Entrada id={idCampo("comparte_base")} name="comparte_base" value={v.comparte_base} onChange={(e) => cambiar("comparte_base", e.target.value)} maxLength={200} />
            </Campo>
          </div>
        </Tarjeta>

        <Tarjeta titulo="Metas e intentos">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Campo etiqueta="Meta diaria" ayuda="Gestiones por día" error={errores.meta_diaria}>
              <Entrada
                id={idCampo("meta_diaria")} name="meta_diaria" type="number" inputMode="numeric" min={0} step={1} value={v.meta_diaria}
                onChange={(e) => cambiar("meta_diaria", e.target.value)}
              />
            </Campo>
            <Campo etiqueta="Meta total" ayuda="Casos recuperados" error={errores.meta_total}>
              <Entrada
                id={idCampo("meta_total")} name="meta_total" type="number" inputMode="numeric" min={0} step={1} value={v.meta_total}
                onChange={(e) => cambiar("meta_total", e.target.value)}
              />
            </Campo>
            <Campo etiqueta="Prioridad" ayuda="1 se atiende primero, luego 2, luego 3. Se puede reordenar después en la lista de loops.">
              <Entrada type="number" inputMode="numeric" min={1} max={999} step={1} value={prioridad} onChange={(e) => setPrioridad(e.target.value)} />
            </Campo>
            <Campo etiqueta="Color en la bandeja" ayuda="Con este color ven el loop los ejecutivos.">
              <Selector value={color} onChange={(e) => setColor(e.target.value as ColorLoop | "")}>
                <option value="">Automático</option>
                {CLAVES_COLOR.map((c) => <option key={c} value={c}>{COLORES_LOOP[c].etiqueta}</option>)}
              </Selector>
            </Campo>
            <Campo etiqueta="Máximo de intentos" ayuda="Llamadas por contacto antes de darlo por agotado" error={errores.max_intentos}>
              <Entrada
                id={idCampo("max_intentos")} name="max_intentos" type="number" inputMode="numeric" min={1} max={50} step={1} value={v.max_intentos}
                onChange={(e) => cambiar("max_intentos", e.target.value)}
              />
            </Campo>
            <Campo etiqueta="Días entre intentos" ayuda="Espera antes de volver a llamar" error={errores.dias_entre_intentos}>
              <Entrada
                id={idCampo("dias_entre_intentos")} name="dias_entre_intentos" type="number" inputMode="numeric" min={0} max={60} step={1}
                value={v.dias_entre_intentos} onChange={(e) => cambiar("dias_entre_intentos", e.target.value)}
              />
            </Campo>
          </div>
        </Tarjeta>

        <Tarjeta titulo="Guion de llamada">
          <Campo etiqueta="Guion" ayuda="El ejecutivo lo ve durante la llamada. Nunca pida ni anote números de tarjeta.">
            <AreaTexto id={idCampo("guion")} name="guion" value={v.guion} onChange={(e) => cambiar("guion", e.target.value)} rows={12} className="min-h-64" />
          </Campo>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:gap-8">
            <Casilla etiqueta="Usa cupones" checked={v.usa_cupones} onChange={(e) => cambiar("usa_cupones", e.target.checked)} />
            <Casilla
              etiqueta="Vivolife envía refuerzo por WhatsApp" checked={v.usa_refuerzo_whatsapp}
              onChange={(e) => cambiar("usa_refuerzo_whatsapp", e.target.checked)}
            />
          </div>
        </Tarjeta>

        <Tarjeta
          titulo="Resultados disponibles"
          accion={
            <div className="flex gap-2">
              <Boton variante="fantasma" tamano="sm" onClick={() => { setResultados(new Set(listaResultados.map((r) => r.id))); setErrores((p) => ({ ...p, resultados: undefined })); }}>
                Marcar todos
              </Boton>
              <Boton variante="fantasma" tamano="sm" onClick={() => setResultados(new Set())}>Quitar todos</Boton>
            </div>
          }
        >
          <p
            id={idCampo("resultados")} tabIndex={-1} className="mb-3 rounded text-sm text-slate-600 outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            Lo que el ejecutivo puede elegir al registrar una llamada de este loop.
          </p>
          {listaResultados.length === 0 ? (
            <Aviso tipo="alerta">No hay resultados activos. Créelos en Configuración antes de guardar el loop.</Aviso>
          ) : (
            <div className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
              {listaResultados.map((r) => (
                <Casilla
                  key={r.id}
                  checked={resultados.has(r.id)}
                  onChange={() => { setResultados((p) => alternar(p, r.id)); setErrores((p) => ({ ...p, resultados: undefined })); }}
                  etiqueta={
                    <span className="flex flex-wrap items-center gap-2">
                      {r.nombre}
                      <Insignia tono={CATEGORIAS[r.categoria]?.tono}>{CATEGORIAS[r.categoria]?.etiqueta ?? r.categoria}</Insignia>
                      {!r.activo && <Insignia>Inactivo</Insignia>}
                    </span>
                  }
                />
              ))}
            </div>
          )}
          {errores.resultados && <p role="alert" className="mt-3 text-sm font-medium text-red-700">{errores.resultados}</p>}
        </Tarjeta>

        <Tarjeta titulo="Campos extra (opcional)" accion={<Boton variante="secundario" tamano="sm" onClick={agregarExtra}>Agregar campo</Boton>}>
          <p
            id={idCampo("campos_extra")} tabIndex={-1} className="mb-3 rounded text-sm text-slate-600 outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            Datos propios de este loop que vienen en la base, por ejemplo «código de cupón» o «monto pendiente».
            Nunca agregue campos para números de tarjeta.
          </p>
          {extras.length === 0 ? (
            <p className="text-sm text-slate-500">Este loop no tiene campos extra.</p>
          ) : (
            <ul className="space-y-3">
              {extras.map((c, i) => {
                const clave = c.clave ?? claveDeEtiqueta(c.etiqueta);
                return (
                  <li key={c.uid} className="grid gap-2 sm:grid-cols-[1fr_10rem_auto] sm:items-start">
                    <div>
                      <Entrada
                        aria-label={`Etiqueta del campo extra ${i + 1}`} placeholder="Etiqueta, por ejemplo: Código de cupón"
                        value={c.etiqueta} maxLength={60} onChange={(e) => cambiarExtra(c.uid, { etiqueta: e.target.value })}
                      />
                      {clave && (
                        <p className="mt-1 text-xs text-slate-600">
                          Clave: <code className="rounded bg-slate-100 px-1">{clave}</code>
                          {c.clave && " (no cambia aunque edite la etiqueta)"}
                        </p>
                      )}
                    </div>
                    <Selector
                      aria-label={`Tipo del campo extra ${i + 1}`} value={c.tipo}
                      onChange={(e) => cambiarExtra(c.uid, { tipo: e.target.value as CampoExtra["tipo"] })}
                    >
                      {(Object.keys(TIPOS_CAMPO_EXTRA) as CampoExtra["tipo"][]).map((t) => <option key={t} value={t}>{TIPOS_CAMPO_EXTRA[t]}</option>)}
                    </Selector>
                    <Boton
                      variante="fantasma" className="text-red-700 hover:bg-red-50"
                      onClick={() => { setExtras((p) => p.filter((x) => x.uid !== c.uid)); setErrores((p) => ({ ...p, campos_extra: undefined })); }}
                    >
                      Quitar
                    </Boton>
                  </li>
                );
              })}
            </ul>
          )}
          {!esNueva && extras.some((c) => c.clave) && (
            <p className="mt-3 text-xs text-slate-500">Quitar un campo no borra los datos que ya se cargaron; solo deja de mostrarse.</p>
          )}
          {errores.campos_extra && <p role="alert" className="mt-3 text-sm font-medium text-red-700">{errores.campos_extra}</p>}
        </Tarjeta>

        <Tarjeta titulo="Equipo del loop (asesores y supervisores)">
          <p className="mb-1 text-sm text-slate-600">Quiénes trabajan este loop. Podrá repartirles los contactos después de subir la base.</p>
          <p className="mb-4 text-sm text-slate-600">
            Los supervisores solo ven y administran los loops donde están en el equipo. Los ejecutivos solo ven los loops de su equipo.
          </p>
          {listaUsuarios.length === 0 ? (
            <p className="text-sm text-slate-500">No hay usuarios activos.</p>
          ) : (
            <div className="space-y-5">
              {gruposEquipo.map((g) => {
                if (g.usuarios.length === 0 && g.ayuda) return null;
                const marcados = g.usuarios.filter((u) => equipo.has(u.id)).length;
                return (
                  <fieldset key={g.titulo}>
                    <legend className="text-sm font-semibold text-slate-900">
                      {g.titulo}
                      {g.usuarios.length > 0 && (
                        <span className="ml-2 font-normal text-slate-500">{marcados} de {g.usuarios.length} en el equipo</span>
                      )}
                    </legend>
                    {g.ayuda && <p className="mt-0.5 text-xs text-slate-500">{g.ayuda}</p>}
                    {g.usuarios.length === 0 ? (
                      <p className="mt-2 text-sm text-slate-500">No hay {g.titulo.toLowerCase()} activos.</p>
                    ) : (
                      <div className="mt-2 grid gap-x-6 gap-y-2.5 sm:grid-cols-2 lg:grid-cols-3">
                        {g.usuarios.map((u) => (
                          <Casilla
                            key={u.id}
                            checked={equipo.has(u.id)}
                            onChange={() => setEquipo((p) => alternar(p, u.id))}
                            etiqueta={<span>{u.nombre}{!u.activo && <span className="text-slate-500"> (inactivo)</span>}</span>}
                          />
                        ))}
                      </div>
                    )}
                  </fieldset>
                );
              })}
            </div>
          )}
        </Tarjeta>

        {(hayErrores || errorGuardar) && (
          <Aviso tipo="error">
            {errorGuardar ?? (
              <>
                <p className="font-semibold">Revise {conError.length === 1 ? "este campo" : "estos campos"} antes de guardar:</p>
                <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                  {conError.map((c) => (
                    <li key={c.campo}>
                      <button type="button" className="min-h-11 font-semibold underline sm:pointer-fine:min-h-0" onClick={() => irACampo(c.campo)}>
                        {c.nombre}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Aviso>
        )}

        <div className="flex flex-wrap items-center justify-end gap-3 pb-6">
          {esNueva && (
            <Boton variante="secundario" tamano="lg" disabled={ocupado} cargando={guardando === "borrador"} onClick={() => void guardar("borrador")}>
              Guardar borrador
            </Boton>
          )}
          <Boton
            variante={v.estado === "activa" ? "primario" : "secundario"} tamano="lg" disabled={ocupado}
            cargando={guardando === "guardar"} onClick={() => void guardar("guardar")}
          >
            Guardar
          </Boton>
          {v.estado !== "activa" && (
            <Boton variante="exito" tamano="lg" disabled={ocupado} cargando={guardando === "activar"} onClick={() => void guardar("activar")}>
              Guardar y activar
            </Boton>
          )}
        </div>
      </div>
    </form>
  );
}
