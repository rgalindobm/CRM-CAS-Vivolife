// Las columnas de archivado (migración 10) todavía no están en los tipos compartidos: se agregan aquí.
import type { Campana, Usuario } from "@/lib/tipos";

export type UsuarioArchivable = Usuario & { archivado?: boolean };
export type CampanaArchivable = Campana & { archivada?: boolean };
