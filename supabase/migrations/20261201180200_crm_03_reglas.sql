-- CRM CAS · 03 · Reglas de negocio en triggers

grant execute on function crm_privado.validar_dominio_correo() to supabase_auth_admin;
grant execute on function crm_privado.enlazar_usuario_auth() to supabase_auth_admin;

-- ---------------------------------------------------------------- registro de gestión
-- Valida la llamada, numera el intento y actualiza el caso en la misma transacción.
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

  if not v_gestor and v_caso.asesor_id is distinct from v_yo then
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

create trigger crm_gestion_antes
  before insert on public.crm_gestiones
  for each row execute function crm_privado.gestion_antes();

-- Las gestiones no se editan ni se borran.
create or replace function crm_privado.gestion_inmutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Las gestiones no se pueden modificar ni borrar';
end $$;

create trigger crm_gestion_inmutable
  before update or delete on public.crm_gestiones
  for each row execute function crm_privado.gestion_inmutable();

-- ---------------------------------------------------------------- contactos: qué puede cambiar un asesor
create or replace function crm_privado.contacto_antes() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_interno boolean := coalesce(current_setting('crm.interno', true), '') = 'on';
begin
  new.telefono := crm_privado.normalizar_telefono(new.telefono);
  new.telefono2 := crm_privado.normalizar_telefono(new.telefono2);
  new.correo := nullif(lower(btrim(coalesce(new.correo, ''))), '');
  if tg_op = 'UPDATE' and not v_interno
     and crm_privado.yo() is not null and not crm_privado.es_gestor() then
    if (to_jsonb(new) - array['telefono', 'telefono2', 'correo', 'actualizado_en'])
       is distinct from (to_jsonb(old) - array['telefono', 'telefono2', 'correo', 'actualizado_en']) then
      raise exception 'Solo puede corregir teléfonos y correo del contacto' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

create trigger crm_contacto_antes
  before insert or update on public.crm_contactos
  for each row execute function crm_privado.contacto_antes();

-- ---------------------------------------------------------------- historial de cambios (genérico)
create or replace function crm_privado.auditar() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_antes jsonb; v_despues jsonb;
  v_a jsonb := '{}'::jsonb; v_d jsonb := '{}'::jsonb; k text;
begin
  if coalesce(current_setting('crm.omitir_auditoria', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  if tg_op = 'INSERT' then
    v_despues := to_jsonb(new);
    perform crm_privado.registrar_auditoria('crear', tg_table_name, v_despues ->> 'id',
      jsonb_build_object('despues', v_despues));
    return new;
  elsif tg_op = 'UPDATE' then
    v_antes := to_jsonb(old); v_despues := to_jsonb(new);
    for k in select jsonb_object_keys(v_despues) loop
      if k <> 'actualizado_en' and (v_antes -> k) is distinct from (v_despues -> k) then
        v_a := v_a || jsonb_build_object(k, v_antes -> k);
        v_d := v_d || jsonb_build_object(k, v_despues -> k);
      end if;
    end loop;
    if v_d <> '{}'::jsonb then
      perform crm_privado.registrar_auditoria('editar', tg_table_name, v_despues ->> 'id',
        jsonb_build_object('antes', v_a, 'despues', v_d));
    end if;
    return new;
  else
    v_antes := to_jsonb(old);
    perform crm_privado.registrar_auditoria('eliminar', tg_table_name, v_antes ->> 'id',
      jsonb_build_object('antes', v_antes));
    return old;
  end if;
end $$;

create trigger crm_auditar after insert or update or delete on public.crm_usuarios
  for each row execute function crm_privado.auditar();
create trigger crm_auditar after insert or update or delete on public.crm_campanas
  for each row execute function crm_privado.auditar();
create trigger crm_auditar after insert or update or delete on public.crm_resultados
  for each row execute function crm_privado.auditar();
create trigger crm_auditar after insert or update or delete on public.crm_motivos
  for each row execute function crm_privado.auditar();
create trigger crm_auditar after update or delete on public.crm_contactos
  for each row execute function crm_privado.auditar();
create trigger crm_auditar after update or delete on public.crm_cupones
  for each row execute function crm_privado.auditar();
create trigger crm_auditar after insert or delete on public.crm_refuerzos_whatsapp
  for each row execute function crm_privado.auditar();

revoke all on all functions in schema crm_privado from public, anon;
grant execute on all functions in schema crm_privado to authenticated, service_role;
