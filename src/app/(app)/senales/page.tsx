"use client";

// Señales: a quién hay que contactar según lo que envían las fuentes (por ejemplo Fabric),
// y las reglas que deciden a qué campaña (equipo) cae cada señal.
import { useState } from "react";
import { SoloRol } from "@/components/SoloRol";
import { BitacoraSenales } from "@/components/senales/BitacoraSenales";
import { CanalesEscalamiento } from "@/components/senales/CanalesEscalamiento";
import { FuentesSenales } from "@/components/senales/FuentesSenales";
import { ReglasSenales } from "@/components/senales/ReglasSenales";
import { Encabezado, Pestanas } from "@/components/ui";
import { usePerfil } from "@/lib/perfil";

type Seccion = "bitacora" | "reglas" | "canales" | "fuentes";

export default function PaginaSenales() {
  return (
    <SoloRol roles={["supervisor", "admin"]}>
      <Senales />
    </SoloRol>
  );
}

function Senales() {
  const { esAdmin } = usePerfil();
  const [seccion, setSeccion] = useState<Seccion>("bitacora");
  // Supervisores y administradores ven todas las pestañas; crear o cambiar canales, fuentes y llaves es del administrador.
  const opciones: { valor: Seccion; etiqueta: string }[] = [
    { valor: "bitacora", etiqueta: "Recibidas" },
    { valor: "reglas", etiqueta: "Reglas" },
    { valor: "canales", etiqueta: "Canales y escalamiento" },
    { valor: "fuentes", etiqueta: "Fuentes y productos" },
  ];

  return (
    <>
      <Encabezado
        titulo="Señales"
        descripcion="Una fuente (por ejemplo Fabric) avisa a quién hay que contactar y por qué. Las reglas deciden a qué campaña cae cada caso."
      />
      <Pestanas opciones={opciones} valor={seccion} onCambio={setSeccion} className="mb-4 w-full sm:w-fit" />
      {seccion === "bitacora" && <BitacoraSenales />}
      {seccion === "reglas" && <ReglasSenales />}
      {seccion === "canales" && <CanalesEscalamiento soloLectura={!esAdmin} />}
      {seccion === "fuentes" && <FuentesSenales soloLectura={!esAdmin} />}
    </>
  );
}
