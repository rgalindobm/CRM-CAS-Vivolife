// Promoción disponible para el cliente. Sale de las columnas de la base que se carga: si el Excel trae una
// columna «Promoción» (y, opcional, «Código de promoción» o «Cupón» y «Vigencia de la promoción»), el CRM la
// reconoce por su nombre y la muestra en la ficha y en la bandeja. No hay que configurar nada.

export interface Promocion {
  texto: string;
  codigo: string | null;
  vence: string | null;
  /** Claves de `datos_extra` de donde salió, para no repetirlas en «más datos». */
  claves: string[];
}

const normal = (k: string) => k.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
const esPromo = /(^|_)(promocion|promociones|promo|oferta|beneficio)(_|$)/;
const esCodigo = /(^|_)(cupon|codigo|code)(_|$)/;
const esVigencia = /(^|_)(vence|vencimiento|vigencia|hasta|expira|fecha)(_|$)/;
const vacio = (v: unknown) => v === null || v === undefined || v === "" || v === false || /^(no|ninguna|ninguno|n\/a|na|-|0)$/i.test(String(v).trim());

/** Lee la promoción de los datos del caso. Devuelve null si el cliente no tiene. */
export function promocionDe(datos: Record<string, unknown> | null | undefined): Promocion | null {
  if (!datos) return null;
  let texto: string | null = null;
  let codigo: string | null = null;
  let vence: string | null = null;
  const claves: string[] = [];
  for (const [clave, valor] of Object.entries(datos)) {
    const k = normal(clave);
    const cupon = /(^|_)cupon(_|$)/.test(k);
    if (!esPromo.test(k) && !cupon) continue;
    claves.push(clave);
    if (vacio(valor)) continue;
    const v = String(valor).trim();
    if (esPromo.test(k) && esVigencia.test(k)) vence ??= v;
    else if (cupon || esCodigo.test(k)) codigo ??= v;
    else texto ??= v === "true" || valor === true ? "Tiene una promoción disponible" : v;
  }
  if (!texto && !codigo) return null;
  return { texto: texto ?? "Tiene una promoción disponible", codigo, vence, claves };
}
