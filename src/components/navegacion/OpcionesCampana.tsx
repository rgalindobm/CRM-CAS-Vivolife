"use client";

// Opciones de un <select> de campañas con "Mis campañas" primero.

interface CampanaOpcion {
  id: string;
  nombre: string;
}

/**
 * <option> de campañas: primero las del usuario. Si hay de los dos grupos, se separan con
 * «Mis campañas» y «Otras campañas»; si no, la lista va sin títulos.
 */
export function OpcionesCampana<T extends CampanaOpcion>({ campanas, mias, etiqueta }: {
  campanas: T[];
  mias: Set<string>;
  etiqueta?: (c: T) => string;
}) {
  const texto = etiqueta ?? ((c: T) => c.nombre);
  const propias = campanas.filter((c) => mias.has(c.id));
  const otras = campanas.filter((c) => !mias.has(c.id));
  const opciones = (lista: T[]) => lista.map((c) => <option key={c.id} value={c.id}>{texto(c)}</option>);

  if (propias.length === 0 || otras.length === 0) return <>{opciones([...propias, ...otras])}</>;
  return (
    <>
      <optgroup label="Mis campañas">{opciones(propias)}</optgroup>
      <optgroup label="Otras campañas">{opciones(otras)}</optgroup>
    </>
  );
}
