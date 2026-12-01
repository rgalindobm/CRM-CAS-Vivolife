"use client";

import { useParams } from "next/navigation";
import { FormularioCampana } from "@/components/campanas/FormularioCampana";
import { SoloRol } from "@/components/SoloRol";

export default function PaginaEditarCampana() {
  const { id } = useParams<{ id: string }>();
  return (
    <SoloRol roles={["admin"]}>
      <FormularioCampana campanaId={id} />
    </SoloRol>
  );
}
