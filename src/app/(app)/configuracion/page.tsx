"use client";

import { useState } from "react";
import { SoloRol } from "@/components/SoloRol";
import { Catalogo } from "@/components/admin/Catalogo";
import type { TipoCatalogo } from "@/components/admin/Catalogo";
import { Aviso, Encabezado, Pestanas } from "@/components/ui";

const OPCIONES: { valor: TipoCatalogo; etiqueta: string }[] = [
  { valor: "resultados", etiqueta: "Resultados de llamada" },
  { valor: "motivos", etiqueta: "Motivos" },
];

export default function PaginaConfiguracion() {
  return (
    <SoloRol roles={["admin"]}>
      <Configuracion />
    </SoloRol>
  );
}

function Configuracion() {
  const [seccion, setSeccion] = useState<TipoCatalogo>("resultados");

  return (
    <>
      <Encabezado
        titulo="Configuración"
        descripcion="Las opciones que el ejecutivo elige al registrar una llamada."
      />

      <Pestanas opciones={OPCIONES} valor={seccion} onCambio={setSeccion} className="mb-4 w-full sm:w-fit" />

      {seccion === "resultados" ? (
        <Aviso className="mb-4">
          <p>
            La <strong>categoría</strong> es lo que alimenta el dashboard y las reglas: «Compromiso» pide fecha,
            «Seguimiento agendado» pide próxima fecha, «No contactar» saca al contacto de todas las colas y «Sin
            contacto» cuenta para el tope de intentos. Por eso puede renombrar o agregar resultados sin romper los
            reportes.
          </p>
          <p className="mt-1">
            <strong>Exige fecha de próximo contacto:</strong> si está marcada, el ejecutivo debe indicar fecha y hora del
            próximo contacto al registrar este resultado. Los resultados finales (pagó, no interesado, cancelado, no
            contactar) nunca la piden. El comentario es siempre obligatorio.
          </p>
          <p className="mt-1">
            Un resultado nuevo queda disponible para las campañas donde se marque en la pantalla de la campaña.
          </p>
        </Aviso>
      ) : (
        <Aviso className="mb-4">
          Los motivos explican el porqué de un resultado (por ejemplo, por qué no renovó). Son obligatorios cuando el
          resultado tiene marcado «Requiere motivo» y alimentan el desglose por motivo del dashboard.
        </Aviso>
      )}

      <Catalogo key={seccion} tipo={seccion} />
    </>
  );
}
