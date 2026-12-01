"use client";

import { FormularioCampana } from "@/components/campanas/FormularioCampana";
import { SoloRol } from "@/components/SoloRol";

export default function PaginaNuevaCampana() {
  return (
    <SoloRol roles={["admin"]}>
      <FormularioCampana />
    </SoloRol>
  );
}
