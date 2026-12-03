-- CRM CAS · 18 · Canales agénticos, escalamiento a humanos y cierre por señal
--  1. Canales: un agente de voz, de WhatsApp o un marcador que atiende casos igual que un asesor.
--     Cada canal es un «usuario de sistema» (no puede iniciar sesión), así reportes, historial,
--     asignación y reasignación funcionan igual para personas y agentes.
--  2. API de agentes (solo servidor, con la llave del canal): pedir el siguiente caso, registrar el
--     resultado, soltar el caso. El agente solo toca los casos que tiene asignados.
--  3. Escalamiento: del agente (o de un asesor) a la cola humana, a otro equipo, a un teléfono,
--     a un WhatsApp o a un ticket. Un motivo puede escalar siempre (ej. efectos secundarios → médico).
--  4. Reglas: una señal puede asignar el caso a un canal, o CERRAR el caso abierto (ej. «ya pagó»).

-- ---------------------------------------------------------------- 1. usuarios de sistema
alter table public.crm_usuarios add column es_sistema boolean not null default false;
alter table public.crm_usuarios drop constraint crm_usuarios_email_check;
alter table public.crm_usuarios add constraint crm_usuarios_email_check check (
  email = lower(email) and (
    (not es_sistema and email ~ '^[^@[:space:]]+@mibluemedical\.com$')
    -- Un canal usa un correo que Auth nunca acepta (solo @mibluemedical.com): no puede iniciar sesión.
    or (es_sistema and rol = 'asesor' and email ~ '^canal-[a-z0-9]+@canal\.crm$')));

-- Los usuarios de sistema solo cambian por las funciones de canales, nunca desde la pantalla de usuarios.
create or replace function crm_privado.proteger_sistema() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('crm.interno', true), '') = 'on' then return coalesce(new, old); end if;
  if (tg_op <> 'DELETE' and new.es_sistema) or (tg_op <> 'INSERT' and old.es_sistema) then
    raise exception 'Los canales se administran en Señales → Canales y escalamiento' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger crm_proteger_sistema before insert or update or delete on public.crm_usuarios
  for each row execute function crm_privado.proteger_sistema();

create or replace function crm_privado.es_canal(p_usuario uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select u.es_sistema from public.crm_usuarios u where u.id = p_usuario), false)
$$;

-- ---------------------------------------------------------------- canales
create table public.crm_canales (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique check (char_length(btrim(nombre)) > 0),
  tipo text not null check (tipo in ('voz_agente', 'whatsapp_agente', 'marcador', 'otro')),
  usuario_id uuid not null unique references public.crm_usuarios (id) on delete restrict,
  activo boolean not null default true,
  -- Horario en que el canal puede contactar (hora de Guatemala). Fuera de él no recibe casos.
  hora_inicio time not null default '08:00',
  hora_fin time not null default '18:00',
  domingos boolean not null default false,
  -- Cuánto tiempo queda reservado un caso mientras el agente lo atiende.
  minutos_bloqueo int not null default 15 check (minutos_bloqueo between 1 and 240),
  llave_pista text,
  llave_generada_en timestamptz,
  ultimo_uso_en timestamptz,
  creado_por uuid references public.crm_usuarios (id),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  check (hora_fin > hora_inicio)
);

create table crm_privado.canal_llaves (
  canal_id uuid primary key references public.crm_canales (id) on delete cascade,
  llave_hash text not null unique
);
revoke all on crm_privado.canal_llaves from public, anon, authenticated;
alter table crm_privado.canal_llaves enable row level security;

-- ---------------------------------------------------------------- destinos de escalamiento
create table public.crm_destinos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique check (char_length(btrim(nombre)) > 0),
  -- campana: el caso pasa a la cola de otro equipo. telefono / whatsapp / ticket: queda en la bandeja
  -- de escalamientos con el dato para contactar o abrir el ticket.
  tipo text not null check (tipo in ('campana', 'telefono', 'whatsapp', 'ticket')),
  campana_id uuid references public.crm_campanas (id) on delete restrict,
  valor text,
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  check ((tipo = 'campana') = (campana_id is not null)),
  check (tipo = 'campana' or char_length(btrim(coalesce(valor, ''))) > 0)
);

alter table public.crm_motivos
  add column escala_siempre boolean not null default false,
  add column escala_destino_id uuid references public.crm_destinos (id) on delete set null;

create table public.crm_escalamientos (
  id uuid primary key default gen_random_uuid(),
  caso_id uuid not null references public.crm_campana_contactos (id) on delete restrict,
  campana_id uuid not null references public.crm_campanas (id) on delete restrict,
  contacto_id uuid not null references public.crm_contactos (id) on delete restrict,
  -- Vacío = a la cola humana de la misma campaña.
  destino_id uuid references public.crm_destinos (id) on delete set null,
  -- Si el destino es otro equipo: el caso que se creó allá.
  caso_destino_id uuid references public.crm_campana_contactos (id) on delete set null,
  campana_destino_id uuid references public.crm_campanas (id) on delete set null,
  motivo text not null check (char_length(btrim(motivo)) >= 3),
  resumen text,
  de_usuario_id uuid references public.crm_usuarios (id),
  de_canal_id uuid references public.crm_canales (id) on delete set null,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'atendido')),
  atendido_por uuid references public.crm_usuarios (id),
  atendido_en timestamptz,
  nota_atencion text,
  creado_en timestamptz not null default now()
);
create index crm_escalamientos_estado_idx on public.crm_escalamientos (estado, creado_en desc);
create index crm_escalamientos_caso_idx on public.crm_escalamientos (caso_id);
create index crm_escalamientos_caso_destino_idx on public.crm_escalamientos (caso_destino_id);
create index crm_escalamientos_campana_idx on public.crm_escalamientos (campana_id, estado);

-- ---------------------------------------------------------------- casos, gestiones, reglas y señales
alter table public.crm_campana_contactos
  add column escalado_en timestamptz,
  add column escalado_motivo text;
alter table public.crm_campana_contactos drop constraint crm_campana_contactos_origen_check;
alter table public.crm_campana_contactos add constraint crm_campana_contactos_origen_check
  check (origen in ('carga', 'senal', 'escalamiento'));

-- Qué canal registró la gestión (vacío = una persona) y datos de la conversación (duración, enlace, etc.).
alter table public.crm_gestiones
  add column canal_id uuid references public.crm_canales (id) on delete set null,
  add column detalle jsonb;

alter table public.crm_reglas
  add column accion text not null default 'abrir' check (accion in ('abrir', 'cerrar')),
  add column canal_id uuid references public.crm_canales (id) on delete restrict;
alter table public.crm_reglas drop constraint crm_reglas_asignacion_check;
alter table public.crm_reglas add constraint crm_reglas_asignacion_check
  check (asignacion in ('cola', 'reparto', 'canal'));
alter table public.crm_reglas add constraint crm_reglas_canal_check
  check ((asignacion = 'canal') = (canal_id is not null));

alter table public.crm_senales drop constraint crm_senales_estado_check;
alter table public.crm_senales add constraint crm_senales_estado_check check (estado in (
  'nueva', 'caso_creado', 'caso_actualizado', 'caso_reabierto', 'caso_cerrado', 'sin_regla', 'no_contactar',
  'descartada', 'invalida'));

create or replace view public.crm_v_casos with (security_invoker = true) as
select
  cc.id, cc.campana_id, c.nombre as campana, c.tipo as campana_tipo, c.estado as campana_estado, c.max_intentos,
  cc.contacto_id, k.id_suscripcion, k.nombre, k.telefono, k.telefono2, k.correo, k.plan, k.vencimiento,
  k.estado_tarjeta, k.no_contactar, cc.asesor_id,
  crm_privado.nombre_usuario(cc.asesor_id) as asesor,
  cc.estado, cc.intentos, cc.contactado, cc.ultima_gestion_en, cc.ultimo_resultado_id,
  r.nombre as ultimo_resultado, cc.proximo_contacto_en, cc.compromiso_monto, cc.compromiso_fecha,
  cc.monto_pendiente, cc.monto_recuperado, cc.datos_extra, cc.tomado_por, cc.tomado_hasta, cc.creado_en,
  c.producto_id, p.nombre as producto, cc.origen, cc.senal_tipo, cc.segmento, cc.prioridad, cc.ultima_senal_en,
  cc.escalado_en, cc.escalado_motivo, crm_privado.es_canal(cc.asesor_id) as asesor_es_canal
from public.crm_campana_contactos cc
join public.crm_campanas c on c.id = cc.campana_id
join public.crm_productos p on p.id = c.producto_id
join public.crm_contactos k on k.id = cc.contacto_id
left join public.crm_resultados r on r.id = cc.ultimo_resultado_id;

-- ---------------------------------------------------------------- permisos y RLS
revoke all on public.crm_canales, public.crm_destinos, public.crm_escalamientos from anon, authenticated, public;
grant select on public.crm_canales, public.crm_destinos, public.crm_escalamientos to authenticated;
alter table public.crm_canales enable row level security;
alter table public.crm_destinos enable row level security;
alter table public.crm_escalamientos enable row level security;

-- Nombre y tipo de los canales y destinos los ve cualquier usuario del CRM (aparecen en fichas e historial).
create policy crm_canales_ver on public.crm_canales for select to authenticated
  using ((select crm_privado.yo()) is not null);
create policy crm_destinos_ver on public.crm_destinos for select to authenticated
  using ((select crm_privado.yo()) is not null);
create policy crm_escalamientos_ver on public.crm_escalamientos for select to authenticated
  using (crm_privado.puede_gestionar(campana_id)
         or (campana_destino_id is not null and crm_privado.puede_gestionar(campana_destino_id))
         or crm_privado.caso_es_mio(caso_id)
         or (caso_destino_id is not null and crm_privado.caso_es_mio(caso_destino_id)));

create trigger crm_tocar before update on public.crm_canales
  for each row execute function crm_privado.tocar_actualizado();
create trigger crm_tocar before update on public.crm_destinos
  for each row execute function crm_privado.tocar_actualizado();
create trigger crm_auditar after insert or update or delete on public.crm_canales
  for each row execute function crm_privado.auditar();
create trigger crm_auditar after insert or update or delete on public.crm_destinos
  for each row execute function crm_privado.auditar();

-- ---------------------------------------------------------------- administración de canales y destinos
create or replace function public.crm_guardar_canal(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_usuario uuid;
  v_nombre text := btrim(p ->> 'nombre');
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede crear o editar canales' using errcode = '42501';
  end if;
  perform set_config('crm.interno', 'on', true);
  if v_id is null then
    insert into public.crm_usuarios (email, nombre, rol, es_sistema)
    values ('canal-' || replace(gen_random_uuid()::text, '-', '') || '@canal.crm', v_nombre, 'asesor', true)
    returning id into v_usuario;
    insert into public.crm_canales (nombre, tipo, usuario_id, hora_inicio, hora_fin, domingos, minutos_bloqueo, creado_por)
    values (
      v_nombre, p ->> 'tipo', v_usuario,
      coalesce(nullif(p ->> 'hora_inicio', '')::time, '08:00'), coalesce(nullif(p ->> 'hora_fin', '')::time, '18:00'),
      coalesce((p ->> 'domingos')::boolean, false), coalesce(nullif(p ->> 'minutos_bloqueo', '')::int, 15),
      crm_privado.yo())
    returning id into v_id;
  else
    update public.crm_canales set
      nombre = v_nombre,
      hora_inicio = coalesce(nullif(p ->> 'hora_inicio', '')::time, hora_inicio),
      hora_fin = coalesce(nullif(p ->> 'hora_fin', '')::time, hora_fin),
      domingos = coalesce((p ->> 'domingos')::boolean, domingos),
      minutos_bloqueo = coalesce(nullif(p ->> 'minutos_bloqueo', '')::int, minutos_bloqueo),
      activo = coalesce((p ->> 'activo')::boolean, activo)
    where id = v_id
    returning usuario_id into v_usuario;
    if not found then raise exception 'Canal no encontrado'; end if;
    update public.crm_usuarios u set nombre = v_nombre, activo = (select c.activo from public.crm_canales c where c.id = v_id)
    where u.id = v_usuario;
  end if;
  perform set_config('crm.interno', 'off', true);
  return v_id;
end $$;

create or replace function public.crm_generar_llave_canal(p_canal uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_llave text;
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede generar llaves' using errcode = '42501';
  end if;
  if not exists (select 1 from public.crm_canales c where c.id = p_canal) then raise exception 'Canal no encontrado'; end if;
  v_llave := 'crmc_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into crm_privado.canal_llaves (canal_id, llave_hash)
  values (p_canal, encode(sha256(convert_to(v_llave, 'UTF8')), 'hex'))
  on conflict (canal_id) do update set llave_hash = excluded.llave_hash;
  perform set_config('crm.omitir_auditoria', 'on', true);
  update public.crm_canales set llave_pista = right(v_llave, 4), llave_generada_en = now() where id = p_canal;
  perform set_config('crm.omitir_auditoria', 'off', true);
  perform crm_privado.registrar_auditoria('generar_llave', 'crm_canales', p_canal::text, null);
  return v_llave;
end $$;

create or replace function public.crm_guardar_destino(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid; v_tipo text := p ->> 'tipo';
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede crear o editar destinos' using errcode = '42501';
  end if;
  if crm_privado.parece_tarjeta(p ->> 'valor') then raise exception 'No escriba números de tarjeta en el CRM'; end if;
  if v_id is null then
    insert into public.crm_destinos (nombre, tipo, campana_id, valor, activo)
    values (btrim(p ->> 'nombre'), v_tipo,
            case when v_tipo = 'campana' then (p ->> 'campana_id')::uuid end,
            case when v_tipo <> 'campana' then btrim(p ->> 'valor') end,
            coalesce((p ->> 'activo')::boolean, true))
    returning id into v_id;
  else
    update public.crm_destinos d set
      nombre = btrim(p ->> 'nombre'),
      campana_id = case when d.tipo = 'campana' then coalesce(nullif(p ->> 'campana_id', '')::uuid, d.campana_id) end,
      valor = case when d.tipo <> 'campana' then coalesce(nullif(btrim(coalesce(p ->> 'valor', '')), ''), d.valor) end,
      activo = coalesce((p ->> 'activo')::boolean, d.activo)
    where d.id = v_id;
    if not found then raise exception 'Destino no encontrado'; end if;
  end if;
  return v_id;
end $$;

-- Un motivo puede escalar siempre (ej. «Efectos secundarios» → médico). Vacío en destino = cola humana.
create or replace function public.crm_motivo_escalamiento(p_motivo uuid, p_escala boolean, p_destino uuid default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede cambiar el escalamiento' using errcode = '42501';
  end if;
  update public.crm_motivos set escala_siempre = coalesce(p_escala, false),
    escala_destino_id = case when coalesce(p_escala, false) then p_destino end
  where id = p_motivo;
  if not found then raise exception 'Motivo no encontrado'; end if;
end $$;

create or replace function public.crm_guardar_regla(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_campana uuid := (p ->> 'campana_id')::uuid;
  v_producto uuid;
  v_tipo text := lower(btrim(p ->> 'senal_tipo'));
  v_segmento text := nullif(btrim(coalesce(p ->> 'segmento', '')), '');
  v_accion text := coalesce(nullif(p ->> 'accion', ''), 'abrir');
  v_asignacion text := coalesce(nullif(p ->> 'asignacion', ''), 'cola');
  v_canal uuid := nullif(p ->> 'canal_id', '')::uuid;
begin
  if not crm_privado.es_admin() then
    raise exception 'Solo el administrador puede crear o editar reglas' using errcode = '42501';
  end if;
  select c.producto_id into v_producto from public.crm_campanas c where c.id = v_campana;
  if v_producto is null then raise exception 'Campaña no encontrada'; end if;
  -- Una regla que cierra casos no asigna a nadie.
  if v_accion = 'cerrar' then v_asignacion := 'cola'; end if;
  if v_asignacion <> 'canal' then v_canal := null; end if;
  if v_asignacion = 'canal' and v_canal is null then raise exception 'Elija el canal que atenderá los casos'; end if;

  if v_id is null then
    insert into public.crm_reglas (
      producto_id, nombre, senal_tipo, segmento, campana_id, prioridad, asignacion, dias_reapertura, activa,
      creado_por, accion, canal_id)
    values (
      v_producto, btrim(p ->> 'nombre'), v_tipo, v_segmento, v_campana,
      coalesce(nullif(p ->> 'prioridad', '')::int, 100), v_asignacion,
      nullif(p ->> 'dias_reapertura', '')::int,
      coalesce((p ->> 'activa')::boolean, true), crm_privado.yo(), v_accion, v_canal)
    returning id into v_id;
  else
    update public.crm_reglas set
      producto_id = v_producto, nombre = btrim(p ->> 'nombre'), senal_tipo = v_tipo, segmento = v_segmento,
      campana_id = v_campana,
      prioridad = coalesce(nullif(p ->> 'prioridad', '')::int, 100),
      asignacion = v_asignacion, canal_id = v_canal, accion = v_accion,
      dias_reapertura = nullif(p ->> 'dias_reapertura', '')::int,
      activa = coalesce((p ->> 'activa')::boolean, activa)
    where id = v_id;
    if not found then raise exception 'Regla no encontrada'; end if;
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------- escalar un caso
-- p_destino vacío = a la cola humana de la misma campaña, de primero en la fila.
create or replace function crm_privado.escalar(
  p_caso uuid, p_destino uuid, p_motivo text, p_resumen text, p_usuario uuid, p_canal uuid
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_caso public.crm_campana_contactos;
  v_dest public.crm_destinos;
  v_nuevo uuid;
  v_id uuid;
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_abierto boolean;
begin
  if char_length(v_motivo) < 3 then raise exception 'Indique el motivo del escalamiento'; end if;
  if crm_privado.parece_tarjeta(v_motivo) or crm_privado.parece_tarjeta(p_resumen) then
    raise exception 'No escriba números de tarjeta en el CRM';
  end if;
  select * into v_caso from public.crm_campana_contactos where id = p_caso for update;
  if not found then raise exception 'Caso no encontrado'; end if;
  if v_caso.estado = 'no_contactar'
     or exists (select 1 from public.crm_contactos k where k.id = v_caso.contacto_id and k.no_contactar) then
    raise exception 'El contacto está marcado como "No contactar"';
  end if;
  if p_destino is not null then
    select * into v_dest from public.crm_destinos where id = p_destino and activo;
    if not found then raise exception 'Destino de escalamiento no disponible'; end if;
  end if;
  v_abierto := v_caso.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso');

  perform set_config('crm.omitir_auditoria', 'on', true);
  perform set_config('crm.interno', 'on', true);

  if v_dest.tipo = 'campana' then
    -- Pasa a la cola de otro equipo. Aquí queda resuelto (trasladado); allá entra de primero.
    if v_dest.campana_id = v_caso.campana_id then raise exception 'El destino es la misma campaña'; end if;
    insert into public.crm_campana_contactos as d (
      campana_id, contacto_id, estado, datos_extra, origen, senal_tipo, segmento, prioridad,
      escalado_en, escalado_motivo, proximo_contacto_en)
    values (v_dest.campana_id, v_caso.contacto_id, 'nuevo', v_caso.datos_extra, 'escalamiento', v_caso.senal_tipo,
            v_caso.segmento, 1, now(), v_motivo, now())
    on conflict (campana_id, contacto_id) do update set
      estado = case when d.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso') then d.estado else 'nuevo' end,
      intentos = case when d.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso') then d.intentos else 0 end,
      resuelto_en = null, prioridad = 1, escalado_en = now(), escalado_motivo = excluded.escalado_motivo,
      proximo_contacto_en = now(), datos_extra = d.datos_extra || excluded.datos_extra
    returning d.id into v_nuevo;
    if v_abierto then
      update public.crm_campana_contactos set
        estado = 'resuelto', resuelto_en = now(), proximo_contacto_en = null, tomado_por = null, tomado_hasta = null,
        escalado_en = now(), escalado_motivo = v_motivo
      where id = p_caso;
    end if;
  else
    -- Vuelve a la cola humana de su campaña, de primero. Si un agente lo tenía, se le quita.
    update public.crm_campana_contactos cc set
      asesor_id = case when crm_privado.es_canal(cc.asesor_id) then null else cc.asesor_id end,
      estado = case when v_abierto then cc.estado else 'en_gestion' end,
      resuelto_en = null, prioridad = 1, escalado_en = now(), escalado_motivo = v_motivo,
      proximo_contacto_en = now(), tomado_por = null, tomado_hasta = null
    where cc.id = p_caso;
  end if;

  insert into public.crm_escalamientos (
    caso_id, campana_id, contacto_id, destino_id, caso_destino_id, campana_destino_id, motivo, resumen,
    de_usuario_id, de_canal_id)
  values (p_caso, v_caso.campana_id, v_caso.contacto_id, v_dest.id, v_nuevo,
          case when v_dest.tipo = 'campana' then v_dest.campana_id end,
          v_motivo, nullif(btrim(coalesce(p_resumen, '')), ''), p_usuario, p_canal)
  returning id into v_id;

  perform set_config('crm.omitir_auditoria', 'off', true);
  perform set_config('crm.interno', 'off', true);
  perform crm_privado.registrar_auditoria('escalar', 'crm_campana_contactos', p_caso::text,
    jsonb_build_object('motivo', v_motivo, 'destino', coalesce(v_dest.nombre, 'Cola del equipo'),
                       'canal', (select c.nombre from public.crm_canales c where c.id = p_canal)));
  return v_id;
end $$;

-- Un asesor (en su caso) o un gestor escala desde la ficha.
create or replace function public.crm_escalar(p_caso uuid, p_destino uuid, p_motivo text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_yo uuid := crm_privado.yo(); v_caso public.crm_campana_contactos;
begin
  if v_yo is null then raise exception 'Sin acceso al CRM' using errcode = '42501'; end if;
  select * into v_caso from public.crm_campana_contactos where id = p_caso;
  if not found or not (crm_privado.puede_gestionar(v_caso.campana_id) or v_caso.asesor_id = v_yo) then
    raise exception 'Contacto no encontrado o no asignado a usted' using errcode = '42501';
  end if;
  if p_destino is null then raise exception 'Elija a quién escalar'; end if;
  return crm_privado.escalar(p_caso, p_destino, p_motivo, null, v_yo, null);
end $$;

create or replace function public.crm_atender_escalamiento(p_id uuid, p_nota text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_yo uuid := crm_privado.yo(); e public.crm_escalamientos;
begin
  if v_yo is null then raise exception 'Sin acceso al CRM' using errcode = '42501'; end if;
  select * into e from public.crm_escalamientos where id = p_id for update;
  if not found
     or not (crm_privado.puede_gestionar(e.campana_id)
             or (e.campana_destino_id is not null and crm_privado.puede_gestionar(e.campana_destino_id))
             or crm_privado.caso_es_mio(e.caso_id)
             or (e.caso_destino_id is not null and crm_privado.caso_es_mio(e.caso_destino_id))) then
    raise exception 'Escalamiento no encontrado' using errcode = '42501';
  end if;
  if crm_privado.parece_tarjeta(p_nota) then raise exception 'No escriba números de tarjeta en el CRM'; end if;
  update public.crm_escalamientos set estado = 'atendido', atendido_por = v_yo, atendido_en = now(),
    nota_atencion = nullif(btrim(coalesce(p_nota, '')), '')
  where id = p_id and estado = 'pendiente';
end $$;

-- ---------------------------------------------------------------- gestiones registradas por un canal
-- El registro de la gestión acepta un «actor» fijado por el servidor (la API de agentes), solo cuando
-- no hay sesión de usuario. Se parchea la función vigente: si el texto esperado no está, la migración falla.
do $$
declare v_def text := pg_get_functiondef('crm_privado.gestion_antes()'::regprocedure);
  v_a text := E'  v_yo uuid := crm_privado.yo();\n  v_gestor boolean := crm_privado.es_gestor();';
  v_b text := E'  new.asesor_id := v_yo;';
begin
  if position(v_a in v_def) = 0 or position(v_b in v_def) = 0 then
    raise exception 'No se puede adaptar gestion_antes: cambió su definición';
  end if;
  v_def := replace(v_def, v_a,
    E'  v_actor uuid := case when (select auth.uid()) is null\n'
    '    then nullif(current_setting(''crm.actor'', true), '''')::uuid end;\n'
    '  v_yo uuid := coalesce(v_actor, crm_privado.yo());\n'
    '  v_gestor boolean := v_actor is null and crm_privado.es_gestor();');
  v_def := replace(v_def, v_b,
    E'  new.asesor_id := v_yo;\n'
    '  if v_actor is null then new.canal_id := null; new.detalle := null; end if;');
  execute v_def;
end $$;

-- Después de cada gestión: una persona que atiende un caso escalado cierra el escalamiento;
-- y un motivo marcado «escala siempre» escala el caso.
create or replace function crm_privado.gestion_despues() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m public.crm_motivos;
begin
  if new.canal_id is null then
    update public.crm_escalamientos e set estado = 'atendido', atendido_por = new.asesor_id, atendido_en = now()
    where e.estado = 'pendiente' and (e.caso_id = new.campana_contacto_id or e.caso_destino_id = new.campana_contacto_id);
  end if;
  if new.motivo_id is not null and new.categoria <> 'no_contactar' then
    select * into m from public.crm_motivos where id = new.motivo_id;
    -- A la cola humana solo escala lo que registró un canal; a un destino concreto, cualquiera.
    if m.escala_siempre and (m.escala_destino_id is not null or new.canal_id is not null)
       and not exists (select 1 from public.crm_escalamientos e
                       where e.caso_id = new.campana_contacto_id and e.estado = 'pendiente') then
      perform crm_privado.escalar(new.campana_contacto_id,
        (select d.id from public.crm_destinos d where d.id = m.escala_destino_id and d.activo),
        'Motivo: ' || m.nombre, new.comentario, new.asesor_id, new.canal_id);
    end if;
  end if;
  return null;
end $$;
create trigger crm_gestion_despues after insert on public.crm_gestiones
  for each row execute function crm_privado.gestion_despues();

-- ---------------------------------------------------------------- API de agentes (solo servidor)
create or replace function crm_privado.canal_de_llave(p_llave text) returns public.crm_canales
language plpgsql security definer set search_path = '' as $$
declare c public.crm_canales;
begin
  select k.* into c from crm_privado.canal_llaves ll join public.crm_canales k on k.id = ll.canal_id
  where ll.llave_hash = encode(sha256(convert_to(coalesce(p_llave, ''), 'UTF8')), 'hex');
  if not found then raise exception 'Llave no válida' using errcode = '28000'; end if;
  if not c.activo then raise exception 'El canal está desactivado' using errcode = '28000'; end if;
  return c;
end $$;

-- Entrega el siguiente caso asignado al canal y lo reserva. Devuelve { caso: null, motivo } si no hay.
create or replace function public.crm_agente_siguiente(p_llave text, p_campana uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.crm_canales := crm_privado.canal_de_llave(p_llave);
  v_local timestamp := now() at time zone 'America/Guatemala';
  v_id uuid;
  v_r jsonb;
begin
  perform set_config('crm.omitir_auditoria', 'on', true);
  update public.crm_canales set ultimo_uso_en = now() where id = c.id;
  perform set_config('crm.omitir_auditoria', 'off', true);

  if v_local::time < c.hora_inicio or v_local::time >= c.hora_fin
     or (extract(isodow from v_local) = 7 and not c.domingos) then
    return jsonb_build_object('caso', null, 'motivo', 'fuera_de_horario');
  end if;

  select cc.id into v_id
  from public.crm_campana_contactos cc
  join public.crm_campanas ca on ca.id = cc.campana_id and ca.estado = 'activa' and not ca.archivada
  join public.crm_contactos k on k.id = cc.contacto_id and not k.no_contactar and k.telefono is not null
  where cc.asesor_id = c.usuario_id
    and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
    and (cc.proximo_contacto_en is null or cc.proximo_contacto_en <= now())
    and (cc.tomado_por is null or cc.tomado_hasta < now())
    and (p_campana is null or cc.campana_id = p_campana)
  order by cc.prioridad, cc.proximo_contacto_en nulls first, cc.creado_en, cc.id
  limit 1
  for update of cc skip locked;
  if v_id is null then return jsonb_build_object('caso', null, 'motivo', 'sin_casos'); end if;

  update public.crm_campana_contactos
  set tomado_por = c.usuario_id, tomado_hasta = now() + make_interval(mins => c.minutos_bloqueo)
  where id = v_id;

  select jsonb_build_object(
    'caso_id', cc.id, 'reservado_hasta', cc.tomado_hasta,
    'campana', jsonb_build_object('id', ca.id, 'nombre', ca.nombre, 'guion', ca.guion),
    'producto', p.nombre,
    'persona', jsonb_build_object('nombre', k.nombre, 'telefono', k.telefono, 'telefono2', k.telefono2),
    'motivo_contacto', jsonb_build_object('senal', cc.senal_tipo, 'segmento', cc.segmento),
    'datos', cc.datos_extra,
    'intentos', cc.intentos, 'max_intentos', ca.max_intentos, 'estado', cc.estado,
    'historial', coalesce((
      select jsonb_agg(h order by h ->> 'fecha' desc) from (
        select jsonb_build_object('fecha', g.fecha_hora, 'resultado', r.nombre, 'categoria', g.categoria,
          'comentario', g.comentario, 'por', crm_privado.nombre_usuario(g.asesor_id)) as h
        from public.crm_gestiones g join public.crm_resultados r on r.id = g.resultado_id
        where g.campana_contacto_id = cc.id order by g.fecha_hora desc limit 5) x), '[]'::jsonb),
    'resultados', coalesce((
      select jsonb_agg(jsonb_build_object('nombre', r.nombre, 'categoria', r.categoria,
        'requiere_motivo', r.requiere_motivo,
        'requiere_fecha', r.requiere_fecha or r.categoria = 'seguimiento') order by r.orden, r.nombre)
      from public.crm_campana_resultados cr join public.crm_resultados r on r.id = cr.resultado_id and r.activo
      where cr.campana_id = ca.id), '[]'::jsonb),
    'motivos', coalesce((
      select jsonb_agg(jsonb_build_object('nombre', m.nombre, 'escala_siempre', m.escala_siempre) order by m.orden, m.nombre)
      from public.crm_motivos m where m.activo), '[]'::jsonb),
    'destinos_escalamiento', coalesce((
      select jsonb_agg(jsonb_build_object('nombre', d.nombre, 'tipo', d.tipo) order by d.nombre)
      from public.crm_destinos d where d.activo), '[]'::jsonb))
  into v_r
  from public.crm_campana_contactos cc
  join public.crm_campanas ca on ca.id = cc.campana_id
  join public.crm_productos p on p.id = ca.producto_id
  join public.crm_contactos k on k.id = cc.contacto_id
  where cc.id = v_id;
  return jsonb_build_object('caso', v_r);
end $$;

-- Registra lo que pasó. p:
--   { resultado: "nombre" | categoria: "contactado", comentario, [motivo, proxima_fecha, compromiso_monto,
--     compromiso_fecha, monto_recuperado, detalle{}, escalar: true, escalar_motivo, escalar_a: "nombre del destino"] }
create or replace function public.crm_agente_resultado(p_llave text, p_caso uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.crm_canales := crm_privado.canal_de_llave(p_llave);
  v_caso public.crm_campana_contactos;
  v_res public.crm_resultados;
  v_motivo uuid;
  v_destino uuid;
  v_gestion uuid;
  v_escalamiento uuid;
  v_escalar boolean := coalesce((p ->> 'escalar')::boolean, false);
begin
  if jsonb_typeof(p) <> 'object' then raise exception 'Formato no válido'; end if;
  select * into v_caso from public.crm_campana_contactos where id = p_caso;
  if not found or v_caso.asesor_id is distinct from c.usuario_id then
    raise exception 'El caso no está asignado a este canal' using errcode = '42501';
  end if;

  select r.* into v_res
  from public.crm_campana_resultados cr join public.crm_resultados r on r.id = cr.resultado_id and r.activo
  where cr.campana_id = v_caso.campana_id
    and ((p ->> 'resultado') is not null and lower(r.nombre) = lower(btrim(p ->> 'resultado'))
         or (p ->> 'resultado') is null and r.categoria = p ->> 'categoria')
  order by r.orden, r.nombre limit 1;
  if not found then raise exception 'Resultado no disponible en esta campaña'; end if;

  if nullif(btrim(coalesce(p ->> 'motivo', '')), '') is not null then
    select m.id into v_motivo from public.crm_motivos m
    where m.activo and lower(m.nombre) = lower(btrim(p ->> 'motivo'));
    if v_motivo is null then raise exception 'Motivo no reconocido: %', p ->> 'motivo'; end if;
  end if;
  if v_escalar and nullif(btrim(coalesce(p ->> 'escalar_a', '')), '') is not null then
    select d.id into v_destino from public.crm_destinos d
    where d.activo and lower(d.nombre) = lower(btrim(p ->> 'escalar_a'));
    if v_destino is null then raise exception 'Destino de escalamiento no reconocido: %', p ->> 'escalar_a'; end if;
  end if;

  perform set_config('crm.actor', c.usuario_id::text, true);
  insert into public.crm_gestiones (
    campana_contacto_id, campana_id, contacto_id, asesor_id, resultado_id, categoria, motivo_id, comentario,
    proxima_fecha, compromiso_monto, compromiso_fecha, monto_recuperado, intento_numero, canal_id, detalle)
  values (
    p_caso, v_caso.campana_id, v_caso.contacto_id, c.usuario_id, v_res.id, v_res.categoria, v_motivo,
    coalesce(p ->> 'comentario', ''),
    nullif(p ->> 'proxima_fecha', '')::timestamptz,
    nullif(p ->> 'compromiso_monto', '')::numeric, nullif(p ->> 'compromiso_fecha', '')::date,
    nullif(p ->> 'monto_recuperado', '')::numeric, 0, c.id, crm_privado.limpiar_datos_senal(p -> 'detalle'))
  returning id into v_gestion;
  perform set_config('crm.actor', '', true);

  -- El motivo pudo escalarlo ya (regla «escala siempre»). Si no, y el agente lo pide, se escala.
  select e.id into v_escalamiento from public.crm_escalamientos e
  where e.caso_id = p_caso and e.estado = 'pendiente' order by e.creado_en desc limit 1;
  if v_escalar and v_escalamiento is null and v_res.categoria <> 'no_contactar' then
    v_escalamiento := crm_privado.escalar(p_caso, v_destino,
      coalesce(nullif(btrim(coalesce(p ->> 'escalar_motivo', '')), ''), 'El agente no pudo resolverlo'),
      p ->> 'comentario', c.usuario_id, c.id);
  end if;

  return jsonb_build_object('gestion_id', v_gestion,
    'estado', (select cc.estado from public.crm_campana_contactos cc where cc.id = p_caso),
    'escalado', v_escalamiento is not null);
end $$;

-- Devuelve el caso a la fila sin registrar nada (por ejemplo, falló la llamada por un problema técnico).
create or replace function public.crm_agente_soltar(p_llave text, p_caso uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare c public.crm_canales := crm_privado.canal_de_llave(p_llave);
begin
  update public.crm_campana_contactos set tomado_por = null, tomado_hasta = null
  where id = p_caso and asesor_id = c.usuario_id and tomado_por = c.usuario_id;
  return found;
end $$;

-- ---------------------------------------------------------------- señales: asignar a un canal y cerrar casos
create or replace function crm_privado.contacto_de_senal(s public.crm_senales) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v uuid;
begin
  if s.dpi_hash is not null then
    select k.id into v from public.crm_contactos k where k.dpi_hash = s.dpi_hash order by k.creado_en limit 1;
  end if;
  if v is null and s.id_externo is not null then
    select a.contacto_id into v from public.crm_cuentas a
    where a.producto_id = s.producto_id and a.id_externo = s.id_externo;
  end if;
  if v is null and s.telefono is not null then
    select k.id into v from public.crm_contactos k
    where k.telefono = s.telefono and (k.dpi_hash is null or s.dpi_hash is null)
    order by k.creado_en limit 1;
  end if;
  return v;
end $$;

create or replace function crm_privado.procesar_senal(p_senal uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  s public.crm_senales;
  r public.crm_reglas;
  v_contacto uuid;
  v_no_contactar boolean;
  v_caso public.crm_campana_contactos;
  v_asesor uuid;
  v_estado text;
  v_detalle text;
  v_extra jsonb;
  v_monto numeric;
begin
  select * into s from public.crm_senales where id = p_senal for update;
  if not found then return null; end if;
  if s.estado not in ('nueva', 'sin_regla') then return s.estado; end if;

  -- Regla: primero la del segmento exacto, luego la general; entre iguales, la de mayor prioridad.
  select g.* into r
  from public.crm_reglas g
  join public.crm_campanas c on c.id = g.campana_id
  where g.activa and g.producto_id = s.producto_id and g.senal_tipo = s.tipo
    and (g.segmento is null or lower(g.segmento) = lower(coalesce(s.segmento, '')))
    and c.estado in ('activa', 'pausada') and not c.archivada
  order by (g.segmento is not null) desc, g.prioridad, g.creado_en
  limit 1;
  if not found then
    update public.crm_senales set estado = 'sin_regla', procesada_en = now(),
      detalle = 'No hay una regla activa para esta señal (o su campaña no está activa)' where id = p_senal;
    return 'sin_regla';
  end if;

  v_contacto := crm_privado.contacto_de_senal(s);
  perform set_config('crm.omitir_auditoria', 'on', true);
  perform set_config('crm.interno', 'on', true);

  if r.accion = 'cerrar' then
    -- Señal de resultado (ej. «ya pagó»): cierra el caso abierto de la persona en la campaña.
    select * into v_caso from public.crm_campana_contactos cc
    where cc.campana_id = r.campana_id and cc.contacto_id = v_contacto
      and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso') for update;
    if v_caso.id is null then
      v_estado := 'descartada';
      v_detalle := 'La persona no tenía un caso abierto que cerrar';
    else
      v_monto := case when (s.datos ->> 'monto') ~ '^\d+(\.\d+)?$' then round((s.datos ->> 'monto')::numeric, 2) end;
      update public.crm_campana_contactos cc set
        estado = 'recuperado', recuperado_en = now(), proximo_contacto_en = null, tomado_por = null, tomado_hasta = null,
        monto_recuperado = cc.monto_recuperado + coalesce(v_monto, 0),
        compromiso_cumplido = cc.compromiso_cumplido or cc.compromiso_en is not null,
        datos_extra = cc.datos_extra || jsonb_build_object('Cerrado por señal', s.tipo), ultima_senal_en = now()
      where cc.id = v_caso.id;
      v_estado := 'caso_cerrado';
      v_detalle := case when v_caso.contactado then 'Ya se le había contactado' else 'Se cerró sin haberle contactado' end;
    end if;
  elsif s.nombre is null or s.telefono is null then
    v_estado := 'invalida';
    v_detalle := 'Falta el nombre o un teléfono válido';
  else
    if v_contacto is null then
      insert into public.crm_contactos (nombre, telefono, telefono2, correo, dpi_hash, fuente)
      values (s.nombre, s.telefono, s.telefono2, s.correo, s.dpi_hash, 'señal: ' || s.tipo)
      returning id into v_contacto;
    else
      update public.crm_contactos k set
        nombre = s.nombre,
        telefono = coalesce(s.telefono, k.telefono),
        telefono2 = coalesce(s.telefono2, k.telefono2),
        correo = coalesce(s.correo, k.correo),
        dpi_hash = coalesce(k.dpi_hash, s.dpi_hash)
      where k.id = v_contacto;
    end if;

    insert into public.crm_cuentas (producto_id, contacto_id, id_externo, segmento, datos)
    values (s.producto_id, v_contacto, s.id_externo, s.segmento, s.datos)
    on conflict (producto_id, contacto_id) do update set
      id_externo = coalesce(public.crm_cuentas.id_externo, excluded.id_externo),
      segmento = coalesce(excluded.segmento, public.crm_cuentas.segmento),
      datos = public.crm_cuentas.datos || excluded.datos;

    select k.no_contactar into v_no_contactar from public.crm_contactos k where k.id = v_contacto;
    select * into v_caso from public.crm_campana_contactos cc
    where cc.campana_id = r.campana_id and cc.contacto_id = v_contacto for update;

    v_extra := s.datos || jsonb_strip_nulls(jsonb_build_object('Señal', s.tipo, 'Segmento', s.segmento));

    -- A quién se asigna un caso nuevo o reabierto.
    if r.asignacion = 'canal' then
      select ca.usuario_id into v_asesor from public.crm_canales ca where ca.id = r.canal_id and ca.activo;
    elsif r.asignacion = 'reparto' then
      select u.id into v_asesor
      from public.crm_campana_equipo e
      join public.crm_usuarios u on u.id = e.usuario_id and u.activo and not u.archivado and u.rol = 'asesor'
        and not u.es_sistema
      left join public.crm_campana_contactos x
        on x.asesor_id = u.id and x.campana_id = r.campana_id
       and x.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
      where e.campana_id = r.campana_id
      group by u.id
      order by count(x.id), u.id
      limit 1;
    end if;

    if v_no_contactar or v_caso.estado = 'no_contactar' then
      v_estado := 'no_contactar';
      v_detalle := 'La persona está marcada como «No contactar»';
    elsif v_caso.id is null then
      insert into public.crm_campana_contactos (
        campana_id, contacto_id, asesor_id, estado, datos_extra, origen, senal_tipo, segmento, prioridad,
        ultima_senal_en)
      values (r.campana_id, v_contacto, v_asesor, 'nuevo', v_extra, 'senal', s.tipo, s.segmento, r.prioridad, now())
      returning * into v_caso;
      v_estado := 'caso_creado';
    elsif v_caso.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso') then
      update public.crm_campana_contactos cc set
        datos_extra = cc.datos_extra || v_extra,
        senal_tipo = s.tipo, segmento = coalesce(s.segmento, cc.segmento),
        prioridad = least(cc.prioridad, r.prioridad), ultima_senal_en = now()
      where cc.id = v_caso.id;
      v_estado := 'caso_actualizado';
      v_detalle := 'La persona ya tenía un caso abierto en la campaña';
    elsif r.dias_reapertura is not null
          and coalesce(v_caso.ultima_gestion_en, v_caso.resuelto_en, v_caso.creado_en)
              <= now() - make_interval(days => r.dias_reapertura) then
      -- Nueva oportunidad: vuelve a la fila con los intentos en cero. El historial de llamadas no se toca.
      update public.crm_campana_contactos cc set
        estado = 'nuevo', intentos = 0, proximo_contacto_en = null, resuelto_en = null,
        datos_extra = cc.datos_extra || v_extra,
        origen = 'senal', senal_tipo = s.tipo, segmento = coalesce(s.segmento, cc.segmento),
        prioridad = r.prioridad, ultima_senal_en = now(), escalado_en = null, escalado_motivo = null,
        asesor_id = case
          when r.asignacion = 'canal' then v_asesor
          when exists (select 1 from public.crm_usuarios u
                       where u.id = cc.asesor_id and u.activo and not u.archivado and not u.es_sistema)
            then cc.asesor_id
          else v_asesor end
      where cc.id = v_caso.id;
      v_estado := 'caso_reabierto';
      v_detalle := 'El caso anterior estaba cerrado (' || v_caso.estado || ')';
    else
      v_estado := 'descartada';
      v_detalle := 'La persona ya tuvo un caso en esta campaña (' || v_caso.estado || ')'
        || case when r.dias_reapertura is null then ' y la regla no reabre casos'
                else ' hace menos de ' || r.dias_reapertura || ' días' end;
    end if;
  end if;

  perform set_config('crm.omitir_auditoria', 'off', true);
  perform set_config('crm.interno', 'off', true);

  update public.crm_senales set
    estado = v_estado, detalle = v_detalle, procesada_en = now(), regla_id = r.id, campana_id = r.campana_id,
    contacto_id = v_contacto,
    caso_id = case when v_estado like 'caso_%' then v_caso.id end
  where id = p_senal;
  return v_estado;
end $$;

-- ---------------------------------------------------------------- quién puede ejecutar qué
revoke all on function
  public.crm_guardar_canal(jsonb), public.crm_generar_llave_canal(uuid), public.crm_guardar_destino(jsonb),
  public.crm_motivo_escalamiento(uuid, boolean, uuid), public.crm_escalar(uuid, uuid, text),
  public.crm_atender_escalamiento(uuid, text), public.crm_agente_siguiente(text, uuid),
  public.crm_agente_resultado(text, uuid, jsonb), public.crm_agente_soltar(text, uuid)
from public, anon;

grant execute on function
  public.crm_guardar_canal(jsonb), public.crm_generar_llave_canal(uuid), public.crm_guardar_destino(jsonb),
  public.crm_motivo_escalamiento(uuid, boolean, uuid), public.crm_escalar(uuid, uuid, text),
  public.crm_atender_escalamiento(uuid, text)
to authenticated, service_role;

-- La API de agentes es solo para el servidor (función crm-agentes). Nunca desde el navegador.
grant execute on function
  public.crm_agente_siguiente(text, uuid), public.crm_agente_resultado(text, uuid, jsonb),
  public.crm_agente_soltar(text, uuid)
to service_role;

revoke all on function
  crm_privado.proteger_sistema(), crm_privado.escalar(uuid, uuid, text, text, uuid, uuid),
  crm_privado.gestion_despues(), crm_privado.canal_de_llave(text), crm_privado.contacto_de_senal(public.crm_senales),
  crm_privado.es_canal(uuid)
from public, anon;
grant execute on function crm_privado.es_canal(uuid) to authenticated, service_role;
grant execute on function crm_privado.canal_de_llave(text), crm_privado.contacto_de_senal(public.crm_senales)
to service_role;
