alter table public.stayb_monthly_admissions add column intake jsonb, add column staged_id text;
grant select(intake) on public.stayb_monthly_admissions to authenticated;

create table stayb_admission_private.monthly_photo_uploads (
 id uuid primary key default gen_random_uuid(),
 admission_id uuid not null unique references public.stayb_monthly_admissions(id),
 digest text not null check (digest ~ '^[a-f0-9]{64}$'),
 file_id text,
 created_at timestamptz not null default now()
);
alter table stayb_admission_private.monthly_photo_uploads enable row level security;
revoke all on stayb_admission_private.monthly_photo_uploads from public,anon,authenticated;
create trigger drive_track after insert or update of file_id on stayb_admission_private.monthly_photo_uploads
  for each row execute function stayb_admission_private.drive_track();

create function public.stayb_monthly_full_prepare(p_id uuid,p_name text,p_phone text,p_emergency_name text,
 p_emergency_phone text,p_rules boolean,p_digest text,p_photo_digest text,p_intake jsonb)
returns text language plpgsql security definer set search_path='' as $$
declare job public.stayb_monthly_admissions%rowtype; photo stayb_admission_private.monthly_photo_uploads%rowtype; k text;
begin
 if coalesce(p_photo_digest,'') !~ '^[a-f0-9]{64}$' or jsonb_typeof(p_intake) is distinct from 'object'
  or octet_length(p_intake::text)>4400 or (p_intake-array['room','email','address','admissionDate','rentDate','bloodGroup','occupation','institution','title','emergencyInstitution','health'])<>'{}'::jsonb
  then raise exception 'Review admission details' using errcode='22023'; end if;
 foreach k in array array['room','email','address','admissionDate','rentDate','bloodGroup','occupation','institution','title','emergencyInstitution','health'] loop
   if jsonb_typeof(p_intake->k) is distinct from 'string' then raise exception 'Review admission details' using errcode='22023'; end if;
 end loop;
 if char_length(btrim(p_intake->>'room')) not between 1 and 30
  or char_length(p_intake->>'email')>160 or (p_intake->>'email') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  or char_length(btrim(p_intake->>'address')) not between 5 and 500
  or (p_intake->>'admissionDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  or (p_intake->>'rentDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  or (p_intake->>'bloodGroup') not in ('','A+','A-','B+','B-','AB+','AB-','O+','O-','Unknown')
  or (p_intake->>'occupation') not in ('Employed','Studying','Other')
  or char_length(p_intake->>'institution')>180 or char_length(p_intake->>'title')>180
  or char_length(p_intake->>'emergencyInstitution')>180 or char_length(p_intake->>'health')>600
  then raise exception 'Review admission details' using errcode='22023'; end if;
 if (p_intake->>'admissionDate')::date<'2000-01-01' or (p_intake->>'rentDate')::date<'2000-01-01'
  then raise exception 'Review admission dates' using errcode='22023'; end if;
 perform public.stayb_monthly_prepare(p_id,p_name,p_phone,p_emergency_name,p_emergency_phone,p_rules,p_digest);
 select * into job from public.stayb_monthly_admissions where id=p_id for update;
 select * into photo from stayb_admission_private.monthly_photo_uploads where admission_id=p_id;
 if found then
   if photo.digest<>p_photo_digest or job.intake is distinct from p_intake then
     raise exception 'Conflicting submission' using errcode='23505';
   end if;
   if job.staged_id is not null or job.file_id is not null then return 'saved'; end if;
   return 'ready';
 end if;
 if job.submitted_at is not null then raise exception 'Admission already received' using errcode='23505'; end if;
 update public.stayb_monthly_admissions set intake=p_intake where id=p_id;
 insert into stayb_admission_private.monthly_photo_uploads(admission_id,digest) values(p_id,p_photo_digest);
 return 'ready';
end $$;

create function public.stayb_monthly_stage_id(p_id uuid,p_file text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if coalesce(p_file,'') !~ '^[A-Za-z0-9_-]{10,150}$' then raise exception 'Invalid reference' using errcode='22023'; end if;
 update public.stayb_monthly_admissions set staged_id=p_file where id=p_id and intake is not null
   and (staged_id is null or staged_id=p_file)
   and (created_at>now()-interval '15 minutes' or file_id=p_file);
 return found;
end $$;

create function public.stayb_monthly_photo_prepare(p_id uuid,p_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare job public.stayb_monthly_admissions%rowtype; photo stayb_admission_private.monthly_photo_uploads%rowtype;
begin
 select * into job from public.stayb_monthly_admissions where id=p_id for update;
 if not found or job.staged_id is null then raise exception 'No prepared admission' using errcode='22023'; end if;
 select * into photo from stayb_admission_private.monthly_photo_uploads where admission_id=p_id;
 if not found or photo.digest is distinct from p_digest then raise exception 'Photo changed' using errcode='22023'; end if;
 if job.submitted_at is not null and photo.file_id is not null then return jsonb_build_object('saved',true); end if;
 if job.created_at<=now()-interval '15 minutes' then raise exception 'Restart upload' using errcode='22023'; end if;
 return jsonb_build_object('upload',photo.id);
end $$;

create function public.stayb_monthly_photo_finish(p_id uuid,p_upload uuid,p_file text)
returns boolean language plpgsql security definer set search_path='' as $$
declare job public.stayb_monthly_admissions%rowtype; photo stayb_admission_private.monthly_photo_uploads%rowtype;
begin
 if coalesce(p_file,'') !~ '^[A-Za-z0-9_-]{10,150}$' then raise exception 'Invalid reference' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(72199206);
 select * into job from public.stayb_monthly_admissions where id=p_id for update;
 if not found or job.staged_id is null then raise exception 'No staged admission' using errcode='22023'; end if;
 select * into photo from stayb_admission_private.monthly_photo_uploads where admission_id=p_id and id=p_upload;
 if not found then raise exception 'No prepared photo' using errcode='22023'; end if;
 if photo.file_id is not null then return photo.file_id=p_file and job.submitted_at is not null; end if;
 if job.created_at<=now()-interval '15 minutes' then raise exception 'Restart upload' using errcode='22023'; end if;
 if exists(select from public.stayb_monthly_admissions where phone=job.phone and id<>p_id and submitted_at>now()-interval '1 day') then
   raise exception 'Admission already received' using errcode='23505';
 end if;
 update public.stayb_monthly_admissions set file_id=job.staged_id,submitted_at=now() where id=p_id;
 update stayb_admission_private.monthly_photo_uploads set file_id=p_file where id=p_upload;
 return true;
end $$;

create function public.stayb_monthly_photo_ref(p_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if not stayb_admission_private.can_staff_store_id(auth.uid()) then raise exception 'Manager required' using errcode='42501'; end if;
 perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
 select jsonb_build_object('upload',p.id,'file',p.file_id) into result from stayb_admission_private.monthly_photo_uploads p
   join public.stayb_monthly_admissions m on m.id=p.admission_id where m.id=p_id and m.submitted_at is not null and p.file_id is not null;
 return result;
end $$;

revoke all on function public.stayb_monthly_full_prepare(uuid,text,text,text,text,boolean,text,text,jsonb),
 public.stayb_monthly_stage_id(uuid,text),public.stayb_monthly_photo_prepare(uuid,text),
 public.stayb_monthly_photo_finish(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.stayb_monthly_full_prepare(uuid,text,text,text,text,boolean,text,text,jsonb),
 public.stayb_monthly_stage_id(uuid,text),public.stayb_monthly_photo_prepare(uuid,text),
 public.stayb_monthly_photo_finish(uuid,uuid,text) to service_role;
revoke all on function public.stayb_monthly_photo_ref(uuid) from public,anon;
grant execute on function public.stayb_monthly_photo_ref(uuid) to authenticated;

create or replace function public.stayb_drive_recovery(p_ack uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare job stayb_admission_private.drive_registry;
begin
  if p_ack is not null then
    update stayb_admission_private.drive_registry set phase='cleaned'
      where upload=p_ack and phase='retired';
    return '{}'::jsonb;
  end if;
  select r.* into job from stayb_admission_private.drive_registry r
    where r.phase in ('pending','retired') and r.due<clock_timestamp()
      and (exists(select from stayb_admission_private.drive_short_uploads s where s.id=r.upload
          and s.request_id is null and s.file_id is null and s.created_at<now()-interval '1 hour')
        or exists(select from stayb_admission_private.drive_staff_uploads s where s.id=r.upload
          and s.file_id is null and s.created_at<now()-interval '1 hour')
        or exists(select from stayb_admission_private.monthly_photo_uploads p where p.id=r.upload and p.file_id is null
          and p.created_at<now()-interval '1 hour')
        or exists(select from public.stayb_monthly_admissions m where m.id=r.upload and m.file_id is null
          and m.created_at<now()-interval '1 hour')
        or exists(select from stayb_admission_private.drive_invite_uploads i
          join public.stayb_short_admissions a on a.id=i.invite_id where i.upload_id=r.upload
          and i.file_id is null and a.expires_at<now()-interval '1 hour'))
    order by r.due limit 1 for update of r skip locked;
  if not found then return '{}'::jsonb; end if;
  update stayb_admission_private.drive_registry set phase='retired',due=now()+interval '1 hour'
    where upload=job.upload;
  return jsonb_build_object('upload',job.upload,'digest',job.digest);
end $$;
revoke all on function public.stayb_drive_recovery(uuid) from public,anon,authenticated;
grant execute on function public.stayb_drive_recovery(uuid) to service_role;

create or replace function public.stayb_monthly_finish(p_id uuid,p_file text)
returns boolean language plpgsql security definer set search_path='' as $$
declare job public.stayb_monthly_admissions%rowtype;
begin
 if coalesce(p_file,'') !~ '^[A-Za-z0-9_-]{10,150}$' then raise exception 'Invalid file reference' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(72199206);
 select * into job from public.stayb_monthly_admissions where id=p_id for update;
 if not found or job.intake is not null then raise exception 'No prepared upload' using errcode='22023'; end if;
 if job.file_id is not null then
   if job.file_id=p_file then return true; end if;
   raise exception 'Wrong file for this upload' using errcode='23505';
 end if;
 if job.created_at<=now()-interval '15 minutes' then raise exception 'Restart upload' using errcode='22023'; end if;
 if exists(select from public.stayb_monthly_admissions where phone=job.phone and id<>p_id and submitted_at>now()-interval '1 day') then
   raise exception 'Admission already received' using errcode='23505';
 end if;
 update public.stayb_monthly_admissions set file_id=p_file,submitted_at=now() where id=p_id;
 return true;
end $$;

