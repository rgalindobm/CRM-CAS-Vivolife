-- CRM CAS · 01 · Tablas
-- Todo vive en public con prefijo crm_. No toca los esquemas core ni staging.

create schema if not exists crm_privado;
revoke all on schema crm_privado from public;
grant usage on schema crm_privado to authenticated, service_role;

create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------- usuarios
create table public.crm_usuarios (
  id uuid primary key default gen_random_uuid(),
  email text not null unique
    check (email = lower(email) and email ~ '^[^@[:space:]]+@mibluemedical\.com$'),
  nombre text not null check (char_length(btrim(nombre)) > 0),
  rol text not null default 'asesor' check (rol in ('asesor', 'supervisor', 'admin')),
  activo boolean not null default true,
  auth_user_id uuid unique references auth.users (id) on delete set null,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

-- ---------------------------------------------------------------- catálogos
create table public.crm_resultados (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique check (char_length(btrim(nombre)) > 0),
  categoria text not null check (categoria in (
    'sin_contacto', 'contactado', 'seguimiento', 'compromiso', 'exito',
    'actualizo_pago', 'no_interesado', 'cancelado', 'no_contactar')),
  requiere_motivo boolean not null default false,
  activo boolean not null default true,
  orden int not null default 100,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

create table public.crm_motivos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique check (char_length(btrim(nombre)) > 0),
  activo boolean not null default true,
  orden int not null default 100,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

-- ---------------------------------------------------------------- campañas
create table public.crm_campanas (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique check (char_length(btrim(nombre)) > 0),
  tipo text not null check (tipo in ('renovacion', 'mora', 'metodo_pago', 'otra')),
  descripcion text,
  fecha_inicio date,
  fecha_fin date,
  meta_diaria int check (meta_diaria is null or meta_diaria >= 0),
  meta_total int check (meta_total is null or meta_total >= 0),
  max_intentos int not null default 5 check (max_intentos between 1 and 50),
  dias_entre_intentos int not null default 1 check (dias_entre_intentos between 0 and 60),
  guion text,
  estado text not null default 'borrador' check (estado in ('borrador', 'activa', 'pausada', 'cerrada')),
  comparte_base text,
  campos_extra jsonb not null default '[]'::jsonb,
  usa_cupones boolean not null default false,
  usa_refuerzo_whatsapp boolean not null default false,
  creado_por uuid references public.crm_usuarios (id),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  check (fecha_fin is null or fecha_inicio is null or fecha_fin >= fecha_inicio)
);

create table public.crm_campana_equipo (
  campana_id uuid not null references public.crm_campanas (id) on delete cascade,
  usuario_id uuid not null references public.crm_usuarios (id) on delete cascade,
  primary key (campana_id, usuario_id)
);
create index crm_campana_equipo_usuario_idx on public.crm_campana_equipo (usuario_id);

create table public.crm_campana_resultados (
  campana_id uuid not null references public.crm_campanas (id) on delete cascade,
  resultado_id uuid not null references public.crm_resultados (id) on delete cascade,
  primary key (campana_id, resultado_id)
);
create index crm_campana_resultados_resultado_idx on public.crm_campana_resultados (resultado_id);

-- ---------------------------------------------------------------- contactos
create table public.crm_contactos (
  id uuid primary key default gen_random_uuid(),
  id_suscripcion text unique,
  nombre text not null check (char_length(btrim(nombre)) > 0),
  telefono text,
  telefono2 text,
  correo text,
  plan text,
  vencimiento date,
  estado_tarjeta text check (estado_tarjeta in ('con_tarjeta', 'vencida', 'sin_tarjeta')),
  monto_pendiente numeric(12, 2),
  fuente text,
  no_contactar boolean not null default false,
  no_contactar_en timestamptz,
  no_contactar_por uuid references public.crm_usuarios (id),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index crm_contactos_telefono_idx on public.crm_contactos (telefono);
create index crm_contactos_telefono2_idx on public.crm_contactos (telefono2);
create index crm_contactos_nombre_trgm_idx on public.crm_contactos
  using gin (nombre extensions.gin_trgm_ops);

-- ---------------------------------------------------------------- cargas
create table public.crm_cargas (
  id uuid primary key default gen_random_uuid(),
  campana_id uuid not null references public.crm_campanas (id) on delete restrict,
  archivo text,
  usuario_id uuid references public.crm_usuarios (id),
  base_completa boolean not null default false,
  estado text not null default 'en_proceso' check (estado in ('en_proceso', 'completada', 'cancelada')),
  total_filas int not null default 0,
  nuevos int not null default 0,
  actualizados int not null default 0,
  reactivados int not null default 0,
  duplicados int not null default 0,
  invalidos int not null default 0,
  resueltos int not null default 0,
  iniciado_en timestamptz not null default now(),
  finalizado_en timestamptz
);
create index crm_cargas_campana_idx on public.crm_cargas (campana_id, iniciado_en desc);

-- ---------------------------------------------------------------- contacto en campaña (caso)
create table public.crm_campana_contactos (
  id uuid primary key default gen_random_uuid(),
  campana_id uuid not null references public.crm_campanas (id) on delete restrict,
  contacto_id uuid not null references public.crm_contactos (id) on delete restrict,
  asesor_id uuid references public.crm_usuarios (id),
  estado text not null default 'nuevo' check (estado in (
    'nuevo', 'en_gestion', 'seguimiento', 'compromiso', 'recuperado', 'metodo_actualizado',
    'no_interesado', 'cancelado', 'agotado', 'resuelto', 'no_contactar')),
  intentos int not null default 0,
  contactado boolean not null default false,
  primer_contacto_en timestamptz,
  ultima_gestion_en timestamptz,
  ultimo_resultado_id uuid references public.crm_resultados (id),
  proximo_contacto_en timestamptz,
  compromiso_monto numeric(12, 2),
  compromiso_fecha date,
  compromiso_en timestamptz,
  compromiso_cumplido boolean not null default false,
  monto_pendiente numeric(12, 2),
  monto_recuperado numeric(12, 2) not null default 0,
  recuperado_en timestamptz,
  resuelto_en timestamptz,
  estado_tarjeta_inicial text,
  datos_extra jsonb not null default '{}'::jsonb,
  tomado_por uuid references public.crm_usuarios (id),
  tomado_hasta timestamptz,
  ultima_carga_id uuid references public.crm_cargas (id),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  unique (campana_id, contacto_id)
);
create index crm_casos_asesor_idx on public.crm_campana_contactos (asesor_id, estado, proximo_contacto_en);
create index crm_casos_campana_estado_idx on public.crm_campana_contactos (campana_id, estado);
create index crm_casos_contacto_idx on public.crm_campana_contactos (contacto_id);
create index crm_casos_carga_idx on public.crm_campana_contactos (campana_id, ultima_carga_id);

-- ---------------------------------------------------------------- gestiones (una fila por llamada)
create table public.crm_gestiones (
  id uuid primary key default gen_random_uuid(),
  campana_contacto_id uuid not null references public.crm_campana_contactos (id) on delete restrict,
  campana_id uuid not null references public.crm_campanas (id) on delete restrict,
  contacto_id uuid not null references public.crm_contactos (id) on delete restrict,
  asesor_id uuid not null references public.crm_usuarios (id),
  fecha_hora timestamptz not null default now(),
  resultado_id uuid not null references public.crm_resultados (id),
  categoria text not null,
  motivo_id uuid references public.crm_motivos (id),
  comentario text not null check (char_length(btrim(comentario)) >= 3),
  proxima_accion text,
  proxima_fecha timestamptz,
  compromiso_monto numeric(12, 2) check (compromiso_monto is null or compromiso_monto >= 0),
  compromiso_fecha date,
  monto_recuperado numeric(12, 2) check (monto_recuperado is null or monto_recuperado >= 0),
  intento_numero int not null
);
create index crm_gestiones_caso_idx on public.crm_gestiones (campana_contacto_id, fecha_hora desc);
create index crm_gestiones_campana_idx on public.crm_gestiones (campana_id, fecha_hora);
create index crm_gestiones_asesor_idx on public.crm_gestiones (asesor_id, fecha_hora);
create index crm_gestiones_contacto_idx on public.crm_gestiones (contacto_id, fecha_hora desc);

-- ---------------------------------------------------------------- cupones
create table public.crm_cupones (
  id uuid primary key default gen_random_uuid(),
  campana_id uuid not null references public.crm_campanas (id) on delete restrict,
  codigo text not null unique,
  numero int not null default 0,
  estado text not null default 'disponible' check (estado in ('disponible', 'asignado', 'canjeado')),
  contacto_id uuid references public.crm_contactos (id),
  campana_contacto_id uuid references public.crm_campana_contactos (id),
  asignado_por uuid references public.crm_usuarios (id),
  asignado_en timestamptz,
  canjeado_en timestamptz,
  canje_sede text,
  canje_referencia text,
  creado_en timestamptz not null default now(),
  check (estado <> 'asignado' or contacto_id is not null),
  check (estado <> 'disponible' or (contacto_id is null and campana_contacto_id is null))
);
create unique index crm_cupones_codigo_lower_idx on public.crm_cupones (lower(codigo));
create unique index crm_cupones_un_cupon_por_caso_idx on public.crm_cupones (campana_contacto_id)
  where campana_contacto_id is not null;
create index crm_cupones_campana_estado_idx on public.crm_cupones (campana_id, estado, numero);
create index crm_cupones_contacto_idx on public.crm_cupones (contacto_id);

-- ---------------------------------------------------------------- refuerzos de WhatsApp
create table public.crm_refuerzos_whatsapp (
  id uuid primary key default gen_random_uuid(),
  campana_id uuid not null references public.crm_campanas (id) on delete restrict,
  contacto_id uuid not null references public.crm_contactos (id) on delete restrict,
  fecha_envio date not null,
  origen text not null default 'manual' check (origen in ('manual', 'excel')),
  nota text,
  creado_por uuid references public.crm_usuarios (id),
  creado_en timestamptz not null default now(),
  unique (campana_id, contacto_id, fecha_envio)
);
create index crm_refuerzos_contacto_idx on public.crm_refuerzos_whatsapp (contacto_id);

-- ---------------------------------------------------------------- historial de cambios
create table public.crm_auditoria (
  id bigint generated always as identity primary key,
  fecha timestamptz not null default now(),
  usuario_id uuid,
  usuario_email text,
  accion text not null,
  entidad text not null,
  entidad_id text,
  detalle jsonb
);
create index crm_auditoria_fecha_idx on public.crm_auditoria (fecha desc);
create index crm_auditoria_accion_idx on public.crm_auditoria (accion, fecha desc);

-- ---------------------------------------------------------------- permisos base
-- Nada para anon. RLS decide qué ve cada usuario autenticado.
revoke all on
  public.crm_usuarios, public.crm_resultados, public.crm_motivos, public.crm_campanas,
  public.crm_campana_equipo, public.crm_campana_resultados, public.crm_contactos,
  public.crm_cargas, public.crm_campana_contactos, public.crm_gestiones, public.crm_cupones,
  public.crm_refuerzos_whatsapp, public.crm_auditoria
from anon, authenticated, public;

grant select on
  public.crm_usuarios, public.crm_resultados, public.crm_motivos, public.crm_campanas,
  public.crm_campana_equipo, public.crm_campana_resultados, public.crm_contactos,
  public.crm_cargas, public.crm_campana_contactos, public.crm_gestiones, public.crm_cupones,
  public.crm_refuerzos_whatsapp, public.crm_auditoria
to authenticated;

grant insert, update, delete on public.crm_usuarios, public.crm_resultados, public.crm_motivos to authenticated;
grant update on public.crm_contactos, public.crm_campana_contactos to authenticated;
grant insert on public.crm_gestiones to authenticated;
grant insert, delete on public.crm_refuerzos_whatsapp to authenticated;

alter table public.crm_usuarios enable row level security;
alter table public.crm_resultados enable row level security;
alter table public.crm_motivos enable row level security;
alter table public.crm_campanas enable row level security;
alter table public.crm_campana_equipo enable row level security;
alter table public.crm_campana_resultados enable row level security;
alter table public.crm_contactos enable row level security;
alter table public.crm_cargas enable row level security;
alter table public.crm_campana_contactos enable row level security;
alter table public.crm_gestiones enable row level security;
alter table public.crm_cupones enable row level security;
alter table public.crm_refuerzos_whatsapp enable row level security;
alter table public.crm_auditoria enable row level security;
