# Base de clientes flexible y loops por filtro

El camino principal para alimentar los loops: un administrador sube el Excel de un producto y el CRM se adapta a las columnas que traiga. No usa Fabric, tokens ni TI.

## Cómo funciona

1. **Base de clientes → Cargar base.** Se elige el producto y el archivo (Excel o CSV). El CRM propone qué columna es el identificador, el nombre y el teléfono; todas las demás se cargan como campos.
2. **Campos.** Cada columna queda en el catálogo del producto con su tipo (texto, número, fecha, sí o no) y sus valores. Si una carga trae una columna nueva, aparece; si una deja de venir, se marca «No vino en la última carga» y los clientes conservan el valor anterior.
3. **Loops por filtro.** En Señales → Reglas se crea el loop (nombre, descripción, familia, prioridad, campaña, ruta) y con el botón **Filtro** se arman las condiciones: «Estado es uno de MORA», «Días en mora mayor o igual a 30», «Vencimiento en los próximos 30 días»… **Contar personas** muestra cuántas entrarían y su valor antes de guardar.
4. **Actualización.** Cada carga recalcula todos los loops del producto: quien cumple entra a la cola (o se actualiza si ya estaba) y quien dejó de cumplir sale como resuelto. El botón **Actualizar loops** hace lo mismo sin cargar.

## Reglas

- La columna identificador (ID de Vivolife, de suscripción…) debe ser la misma en todas las cargas. Una fila sin identificador se descarta.
- Solo entran a un loop los clientes con nombre y teléfono.
- «Base completa» marcada: quien no venga en el archivo deja de contar para los loops. Sin marcar: los que no vienen no se tocan.
- No se cargan documentos de identidad, fecha de nacimiento ni datos de tarjeta, aunque vengan en el archivo.
- La base completa solo la ve el administrador. Supervisores y ejecutivos ven a las personas cuando caen en su cola.
- El filtro compara textos sin importar mayúsculas. Lo que no venga como columna no se puede filtrar: «días en mora» o «tercer cobro fallido» tienen que venir calculados en el archivo.

## Campos conocidos

`src/lib/camposConocidos.ts` trae los nombres de columna de los modelos de Fabric de Vivolife, Bluemeds y clínicas. Con eso el CRM reconoce solo cuál es el identificador, el nombre y el teléfono, y pone etiquetas legibles («valor_suscripcion» → «Valor de la suscripción»). Una columna que no esté en esa lista se carga igual.

## Sobre usar un modelo de IA

El CRM ya tiene a Claude conectado por API (el asistente que interpreta columnas al cargar bases de campaña; usa la llave `ANTHROPIC_API_KEY` guardada en Supabase y se cobra a esa cuenta, no a una sesión de chat). La detección de columnas y los filtros de esta pantalla están programados: dan siempre el mismo resultado y no cuestan por uso. La IA se puede sumar después para sugerir loops a partir de los campos o para interpretar archivos con encabezados raros.

## Pruebas

`scripts/prueba-base-local.sql` (12 comprobaciones, base local): permisos, detección de campos y tipos, actualización, campo nuevo y campo que dejó de venir, vista previa del filtro, entradas y salidas del loop, y que un valor con comillas no altera la consulta.
