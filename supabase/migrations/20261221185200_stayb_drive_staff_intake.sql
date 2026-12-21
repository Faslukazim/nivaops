-- StayB only. Non-StayB workspaces keep their current storage.
create table stayb_admission_private.drive_staff_uploads (
  id uuid primary key,
  actor uuid not null,
  kind text not null check (kind in ('tenant','day_guest')),
  target uuid not null,
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  payload jsonb not null,
  previous_ref text,
  file_id text,
  created_at timestamptz not null default now()
);
alter table stayb_admission_private.drive_staff_uploads enable row level security;
revoke all on stayb_admission_private.drive_staff_uploads from public, anon, authenticated;
create index on stayb_admission_private.drive_staff_uploads (created_at);

create function stayb_admission_private.can_staff_store_id(p_actor uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select from public.memberships m join public.organizations o on o.id=m.organization_id
    where m.user_id=p_actor and m.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
    and m.role::text in ('owner','manager') and o.approved is true)
$$;
revoke all on function stayb_admission_private.can_staff_store_id(uuid) from public,anon,authenticated;

create function public.stayb_drive_staff_prepare(p_id uuid,p_actor uuid,p_kind text,p_target uuid,p_digest text,p_payload jsonb)
returns text language plpgsql security definer set search_path='' as $$
declare job stayb_admission_private.drive_staff_uploads%rowtype;
declare org constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
declare previous text;
begin
  if not stayb_admission_private.can_staff_store_id(p_actor) then raise exception 'Staff required' using errcode='42501'; end if;
  if p_kind not in ('tenant','day_guest') or p_kind is null or p_target is null or p_id is null or
    coalesce(p_digest,'') !~ '^[a-f0-9]{64}$' or jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>1800
    then raise exception 'Invalid document request' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(72199205);
  select * into job from stayb_admission_private.drive_staff_uploads where id=p_id;
  if found then
    if job.actor<>p_actor then raise exception 'Not your upload' using errcode='42501'; end if;
    if job.kind<>p_kind or job.target<>p_target or job.digest<>p_digest or job.payload<>p_payload then
      raise exception 'Upload details changed' using errcode='23505'; end if;
    if job.file_id is not null then return 'saved'; end if;
    if job.created_at<=now()-interval '15 minutes' then raise exception 'Upload expired' using errcode='22023'; end if;
    return 'ready';
  end if;
  if (select count(*) from stayb_admission_private.drive_staff_uploads where created_at>now()-interval '1 day')>=100 then
    raise exception 'Upload limit reached' using errcode='22023'; end if;
  if p_kind='tenant' then
    if p_payload<>'{}'::jsonb then raise exception 'Invalid tenant ID details' using errcode='22023'; end if;
    select id_photo_url into previous from public.tenants where id=p_target and organization_id=org;
    if not found then raise exception 'Tenant unavailable' using errcode='42501'; end if;
  else
    if not exists(select from public.properties where id=p_target and organization_id=org) then
      raise exception 'Property unavailable' using errcode='42501'; end if;
    if (p_payload-'name'-'phone'-'date'-'days'-'daily_rate'-'note')<>'{}'::jsonb
      or length(trim(coalesce(p_payload->>'name',''))) not between 1 and 100
      or length(coalesce(p_payload->>'phone',''))>32 or length(coalesce(p_payload->>'note',''))>500
      or coalesce(p_payload->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or coalesce(p_payload->>'days','') !~ '^[0-9]{1,3}$'
      or coalesce(p_payload->>'daily_rate','') !~ '^[0-9]{1,5}([.][0-9]{1,2})?$' then
      raise exception 'Invalid Day Guest details' using errcode='22023'; end if;
    if (p_payload->>'date')::date>'9999-12-31'::date or (p_payload->>'days')::int<=0 or (p_payload->>'daily_rate')::numeric<=0 then
      raise exception 'Invalid Day Guest details' using errcode='22023'; end if;
  end if;
  insert into stayb_admission_private.drive_staff_uploads(id,actor,kind,target,digest,payload,previous_ref)
    values(p_id,p_actor,p_kind,p_target,p_digest,p_payload,previous);
  return 'ready';
end $$;

create function public.stayb_drive_staff_finish(p_id uuid,p_actor uuid,p_file text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare job stayb_admission_private.drive_staff_uploads%rowtype;
declare org constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
declare ref text:=org::text||'/drive-id/'||p_id::text;
declare rec jsonb;
begin
  if not stayb_admission_private.can_staff_store_id(p_actor) then raise exception 'Staff required' using errcode='42501'; end if;
  select * into job from stayb_admission_private.drive_staff_uploads where id=p_id and actor=p_actor for update;
  if not found then raise exception 'Upload unavailable' using errcode='42501'; end if;
  if job.file_id is not null then
    if p_file is not null and job.file_id<>p_file then raise exception 'Wrong file' using errcode='23505'; end if;
  else
    if coalesce(p_file,'') !~ '^[A-Za-z0-9_-]{10,150}$' or job.created_at<=now()-interval '15 minutes' then
      raise exception 'Upload not ready' using errcode='22023'; end if;
    if job.kind='tenant' then
      update public.tenants set id_photo_url=ref where id=job.target and organization_id=org and id_photo_url is not distinct from job.previous_ref;
      if not found then raise exception 'Tenant ID changed; reload before retrying' using errcode='23505'; end if;
    else
      if not exists(select from public.properties where id=job.target and organization_id=org) then
        raise exception 'Property unavailable' using errcode='42501'; end if;
      insert into public.income_records(id,property_id,organization_id,type,amount,daily_rate,days,date,name,phone,note,id_photo_url)
        values(p_id,job.target,org,'day_guest',(job.payload->>'daily_rate')::numeric*(job.payload->>'days')::int,
          (job.payload->>'daily_rate')::numeric,(job.payload->>'days')::int,(job.payload->>'date')::date,
          trim(job.payload->>'name'),nullif(job.payload->>'phone',''),nullif(job.payload->>'note',''),ref);
    end if;
    update stayb_admission_private.drive_staff_uploads set file_id=p_file where id=p_id;
  end if;
  if job.kind='day_guest' then
    select to_jsonb(i) into rec from public.income_records i where i.id=p_id and i.organization_id=org;
    if not found then raise exception 'Day Guest entry unavailable' using errcode='22023'; end if;
  end if;
  return jsonb_build_object('path',ref,'record',rec);
end $$;

create function public.stayb_drive_staff_ref(p_upload uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if not stayb_admission_private.can_staff_store_id(auth.uid()) then raise exception 'Staff required' using errcode='42501'; end if;
  perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
  select jsonb_build_object('upload',id,'file',file_id) into result
    from stayb_admission_private.drive_staff_uploads where id=p_upload and file_id is not null;
  return result;
end $$;

revoke all on function public.stayb_drive_staff_prepare(uuid,uuid,text,uuid,text,jsonb),
  public.stayb_drive_staff_finish(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.stayb_drive_staff_prepare(uuid,uuid,text,uuid,text,jsonb),
  public.stayb_drive_staff_finish(uuid,uuid,text) to service_role;
revoke all on function public.stayb_drive_staff_ref(uuid) from public,anon;
grant execute on function public.stayb_drive_staff_ref(uuid) to authenticated;
