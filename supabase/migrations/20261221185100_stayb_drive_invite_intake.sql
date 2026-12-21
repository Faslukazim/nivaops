-- Invite-scoped, metadata-only bridge. Existing private bucket objects are unchanged.
create table stayb_admission_private.drive_invite_uploads (
  invite_id uuid primary key references public.stayb_short_admissions(id),
  upload_id uuid not null unique default gen_random_uuid(),
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  full_name text not null,
  phone text not null,
  file_id text,
  created_at timestamptz not null default now()
);
alter table stayb_admission_private.drive_invite_uploads enable row level security;
revoke all on stayb_admission_private.drive_invite_uploads from public, anon, authenticated;

create function public.stayb_drive_invite_prepare(p_invite uuid,p_name text,p_phone text,p_rules boolean,p_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare invite public.stayb_short_admissions%rowtype; job stayb_admission_private.drive_invite_uploads%rowtype;
begin
  if p_rules is distinct from true or length(trim(coalesce(p_name,''))) not between 2 and 100
    or coalesce(p_phone,'') !~ '^[6-9][0-9]{9}$' or coalesce(p_digest,'') !~ '^[a-f0-9]{64}$' then
    raise exception 'Review admission details' using errcode='22023';
  end if;
  select * into invite from public.stayb_short_admissions where id=p_invite for update;
  if not found or invite.expires_at<=now() then raise exception 'Invite expired' using errcode='22023'; end if;
  select * into job from stayb_admission_private.drive_invite_uploads where invite_id=p_invite;
  if found then
    if job.digest<>p_digest or
      (case when job.file_id is null then job.full_name else invite.full_name end) is distinct from trim(p_name) or
      (case when job.file_id is null then job.phone else invite.phone end) is distinct from p_phone then
      raise exception 'Use the original details and file' using errcode='23505';
    end if;
    if job.file_id is not null then return jsonb_build_object('saved',true); end if;
    if invite.submitted_at is not null then raise exception 'Invite already used' using errcode='23505'; end if;
    return jsonb_build_object('upload',job.upload_id);
  end if;
  if invite.submitted_at is not null then raise exception 'Invite already used' using errcode='23505'; end if;
  insert into stayb_admission_private.drive_invite_uploads(invite_id,digest,full_name,phone)
    values(p_invite,p_digest,trim(p_name),p_phone) returning * into job;
  return jsonb_build_object('upload',job.upload_id);
end $$;

create function public.stayb_drive_invite_finish(p_invite uuid,p_upload uuid,p_file text)
returns boolean language plpgsql security definer set search_path='' as $$
declare invite public.stayb_short_admissions%rowtype; job stayb_admission_private.drive_invite_uploads%rowtype;
begin
  if coalesce(p_file,'') !~ '^[A-Za-z0-9_-]{10,150}$' then raise exception 'Invalid file reference' using errcode='22023'; end if;
  select * into invite from public.stayb_short_admissions where id=p_invite for update;
  if not found or invite.expires_at<=now() then raise exception 'Invite expired' using errcode='22023'; end if;
  select * into job from stayb_admission_private.drive_invite_uploads where invite_id=p_invite and upload_id=p_upload;
  if not found then raise exception 'Upload not prepared' using errcode='22023'; end if;
  if job.file_id is not null then
    if job.file_id is distinct from p_file then raise exception 'Different file' using errcode='23505'; end if;
    return true;
  end if;
  if invite.submitted_at is not null then raise exception 'Invite already used' using errcode='23505'; end if;
  update stayb_admission_private.drive_invite_uploads
    set file_id=p_file,full_name='',phone='' where invite_id=p_invite;
  update public.stayb_short_admissions
    set submitted_at=now(),full_name=job.full_name,phone=job.phone where id=p_invite;
  return true;
end $$;

create function public.stayb_drive_invite_ref(p_invite uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not stayb_admission_private.is_manager() then raise exception 'Manager required' using errcode='42501'; end if;
  perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
  select jsonb_build_object('upload',upload_id,'file',file_id) into result
    from stayb_admission_private.drive_invite_uploads where invite_id=p_invite and file_id is not null;
  return result;
end $$;

revoke all on function public.stayb_drive_invite_prepare(uuid,text,text,boolean,text),
  public.stayb_drive_invite_finish(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.stayb_drive_invite_prepare(uuid,text,text,boolean,text),
  public.stayb_drive_invite_finish(uuid,uuid,text) to service_role;
revoke all on function public.stayb_drive_invite_ref(uuid) from public,anon;
grant execute on function public.stayb_drive_invite_ref(uuid) to authenticated;
