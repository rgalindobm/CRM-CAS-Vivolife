"use client";

import { useParams, useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { AvisoRestaurada, BotonArchivarCampana } from "@/components/admin/ArchivarCampana";
import type { CampanaArchivable } from "@/components/admin/tiposArchivado";
import { InterruptorArchivados, useVerArchivados } from "@/components/admin/verArchivados";
import { AsignacionCampana } from "@/components/campanas/AsignacionCampana";
import { CargasCampana } from "@/components/campanas/CargasCampana";
import { ContactosCampana } from "@/components/campanas/ContactosCampana";
import { GuionCampana } from "@/components/campanas/GuionCampana";
import { leerCampana, rangoFechas } from "@/components/campanas/datos";
import { CuponesCampana } from "@/components/cupones/CuponesCampana";
import { DashboardCampana } from "@/components/dashboard/DashboardCampana";
import { RefuerzosCampana } from "@/components/refuerzos/RefuerzosCampana";
import { Aviso, Boton, Cargando, Encabezado, Insignia, Pestanas, Vacio } from "@/components/ui";
import { recargarMisCampanas } from "@/lib/campanas";
import { useDatos } from "@/lib/datos";
import { ESTADOS_CAMPANA, TIPOS_CAMPANA } from "@/lib/formato";
import { ProveedorPerfil, usePerfil } from "@/lib/perfil";
import { supabase } from "@/lib/supabase/client";
import type { Usuario } from "@/lib/tipos";

type Pestana = "dashboard" | "contactos" | "asignacion" | "cargas" | "cupones" | "refuerzos" | "guion";

// La pestaña inicial puede venir en la dirección (#asignacion), por ejemplo al terminar una carga.
function suscribirHash(avisar: () => void) {
  window.addEventListener("hashchange", avisar);
  return () => window.removeEventListener("hashchange", avisar);
}
const leerHash = () => window.location.hash.slice(1);
const sinHash = () => "";

export default function PaginaCampana() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { perfil, esAdmin } = usePerfil();
  const verArchivados = useVerArchivados();
  const hash = useSyncExternalStore(suscribirHash, leerHash, sinHash);
  const [elegida, setElegida] = useState<Pestana | null>(null);
  /** Tras restaurar, el aviso con el estado en que quedó y el enlace a Editar. */
  const [restaurada, setRestaurada] = useState<string | null>(null);

  const { datos, cargando, error, recargar } = useDatos(async () => {
    const campana = await leerCampana(id);
    if (!campana) return null;
    const sb = supabase();
    const [usuarios, equipo, gestion] = await Promise.all([
      sb.from("crm_usuarios").select("*").order("nombre"),
      sb.from("crm_campana_equipo").select("usuario_id").eq("campana_id", id),
      sb.rpc("crm_puede_gestionar", { p_campana: id }),
    ]);
    if (usuarios.error) throw usuarios.error;
    if (equipo.error) throw equipo.error;
    if (gestion.error) throw gestion.error;
    const lista = usuarios.data as Usuario[];
    const enEquipo = new Set((equipo.data as { usuario_id: string }[]).map((e) => e.usuario_id));
    return { campana, usuarios: lista, equipo: lista.filter((u) => enEquipo.has(u.id)), puedeGestionar: gestion.data === true };
  }, [id]);

  // Al pasar de una campaña a otra, useDatos conserva un momento los datos de la anterior: no se usan.
  const deEstaCampana = !!datos && datos.campana.id === id;

  if (error && !deEstaCampana) {
    return (
      <>
        <Encabezado titulo="Campaña" />
        <Aviso tipo="error">
          {error} <button type="button" className="font-semibold underline" onClick={recargar}>Reintentar</button>
        </Aviso>
      </>
    );
  }
  if (cargando && !deEstaCampana) return <Cargando texto="Cargando campaña…" />;
  if (!datos) {
    // El administrador ve todas las campañas: si no la encuentra, lo más probable es que esté archivada.
    if (esAdmin && !verArchivados) {
      return (
        <>
          <Encabezado titulo="Campaña no encontrada" />
          <Vacio titulo="No se encontró la campaña">
            <p>Si fue archivada, encienda «Mostrar archivados» para verla o restaurarla.</p>
            <div className="mt-3 flex flex-col items-center gap-3">
              <InterruptorArchivados />
              <Boton variante="secundario" onClick={() => router.push("/campanas")}>Ir a Campañas</Boton>
            </div>
          </Vacio>
        </>
      );
    }
    return (
      <>
        <Encabezado titulo="Campaña no encontrada" />
        <Vacio titulo={esAdmin ? "Esta campaña no existe" : "Esta campaña no existe o no está asignada a usted"}>
          <Boton variante="secundario" className="mt-3" onClick={() => router.push("/campanas")}>
            {esAdmin ? "Ir a Campañas" : "Ir a Mis campañas"}
          </Boton>
        </Vacio>
      </>
    );
  }

  // La gestión depende de la campaña (crm_puede_gestionar), no solo del rol:
  // un supervisor que no está en el equipo la ve como ejecutivo.
  const { usuarios, equipo, puedeGestionar: gestiona } = datos;
  const campana: CampanaArchivable = datos.campana;
  const estado = ESTADOS_CAMPANA[campana.estado];
  const opciones: { valor: Pestana; etiqueta: string }[] = [
    { valor: "dashboard", etiqueta: "Dashboard" },
    { valor: "contactos", etiqueta: "Contactos" },
    ...(gestiona ? [{ valor: "asignacion" as const, etiqueta: "Asignación" }, { valor: "cargas" as const, etiqueta: "Cargas" }] : []),
    ...(gestiona && campana.usa_cupones ? [{ valor: "cupones" as const, etiqueta: "Cupones" }] : []),
    ...(gestiona && campana.usa_refuerzo_whatsapp ? [{ valor: "refuerzos" as const, etiqueta: "Refuerzos WhatsApp" }] : []),
    { valor: "guion", etiqueta: "Guion" },
  ];
  const disponible = (p: string | null): p is Pestana => opciones.some((o) => o.valor === p);
  const pestana: Pestana = disponible(elegida) ? elegida : disponible(hash) ? hash : "dashboard";

  return (
    <>
      <Encabezado
        titulo={campana.nombre}
        descripcion={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <Insignia tono="azul">{TIPOS_CAMPANA[campana.tipo] ?? campana.tipo}</Insignia>
            <Insignia tono={estado?.tono}>{estado?.etiqueta ?? campana.estado}</Insignia>
            {campana.archivada && <Insignia tono="gris">Archivada</Insignia>}
            <span>{rangoFechas(campana.fecha_inicio, campana.fecha_fin)}</span>
            {campana.comparte_base && <span>Base compartida por: {campana.comparte_base}</span>}
          </span>
        }
      >
        {gestiona && !campana.archivada && <Boton onClick={() => router.push(`/campanas/${campana.id}/cargar`)}>Cargar base</Boton>}
        {gestiona && <Boton variante="secundario" onClick={() => router.push(`/reportes?campana=${campana.id}`)}>Reporte</Boton>}
        {esAdmin && <Boton variante="secundario" onClick={() => router.push(`/campanas/${campana.id}/editar`)}>Editar</Boton>}
        {esAdmin && (
          <BotonArchivarCampana
            campana={campana}
            onHecho={(archivada) => {
              void recargarMisCampanas(perfil.id);
              setRestaurada(archivada ? null : campana.id);
              // Sin «Mostrar archivados» la campaña archivada ya no se ve: se vuelve a la lista.
              if (archivada && !verArchivados) router.push("/campanas");
              else recargar();
            }}
          />
        )}
      </Encabezado>

      {error && <Aviso tipo="error" className="mb-4">{error}</Aviso>}
      {restaurada === campana.id && !campana.archivada && (
        <AvisoRestaurada campana={campana} onCerrar={() => setRestaurada(null)} />
      )}

      <Pestanas opciones={opciones} valor={pestana} onCambio={setElegida} className="mb-5" />

      {/* Sin permiso de gestión, el tablero y los contactos se muestran como los ve un ejecutivo (solo lo suyo). */}
      <ProveedorPerfil perfil={gestiona || perfil.rol === "asesor" ? perfil : { ...perfil, rol: "asesor" }}>
        {pestana === "dashboard" && <DashboardCampana campanaId={campana.id} />}
        {pestana === "contactos" && (
          <ContactosCampana campanaId={campana.id} usuarios={usuarios} equipo={equipo.map((u) => u.id)} alCambiar={recargar} />
        )}
      </ProveedorPerfil>
      {pestana === "asignacion" && (
        <AsignacionCampana campanaId={campana.id} usuarios={usuarios} equipo={equipo.map((u) => u.id)} alCambiar={recargar} />
      )}
      {pestana === "cargas" && <CargasCampana campanaId={campana.id} usuarios={usuarios} archivada={Boolean(campana.archivada)} />}
      {pestana === "cupones" && <CuponesCampana campanaId={campana.id} />}
      {pestana === "refuerzos" && <RefuerzosCampana campanaId={campana.id} />}
      {pestana === "guion" && <GuionCampana campana={campana} equipo={equipo} />}
    </>
  );
}
