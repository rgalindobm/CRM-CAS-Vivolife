# CRM CAS

CRM web del contact center (CAS) de Blue Medical. Nació para las campañas de Vivolife y ahora es **multiproducto** (Vivolife, Bluemeds, Servicios clínicos): cada campaña pertenece a un producto. Los contactos llegan por Excel o por **señales** que envía Fabric (ver [docs/senales.md](docs/senales.md)). Los casos los atienden personas o **canales agénticos** que escalan a una persona cuando no pueden resolver (ver [docs/agentes.md](docs/agentes.md)). Cada persona tiene un rol por producto y el avance se mide por loop (ver [docs/loops.md](docs/loops.md)). Los asesores registran cada llamada a mano; no hay integración con la central telefónica.

- Español, moneda Q, zona horaria America/Guatemala.
- Next.js (App Router) + Tailwind + Supabase (Postgres, Auth, RLS).
- Sin llaves secretas: la app usa solo la URL y la publishable key de Supabase. Toda la seguridad vive en la base de datos.

## Variables de entorno

| Variable | Valor |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://gcgxarlzzcemjpjqopyk.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | publishable key del proyecto (`sb_publishable_…`) |

Están en `.env.example`. En Vercel van en Settings → Environment Variables. La app web (navegador) no usa ninguna llave secreta. Las funciones de Supabase usan `service_role`, que la pone Supabase dentro de la función y nunca sale de ahí: no va en el repositorio, ni en Vercel, ni en el navegador.

## Correr en local

```bash
cp .env.example .env.local
npm install
npm run dev
```

## Base de datos

Las migraciones están en `supabase/migrations/` y se aplican en orden. Todo usa el prefijo `crm_` en `public` y el esquema privado `crm_privado`; no tocan los esquemas `core` ni `staging` del tablero que comparte el proyecto.

| Archivo | Contenido |
|---|---|
| `crm_01_tablas` | Tablas, índices, permisos base, RLS activado |
| `crm_02_seguridad` | Quién soy / rol, restricción de dominio en `auth.users`, políticas RLS |
| `crm_03_reglas` | Trigger de gestiones (intentos, estados, no contactar), historial de cambios |
| `crm_04_funciones` | Vista `crm_v_casos` y funciones: cola, bloqueo, asignación, cupones, cargas |
| `crm_05_dashboard` | `crm_dashboard` y `crm_exportar` (cada exportación queda registrada) |
| `crm_06_semilla` | Administrador inicial, resultados, motivos, 3 campañas y 450 cupones |
| `crm_07_ajuste_extra` | Ajuste del filtro de campos extra |
| `crm_08` … `crm_14` | Código fijo, alcance por campaña, reasignar/archivar, correcciones de seguridad, preregistro |
| `crm_15_correcciones_qa` | Correcciones de la prueba de QA: cupón solo con pago, compromiso con monto, dashboard por cliente, búsqueda sin tildes, bloqueo de 5 min, supervisor limitado a su equipo, nadie cambia su propio rol, resumen completo de cargas, nombres en el historial |
| `crm_16_sesion_cerrada` | Una sesión cerrada o revocada pierde el acceso y el rol al instante |
| `crm_17_productos_senales` | Productos, hash de DPI, fuentes con llave, reglas (señal → campaña), bitácora de señales, prioridad en la cola |
| `crm_24_avance_central` | Tablero central de avances por producto, campaña, loop y ejecutivo |
| `crm_23_base_flexible` | Base de clientes por producto con campos libres (lo que traiga el Excel), catálogo de campos detectados y loops por filtro que se recalculan en cada carga |
| `crm_22_fabric_directo` | Cada loop guarda su consulta de Fabric; el CRM la corre con un botón y crea los casos |
| `crm_21_rutas_canal` | Ruta de atención por loop (solo personas, solo canal, canal primero y personas después), traspaso de exitosos a la bandeja humana y lotes para proveedores por campañas |
| `crm_20_solo_servidor` | Quita a los usuarios con sesión el permiso de ejecutar las funciones solo servidor (señales y API de agentes) |
| `crm_19_roles_producto_loops` | Rol por producto (asesor o supervisor), producto activo, loops con familia, valor mensual por caso y tablero de loops |
| `crm_18_canales_escalamiento` | Canales agénticos (usuarios de sistema), API de agentes, escalamiento a cola, otro equipo, teléfono, WhatsApp o ticket, motivos que escalan siempre, reglas que asignan a un canal o cierran el caso por señal |

### Reglas que hace cumplir la base de datos

1. Solo correos `@mibluemedical.com` pueden tener cuenta (trigger en `auth.users`, aplica a todo el proyecto).
2. Solo entra al CRM quien esté en `crm_usuarios` y activo. Roles: ejecutivo (el que llama; en la base se llama `asesor`), supervisor y administrador.
3. El asesor solo ve sus contactos asignados (RLS). Exportar es solo para supervisor y admin, y queda en el historial.
4. Cada gestión exige resultado y comentario; sube el contador de intentos; al llegar al tope el caso pasa a "agotado" sin borrarse.
5. Las gestiones no se editan ni se borran.
6. Dos personas no pueden registrar en el mismo contacto a la vez (bloqueo de 5 minutos que la ficha renueva y suelta al cerrarse; `FOR UPDATE SKIP LOCKED`). Supervisor y administrador abren fichas ajenas en modo lectura hasta empezar a registrar.
7. "No contactar" saca al contacto de todas las colas.
8. Un cupón no se asigna dos veces; un contacto recibe un solo cupón por campaña.
9. Cargar una base no borra historial ni duplica contactos (ID de suscripción, luego teléfono). Con "base completa", los casos que ya no vienen pasan a "resuelto".
10. No hay campo para números de tarjeta; comentarios y cargas rechazan o descartan valores que parezcan número de tarjeta.
11. El cupón solo se asigna a un caso en "Pagó o renovó"; un "Compromiso" exige fecha y monto.
12. El supervisor solo asigna, reparte o reasigna a personas del equipo de la campaña y solo ve a esas personas.
13. Nadie puede cambiar su propio rol, desactivarse ni archivarse.
14. Cerrar sesión (aquí o en todos los dispositivos) o archivar a alguien corta su acceso a los datos al instante, aunque su token no haya vencido.
15. Las señales solo entran por el servidor con la llave de una fuente activa; la misma señal no se procesa dos veces; una señal nunca duplica un caso abierto ni crea casos para alguien marcado "No contactar".
16. Un canal agéntico solo ve y registra los casos que tiene asignados, dentro de su horario, y nunca desde el navegador. No puede iniciar sesión ni cambiar de rol. Una persona no puede registrar una gestión a nombre de un canal.
17. Un caso escalado entra de primero en la cola humana; un motivo marcado «escala siempre» escala aunque el agente no lo pida.
18. El DPI no se guarda: solo su hash. Las señales descartan campos de documento de identidad y cualquier cosa que parezca tarjeta.

## Despliegue en Vercel

Producción se despliega desde la rama `main`.

1. En Vercel, equipo `crm-cas-vivolife-public` → **Add New… → Project** → importar `rgalindobm/CRM-CAS-Vivolife`.
2. Framework: Next.js (se detecta solo). No cambiar comandos de build.
3. **Environment Variables**: `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` (valores de `.env.example`).
4. **Deploy**. Luego poner la URL de producción en Supabase (siguiente sección).

## Pruebas de reglas

`scripts/prueba-reglas.mjs` prueba contra Supabase real, entrando como usuarios, 57 reglas (RLS, dominio, intentos, agotado, no contactar, cupones en paralelo, bloqueo, cargas sin duplicados, base completa, exportación registrada). Necesita tres usuarios temporales con contraseña creados por SQL; ver el encabezado del archivo. Borre esos usuarios y las campañas "PRUEBA REGLAS …" al terminar.

## Quién ve qué

| | Administrador | Supervisor | Asesor |
|---|---|---|---|
| Campañas | Todas | Solo donde está en el equipo | Solo las de su equipo |
| Contactos y casos | Todos | Todos los de sus campañas | Solo los asignados a él |
| Llamadas (gestiones) | Todas | Las de sus campañas | Las de sus casos |
| Cargar bases, asignar, exportar, cupones, refuerzos | Todo | Solo en sus campañas | No |
| Historial | Todo | Lo suyo y lo de sus campañas | No |
| Usuarios | Agrega, edita, da acceso | Solo da acceso a asesores de sus campañas | No |
| Campañas, resultados y motivos | Crea y edita | No | No |

Se hace cumplir en la base de datos (RLS y funciones, migración `crm_09`), no solo en pantalla. Los casos nunca se editan directo: solo por las funciones del CRM. Prueba automática: `scripts/prueba-permisos.mjs` (39 reglas).

**Para que un supervisor o asesor vea una campaña, el administrador debe agregarlo al equipo** (Campañas → Editar → Equipo).

## Pruebas de seguridad

`scripts/prueba-seguridad.mjs` prueba contra el proyecto real, con usuarios y contactos de PRUEBA (secciones `sin-sesion`, `asesor`, `importacion`, `registro`). Cubre: sin sesión no se lee ni se escribe nada; un asesor no ve ni toca casos de otro; no exporta, no importa, no ve usuarios ni cambia roles; cupones y reportes acotados; las cargas no resuelven ni pisan casos de otras campañas; el dominio `@mibluemedical.com` se hace cumplir en el servidor; no hay llaves secretas en el repositorio ni en el navegador; todas las tablas tienen RLS. Limpieza: `scripts/prueba-seguridad-limpiar.sql`.

**Configuración pendiente en el panel de Supabase** (no se puede hacer desde el código): Authentication → Sign In / Providers → desactivar **"Allow new users to sign up"**. Las cuentas las crea la función `crm-generar-acceso`; con el registro público abierto cualquiera puede crear cuentas sin confirmar con un correo @mibluemedical.com (no pueden ver datos, pero ensucian la lista de usuarios de Auth). Mientras tanto, la migración 13 borra cualquier contraseña puesta de antemano cuando la cuenta se confirma.

## Prueba de QA (diciembre 2026)

Se probó cada pantalla con los tres roles en computadora, tablet y celular (cuentas `qa.asesor`, `qa.supervisor`, `qa.admin` y campañas "PRUEBA QA – …"). `scripts/prueba-qa-servidor.mjs` repite las 17 comprobaciones de servidor de esa ronda (requiere `QA_PASSWORD`).

## Reasignar, archivar y datos de prueba

- **Reasignar de un asesor a otros** (Campañas → Asignación): se elige el asesor de origen (aunque esté archivado), los destinos, y se ve cómo quedaría el reparto equitativo **antes** de confirmar. Solo mueve los casos pendientes; el historial de llamadas no cambia. Solo supervisor de esa campaña y administrador. Queda en el Historial.
- **Archivar** (solo administrador): campañas y usuarios se archivan sin borrar nada. Lo archivado no aparece en listas, reportes ni filtros. El interruptor **Mostrar archivados** (menú lateral, solo administrador) lo vuelve a mostrar con una franja de aviso, y ahí se puede **Restaurar**. Archivar un usuario lo desactiva, borra su código fijo, lo saca de los equipos y cierra su sesión; sus casos asignados se reasignan aparte.
- **Fecha de próximo contacto obligatoria**: cada resultado puede exigirla (Configuración → "Exige fecha de próximo contacto"); hoy "Contactado" y "Seguimiento agendado". El comentario es siempre obligatorio. Lo exige el servidor, no solo la pantalla.
- **Listas rápidas**: las listas de contactos se piden por páginas de 50 (`crm_buscar_casos`).

## Carga de bases con IA

Al subir un Excel o CSV, la función `supabase/functions/crm-asistente-carga` le pide a Claude (`claude-opus-5-5`) que interprete el archivo: fila de encabezados, qué columna es qué, nombres partidos en dos columnas, dos teléfonos en una celda, formato de fechas, coma decimal y valores de estado de tarjeta. También marca columnas sensibles (número de tarjeta, DPI) para no cargarlas.

- **Solo salen hacia Claude los encabezados y 5 filas de muestra con los datos personales ocultos** (ej. `Ma*** Pé***`, `55##-##34`). La base completa nunca sale; la app aplica el plan a todas las filas en el navegador. En la pantalla, "Ver lo enviado" muestra exactamente qué se envió.
- La llave `ANTHROPIC_API_KEY` vive solo en Supabase (Edge Functions → Secrets).
- Si la llave falta o la IA falla, se usa el lector estándar y se puede mapear a mano.

## Acceso de usuarios (sin correo)

No se usa el servidor de correo de Blue Medical. Para que alguien entre:

1. El administrador lo agrega en **Usuarios** (correo, nombre, rol).
2. El administrador (o el supervisor, solo para asesores) pulsa **Generar acceso** y envía el mensaje por Teams o WhatsApp.
3. El mensaje trae un enlace y un código de un solo uso que vencen en 1 hora. Generar uno nuevo anula el anterior.
4. Después de entrar, la sesión queda abierta en ese navegador.

Lo hace la función `supabase/functions/crm-generar-acceso` (Supabase Edge Function). La llave `service_role` la pone Supabase dentro de la función; no está en el repositorio ni en Vercel. Cada acceso generado queda en el Historial.

**Código fijo (solo administradores):** cada administrador puede definir su propio código desde "Mi código fijo" (menú lateral) y entrar siempre con correo + código. Es la contraseña de Supabase Auth; un trigger en `auth.users` rechaza que un usuario que no es administrador se ponga una, y si un administrador cambia de rol o se desactiva, su código se borra. El cambio queda en el Historial (sin el código).

El enlace por correo sigue disponible en la pantalla de inicio ("Recibir enlace por correo"), pero con el correo integrado de Supabase solo llega a los miembros de la organización de Supabase.

## Datos de prueba

Hay tres usuarios de prueba con código fijo, uno por perfil: `prueba.asesor@`, `prueba.supervisor@` y `prueba.admin@mibluemedical.com`. También hay una campaña "PRUEBA – Campaña de práctica" con 25 contactos ficticios (15 asignados al asesor de prueba, 10 sin asignar) y 20 cupones `PRUEBA-CUPON-n`, separada de las campañas y cupones reales.

Para quitarlos: `scripts/limpiar-datos-prueba.sql` (pegar en el SQL Editor de Supabase), o desactivar los usuarios desde Usuarios y cerrar la campaña.

## Configuración de Supabase Auth (manual, una vez)

En el panel de Supabase → Authentication:

1. **URL Configuration** → *Site URL*: la URL de producción de Vercel. *Redirect URLs*: `https://<dominio>/**` y `http://localhost:3000/**`.
2. **Emails → Magic Link**: usar esta plantilla para que el enlace pida un clic de confirmación (evita que los filtros de correo gasten el enlace) y además traiga el código:

   ```html
   <h2>CRM CAS</h2>
   <p><a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email">Entrar al CRM CAS</a></p>
   <p>O escriba este código en la pantalla de inicio de sesión: <strong>{{ .Token }}</strong></p>
   ```

   Usar la misma plantilla en **Confirm signup** (es el correo que recibe un usuario la primera vez).
3. **SMTP Settings**: configurar un SMTP propio. El correo integrado de Supabase solo envía a miembros de la organización y muy pocos correos por hora.

## Estructura

```
src/app/login, src/app/auth/confirm   Acceso por enlace mágico
src/app/(app)/                        Pantallas (todas son componentes de cliente)
  page.tsx                            Inicio / cola del día
  contactos/                          Lista y ficha + registro de llamada
  campanas/                           Lista, vista, crear/editar, cargar base
  senales/                            Señales recibidas, reglas, canales y escalamiento, fuentes y productos
  avances/                            Tablero central: avance por producto, campaña, loop y ejecutivo
  base/                               Base de clientes por producto: cargar Excel y campos detectados (ver docs/base-flexible.md)
  loops/                              Tablero de loops: personas, facturación en juego y avance
  escalamientos/                      Bandeja de casos que un agente o un asesor pasó a una persona
  cupones/ reportes/ historial/ usuarios/ configuracion/
src/components/                       Interfaz compartida y componentes por área
src/lib/                              Cliente Supabase, tipos, formatos, Excel, validación de cargas
supabase/migrations/                  Esquema, seguridad y reglas
supabase/functions/crm-senales/       Entrada de señales (servidor a servidor, con llave de fuente)
supabase/functions/crm-fabric/        Corre en Fabric la consulta de cada loop y trae a las personas (ver docs/fabric-directo.md)
supabase/functions/crm-agentes/       API para agentes de voz, de WhatsApp y marcadores (con llave de canal)
docs/                                 Análisis, guía de señales y notebook de Fabric
public/plantillas/                    Plantilla y Excel de ejemplo para cargar bases
scripts/generar-plantillas.mjs        Regenera los Excel de ejemplo (datos ficticios)
```

## Carga de bases

Columnas reconocidas (por nombre, con variantes): ID suscripción, Nombre, Teléfono, Teléfono 2, Correo, Plan, Vencimiento, Estado tarjeta, Monto pendiente, Asesor (correo), más los campos extra de cada campaña. Ejemplo: `public/plantillas/ejemplo-base.xlsx`.
