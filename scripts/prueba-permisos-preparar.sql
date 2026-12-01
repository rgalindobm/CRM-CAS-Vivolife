-- Escenario para scripts/prueba-permisos.mjs. Reemplace :CLAVE por una contraseña temporal.
do $$
declare v_p1 uuid; v_p2 uuid; v_comp uuid; k uuid;
  u_admin uuid; u_s1 uuid; u_s2 uuid; u_x uuid; u_y uuid;
begin
  with nuevos as (
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change, email_change_token_new)
    select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', 'prueba.perm.' || n || '@mibluemedical.com',
      extensions.crypt(':CLAVE', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', ''
    from unnest(array['admin','sup1','sup2','asesorx','asesory']) n
    returning id, email
  ), ident as (
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    select gen_random_uuid(), id, id::text, jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true), 'email', now(), now(), now() from nuevos
    returning user_id
  )
  insert into public.crm_usuarios (email, nombre, rol, auth_user_id)
  select email, 'PERM ' || split_part(split_part(email, '@', 1), '.', 3),
    case when email like '%.admin@%' then 'admin' when email like '%.sup%' then 'supervisor' else 'asesor' end, id
  from nuevos where exists (select 1 from ident);

  select id into u_admin from public.crm_usuarios where email = 'prueba.perm.admin@mibluemedical.com';
  select id into u_s1 from public.crm_usuarios where email = 'prueba.perm.sup1@mibluemedical.com';
  select id into u_s2 from public.crm_usuarios where email = 'prueba.perm.sup2@mibluemedical.com';
  select id into u_x from public.crm_usuarios where email = 'prueba.perm.asesorx@mibluemedical.com';
  select id into u_y from public.crm_usuarios where email = 'prueba.perm.asesory@mibluemedical.com';

  insert into public.crm_campanas (nombre, tipo, estado, max_intentos, usa_cupones, creado_por)
  values ('PRUEBA PERMISOS P1', 'renovacion', 'activa', 5, true, u_admin) returning id into v_p1;
  insert into public.crm_campanas (nombre, tipo, estado, max_intentos, usa_cupones, creado_por)
  values ('PRUEBA PERMISOS P2', 'mora', 'activa', 5, true, u_admin) returning id into v_p2;
  insert into public.crm_campana_resultados select v_p1, id from public.crm_resultados;
  insert into public.crm_campana_resultados select v_p2, id from public.crm_resultados;
  insert into public.crm_campana_equipo values (v_p1, u_s1), (v_p1, u_x), (v_p2, u_s2), (v_p2, u_y);
  insert into public.crm_cupones (campana_id, codigo, numero) values
    (v_p1, 'PERM-P1-1', 1), (v_p1, 'PERM-P1-2', 2), (v_p2, 'PERM-P2-1', 1);

  insert into public.crm_contactos (id_suscripcion, nombre, telefono) values ('PERM-COMP', 'Cliente compartido (prueba)', '55509001') returning id into v_comp;
  insert into public.crm_campana_contactos (campana_id, contacto_id, asesor_id) values (v_p1, v_comp, u_x), (v_p2, v_comp, u_y);
  insert into public.crm_contactos (id_suscripcion, nombre, telefono) values ('PERM-X1', 'Cliente de X (prueba)', '55509002') returning id into k;
  insert into public.crm_campana_contactos (campana_id, contacto_id, asesor_id) values (v_p1, k, u_x);
  insert into public.crm_contactos (id_suscripcion, nombre, telefono) values ('PERM-P1-LIBRE', 'Cliente sin asignar P1 (prueba)', '55509003') returning id into k;
  insert into public.crm_campana_contactos (campana_id, contacto_id) values (v_p1, k);
  insert into public.crm_contactos (id_suscripcion, nombre, telefono) values ('PERM-Y1', 'Cliente de Y (prueba)', '55509004') returning id into k;
  insert into public.crm_campana_contactos (campana_id, contacto_id, asesor_id) values (v_p2, k, u_y);
end $$;
