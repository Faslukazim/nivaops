-- Preview plumbing only. This migration does not switch any existing upload.
create table stayb_admission_private.drive_short_uploads (
  id uuid primary key,
  phone text not null,
  joining date not null,
  payload jsonb not null,
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  request_id uuid references public.stayb_requests(id) on delete restrict,
  removed_at timestamptz,
  file_id text unique check (file_id ~ '^[A-Za-z0-9_-]{10,150}$'),
  unique (request_id)
);
alter table stayb_admission_private.drive_short_uploads enable row level security;
revoke all on stayb_admission_private.drive_short_uploads from public,anon,authenticated;
create index on stayb_admission_private.drive_short_uploads (created_at);
create index on stayb_admission_private.drive_short_uploads (phone,joining,created_at);

create function public.stayb_drive_short_prepare(p_id uuid,p_kind text,p_joining date,p_resident text,p_mobile text,p_info jsonb,p_digest text)
returns text language plpgsql security definer set search_path='' as $$
declare
  d date := (now() at time zone 'Asia/Kolkata')::date;
  existing stayb_admission_private.drive_short_uploads%rowtype;
  safe jsonb;
  checkout date;
  room text := p_info->>'room';
  food text := p_info->>'food';
  arrival_time text := p_info->>'arrivalTime';
begin
  if p_id is null or p_joining is null or p_joining not between d and d+7
   or length(btrim(coalesce(p_resident,''))) not between 2 and 100
   or coalesce(p_mobile,'') !~ '^[6-9][0-9]{9}$'
   or coalesce(p_digest,'') !~ '^[a-f0-9]{64}$'
   or room is null or room not in ('ac','nonac')
   or p_kind is distinct from (case when room='ac' then 'ac' else 'standard' end)
   or food is null or food not in ('with','without')
   or p_info->>'flow' is distinct from 'short_stay_request_v5'
   or p_info->>'accepted' is distinct from 'true'
   or coalesce(arrival_time,'') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
   or coalesce(p_info->>'checkout','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  then raise exception 'Review date and contact details' using errcode='22023'; end if;
  checkout := (p_info->>'checkout')::date;
  if checkout not between p_joining+1 and p_joining+7
  then raise exception 'Review the stay dates' using errcode='22023'; end if;
  safe := jsonb_build_object('kind',p_kind,'resident',btrim(p_resident),'info',
    jsonb_build_object('flow','short_stay_request_v5','accepted',true,'room',room,'food',food,
    'arrivalTime',arrival_time,'checkout',checkout,'early',case when arrival_time<'10:00' then arrival_time end,'late',null));
  perform pg_advisory_xact_lock(72199204);
  select * into existing from stayb_admission_private.drive_short_uploads where id=p_id;
  if found then
    if (existing.phone,existing.joining,existing.payload,existing.digest) is distinct from (p_mobile,p_joining,safe,p_digest)
    then raise exception 'Upload retry differs' using errcode='22023'; end if;
    if existing.request_id is not null then return 'saved'; end if;
    if existing.created_at<=now()-interval '15 minutes' then raise exception 'Restart upload' using errcode='22023'; end if;
    return 'ready';
  end if;
  if exists(select from public.stayb_requests r where r.phone=p_mobile and r.arrival=p_joining and not r.closed)
  then raise exception 'Already requested' using errcode='23505'; end if;
  if exists(select from stayb_admission_private.drive_short_uploads
    where phone=p_mobile and joining=p_joining and request_id is null and created_at>now()-interval '15 minutes')
  then raise exception 'Upload already in progress' using errcode='55P03'; end if;
  if ((select count(*) from stayb_admission_private.request_ids where uploaded_at>now()-interval '1 day') +
      (select count(*) from stayb_admission_private.drive_short_uploads where created_at>now()-interval '1 day'))>=40
    or (select count(*) from stayb_admission_private.drive_short_uploads where phone=p_mobile and created_at>now()-interval '1 day')>=5
    or (select count(*) from public.stayb_requests r where r.phone=p_mobile and r.created_at>now()-interval '1 day')>=5
  then raise exception 'Please contact management'; end if;
  insert into stayb_admission_private.drive_short_uploads(id,phone,joining,payload,digest)
    values(p_id,p_mobile,p_joining,safe,p_digest);
  return 'ready';
end $$;

create function public.stayb_drive_short_finish(p_id uuid,p_file_id text)
returns text language plpgsql security definer set search_path='' as $$
declare job stayb_admission_private.drive_short_uploads%rowtype; request uuid;
begin
  perform pg_advisory_xact_lock(72199204);
  select * into job from stayb_admission_private.drive_short_uploads where id=p_id for update;
  if not found or coalesce(p_file_id,'') !~ '^[A-Za-z0-9_-]{10,150}$'
    then raise exception 'Upload not ready' using errcode='22023'; end if;
  if job.request_id is not null then
    if job.file_id is distinct from p_file_id then raise exception 'Different file for same upload' using errcode='22023'; end if;
    return 'saved';
  end if;
  if job.created_at<=now()-interval '15 minutes' then raise exception 'Restart upload' using errcode='22023'; end if;
  if exists(select from public.stayb_requests r where r.phone=job.phone and r.arrival=job.joining and not r.closed)
  then raise exception 'Already requested' using errcode='23505'; end if;
  perform public.stayb_request(job.payload->>'kind',job.joining,job.payload->>'resident',job.phone,job.payload->'info');
  update public.stayb_requests r set short_id_attached=true
    where r.phone=job.phone and r.arrival=job.joining and not r.closed returning r.id into strict request;
  update stayb_admission_private.drive_short_uploads set request_id=request,file_id=p_file_id where id=p_id;
  return 'saved';
end $$;

-- The only browser-accessible operation exposes a private reference after the existing
-- StayB manager authorization. It can't sign a Drive request or read file bytes.
create function public.stayb_short_drive_ref(p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if not stayb_admission_private.is_manager() then raise exception 'StayB manager access required' using errcode='42501'; end if;
  perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
  select jsonb_build_object('upload',id,'file',file_id) into result
    from stayb_admission_private.drive_short_uploads where request_id=p_request and removed_at is null;
  return result;
end $$;

create function public.stayb_drive_short_mark_removed(p_request uuid,p_upload uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  update stayb_admission_private.drive_short_uploads set removed_at=now(),file_id=null
    where request_id=p_request and id=p_upload and removed_at is null;
  if found then
    update public.stayb_requests set short_id_attached=false where id=p_request;
  end if;
end $$;

revoke all on function public.stayb_drive_short_prepare(uuid,text,date,text,text,jsonb,text),
 public.stayb_drive_short_finish(uuid,text),public.stayb_drive_short_mark_removed(uuid,uuid) from public,anon,authenticated;
grant execute on function public.stayb_drive_short_prepare(uuid,text,date,text,text,jsonb,text),
 public.stayb_drive_short_finish(uuid,text),public.stayb_drive_short_mark_removed(uuid,uuid) to service_role;
revoke all on function public.stayb_short_drive_ref(uuid) from public,anon;
grant execute on function public.stayb_short_drive_ref(uuid) to authenticated;
