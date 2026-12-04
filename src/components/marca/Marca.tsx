// Marca de Blue Medical en texto, con el recurso tipográfico de la marca: primera mitad Regular,
// segunda Black. Es un sustituto del logo oficial: cuando se agregue el archivo del logo
// (public/logo-blue-medical.svg), se reemplaza aquí y cambia en todo el CRM.
import { cx } from "@/components/ui";

export function Marca({ oscuro = false, className }: { oscuro?: boolean; className?: string }) {
  return (
    <span className={cx("inline-flex flex-col leading-none", className)}>
      <span className={cx("text-xl tracking-tight", oscuro ? "text-white" : "text-blue-600")}>
        <span className="font-normal">Blue</span> <span className="font-black">Medical</span>
      </span>
      <span className={cx("mt-1 text-[11px] font-black uppercase tracking-widest", oscuro ? "text-sky-300" : "text-sky-700")}>
        CRM · CAS
      </span>
    </span>
  );
}
