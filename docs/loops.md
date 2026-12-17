# Productos, roles y loops

## Productos y roles

- El CRM tiene varios **productos** (Vivolife, Bluemeds, Servicios clínicos). Cada campaña, fuente, señal y loop pertenece a uno.
- Arriba del menú está el selector **Producto**. Al elegir uno, todo el CRM (campañas, colas, contactos, señales, loops, escalamientos) muestra solo ese producto. «Todos mis productos» los junta.
- **Administrador:** ve todos los productos.
- **Los demás** tienen un rol **por producto** (Usuarios → *Productos*): asesor, supervisor o sin acceso. Una misma persona puede ser supervisora en Bluemeds y asesora en Vivolife. Sin rol en un producto no ve nada de él.
- Al agregar a alguien al equipo de una campaña queda con acceso a ese producto. Al quitarle el acceso al producto sale de los equipos de sus campañas (sus contactos asignados se reasignan desde la campaña).
- Todo se hace cumplir en la base de datos (`crm_19`); el selector es un filtro, no el permiso.

## Loops

Un **loop** es una regla de señal: «las personas que cumplen esta condición en Fabric caen en esta campaña». Se crean en Señales → Reglas. Cada loop tiene una **familia**:

| Familia | Qué es | Ejemplos |
|---|---|---|
| Preventivos | Antes de que se caiga: se llama con anticipación | Vence en 30 días · receta o seguro por vencer en 15 días · día 60 de un crónico con 3 meses fijos |
| Reactivos | Ya se cayó y se busca recuperar | Baja con medicamento crónico · cancelación evitable · cobro fallido · canceló sin motivo |
| Por segmento | Grupos que retienen peor que el promedio | Lípidos día 60 · pacientes con seguro mes 2→3 · clase A+ · sin seguro antes del 2.º cobro |
| Operativos | Se corrigen sin llamar | Despacho bimestral · error de alta |

### Tablero (menú **Loops**)

Por cada loop: personas, **facturación mensual en juego**, y el avance: sin gestionar, llamadas, contactadas, en seguimiento, denegadas, recuperadas (con monto). «Ver personas» lista nombre, teléfono, valor mensual, estado y asesor, primero las que faltan por llamar.

Para que el tablero tenga la facturación, la consulta de Fabric debe devolver la columna **`monto`** (lo que la persona factura al mes). Para que «recuperadas» se llene sola, hace falta un loop de cierre: una señal (por ejemplo `cobro_exitoso`) con la regla en «Cierra el caso».

### Catálogo de loops de Bluemeds (del documento de retención)

Punto de partida para definir con negocio. La columna «Dato en Fabric» indica si ya se validó que el modelo semántico lo trae.

| Loop | Familia | Señal | Dato en Fabric |
|---|---|---|---|
| Cancelación evitable (60 días) | Reactivo | Canceló con motivo evitable | **Validado** (79 personas el 2 dic 2026) |
| Baja con medicamento crónico | Reactivo | Canceló y su primera orden era de uso continuo | Por validar: clasificación de crónicos |
| Canceló sin dejar motivo | Reactivo | Baja en los primeros 45 días, o entre el día 60 y 105 | Por validar: días desde el alta |
| Cobro fallido o sin tarjeta | Reactivo | Cobro rechazado tras 2 intentos | Por validar: intentos de cobro |
| Vence en 30 días | Preventivo | Suscripción, receta o autorización que vence en 30 días | Por validar: fecha de vencimiento |
| Receta o seguro por vencer | Preventivo | Vence en 15 días | Por validar |
| Tres meses fijos en crónico | Preventivo | Día 60 a 75 de una suscripción de 3 meses con crónico | Por validar: duración del alta |
| Trabas con la aseguradora | Preventivo | Autorización pendiente 7 días antes del cobro | Por validar |
| Lípidos día 60 · con seguro mes 2→3 · clase A+ · sin seguro · 30 a 44 años · vitaminas | Por segmento | Paciente del segmento antes del cobro donde más se cae | Por validar: segmentos por medicamento |
| Despacho bimestral · error de alta | Operativo | Primer despacho para 60 días · alta día 0 a 3 | Por validar |

## Pruebas

`scripts/prueba-productos-local.sql` (20 comprobaciones, base local): roles distintos por producto para la misma persona, producto activo, quitar el acceso, cambio de rol general, casos con su loop y su valor mensual, y las cifras del tablero.

## Prioridad entre loops y dentro del loop (crm_25)

- **Una persona, varios loops, un solo caso.** Si alguien cumple tres loops del mismo producto, se le llama una vez. El caso
  se trabaja bajo el loop de **prioridad más alta** (la nota más baja: 1 va primero) y recuerda los demás (`crm_caso_loops`).
  Si sale de ese loop pero sigue en otro, el caso continúa bajo el siguiente; se cierra cuando ya no está en ninguno.
- **Dentro del loop** se ordena por monto (mayor primero, por omisión), por un campo numérico, o «por tipo» en el orden
  que indique el administrador (ej. tarjeta de crédito antes que débito; dentro de cada tipo, mayor monto primero).
  Se configura en Señales → Reglas → Filtro, junto con el color del loop.
- **Una sola bandeja.** «Tomar siguiente» y la lista del ejecutivo barren primero el loop 1, luego el 2, luego el 3,
  sin importar la campaña. La bandeja muestra cada loop con su color y su nota, y permite ver uno solo.
- **Resultados.** Cada caso cuenta en el loop bajo el que se trabaja; el tablero de Loops indica cuántas personas más
  cumplen un loop pero se atienden en otro de mayor prioridad.
- Prueba: `scripts/prueba-prioridad-local.sql`.

## La campaña es el loop (crm_28)

Para quien usa el CRM hay una sola unidad de trabajo: el **loop**. Es la campaña de siempre (`crm_campanas`): tiene equipo,
guion, tope de intentos, resultados, su propia base cargada (Excel), una **prioridad** (1 se atiende primero) y un color.
En el menú, «Campañas» se llama «Loops». Los loops por filtro sobre la base del producto (`crm_reglas`, pantallas
`/loops`, `/base` y `/senales`) siguen en el código y en la base de datos, pero ya no aparecen en el menú.

- Cada caso toma la prioridad de su loop y, dentro, se ordena de mayor a menor monto.
- «Ordenar prioridad» (en la lista de loops) reordena todos los loops de un producto; las bandejas lo siguen en el acto.
- Una persona cargada en dos loops tiene un caso en cada uno; la ficha muestra los otros loops en que está.

## Ordenar y filtrar la lista por datos extra (crm_47)

Cada dato extra de la base de un loop (aseguradora, última canasta, fecha del último cobro, grupo, medicamento…) se puede
usar en la lista de contactos para ordenar y filtrar, sin configurar nada:

- `crm_campos_extra(loop)` arma el catálogo en el momento: qué datos tiene el loop y su tipo (texto, número, fecha o
  sí/no), detectado por los valores. Un dato nuevo que llegue en la próxima carga aparece solo.
- `crm_buscar_casos(..., p_filtros, p_orden)` aplica varios filtros a la vez y ordena según el tipo: los montos como
  números («Q329» > «Q95») y las fechas como fechas (AAAA-MM-DD, DD/MM/AAAA o DD-MM-AAAA). Los vacíos van al final.
- En pantalla (pestaña Contactos del loop y menú Contactos al elegir un loop): los datos extra son columnas; el
  encabezado ordena con un clic; «Agregar filtro por dato» combina condiciones; «Elegir columnas» decide cuáles se ven.
- Corre con los permisos de quien consulta: un ejecutivo solo ordena y filtra sus contactos.
- Prueba: `scripts/prueba-datos-extra-local.sql`.
