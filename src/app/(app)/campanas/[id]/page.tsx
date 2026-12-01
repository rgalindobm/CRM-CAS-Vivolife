"use client";

import { useParams, useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { AsignacionCampana } from "@/components/campanas/AsignacionCampana";
import { CargasCampana } from "@/components/campanas/CargasCampana";
import { ContactosCampana } from "@/components/campanas/ContactosCampana";
import { GuionCampana } from "@/components/campanas/GuionCampana";
import { leerCampana, rangoFechas } from "@/components/campanas/datos";
import { CuponesCampana } from "@/components/cupones/CuponesCampana";
import { DashboardCampana } from "@/components/dashboard/DashboardCampana";
import { RefuerzosCampana } from "@/components/refuerzos/RefuerzosCampana";
import { Aviso, Boton, Cargando, Encabezado, Insignia, Pestanas, Vacio } from "@/components/ui";
import { useDatos } from "@/lib/datos";
import { ESTADOS_CAMPANA, TIPOS_CAMPANA } from "@/lib/formato";
import { usePerfil } from "@/lib/perfil";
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
  const { esAdmin, esGestor } = usePerfil();
  const hash = useSyncExternalStore(suscribirHash, leerHash, sinHash);
  const [elegida, setElegida] = useState<Pestana | null>(null);

  const { datos, cargando, error, recargar } = useDatos(async () => {
    const campana = await leerCampana(id);
    if (!campana) return null;
    const sb = supabase();
    const [usuarios, equipo] = await Promise.all([
      sb.from("crm_usuarios").select("*").order("nombre"),
      sb.from("crm_campana_equipo").select("usuario_id").eq("campana_id", id),
    ]);
    if (usuarios.error) throw usuarios.error;
    if (equipo.error) throw equipo.error;
    const lista = usuarios.data as Usuario[];
    const enEquipo = new Set((equipo.data as { usuario_id: string }[]).map((e) => e.usuario_id));
    return { campana, usuarios: lista, equipo: lista.filter((u) => enEquipo.has(u.id)) };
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
    return (
      <>
        <Encabezado titulo="Campaña no encontrada" />
        <Vacio titulo="No existe una campaña con esta dirección">
          <Boton variante="secundario" className="mt-3" onClick={() => router.push("/campanas")}>Ver todas las campañas</Boton>
        </Vacio>
      </>
    );
  }

  const { campana, usuarios, equipo } = datos;
  const estado = ESTADOS_CAMPANA[campana.estado];
  const opciones: { valor: Pestana; etiqueta: string }[] = [
    { valor: "dashboard", etiqueta: "Dashboard" },
    { valor: "contactos", etiqueta: "Contactos" },
    ...(esGestor ? [{ valor: "asignacion" as const, etiqueta: "Asignación" }, { valor: "cargas" as const, etiqueta: "Cargas" }] : []),
    ...(esGestor && campana.usa_cupones ? [{ valor: "cupones" as const, etiqueta: "Cupones" }] : []),
    ...(esGestor && campana.usa_refuerzo_whatsapp ? [{ valor: "refuerzos" as const, etiqueta: "Refuerzos WhatsApp" }] : []),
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
            <span>{rangoFechas(campana.fecha_inicio, campana.fecha_fin)}</span>
            {campana.comparte_base && <span>Base compartida por: {campana.comparte_base}</span>}
          </span>
        }
      >
        {esGestor && <Boton onClick={() => router.push(`/campanas/${campana.id}/cargar`)}>Cargar base</Boton>}
        {esGestor && <Boton variante="secundario" onClick={() => router.push(`/reportes?campana=${campana.id}`)}>Reporte</Boton>}
        {esAdmin && <Boton variante="secundario" onClick={() => router.push(`/campanas/${campana.id}/editar`)}>Editar</Boton>}
      </Encabezado>

      {error && <Aviso tipo="error" className="mb-4">{error}</Aviso>}

      <Pestanas opciones={opciones} valor={pestana} onCambio={setElegida} className="mb-5" />

      {pestana === "dashboard" && <DashboardCampana campanaId={campana.id} />}
      {pestana === "contactos" && <ContactosCampana campanaId={campana.id} usuarios={usuarios} alCambiar={recargar} />}
      {pestana === "asignacion" && (
        <AsignacionCampana campanaId={campana.id} usuarios={usuarios} equipo={equipo.map((u) => u.id)} alCambiar={recargar} />
      )}
      {pestana === "cargas" && <CargasCampana campanaId={campana.id} usuarios={usuarios} />}
      {pestana === "cupones" && <CuponesCampana campanaId={campana.id} />}
      {pestana === "refuerzos" && <RefuerzosCampana campanaId={campana.id} />}
      {pestana === "guion" && <GuionCampana campana={campana} equipo={equipo} />}
    </>
  );
}
