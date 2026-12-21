-- Monthly admissions are a review inbox, not a booking, occupancy or receipt.
create table public.stayb_monthly_admissions (
 id uuid primary key,
 full_name text not null,
 phone text not null,
 emergency_name text not null,
 emergency_phone text not null,
 digest text not null check (digest ~ '^[a-f0-9]{64}$'),
 file_id text,
 created_at timestamptz not null default now(),
 submitted_at timestamptz
);
alter table public.stayb_monthly_admissions enable row level security;
revoke all on public.stayb_monthly_admissions from public, anon, authenticated;
grant select(id,full_name,phone,emergency_name,emergency_phone,submitted_at)
  on public.stayb_monthly_admissions to authenticated;
create policy stayb_monthly_staff_list on public.stayb_monthly_admissions
  for select to authenticated using (submitted_at is not null and (select stayb_admission_private.is_manager()));
create index on public.stayb_monthly_admissions (created_at);
create index on public.stayb_monthly_admissions (phone,created_at);
create index on public.stayb_monthly_admissions (submitted_at desc) where submitted_at is not null;

create trigger drive_track after insert or update of file_id on public.stayb_monthly_admissions
  for each row execute function stayb_admission_private.drive_track();

create function public.stayb_monthly_prepare(p_id uuid,p_name text,p_phone text,p_emergency_name text,p_emergency_phone text,p_rules boolean,p_digest text)
returns text language plpgsql security definer set search_path='' as $$
declare job public.stayb_monthly_admissions%rowtype;
begin
 if p_id is null or p_rules is distinct from true or
    char_length(btrim(coalesce(p_name,''))) not between 2 and 100 or
    char_length(btrim(coalesce(p_emergency_name,''))) not between 2 and 100 or
    coalesce(p_phone,'') !~ '^[6-9][0-9]{9}$' or
    coalesce(p_emergency_phone,'') !~ '^\+[1-9][0-9]{7,14}$' or
    coalesce(p_digest,'') !~ '^[a-f0-9]{64}$' then
   raise exception 'Check admission details' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(72199206);
 select * into job from public.stayb_monthly_admissions where id=p_id;
 if found then
   if job.digest<>p_digest or job.full_name<>btrim(p_name) or job.phone<>p_phone or
      job.emergency_name<>btrim(p_emergency_name) or job.emergency_phone<>p_emergency_phone then
     raise exception 'Conflicting submission' using errcode='23505';
   end if;
   if job.file_id is not null then return 'saved'; end if;
   if job.created_at<=now()-interval '15 minutes' then raise exception 'Restart upload' using errcode='22023'; end if;
   return 'ready';
 end if;
 if exists(select from public.stayb_monthly_admissions where phone=p_phone and submitted_at>now()-interval '1 day') then
   raise exception 'Admission already received' using errcode='23505';
 end if;
 if exists(select from public.stayb_monthly_admissions where phone=p_phone and submitted_at is null and created_at>now()-interval '15 minutes') or
    (select count(*) from public.stayb_monthly_admissions where created_at>now()-interval '1 day')>=30 or
    (select count(*) from public.stayb_monthly_admissions where phone=p_phone and created_at>now()-interval '1 day')>=4 then
   raise exception 'Try again later' using errcode='55P03';
 end if;
 insert into public.stayb_monthly_admissions(id,full_name,phone,emergency_name,emergency_phone,digest)
   values(p_id,btrim(p_name),p_phone,btrim(p_emergency_name),p_emergency_phone,p_digest);
 return 'ready';
end $$;

create function public.stayb_monthly_finish(p_id uuid,p_file text)
returns boolean language plpgsql security definer set search_path='' as $$
declare job public.stayb_monthly_admissions%rowtype;
begin
 if coalesce(p_file,'') !~ '^[A-Za-z0-9_-]{10,150}$' then raise exception 'Invalid file reference' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(72199206);
 select * into job from public.stayb_monthly_admissions where id=p_id for update;
 if not found then raise exception 'No prepared upload' using errcode='22023'; end if;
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

create function public.stayb_monthly_drive_ref(p_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if not stayb_admission_private.can_staff_store_id(auth.uid()) then raise exception 'Manager required' using errcode='42501'; end if;
 perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
 select jsonb_build_object('upload',id,'file',file_id) into result
   from public.stayb_monthly_admissions where id=p_id and submitted_at is not null and file_id is not null;
 return result;
end $$;

revoke all on function public.stayb_monthly_prepare(uuid,text,text,text,text,boolean,text),
  public.stayb_monthly_finish(uuid,text) from public,anon,authenticated;
grant execute on function public.stayb_monthly_prepare(uuid,text,text,text,text,boolean,text),
  public.stayb_monthly_finish(uuid,text) to service_role;
revoke all on function public.stayb_monthly_drive_ref(uuid) from public,anon;
grant execute on function public.stayb_monthly_drive_ref(uuid) to authenticated;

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
