-- CRM CAS · 09 · Cada quien ve solo lo suyo
--  - Administrador: todo.
--  - Supervisor: solo las campañas donde está en el equipo (ver, asignar, cargar, exportar, cupones, historial).
--  - Asesor: solo las campañas de su equipo y solo los casos asignados a él.
-- Se hace cumplir en la base de datos (RLS y funciones), no solo en pantalla.

-- ---------------------------------------------------------------- funciones auxiliares
create or replace function crm_privado.en_equipo(p_campana uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.crm_campana_equipo e
                 where e.campana_id = p_campana and e.usuario_id = crm_privado.yo())
$$;

create or replace function crm_privado.puede_gestionar(p_campana uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select crm_privado.es_admin()
      or (crm_privado.mi_rol() = 'supervisor' and crm_privado.en_equipo(p_campana))
$$;

create or replace function crm_privado.campana_visible(p_campana uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select crm_privado.es_admin()
      or crm_privado.en_equipo(p_campana)
      or exists (select 1 from public.crm_campana_contactos cc
                 where cc.campana_id = p_campana and cc.asesor_id = crm_privado.yo())
$$;

create or replace function crm_privado.caso_es_mio(p_caso uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.crm_campana_contactos cc
                 where cc.id = p_caso and cc.asesor_id = crm_privado.yo())
$$;

create or replace function crm_privado.contacto_visible(p_contacto uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_yo uuid := crm_privado.yo(); v_rol text := crm_privado.mi_rol();
begin
  if v_rol = 'admin' then return true; end if;
  if v_yo is null then return false; end if;
  return exists (
    select 1 from public.crm_campana_contactos cc
    where cc.contacto_id = p_contacto
      and (cc.asesor_id = v_yo
           or (v_rol = 'supervisor' and exists (
                 select 1 from public.crm_campana_equipo e
                 where e.campana_id = cc.campana_id and e.usuario_id = v_yo))));
end $$;

-- Compañeros visibles para un asesor: quienes comparten equipo con él.
create or replace function crm_privado.usuario_visible(p_usuario uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select crm_privado.es_gestor()
      or p_usuario = crm_privado.yo()
      or exists (select 1 from public.crm_campana_equipo a
                 join public.crm_campana_equipo b on b.campana_id = a.campana_id
                 where a.usuario_id = crm_privado.yo() and b.usuario_id = p_usuario)
$$;

-- ---------------------------------------------------------------- políticas
drop policy if exists crm_usuarios_ver on public.crm_usuarios;
create policy crm_usuarios_ver on public.crm_usuarios for select to authenticated
  using ((select crm_privado.yo()) is not null and crm_privado.usuario_visible(id));

drop policy if exists crm_campanas_ver on public.crm_campanas;
create policy crm_campanas_ver on public.crm_campanas for select to authenticated
  using (crm_privado.campana_visible(id));

drop policy if exists crm_campana_equipo_ver on public.crm_campana_equipo;
create policy crm_campana_equipo_ver on public.crm_campana_equipo for select to authenticated
  using (crm_privado.campana_visible(campana_id));

drop policy if exists crm_campana_resultados_ver on public.crm_campana_resultados;
create policy crm_campana_resultados_ver on public.crm_campana_resultados for select to authenticated
  using (crm_privado.campana_visible(campana_id));

drop policy if exists crm_contactos_ver on public.crm_contactos;
create policy crm_contactos_ver on public.crm_contactos for select to authenticated
  using (crm_privado.contacto_visible(id));
drop policy if exists crm_contactos_editar on public.crm_contactos;
create policy crm_contactos_editar on public.crm_contactos for update to authenticated
  using (crm_privado.contacto_visible(id)) with check (crm_privado.contacto_visible(id));

drop policy if exists crm_casos_ver on public.crm_campana_contactos;
create policy crm_casos_ver on public.crm_campana_contactos for select to authenticated
  using (asesor_id = (select crm_privado.yo()) or crm_privado.puede_gestionar(campana_id));
-- Los casos solo cambian por las funciones del CRM (gestión, asignación, carga), nunca directo.
drop policy if exists crm_casos_editar on public.crm_campana_contactos;
revoke update on public.crm_campana_contactos from authenticated;

drop policy if exists crm_gestiones_ver on public.crm_gestiones;
create policy crm_gestiones_ver on public.crm_gestiones for select to authenticated
  using (crm_privado.caso_es_mio(campana_contacto_id) or crm_privado.puede_gestionar(campana_id));

drop policy if exists crm_cupones_ver on public.crm_cupones;
create policy crm_cupones_ver on public.crm_cupones for select to authenticated
  using (crm_privado.puede_gestionar(campana_id)
         or (campana_contacto_id is not null and crm_privado.caso_es_mio(campana_contacto_id)));

drop policy if exists crm_refuerzos_ver on public.crm_refuerzos_whatsapp;
create policy crm_refuerzos_ver on public.crm_refuerzos_whatsapp for select to authenticated
  using (crm_privado.puede_gestionar(campana_id)
         or exists (select 1 from public.crm_campana_contactos cc
                    where cc.campana_id = crm_refuerzos_whatsapp.campana_id
                      and cc.contacto_id = crm_refuerzos_whatsapp.contacto_id
                      and cc.asesor_id = (select crm_privado.yo())));
drop policy if exists crm_refuerzos_crear on public.crm_refuerzos_whatsapp;
create policy crm_refuerzos_crear on public.crm_refuerzos_whatsapp for insert to authenticated
  with check (crm_privado.puede_gestionar(campana_id));
drop policy if exists crm_refuerzos_borrar on public.crm_refuerzos_whatsapp;
create policy crm_refuerzos_borrar on public.crm_refuerzos_whatsapp for delete to authenticated
  using (crm_privado.puede_gestionar(campana_id));

drop policy if exists crm_cargas_ver on public.crm_cargas;
create policy crm_cargas_ver on public.crm_cargas for select to authenticated
  using (crm_privado.puede_gestionar(campana_id));

-- Historial: el admin ve todo; el supervisor, lo que hizo él y lo de sus campañas.
drop policy if exists crm_auditoria_ver on public.crm_auditoria;
create policy crm_auditoria_ver on public.crm_auditoria for select to authenticated
  using ((select crm_privado.es_admin())
         or ((select crm_privado.es_gestor())
             and (usuario_id = (select crm_privado.yo())
                  or (entidad = 'crm_campanas' and entidad_id ~ '^[0-9a-f-]{36}$'
                      and crm_privado.puede_gestionar(entidad_id::uuid)))));

-- ---------------------------------------------------------------- funciones nuevas para la app
-- Campañas donde el usuario está en el equipo o tiene contactos asignados (para "Mis campañas").
create or replace function public.crm_mis_campanas()
returns table (id uuid, nombre text, tipo text, estado text, en_equipo boolean, asignados bigint, pendientes bigint)
language sql stable security definer set search_path = '' as $$
  select c.id, c.nombre, c.tipo, c.estado,
    exists (select 1 from public.crm_campana_equipo e where e.campana_id = c.id and e.usuario_id = crm_privado.yo()),
    (select count(*) from public.crm_campana_contactos cc where cc.campana_id = c.id and cc.asesor_id = crm_privado.yo()),
    (select count(*) from public.crm_campana_contactos cc where cc.campana_id = c.id and cc.asesor_id = crm_privado.yo()
       and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso'))
  from public.crm_campanas c
  where crm_privado.yo() is not null
    and (exists (select 1 from public.crm_campana_equipo e where e.campana_id = c.id and e.usuario_id = crm_privado.yo())
         or exists (select 1 from public.crm_campana_contactos cc where cc.campana_id = c.id and cc.asesor_id = crm_privado.yo()))
  order by (c.estado = 'activa') desc, c.nombre
$$;

-- ¿Puedo gestionar esta campaña? (para la app y las funciones de Supabase)
create or replace function public.crm_puede_gestionar(p_campana uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select crm_privado.puede_gestionar(p_campana)
$$;

-- ¿Puedo generar un acceso para este usuario?
-- Admin: a cualquiera. Supervisor: solo a asesores cuyas campañas son todas suyas
-- (si no, entrando como ese asesor vería campañas que no le corresponden).
create or replace function public.crm_puede_generar_acceso(p_usuario uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when crm_privado.es_admin() then true
    when crm_privado.mi_rol() <> 'supervisor' then false
    else exists (select 1 from public.crm_usuarios u where u.id = p_usuario and u.rol = 'asesor')
      and not exists (
        select 1 from public.crm_campana_equipo e
        where e.usuario_id = p_usuario and not crm_privado.puede_gestionar(e.campana_id))
      and not exists (
        select 1 from public.crm_campana_contactos cc
        where cc.asesor_id = p_usuario and not crm_privado.puede_gestionar(cc.campana_id))
  end
$$;

-- ---------------------------------------------------------------- funciones existentes, ahora limitadas a las campañas propias
create or replace function crm_privado.gestion_antes() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_yo uuid := crm_privado.yo();
  v_gestor boolean := crm_privado.es_gestor();
  v_caso public.crm_campana_contactos;
  v_camp public.crm_campanas;
  v_res public.crm_resultados;
  v_no_contactar boolean;
  v_estado text;
  v_proximo timestamptz;
  v_final boolean;
  v_intentos int;
begin
  if v_yo is null then
    raise exception 'Sin acceso al CRM' using errcode = '42501';
  end if;

  select * into v_caso from public.crm_campana_contactos
  where id = new.campana_contacto_id for update;
  if not found then raise exception 'Contacto de campaña no encontrado'; end if;

  if not crm_privado.puede_gestionar(v_caso.campana_id) and v_caso.asesor_id is distinct from v_yo then
    raise exception 'Este contacto no está asignado a usted' using errcode = '42501';
  end if;

  if v_caso.tomado_por is not null and v_caso.tomado_por <> v_yo and v_caso.tomado_hasta > now() then
    raise exception 'Otro asesor está gestionando este contacto en este momento';
  end if;

  select k.no_contactar into v_no_contactar from public.crm_contactos k where k.id = v_caso.contacto_id;
  if v_no_contactar or v_caso.estado = 'no_contactar' then
    raise exception 'El contacto está marcado como "No contactar"';
  end if;

  select * into v_camp from public.crm_campanas where id = v_caso.campana_id;

  select r.* into v_res from public.crm_resultados r
  join public.crm_campana_resultados cr on cr.resultado_id = r.id and cr.campana_id = v_caso.campana_id
  where r.id = new.resultado_id and r.activo;
  if not found then raise exception 'El resultado no está disponible en esta campaña'; end if;

  new.comentario := btrim(coalesce(new.comentario, ''));
  if char_length(new.comentario) < 3 then
    raise exception 'El comentario es obligatorio';
  end if;
  if crm_privado.parece_tarjeta(new.comentario) or crm_privado.parece_tarjeta(new.proxima_accion) then
    raise exception 'No escriba números de tarjeta en el CRM';
  end if;
  if v_res.requiere_motivo and new.motivo_id is null then
    raise exception 'Este resultado requiere un motivo';
  end if;
  if v_res.categoria = 'seguimiento' and new.proxima_fecha is null then
    raise exception 'Indique la fecha del seguimiento';
  end if;
  if v_res.categoria = 'compromiso' and new.compromiso_fecha is null then
    raise exception 'Indique la fecha del compromiso';
  end if;

  -- Datos que el cliente no decide.
  new.asesor_id := v_yo;
  new.fecha_hora := now();
  new.campana_id := v_caso.campana_id;
  new.contacto_id := v_caso.contacto_id;
  new.categoria := v_res.categoria;
  v_intentos := v_caso.intentos + 1;
  new.intento_numero := v_intentos;
  new.proxima_accion := nullif(btrim(coalesce(new.proxima_accion, '')), '');
  if v_res.categoria <> 'compromiso' then
    new.compromiso_monto := null; new.compromiso_fecha := null;
  end if;
  if v_res.categoria not in ('exito', 'actualizo_pago') then
    new.monto_recuperado := null;
  end if;

  v_final := v_res.categoria in ('exito', 'actualizo_pago', 'no_interesado', 'cancelado', 'no_contactar');
  v_estado := case v_res.categoria
    when 'seguimiento' then 'seguimiento'
    when 'compromiso' then 'compromiso'
    when 'exito' then 'recuperado'
    when 'actualizo_pago' then 'metodo_actualizado'
    when 'no_interesado' then 'no_interesado'
    when 'cancelado' then 'cancelado'
    when 'no_contactar' then 'no_contactar'
    else case when v_caso.estado in ('seguimiento', 'compromiso') then v_caso.estado else 'en_gestion' end
  end;

  if v_final then
    v_proximo := null;
    new.proxima_fecha := null;
  elsif new.proxima_fecha is not null then
    v_proximo := new.proxima_fecha;
  elsif v_res.categoria = 'compromiso' then
    v_proximo := (new.compromiso_fecha::timestamp + time '09:00') at time zone 'America/Guatemala';
  else
    v_proximo := now() + make_interval(days => v_camp.dias_entre_intentos);
  end if;

  -- Tope de intentos: solo agota casos que siguen sin avance.
  if v_estado = 'en_gestion' and v_intentos >= v_camp.max_intentos then
    v_estado := 'agotado';
    v_proximo := null;
  end if;

  perform set_config('crm.interno', 'on', true);

  update public.crm_campana_contactos cc set
    estado = v_estado,
    intentos = v_intentos,
    contactado = cc.contactado or v_res.categoria <> 'sin_contacto',
    primer_contacto_en = case
      when cc.primer_contacto_en is null and v_res.categoria <> 'sin_contacto' then now()
      else cc.primer_contacto_en end,
    ultima_gestion_en = now(),
    ultimo_resultado_id = v_res.id,
    proximo_contacto_en = v_proximo,
    compromiso_monto = case when v_res.categoria = 'compromiso' then new.compromiso_monto else cc.compromiso_monto end,
    compromiso_fecha = case when v_res.categoria = 'compromiso' then new.compromiso_fecha else cc.compromiso_fecha end,
    compromiso_en = case when v_res.categoria = 'compromiso' then now() else cc.compromiso_en end,
    compromiso_cumplido = case
      when v_res.categoria = 'compromiso' then false
      when v_res.categoria in ('exito', 'actualizo_pago') and cc.compromiso_en is not null then true
      else cc.compromiso_cumplido end,
    monto_recuperado = cc.monto_recuperado + coalesce(new.monto_recuperado, 0),
    recuperado_en = case when v_res.categoria in ('exito', 'actualizo_pago') then now() else cc.recuperado_en end,
    tomado_por = null,
    tomado_hasta = null
  where cc.id = v_caso.id;

  -- "No contactar" saca al contacto de todas las colas.
  if v_res.categoria = 'no_contactar' then
    update public.crm_contactos k set
      no_contactar = true, no_contactar_en = now(), no_contactar_por = v_yo
    where k.id = v_caso.contacto_id;

    update public.crm_campana_contactos cc set
      estado = 'no_contactar', proximo_contacto_en = null, tomado_por = null, tomado_hasta = null
    where cc.contacto_id = v_caso.contacto_id
      and cc.id <> v_caso.id
      and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso', 'agotado');

    perform crm_privado.registrar_auditoria('no_contactar', 'crm_contactos', v_caso.contacto_id::text,
      jsonb_build_object('campana_id', v_caso.campana_id));
  end if;

  perform set_config('crm.interno', 'off', true);
  return new;
end $$;

create or replace function public.crm_tomar_contacto(p_caso uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_yo uuid := crm_privado.yo();
  v_id uuid; v_nombre text; v_hasta timestamptz;
begin
  if v_yo is null then raise exception 'Sin acceso al CRM' using errcode = '42501'; end if;

  update public.crm_campana_contactos cc
  set tomado_por = v_yo, tomado_hasta = now() + interval '15 minutes'
  where cc.id = p_caso
    and (crm_privado.puede_gestionar(cc.campana_id) or cc.asesor_id = v_yo)
    and (cc.tomado_por is null or cc.tomado_por = v_yo or cc.tomado_hasta < now())
  returning cc.id into v_id;

  if v_id is not null then
    return jsonb_build_object('ok', true, 'hasta', now() + interval '15 minutes');
  end if;

  select u.nombre, cc.tomado_hasta into v_nombre, v_hasta
  from public.crm_campana_contactos cc
  left join public.crm_usuarios u on u.id = cc.tomado_por
  where cc.id = p_caso and (crm_privado.puede_gestionar(cc.campana_id) or cc.asesor_id = v_yo);
  if not found then
    raise exception 'Contacto no encontrado o no asignado a usted' using errcode = '42501';
  end if;
  return jsonb_build_object('ok', false, 'tomado_por', v_nombre, 'hasta', v_hasta);
end $$;

create or replace function public.crm_asignar(p_casos uuid[], p_asesor uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if exists (select 1 from public.crm_campana_contactos cc where cc.id = any (p_casos)
             and not crm_privado.puede_gestionar(cc.campana_id)) then
    raise exception 'No tiene acceso a esta campaña' using errcode = '42501';
  end if;
  if p_asesor is not null and not exists (
    select 1 from public.crm_usuarios u where u.id = p_asesor and u.activo) then
    raise exception 'Asesor no válido';
  end if;

  update public.crm_campana_contactos cc
  set asesor_id = p_asesor, tomado_por = null, tomado_hasta = null
  where cc.id = any (p_casos);
  get diagnostics v_n = row_count;

  if p_asesor is not null then
    insert into public.crm_campana_equipo (campana_id, usuario_id)
    select distinct cc.campana_id, p_asesor
    from public.crm_campana_contactos cc where cc.id = any (p_casos)
    on conflict do nothing;
  end if;

  perform crm_privado.registrar_auditoria('asignar', 'crm_campana_contactos', null,
    jsonb_build_object('asesor_id', p_asesor, 'casos', v_n));
  return v_n;
end $$;

create or replace function public.crm_repartir(
  p_campana uuid, p_asesores uuid[], p_solo_sin_asignar boolean default true
) returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int; v_total int := coalesce(array_length(p_asesores, 1), 0);
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if not crm_privado.puede_gestionar(p_campana) then raise exception 'No tiene acceso a esta campaña' using errcode = '42501'; end if;
  if v_total = 0 then raise exception 'Seleccione al menos un asesor'; end if;
  if exists (
    select 1 from unnest(p_asesores) a
    where not exists (select 1 from public.crm_usuarios u where u.id = a and u.activo)) then
    raise exception 'Hay asesores no válidos';
  end if;

  with pend as (
    select cc.id, row_number() over (order by cc.creado_en, cc.id) as rn
    from public.crm_campana_contactos cc
    where cc.campana_id = p_campana
      and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')
      and (not p_solo_sin_asignar or cc.asesor_id is null)
  ), ases as (
    select t.a, (t.ord - 1)::int as idx from unnest(p_asesores) with ordinality as t (a, ord)
  )
  update public.crm_campana_contactos cc
  set asesor_id = ases.a, tomado_por = null, tomado_hasta = null
  from pend join ases on ((pend.rn - 1) % v_total) = ases.idx
  where cc.id = pend.id;
  get diagnostics v_n = row_count;

  insert into public.crm_campana_equipo (campana_id, usuario_id)
  select p_campana, a from unnest(p_asesores) a
  on conflict do nothing;

  perform crm_privado.registrar_auditoria('repartir', 'crm_campanas', p_campana::text,
    jsonb_build_object('asesores', to_jsonb(p_asesores), 'casos', v_n,
      'solo_sin_asignar', p_solo_sin_asignar));
  return v_n;
end $$;

create or replace function public.crm_reabrir_caso(p_caso uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.crm_campana_contactos;
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  select * into v from public.crm_campana_contactos where id = p_caso for update;
  if not found then raise exception 'Caso no encontrado'; end if;
  if not crm_privado.puede_gestionar(v.campana_id) then raise exception 'No tiene acceso a esta campaña' using errcode = '42501'; end if;
  if exists (select 1 from public.crm_contactos k where k.id = v.contacto_id and k.no_contactar) then
    raise exception 'El contacto está marcado como "No contactar"';
  end if;
  update public.crm_campana_contactos set
    estado = case when intentos > 0 then 'en_gestion' else 'nuevo' end,
    proximo_contacto_en = now(), resuelto_en = null
  where id = p_caso;
  perform crm_privado.registrar_auditoria('reabrir_caso', 'crm_campana_contactos', p_caso::text,
    jsonb_build_object('estado_anterior', v.estado));
end $$;

create or replace function public.crm_asignar_cupon(p_caso uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_yo uuid := crm_privado.yo();
  v_caso public.crm_campana_contactos;
  v_cupon public.crm_cupones;
begin
  if v_yo is null then raise exception 'Sin acceso al CRM' using errcode = '42501'; end if;
  select * into v_caso from public.crm_campana_contactos where id = p_caso for update;
  if not found then raise exception 'Caso no encontrado'; end if;
  if not crm_privado.puede_gestionar(v_caso.campana_id) and v_caso.asesor_id is distinct from v_yo then
    raise exception 'Este contacto no está asignado a usted' using errcode = '42501';
  end if;
  if not exists (select 1 from public.crm_campanas c where c.id = v_caso.campana_id and c.usa_cupones) then
    raise exception 'Esta campaña no usa cupones';
  end if;

  select * into v_cupon from public.crm_cupones where campana_contacto_id = p_caso;
  if found then
    return jsonb_build_object('codigo', v_cupon.codigo, 'estado', v_cupon.estado, 'nuevo', false);
  end if;

  select * into v_cupon from public.crm_cupones
  where campana_id = v_caso.campana_id and estado = 'disponible'
  order by numero, codigo
  limit 1
  for update skip locked;
  if not found then raise exception 'No quedan cupones disponibles'; end if;

  update public.crm_cupones set
    estado = 'asignado', contacto_id = v_caso.contacto_id, campana_contacto_id = p_caso,
    asignado_por = v_yo, asignado_en = now()
  where id = v_cupon.id;
  return jsonb_build_object('codigo', v_cupon.codigo, 'estado', 'asignado', 'nuevo', true);
end $$;

create or replace function public.crm_liberar_cupon(p_cupon uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if not crm_privado.puede_gestionar((select q.campana_id from public.crm_cupones q where q.id = p_cupon)) then
    raise exception 'No tiene acceso a esta campaña' using errcode = '42501';
  end if;
  update public.crm_cupones set
    estado = 'disponible', contacto_id = null, campana_contacto_id = null,
    asignado_por = null, asignado_en = null, canjeado_en = null, canje_sede = null, canje_referencia = null
  where id = p_cupon and estado = 'asignado';
  if not found then raise exception 'Solo se pueden liberar cupones asignados y no canjeados'; end if;
end $$;

create or replace function public.crm_marcar_canje(
  p_cupon uuid, p_canjeado boolean default true, p_fecha timestamptz default null
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if not crm_privado.puede_gestionar((select q.campana_id from public.crm_cupones q where q.id = p_cupon)) then
    raise exception 'No tiene acceso a esta campaña' using errcode = '42501';
  end if;
  if p_canjeado then
    update public.crm_cupones set estado = 'canjeado', canjeado_en = coalesce(p_fecha, now())
    where id = p_cupon and estado in ('asignado', 'disponible');
  else
    update public.crm_cupones set
      estado = case when contacto_id is null then 'disponible' else 'asignado' end,
      canjeado_en = null, canje_sede = null, canje_referencia = null
    where id = p_cupon and estado = 'canjeado';
  end if;
  if not found then raise exception 'El cupón no está en un estado que permita ese cambio'; end if;
end $$;

create or replace function public.crm_importar_canjes(p_filas jsonb, p_campana uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_act int := 0; v_ya int := 0; v_sin int := 0; v_no jsonb;
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if p_campana is null and not crm_privado.es_admin() then raise exception 'Elija la campaña de los cupones'; end if;
  if p_campana is not null and not crm_privado.puede_gestionar(p_campana) then raise exception 'No tiene acceso a esta campaña' using errcode = '42501'; end if;
  perform set_config('crm.omitir_auditoria', 'on', true);

  with f as (
    select distinct on (lower(btrim(x ->> 'codigo')))
      lower(btrim(x ->> 'codigo')) as codigo,
      lower(btrim(coalesce(x ->> 'estado', 'canjeado'))) as estado,
      case when (x ->> 'fecha') ~ '^\d{4}-\d{2}-\d{2}'
        then (left(replace(x ->> 'fecha', 'T', ' '), 19)::timestamp at time zone 'America/Guatemala') end as fecha,
      nullif(btrim(coalesce(x ->> 'sede', '')), '') as sede,
      nullif(btrim(coalesce(x ->> 'referencia', '')), '') as referencia
    from jsonb_array_elements(p_filas) x
    where nullif(btrim(coalesce(x ->> 'codigo', '')), '') is not null
  ), canj as (
    select * from f where f.estado like 'canjead%' or f.estado in ('usado', 'redimido', 'si', 'sí', '1')
  ), upd as (
    update public.crm_cupones c set
      estado = 'canjeado', canjeado_en = coalesce(canj.fecha, now()),
      canje_sede = canj.sede, canje_referencia = canj.referencia
    from canj
    where lower(c.codigo) = canj.codigo and c.estado <> 'canjeado'
      and (p_campana is null or c.campana_id = p_campana)
    returning c.id
  )
  select
    (select count(*) from upd),
    (select count(*) from canj join public.crm_cupones c on lower(c.codigo) = canj.codigo and c.estado = 'canjeado'
       and (p_campana is null or c.campana_id = p_campana)),
    (select count(*) from f where f.codigo not in (select codigo from canj)),
    (select coalesce(jsonb_agg(f.codigo), '[]'::jsonb) from f
       where not exists (select 1 from public.crm_cupones c where lower(c.codigo) = f.codigo
         and (p_campana is null or c.campana_id = p_campana)))
  into v_act, v_ya, v_sin, v_no;

  perform set_config('crm.omitir_auditoria', 'off', true);
  perform crm_privado.registrar_auditoria('importar_canjes', 'crm_cupones', p_campana::text,
    jsonb_build_object('canjeados', v_act, 'ya_canjeados', v_ya, 'sin_canjear', v_sin,
      'no_encontrados', jsonb_array_length(v_no)));
  return jsonb_build_object('canjeados', v_act, 'ya_canjeados', v_ya, 'sin_canjear', v_sin,
    'no_encontrados', v_no);
end $$;

create or replace function public.crm_importar_refuerzos(p_campana uuid, p_filas jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ins int := 0; v_total int := 0; v_sin int := 0; v_yo uuid := crm_privado.yo();
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if not crm_privado.puede_gestionar(p_campana) then raise exception 'No tiene acceso a esta campaña' using errcode = '42501'; end if;
  perform set_config('crm.omitir_auditoria', 'on', true);

  with f as (
    select
      nullif(btrim(coalesce(x ->> 'id_suscripcion', '')), '') as id_suscripcion,
      crm_privado.normalizar_telefono(x ->> 'telefono') as telefono,
      case when (x ->> 'fecha') ~ '^\d{4}-\d{2}-\d{2}' then left(x ->> 'fecha', 10)::date
        else (now() at time zone 'America/Guatemala')::date end as fecha
    from jsonb_array_elements(p_filas) x
  ), m as (
    select f.fecha, (
      select k.id from public.crm_contactos k
      join public.crm_campana_contactos cc on cc.contacto_id = k.id and cc.campana_id = p_campana
      where (f.id_suscripcion is not null and k.id_suscripcion = f.id_suscripcion)
         or (f.id_suscripcion is null and f.telefono is not null and k.telefono = f.telefono)
      limit 1) as contacto_id
    from f
  ), ins as (
    insert into public.crm_refuerzos_whatsapp (campana_id, contacto_id, fecha_envio, origen, creado_por)
    select distinct p_campana, m.contacto_id, m.fecha, 'excel', v_yo from m where m.contacto_id is not null
    on conflict do nothing
    returning 1
  )
  select (select count(*) from ins), (select count(*) from m), (select count(*) from m where contacto_id is null)
  into v_ins, v_total, v_sin;

  perform set_config('crm.omitir_auditoria', 'off', true);
  perform crm_privado.registrar_auditoria('importar_refuerzos', 'crm_campanas', p_campana::text,
    jsonb_build_object('filas', v_total, 'registrados', v_ins, 'sin_coincidencia', v_sin));
  return jsonb_build_object('filas', v_total, 'registrados', v_ins, 'sin_coincidencia', v_sin);
end $$;

create or replace function public.crm_carga_iniciar(
  p_campana uuid, p_archivo text, p_base_completa boolean default false
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if not crm_privado.puede_gestionar(p_campana) then raise exception 'No tiene acceso a esta campaña' using errcode = '42501'; end if;
  if not exists (select 1 from public.crm_campanas c where c.id = p_campana) then
    raise exception 'Campaña no encontrada';
  end if;
  insert into public.crm_cargas (campana_id, archivo, usuario_id, base_completa)
  values (p_campana, left(p_archivo, 200), crm_privado.yo(), coalesce(p_base_completa, false))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.crm_carga_lote(p_carga uuid, p_filas jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_carga public.crm_cargas;
  v_total int := 0; v_inval int := 0; v_dup int := 0; v_dup2 int := 0;
  v_nuevos int := 0; v_act int := 0; v_react int := 0;
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  select * into v_carga from public.crm_cargas where id = p_carga and estado = 'en_proceso' for update;
  if not found then raise exception 'Carga no encontrada o ya finalizada'; end if;
  if not crm_privado.puede_gestionar(v_carga.campana_id) then raise exception 'No tiene acceso a esta campaña' using errcode = '42501'; end if;
  if jsonb_typeof(p_filas) <> 'array' then raise exception 'Formato de filas no válido'; end if;
  if jsonb_array_length(p_filas) > 5000 then raise exception 'Máximo 5000 filas por lote'; end if;

  perform set_config('crm.omitir_auditoria', 'on', true);
  perform set_config('crm.interno', 'on', true);

  drop table if exists pg_temp.crm_lote;
  create temp table crm_lote on commit drop as
  select
    t.ord::int as n,
    nullif(btrim(coalesce(t.f ->> 'id_suscripcion', '')), '') as id_suscripcion,
    nullif(btrim(coalesce(t.f ->> 'nombre', '')), '') as nombre,
    crm_privado.normalizar_telefono(t.f ->> 'telefono') as telefono,
    crm_privado.normalizar_telefono(t.f ->> 'telefono2') as telefono2,
    nullif(lower(btrim(coalesce(t.f ->> 'correo', ''))), '') as correo,
    nullif(btrim(coalesce(t.f ->> 'plan', '')), '') as plan,
    case when (t.f ->> 'vencimiento') ~ '^\d{4}-\d{2}-\d{2}' then left(t.f ->> 'vencimiento', 10)::date end as vencimiento,
    case when (t.f ->> 'estado_tarjeta') in ('con_tarjeta', 'vencida', 'sin_tarjeta')
      then t.f ->> 'estado_tarjeta' end as estado_tarjeta,
    case when (t.f ->> 'monto_pendiente') ~ '^-?\d+(\.\d+)?$'
      then round((t.f ->> 'monto_pendiente')::numeric, 2) end as monto_pendiente,
    nullif(lower(btrim(coalesce(t.f ->> 'asesor_email', ''))), '') as asesor_email,
    crm_privado.limpiar_extra(t.f -> 'extra') as extra,
    null::uuid as contacto_id,
    false as es_nuevo
  from jsonb_array_elements(p_filas) with ordinality as t (f, ord);

  select count(*) into v_total from pg_temp.crm_lote;

  -- 1. Filas sin nombre o sin ID ni teléfono.
  delete from pg_temp.crm_lote l where l.nombre is null or (l.id_suscripcion is null and l.telefono is null);
  get diagnostics v_inval = row_count;

  -- 2. Duplicados dentro del lote (misma suscripción, o mismo teléfono si no hay ID).
  delete from pg_temp.crm_lote a using pg_temp.crm_lote b
  where a.n > b.n
    and coalesce('s:' || a.id_suscripcion, 't:' || a.telefono) = coalesce('s:' || b.id_suscripcion, 't:' || b.telefono);
  get diagnostics v_dup = row_count;

  -- 3. Buscar el contacto existente.
  update pg_temp.crm_lote l set contacto_id = k.id
  from public.crm_contactos k
  where l.id_suscripcion is not null and k.id_suscripcion = l.id_suscripcion;

  update pg_temp.crm_lote l set contacto_id = (
    select k.id from public.crm_contactos k
    where k.telefono = l.telefono
      and (l.id_suscripcion is null or k.id_suscripcion is null)
    order by k.creado_en limit 1)
  where l.contacto_id is null and l.telefono is not null;

  -- Si dos filas apuntan al mismo contacto, queda la primera.
  delete from pg_temp.crm_lote a using pg_temp.crm_lote b
  where a.n > b.n and a.contacto_id is not null and a.contacto_id = b.contacto_id;
  get diagnostics v_dup2 = row_count;
  v_dup := v_dup + v_dup2;

  -- 4. Contactos nuevos.
  update pg_temp.crm_lote l set contacto_id = gen_random_uuid(), es_nuevo = true where l.contacto_id is null;

  insert into public.crm_contactos (
    id, id_suscripcion, nombre, telefono, telefono2, correo, plan, vencimiento, estado_tarjeta,
    monto_pendiente, fuente)
  select l.contacto_id, l.id_suscripcion, l.nombre, l.telefono, l.telefono2, l.correo, l.plan,
    l.vencimiento, l.estado_tarjeta, l.monto_pendiente, v_carga.archivo
  from pg_temp.crm_lote l where l.es_nuevo;

  -- 5. Contactos existentes: se actualizan sin borrar datos con vacíos.
  update public.crm_contactos k set
    id_suscripcion = coalesce(k.id_suscripcion, l.id_suscripcion),
    nombre = l.nombre,
    telefono = coalesce(l.telefono, k.telefono),
    telefono2 = coalesce(l.telefono2, k.telefono2),
    correo = coalesce(l.correo, k.correo),
    plan = coalesce(l.plan, k.plan),
    vencimiento = coalesce(l.vencimiento, k.vencimiento),
    estado_tarjeta = coalesce(l.estado_tarjeta, k.estado_tarjeta),
    monto_pendiente = coalesce(l.monto_pendiente, k.monto_pendiente),
    fuente = v_carga.archivo
  from pg_temp.crm_lote l
  where k.id = l.contacto_id and not l.es_nuevo;

  -- 6. Casos ya vistos en esta misma carga (duplicado entre lotes).
  delete from pg_temp.crm_lote l using public.crm_campana_contactos cc
  where cc.campana_id = v_carga.campana_id and cc.contacto_id = l.contacto_id
    and cc.ultima_carga_id = p_carga;
  get diagnostics v_dup2 = row_count;
  v_dup := v_dup + v_dup2;

  -- 7. Casos resueltos que vuelven a aparecer como pendientes: se reabren.
  update public.crm_campana_contactos cc set
    estado = case when cc.intentos > 0 then 'en_gestion' else 'nuevo' end,
    resuelto_en = null, proximo_contacto_en = now()
  from pg_temp.crm_lote l
  where cc.campana_id = v_carga.campana_id and cc.contacto_id = l.contacto_id and cc.estado = 'resuelto';
  get diagnostics v_react = row_count;

  -- 8. Casos existentes: se actualizan montos y datos; el historial no se toca.
  update public.crm_campana_contactos cc set
    monto_pendiente = coalesce(l.monto_pendiente, cc.monto_pendiente),
    datos_extra = cc.datos_extra || l.extra,
    ultima_carga_id = p_carga,
    asesor_id = coalesce(cc.asesor_id, (
      select u.id from public.crm_usuarios u where u.email = l.asesor_email and u.activo))
  from pg_temp.crm_lote l
  where cc.campana_id = v_carga.campana_id and cc.contacto_id = l.contacto_id;
  get diagnostics v_act = row_count;

  -- 9. Casos nuevos en la campaña.
  insert into public.crm_campana_contactos (
    campana_id, contacto_id, asesor_id, estado, monto_pendiente, estado_tarjeta_inicial,
    datos_extra, ultima_carga_id)
  select v_carga.campana_id, l.contacto_id,
    (select u.id from public.crm_usuarios u where u.email = l.asesor_email and u.activo),
    case when k.no_contactar then 'no_contactar' else 'nuevo' end,
    l.monto_pendiente, coalesce(l.estado_tarjeta, k.estado_tarjeta), l.extra, p_carga
  from pg_temp.crm_lote l
  join public.crm_contactos k on k.id = l.contacto_id
  where not exists (
    select 1 from public.crm_campana_contactos cc
    where cc.campana_id = v_carga.campana_id and cc.contacto_id = l.contacto_id);
  get diagnostics v_nuevos = row_count;

  insert into public.crm_campana_equipo (campana_id, usuario_id)
  select distinct v_carga.campana_id, u.id
  from pg_temp.crm_lote l join public.crm_usuarios u on u.email = l.asesor_email and u.activo
  on conflict do nothing;

  update public.crm_cargas set
    total_filas = total_filas + v_total,
    nuevos = nuevos + v_nuevos,
    actualizados = actualizados + v_act,
    reactivados = reactivados + v_react,
    duplicados = duplicados + v_dup,
    invalidos = invalidos + v_inval
  where id = p_carga;

  perform set_config('crm.omitir_auditoria', 'off', true);
  perform set_config('crm.interno', 'off', true);

  return jsonb_build_object('filas', v_total, 'nuevos', v_nuevos, 'actualizados', v_act,
    'reactivados', v_react, 'duplicados', v_dup, 'invalidos', v_inval);
end $$;

create or replace function public.crm_carga_finalizar(p_carga uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_carga public.crm_cargas; v_res int := 0;
begin
  if not crm_privado.es_gestor() then raise exception 'No autorizado' using errcode = '42501'; end if;
  select * into v_carga from public.crm_cargas where id = p_carga and estado = 'en_proceso' for update;
  if not found then raise exception 'Carga no encontrada o ya finalizada'; end if;
  if not crm_privado.puede_gestionar(v_carga.campana_id) then raise exception 'No tiene acceso a esta campaña' using errcode = '42501'; end if;

  -- Base completa: lo que ya no viene pendiente queda resuelto (sin borrar nada).
  if v_carga.base_completa and (v_carga.nuevos + v_carga.actualizados) > 0 then
    update public.crm_campana_contactos cc set
      estado = 'resuelto',
      resuelto_en = now(),
      proximo_contacto_en = null,
      tomado_por = null, tomado_hasta = null,
      compromiso_cumplido = cc.compromiso_cumplido or cc.compromiso_en is not null,
      monto_recuperado = case
        when cc.contactado and cc.monto_recuperado = 0 then coalesce(cc.monto_pendiente, 0)
        else cc.monto_recuperado end
    where cc.campana_id = v_carga.campana_id
      and cc.ultima_carga_id is distinct from p_carga
      and cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso', 'agotado');
    get diagnostics v_res = row_count;
  end if;

  update public.crm_cargas set estado = 'completada', resueltos = v_res, finalizado_en = now()
  where id = p_carga
  returning * into v_carga;

  perform crm_privado.registrar_auditoria('cargar_base', 'crm_campanas', v_carga.campana_id::text,
    jsonb_build_object('carga_id', p_carga, 'archivo', v_carga.archivo, 'filas', v_carga.total_filas,
      'nuevos', v_carga.nuevos, 'actualizados', v_carga.actualizados,
      'reactivados', v_carga.reactivados, 'duplicados', v_carga.duplicados,
      'invalidos', v_carga.invalidos, 'resueltos', v_res, 'base_completa', v_carga.base_completa));

  return jsonb_build_object('filas', v_carga.total_filas, 'nuevos', v_carga.nuevos,
    'actualizados', v_carga.actualizados, 'reactivados', v_carga.reactivados,
    'duplicados', v_carga.duplicados, 'invalidos', v_carga.invalidos, 'resueltos', v_res);
end $$;

create or replace function public.crm_dashboard(
  p_campana uuid,
  p_asesor uuid default null,
  p_desde date default null,
  p_hasta date default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_yo uuid := crm_privado.yo();
  v_asesor uuid := p_asesor;
  v_c public.crm_campanas;
  v_hoy date := (now() at time zone 'America/Guatemala')::date;
  v_ini timestamptz;
  v_fin timestamptz;
  v_foto jsonb; v_periodo jsonb; v_cumplidos int; v_resueltos jsonb;
  v_por_dia jsonb; v_por_asesor jsonb; v_por_resultado jsonb; v_por_motivo jsonb;
  v_cupones jsonb; v_mora jsonb; v_tarjetas jsonb; v_meta jsonb; v_embudo jsonb;
  v_gest_hoy int; v_recuperados int; v_dias_trans int; v_dias_tot int; v_proy numeric;
begin
  if v_yo is null then raise exception 'Sin acceso al CRM' using errcode = '42501'; end if;

  select * into v_c from public.crm_campanas where id = p_campana;
  if not found or not crm_privado.campana_visible(p_campana) then raise exception 'Campaña no encontrada'; end if;
  -- Quien no gestiona la campaña (asesor) solo ve sus propios números.
  if not crm_privado.puede_gestionar(p_campana) then v_asesor := v_yo; end if;

  v_ini := case when p_desde is null then '-infinity'::timestamptz
                else p_desde::timestamp at time zone 'America/Guatemala' end;
  v_fin := case when p_hasta is null then 'infinity'::timestamptz
                else (p_hasta + 1)::timestamp at time zone 'America/Guatemala' end;

  -- Foto actual de la base.
  select jsonb_build_object(
    'base', count(*),
    'sin_asignar', count(*) filter (where cc.asesor_id is null),
    'gestionados', count(*) filter (where cc.intentos > 0),
    'contactados', count(*) filter (where cc.contactado),
    'sin_contacto', count(*) filter (where cc.intentos > 0 and not cc.contactado),
    'intentos_promedio', coalesce(round(avg(cc.intentos) filter (where cc.intentos > 0), 2), 0),
    'nuevos', count(*) filter (where cc.estado = 'nuevo'),
    'en_gestion', count(*) filter (where cc.estado = 'en_gestion'),
    'seguimiento', count(*) filter (where cc.estado = 'seguimiento'),
    'compromiso', count(*) filter (where cc.estado = 'compromiso'),
    'compromisos_vencidos', count(*) filter (where cc.estado = 'compromiso' and cc.compromiso_fecha < v_hoy),
    'pendientes', count(*) filter (where cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso')),
    'agotados', count(*) filter (where cc.estado = 'agotado'),
    'recuperados', count(*) filter (where cc.estado = 'recuperado'),
    'metodo_actualizado', count(*) filter (where cc.estado = 'metodo_actualizado'),
    'resueltos', count(*) filter (where cc.estado = 'resuelto'),
    'resueltos_con_gestion', count(*) filter (where cc.estado = 'resuelto' and cc.contactado),
    'no_interesados', count(*) filter (where cc.estado = 'no_interesado'),
    'cancelados', count(*) filter (where cc.estado = 'cancelado'),
    'no_contactar', count(*) filter (where cc.estado = 'no_contactar'),
    'con_compromiso', count(*) filter (where cc.compromiso_en is not null),
    'compromisos_cumplidos', count(*) filter (where cc.compromiso_en is not null and cc.compromiso_cumplido),
    'monto_base', coalesce(sum(cc.monto_pendiente), 0),
    'monto_pendiente', coalesce(sum(cc.monto_pendiente) filter (
      where cc.estado in ('nuevo', 'en_gestion', 'seguimiento', 'compromiso', 'agotado')), 0),
    'monto_comprometido', coalesce(sum(cc.compromiso_monto) filter (where cc.estado = 'compromiso'), 0),
    'monto_recuperado', coalesce(sum(cc.monto_recuperado), 0)
  ) into v_foto
  from public.crm_campana_contactos cc
  where cc.campana_id = p_campana and (v_asesor is null or cc.asesor_id = v_asesor);

  -- Actividad del periodo (por gestiones).
  select jsonb_build_object(
    'gestiones', count(*),
    'casos_gestionados', count(distinct g.campana_contacto_id),
    'casos_contactados', count(distinct g.campana_contacto_id) filter (where g.categoria <> 'sin_contacto'),
    'gestiones_sin_contacto', count(*) filter (where g.categoria = 'sin_contacto'),
    'compromisos_generados', count(*) filter (where g.categoria = 'compromiso'),
    'monto_comprometido', coalesce(sum(g.compromiso_monto) filter (where g.categoria = 'compromiso'), 0),
    'recuperaciones', count(*) filter (where g.categoria = 'exito'),
    'metodos_actualizados', count(*) filter (where g.categoria = 'actualizo_pago'),
    'monto_recuperado', coalesce(sum(g.monto_recuperado), 0),
    'no_interesados', count(*) filter (where g.categoria = 'no_interesado'),
    'cancelados', count(*) filter (where g.categoria = 'cancelado'),
    'no_contactar', count(*) filter (where g.categoria = 'no_contactar')
  ) into v_periodo
  from public.crm_gestiones g
  where g.campana_id = p_campana and g.fecha_hora >= v_ini and g.fecha_hora < v_fin
    and (v_asesor is null or g.asesor_id = v_asesor);

  -- Compromisos del periodo que luego se cumplieron.
  select count(*) into v_cumplidos
  from public.crm_campana_contactos cc
  where cc.campana_id = p_campana and cc.compromiso_cumplido
    and (v_asesor is null or cc.asesor_id = v_asesor)
    and exists (
      select 1 from public.crm_gestiones g
      where g.campana_contacto_id = cc.id and g.categoria = 'compromiso'
        and g.fecha_hora >= v_ini and g.fecha_hora < v_fin);

  -- Casos resueltos por la base en el periodo.
  select jsonb_build_object(
    'total', count(*),
    'con_gestion', count(*) filter (where cc.contactado),
    'monto_con_gestion', coalesce(sum(cc.monto_recuperado) filter (where cc.contactado), 0)
  ) into v_resueltos
  from public.crm_campana_contactos cc
  where cc.campana_id = p_campana and cc.estado = 'resuelto'
    and cc.resuelto_en >= v_ini and cc.resuelto_en < v_fin
    and (v_asesor is null or cc.asesor_id = v_asesor);

  v_periodo := v_periodo || jsonb_build_object(
    'compromisos_cumplidos', v_cumplidos,
    'resueltos_base', v_resueltos);

  -- Por día (hora de Guatemala).
  select coalesce(jsonb_agg(to_jsonb(d) order by d.fecha), '[]'::jsonb) into v_por_dia
  from (
    select (g.fecha_hora at time zone 'America/Guatemala')::date as fecha,
      count(*) as gestiones,
      count(distinct g.campana_contacto_id) filter (where g.categoria <> 'sin_contacto') as contactados,
      count(*) filter (where g.categoria = 'compromiso') as compromisos,
      count(*) filter (where g.categoria in ('exito', 'actualizo_pago')) as recuperados,
      coalesce(sum(g.monto_recuperado), 0) as monto_recuperado
    from public.crm_gestiones g
    where g.campana_id = p_campana and g.fecha_hora >= v_ini and g.fecha_hora < v_fin
      and (v_asesor is null or g.asesor_id = v_asesor)
    group by 1
  ) d;

  -- Por asesor.
  select coalesce(jsonb_agg(to_jsonb(a) order by a.gestiones desc, a.asesor), '[]'::jsonb) into v_por_asesor
  from (
    select u.id as asesor_id, u.nombre as asesor,
      count(*) as gestiones,
      count(distinct g.campana_contacto_id) as casos,
      count(distinct g.campana_contacto_id) filter (where g.categoria <> 'sin_contacto') as contactados,
      count(*) filter (where g.categoria = 'compromiso') as compromisos,
      count(*) filter (where g.categoria in ('exito', 'actualizo_pago')) as recuperados,
      coalesce(sum(g.monto_recuperado), 0) as monto_recuperado
    from public.crm_gestiones g
    join public.crm_usuarios u on u.id = g.asesor_id
    where g.campana_id = p_campana and g.fecha_hora >= v_ini and g.fecha_hora < v_fin
      and (v_asesor is null or g.asesor_id = v_asesor)
    group by u.id, u.nombre
  ) a;

  -- Por resultado y por motivo.
  select coalesce(jsonb_agg(to_jsonb(r) order by r.cantidad desc, r.resultado), '[]'::jsonb) into v_por_resultado
  from (
    select r.nombre as resultado, g.categoria, count(*) as cantidad
    from public.crm_gestiones g
    join public.crm_resultados r on r.id = g.resultado_id
    where g.campana_id = p_campana and g.fecha_hora >= v_ini and g.fecha_hora < v_fin
      and (v_asesor is null or g.asesor_id = v_asesor)
    group by r.nombre, g.categoria
  ) r;

  select coalesce(jsonb_agg(to_jsonb(m) order by m.cantidad desc, m.motivo), '[]'::jsonb) into v_por_motivo
  from (
    select m.nombre as motivo, count(*) as cantidad
    from public.crm_gestiones g
    join public.crm_motivos m on m.id = g.motivo_id
    where g.campana_id = p_campana and g.fecha_hora >= v_ini and g.fecha_hora < v_fin
      and (v_asesor is null or g.asesor_id = v_asesor)
    group by m.nombre
  ) m;

  -- Embudo (foto actual).
  v_recuperados := (v_foto ->> 'recuperados')::int + (v_foto ->> 'resueltos_con_gestion')::int
    + case when v_c.tipo = 'metodo_pago' then (v_foto ->> 'metodo_actualizado')::int else 0 end;
  v_embudo := jsonb_build_array(
    jsonb_build_object('etapa', 'Base', 'cantidad', (v_foto ->> 'base')::int),
    jsonb_build_object('etapa', 'Gestionados', 'cantidad', (v_foto ->> 'gestionados')::int),
    jsonb_build_object('etapa', 'Contactados', 'cantidad', (v_foto ->> 'contactados')::int),
    jsonb_build_object('etapa', 'Con compromiso', 'cantidad', (v_foto ->> 'con_compromiso')::int),
    jsonb_build_object('etapa', 'Recuperados', 'cantidad', v_recuperados));

  -- Avance contra meta. La proyección es una estimación lineal.
  select count(*) into v_gest_hoy
  from public.crm_gestiones g
  where g.campana_id = p_campana
    and g.fecha_hora >= (v_hoy::timestamp at time zone 'America/Guatemala')
    and (v_asesor is null or g.asesor_id = v_asesor);

  if v_c.fecha_inicio is not null and v_c.fecha_fin is not null and v_hoy >= v_c.fecha_inicio then
    v_dias_tot := (v_c.fecha_fin - v_c.fecha_inicio) + 1;
    v_dias_trans := least((v_hoy - v_c.fecha_inicio) + 1, v_dias_tot);
    v_proy := round(v_recuperados::numeric / greatest(v_dias_trans, 1) * v_dias_tot);
  end if;

  v_meta := jsonb_build_object(
    'meta_diaria', v_c.meta_diaria,
    'gestiones_hoy', v_gest_hoy,
    'meta_total', v_c.meta_total,
    'recuperados', v_recuperados,
    'dias_transcurridos', v_dias_trans,
    'dias_totales', v_dias_tot,
    'proyeccion_estimada', v_proy);

  -- Cupones.
  if v_c.usa_cupones then
    select jsonb_build_object(
      'total', count(*),
      'disponibles', count(*) filter (where q.estado = 'disponible'),
      'asignados', count(*) filter (where q.estado = 'asignado'),
      'canjeados', count(*) filter (where q.estado = 'canjeado'),
      'usados', count(*) filter (where q.estado <> 'disponible')
    ) into v_cupones
    from public.crm_cupones q
    where q.campana_id = p_campana
      and (v_asesor is null or q.estado = 'disponible' or q.asignado_por = v_asesor);
  end if;

  -- Mora: monto en mora contra recuperado y efecto del refuerzo de WhatsApp.
  if v_c.tipo = 'mora' or v_c.usa_refuerzo_whatsapp then
    select jsonb_build_object(
      'monto_en_mora', coalesce(sum(s.monto_pendiente), 0),
      'monto_recuperado', coalesce(sum(s.monto_recuperado), 0),
      'con_refuerzo', jsonb_build_object(
        'casos', count(*) filter (where s.refuerzo),
        'contactados', count(*) filter (where s.refuerzo and s.contactado),
        'recuperados', count(*) filter (where s.refuerzo and s.estado in ('recuperado', 'resuelto')),
        'monto_recuperado', coalesce(sum(s.monto_recuperado) filter (where s.refuerzo), 0)),
      'sin_refuerzo', jsonb_build_object(
        'casos', count(*) filter (where not s.refuerzo),
        'contactados', count(*) filter (where not s.refuerzo and s.contactado),
        'recuperados', count(*) filter (where not s.refuerzo and s.estado in ('recuperado', 'resuelto')),
        'monto_recuperado', coalesce(sum(s.monto_recuperado) filter (where not s.refuerzo), 0))
    ) into v_mora
    from (
      select cc.monto_pendiente, cc.monto_recuperado, cc.contactado, cc.estado,
        exists (
          select 1 from public.crm_refuerzos_whatsapp w
          where w.campana_id = cc.campana_id and w.contacto_id = cc.contacto_id) as refuerzo
      from public.crm_campana_contactos cc
      where cc.campana_id = p_campana and (v_asesor is null or cc.asesor_id = v_asesor)
    ) s;
  end if;

  -- Método de pago: tarjetas actualizadas y cobros recuperados.
  if v_c.tipo = 'metodo_pago' then
    select jsonb_build_object(
      'vencida', jsonb_build_object(
        'base', count(*) filter (where cc.estado_tarjeta_inicial = 'vencida'),
        'actualizadas', count(*) filter (where cc.estado_tarjeta_inicial = 'vencida'
          and cc.estado in ('metodo_actualizado', 'recuperado', 'resuelto'))),
      'sin_tarjeta', jsonb_build_object(
        'base', count(*) filter (where cc.estado_tarjeta_inicial = 'sin_tarjeta'),
        'registraron', count(*) filter (where cc.estado_tarjeta_inicial = 'sin_tarjeta'
          and cc.estado in ('metodo_actualizado', 'recuperado', 'resuelto'))),
      'otros', jsonb_build_object(
        'base', count(*) filter (where cc.estado_tarjeta_inicial is null
          or cc.estado_tarjeta_inicial not in ('vencida', 'sin_tarjeta')),
        'actualizadas', count(*) filter (where (cc.estado_tarjeta_inicial is null
          or cc.estado_tarjeta_inicial not in ('vencida', 'sin_tarjeta'))
          and cc.estado in ('metodo_actualizado', 'recuperado', 'resuelto'))),
      'tarjetas_actualizadas', count(*) filter (where cc.estado in ('metodo_actualizado', 'recuperado', 'resuelto')),
      'cobros_recuperados', coalesce(sum(cc.monto_recuperado), 0)
    ) into v_tarjetas
    from public.crm_campana_contactos cc
    where cc.campana_id = p_campana and (v_asesor is null or cc.asesor_id = v_asesor);
  end if;

  return jsonb_build_object(
    'campana', jsonb_build_object(
      'id', v_c.id, 'nombre', v_c.nombre, 'tipo', v_c.tipo, 'estado', v_c.estado,
      'fecha_inicio', v_c.fecha_inicio, 'fecha_fin', v_c.fecha_fin,
      'usa_cupones', v_c.usa_cupones, 'usa_refuerzo_whatsapp', v_c.usa_refuerzo_whatsapp),
    'filtros', jsonb_build_object('asesor_id', v_asesor, 'desde', p_desde, 'hasta', p_hasta),
    'foto', v_foto,
    'periodo', v_periodo,
    'embudo', v_embudo,
    'meta', v_meta,
    'por_dia', v_por_dia,
    'por_asesor', v_por_asesor,
    'por_resultado', v_por_resultado,
    'por_motivo', v_por_motivo,
    'cupones', v_cupones,
    'mora', v_mora,
    'tarjetas', v_tarjetas,
    'generado_en', now());
end $$;

create or replace function public.crm_exportar(
  p_campana uuid,
  p_tipo text,
  p_desde date default null,
  p_hasta date default null,
  p_asesor uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_filas jsonb := '[]'::jsonb;
  v_resumen jsonb;
  v_nombre text;
  v_desde date := p_desde;
  v_hasta date := p_hasta;
  v_ini timestamptz; v_fin timestamptz;
begin
  if not crm_privado.es_gestor() then
    raise exception 'Solo supervisores y administradores pueden exportar' using errcode = '42501';
  end if;
  if p_tipo not in ('gestiones', 'casos', 'cupones', 'reporte_diario') then
    raise exception 'Tipo de exportación no válido';
  end if;
  if p_campana is not null then
    select c.nombre into v_nombre from public.crm_campanas c where c.id = p_campana;
    if not found then raise exception 'Campaña no encontrada'; end if;
    if not crm_privado.puede_gestionar(p_campana) then raise exception 'No tiene acceso a esta campaña' using errcode = '42501'; end if;
  elsif p_tipo = 'reporte_diario' then
    raise exception 'El reporte diario requiere una campaña';
  end if;

  if p_tipo = 'reporte_diario' then
    v_desde := coalesce(p_desde, (now() at time zone 'America/Guatemala')::date);
    v_hasta := coalesce(p_hasta, v_desde);
    v_resumen := public.crm_dashboard(p_campana, p_asesor, v_desde, v_hasta);
  end if;

  v_ini := case when v_desde is null then '-infinity'::timestamptz
                else v_desde::timestamp at time zone 'America/Guatemala' end;
  v_fin := case when v_hasta is null then 'infinity'::timestamptz
                else (v_hasta + 1)::timestamp at time zone 'America/Guatemala' end;

  if p_tipo in ('gestiones', 'reporte_diario') then
    select coalesce(jsonb_agg(to_jsonb(x) - 'orden' order by x.orden), '[]'::jsonb) into v_filas
    from (
      select
        g.fecha_hora as orden,
        to_char(g.fecha_hora at time zone 'America/Guatemala', 'YYYY-MM-DD HH24:MI') as fecha_hora,
        c.nombre as campana,
        k.id_suscripcion, k.nombre as contacto, k.telefono,
        u.nombre as asesor,
        r.nombre as resultado,
        m.nombre as motivo,
        g.comentario,
        g.proxima_accion,
        to_char(g.proxima_fecha at time zone 'America/Guatemala', 'YYYY-MM-DD HH24:MI') as proxima_fecha,
        g.compromiso_monto, g.compromiso_fecha, g.monto_recuperado,
        g.intento_numero as intento
      from public.crm_gestiones g
      join public.crm_campanas c on c.id = g.campana_id
      join public.crm_contactos k on k.id = g.contacto_id
      join public.crm_usuarios u on u.id = g.asesor_id
      join public.crm_resultados r on r.id = g.resultado_id
      left join public.crm_motivos m on m.id = g.motivo_id
      where (case when p_campana is null then crm_privado.puede_gestionar(g.campana_id) else g.campana_id = p_campana end)
        and g.fecha_hora >= v_ini and g.fecha_hora < v_fin
        and (p_asesor is null or g.asesor_id = p_asesor)
    ) x;

  elsif p_tipo = 'casos' then
    select coalesce(jsonb_agg(to_jsonb(x) order by x.contacto), '[]'::jsonb) into v_filas
    from (
      select
        c.nombre as campana,
        k.id_suscripcion, k.nombre as contacto, k.telefono, k.telefono2, k.correo, k.plan,
        k.vencimiento, k.estado_tarjeta,
        u.nombre as asesor,
        cc.estado, cc.intentos,
        to_char(cc.ultima_gestion_en at time zone 'America/Guatemala', 'YYYY-MM-DD HH24:MI') as ultima_gestion,
        r.nombre as ultimo_resultado,
        to_char(cc.proximo_contacto_en at time zone 'America/Guatemala', 'YYYY-MM-DD HH24:MI') as proximo_contacto,
        cc.compromiso_monto, cc.compromiso_fecha, cc.monto_pendiente, cc.monto_recuperado,
        q.codigo as cupon, q.estado as cupon_estado,
        cc.datos_extra
      from public.crm_campana_contactos cc
      join public.crm_campanas c on c.id = cc.campana_id
      join public.crm_contactos k on k.id = cc.contacto_id
      left join public.crm_usuarios u on u.id = cc.asesor_id
      left join public.crm_resultados r on r.id = cc.ultimo_resultado_id
      left join public.crm_cupones q on q.campana_contacto_id = cc.id
      where (case when p_campana is null then crm_privado.puede_gestionar(cc.campana_id) else cc.campana_id = p_campana end)
        and (p_asesor is null or cc.asesor_id = p_asesor)
        and (v_desde is null or cc.ultima_gestion_en >= v_ini)
        and (v_hasta is null or cc.ultima_gestion_en < v_fin)
    ) x;

  else -- cupones
    select coalesce(jsonb_agg(to_jsonb(x) order by x.numero), '[]'::jsonb) into v_filas
    from (
      select
        q.numero, q.codigo, q.estado,
        c.nombre as campana,
        k.id_suscripcion, k.nombre as contacto, k.telefono,
        u.nombre as asignado_por,
        to_char(q.asignado_en at time zone 'America/Guatemala', 'YYYY-MM-DD HH24:MI') as asignado_en,
        to_char(q.canjeado_en at time zone 'America/Guatemala', 'YYYY-MM-DD HH24:MI') as canjeado_en,
        q.canje_sede as sede, q.canje_referencia as referencia
      from public.crm_cupones q
      join public.crm_campanas c on c.id = q.campana_id
      left join public.crm_contactos k on k.id = q.contacto_id
      left join public.crm_usuarios u on u.id = q.asignado_por
      where (case when p_campana is null then crm_privado.puede_gestionar(q.campana_id) else q.campana_id = p_campana end)
    ) x;
  end if;

  perform crm_privado.registrar_auditoria('exportar', 'crm_campanas', p_campana::text,
    jsonb_build_object('tipo', p_tipo, 'campana', v_nombre, 'desde', v_desde, 'hasta', v_hasta,
      'asesor_id', p_asesor, 'filas', jsonb_array_length(v_filas)));

  return jsonb_build_object('tipo', p_tipo, 'campana', v_nombre, 'desde', v_desde, 'hasta', v_hasta,
    'filas', v_filas, 'resumen', v_resumen);
end $$;

revoke all on function public.crm_mis_campanas(), public.crm_puede_gestionar(uuid), public.crm_puede_generar_acceso(uuid) from public, anon;
grant execute on function public.crm_mis_campanas(), public.crm_puede_gestionar(uuid), public.crm_puede_generar_acceso(uuid) to authenticated, service_role;
revoke all on all functions in schema crm_privado from public, anon;
grant execute on all functions in schema crm_privado to authenticated, service_role;
grant execute on function crm_privado.validar_dominio_correo(), crm_privado.enlazar_usuario_auth(), crm_privado.validar_codigo_fijo() to supabase_auth_admin;
