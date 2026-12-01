"use client";

import { useParams } from "next/navigation";
import { AsistenteCarga } from "@/components/campanas/AsistenteCarga";
import { SoloRol } from "@/components/SoloRol";

export default function PaginaCargarBase() {
  const { id } = useParams<{ id: string }>();
  return (
    <SoloRol roles={["supervisor", "admin"]}>
      <AsistenteCarga campanaId={id} />
    </SoloRol>
  );
}
