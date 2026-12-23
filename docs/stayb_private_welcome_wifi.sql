-- Draft only. No real Wi-Fi credential is included or seeded by this migration.
-- Requires existing Supabase Vault; all secrets are encrypted in Vault, never in app tables.
create table stayb_admission_private.welcome_wifi_profiles (
  scope text primary key check(scope in ('stayb_all','elite_ground','elite_first','elite_second')),
  secret_id uuid not null,
  enabled boolean not null default true,
  room_bindings jsonb not null default '[]'::jsonb check(jsonb_typeof(room_bindings)='array'),
  updated_at timestamptz not null default now()
);
alter table stayb_admission_private.welcome_wifi_profiles enable row level security;
revoke all on stayb_admission_private.welcome_wifi_profiles from public,anon,authenticated,service_role;

-- All current room floor fields are NULL. Recognize only explicit Elite prefixes;
-- any later contradictory/unrecognized floor metadata fails closed.
create or replace function stayb_admission_private.welcome_wifi_scope(
  p_property uuid,p_room text,p_floor text
) returns text language plpgsql immutable security invoker set search_path='' as $$
declare label text:=upper(btrim(coalesce(p_room,''))); floor_text text:=lower(btrim(coalesce(p_floor,''))); inferred text; explicit_floor text;
begin
  if p_property='ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid then return 'stayb_all'; end if;
  if p_property is distinct from 'd9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid or label !~ '^[GFS][1-9][0-9]*$' then return null; end if;
  inferred:=case left(label,1) when 'G' then 'elite_ground' when 'F' then 'elite_first' when 'S' then 'elite_second' end;
  if floor_text='' then return inferred; end if;
  explicit_floor:=case
    when floor_text in ('g','ground','ground floor','0') then 'elite_ground'
    when floor_text in ('f','first','first floor','1','1st','1st floor') then 'elite_first'
    when floor_text in ('s','second','second floor','2','2nd','2nd floor') then 'elite_second'
  end;
  if explicit_floor is distinct from inferred then return null; end if;
  return inferred;
end $$;
revoke all on function stayb_admission_private.welcome_wifi_scope(uuid,text,text) from public,anon,authenticated,service_role;

create or replace function stayb_admission_private.welcome_wifi_bindings(p_scope text)
returns jsonb language sql stable security invoker set search_path='' as $$
select case when p_scope='stayb_all' then '[]'::jsonb else coalesce((
  select jsonb_agg(jsonb_build_object('id',r.id,'label',r.room_number,'floor',r.floor) order by r.room_number,r.id)
  from public.rooms r join public.properties p on p.id=r.property_id
  where p.id='d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid
    and p.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid
    and p.status='active' and not coalesce(p.is_demo,false) and r.status='active'
    and stayb_admission_private.welcome_wifi_scope(r.property_id,r.room_number,r.floor)=p_scope
    and 1=(select count(*) from public.rooms du where du.property_id=r.property_id and du.status='active' and upper(btrim(du.room_number))=upper(btrim(r.room_number)))
),'[]'::jsonb) end;
$$;
revoke all on function stayb_admission_private.welcome_wifi_bindings(text) from public,anon,authenticated,service_role;

-- Owner-only, deliberate write. Listing never retrieves or returns any credential,
-- including SSID. Vault metadata access checks only the linked secret ID.
create or replace function public.stayb_welcome_admin(
  op text,scope_key text default null,ssid text default null,network_password text default null,
  confirmed_bindings jsonb default null,confirmed boolean default false
) returns jsonb language plpgsql security definer set search_path='' as $$
declare cfg stayb_admission_private.welcome_wifi_profiles%rowtype; bindings jsonb; packed text; secret_ref uuid; v_property_id uuid;
begin
  perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
  if auth.uid() is null or not exists(
    select 1 from public.memberships where user_id=auth.uid()
      and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid and role::text='owner'
  ) then raise exception 'Owner access required'; end if;
  if op='save' or op='disable' then
    if scope_key is null or scope_key not in ('stayb_all','elite_ground','elite_first','elite_second') or confirmed is distinct from true then
      raise exception 'Choose and confirm the Wi-Fi area'; end if;
    perform pg_advisory_xact_lock(hashtextextended('stayb-welcome-wifi:'||scope_key,0));
    select * into cfg from stayb_admission_private.welcome_wifi_profiles w where w.scope=scope_key for update;
    if op='save' then
      v_property_id:=case scope_key when 'stayb_all' then 'ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid else 'd9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid end;
      if not exists(select 1 from public.properties p where p.id=v_property_id and p.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid and p.status='active' and not coalesce(p.is_demo,false)) then
        raise exception 'Property not available'; end if;
      bindings:=stayb_admission_private.welcome_wifi_bindings(scope_key);
      if (scope_key<>'stayb_all' and jsonb_array_length(bindings)=0) or confirmed_bindings is distinct from bindings then
        raise exception 'Room mapping changed. Refresh and confirm the current rooms.'; end if;
      if coalesce(btrim(ssid),'')='' or octet_length(ssid)>32 or ssid~'[[:cntrl:]]'
        or coalesce(network_password,'')='' or octet_length(network_password)>128 or network_password~'[[:cntrl:]]' then
        raise exception 'Enter valid Wi-Fi details'; end if;
      packed:=jsonb_build_object('ssid',ssid,'password',network_password)::text;
      secret_ref:=cfg.secret_id;
      -- Use no globally unique secret name. Keep both fields encrypted, and never
      -- return the Vault ID or plaintext from owner operations.
      begin
        if secret_ref is null or not exists(select 1 from vault.secrets s where s.id=secret_ref) then
          secret_ref:=vault.create_secret(packed,null,'StayB resident Wi-Fi ('||scope_key||')');
        else
          perform vault.update_secret(secret_ref,packed);
        end if;
      exception when others then
        raise exception 'Could not save Wi-Fi details';
      end;
      insert into stayb_admission_private.welcome_wifi_profiles(scope,secret_id,enabled,room_bindings,updated_at)
        values(scope_key,secret_ref,true,bindings,now())
      on conflict(scope) do update set secret_id=excluded.secret_id,enabled=true,room_bindings=excluded.room_bindings,updated_at=excluded.updated_at;
    else
      update stayb_admission_private.welcome_wifi_profiles w set enabled=false,updated_at=now() where w.scope=scope_key;
    end if;
  elsif op is distinct from 'list' then raise exception 'Invalid action'; end if;
  return jsonb_build_object(
    'scopes',(select jsonb_agg(jsonb_build_object(
      'scope',s.scope,'label',s.label,'rooms',b.current_rooms,
      'configured',coalesce(w.enabled,false) and exists(select 1 from vault.secrets v where v.id=w.secret_id),
      'mapping_current',coalesce(w.room_bindings=b.current_rooms,false),
      'updated_at',w.updated_at
      ) order by s.rank)
      from (values ('stayb_all','StayB · whole building',1),('elite_ground','StayB Elite · ground floor',2),
        ('elite_first','StayB Elite · first floor',3),('elite_second','StayB Elite · second floor',4)) s(scope,label,rank)
      cross join lateral (select stayb_admission_private.welcome_wifi_bindings(s.scope) current_rooms) b
      left join stayb_admission_private.welcome_wifi_profiles w on w.scope=s.scope),
    'unmapped_elite_rooms',coalesce((select jsonb_agg(r.room_number order by r.room_number,r.id)
      from public.rooms r where r.property_id='d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid and r.status='active'
      and (stayb_admission_private.welcome_wifi_scope(r.property_id,r.room_number,r.floor) is null or
      1<>(select count(*) from public.rooms du where du.property_id=r.property_id and du.status='active' and upper(btrim(du.room_number))=upper(btrim(r.room_number))))),'[]'::jsonb));
end $$;
revoke all on function public.stayb_welcome_admin(text,text,text,text,jsonb,boolean) from public,anon,service_role;
grant execute on function public.stayb_welcome_admin(text,text,text,text,jsonb,boolean) to authenticated;

-- A resident bearer must be the NEW active resident portal pass, not a meal/kitchen
-- or synthetic test token. Read only the linked room, never a caller-supplied scope.
-- Only explicit reveal decrypts the exact matching Vault secret.
create or replace function public.stayb_resident_welcome(pass text,reveal_wifi boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r record; config stayb_admission_private.welcome_wifi_profiles%rowtype;
  scope_key text; available boolean:=false; wifi jsonb; due_day integer;
begin
  perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
  if coalesce(pass,'') !~ '^[a-f0-9]{64}$' then raise exception 'Access expired or invalid'; end if;
  select o.id as stay,o.property_id,o.rent_due_day,room.id as room_id,room.room_number,room.floor,room.status as room_status
    into r
    from stayb_admission_private.resident_portal_passes rp
    join public.stayb_roster roster on roster.stay=rp.stay
    join public.occupancies o on o.id=rp.stay
    join public.rooms room on room.id=o.room_id and room.property_id=o.property_id
    join public.beds bed on bed.id=o.bed_id and bed.room_id=o.room_id
    join public.properties p on p.id=o.property_id
   where rp.digest=sha256(convert_to(pass,'UTF8')) and rp.revoked_at is null and rp.expires>now()
    and roster.start_date<=(now() at time zone 'Asia/Kolkata')::date
    and o.status='active' and (o.end_date is null or o.end_date>=(now() at time zone 'Asia/Kolkata')::date)
    and p.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid
    and p.status='active' and not coalesce(p.is_demo,false)
    and p.id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid,'d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid)
    for share of o;
  if not found then raise exception 'Access expired or invalid'; end if;
  -- Checkout locks occupancy first and then revokes the pass. Use that order;
  -- recheck the exact pass under lock before decrypting any credential.
  perform 1 from stayb_admission_private.resident_portal_passes rp
    where rp.stay=r.stay and rp.digest=sha256(convert_to(pass,'UTF8')) and rp.revoked_at is null and rp.expires>now() for share;
  if not found then raise exception 'Access expired or invalid'; end if;
  due_day:=case when r.rent_due_day between 1 and 31 then r.rent_due_day end;
  if r.room_status='active' then
    scope_key:=stayb_admission_private.welcome_wifi_scope(r.property_id,r.room_number,r.floor);
    if scope_key<>'stayb_all' and 1<>(select count(*) from public.rooms du where du.property_id=r.property_id and du.status='active' and upper(btrim(du.room_number))=upper(btrim(r.room_number))) then
      scope_key:=null;
    end if;
  end if;
  select * into config from stayb_admission_private.welcome_wifi_profiles w
    where w.scope=scope_key and w.enabled
      and (w.scope='stayb_all' or w.room_bindings @> jsonb_build_array(jsonb_build_object('id',r.room_id,'label',r.room_number,'floor',r.floor)))
      and exists(select 1 from vault.secrets s where s.id=w.secret_id) for share of w;
  available:=found;
  if available and reveal_wifi is true then
    begin
      select decrypted_secret::jsonb into wifi from vault.decrypted_secrets s where s.id=config.secret_id;
      if wifi is null or jsonb_typeof(wifi->'ssid') is distinct from 'string' or jsonb_typeof(wifi->'password') is distinct from 'string'
        or coalesce(wifi->>'ssid','')='' or coalesce(wifi->>'password','')='' then
        wifi:=null;available:=false;
      else
        wifi:=jsonb_build_object('ssid',wifi->>'ssid','password',wifi->>'password');
      end if;
    exception when others then
      -- Do not return internal/Vault error text or any partial credential.
      wifi:=null;available:=false;
    end;
  end if;
  return jsonb_build_object('wifi_available',available,'wifi_area',case scope_key when 'stayb_all' then 'StayB'
    when 'elite_ground' then 'Ground floor' when 'elite_first' then 'First floor' when 'elite_second' then 'Second floor' end,
    'rent_due_day',due_day,'wifi',wifi);
end $$;
revoke all on function public.stayb_resident_welcome(text,boolean) from public,service_role;
grant execute on function public.stayb_resident_welcome(text,boolean) to anon,authenticated;
