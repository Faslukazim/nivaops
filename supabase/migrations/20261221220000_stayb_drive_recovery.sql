-- A single registry serializes cleanup against all three finish transactions.
-- Historical reservations are protected forever, even when their file_id is null.
create table stayb_admission_private.drive_registry (
  upload uuid primary key,
  digest text not null,
  phase text not null check (phase in ('protected','pending','committed','retired','cleaned')),
  due timestamptz not null default (clock_timestamp()+interval '1 hour')
);
alter table stayb_admission_private.drive_registry enable row level security;
revoke all on stayb_admission_private.drive_registry from public,anon,authenticated;
lock table stayb_admission_private.drive_short_uploads,stayb_admission_private.drive_staff_uploads,
  stayb_admission_private.drive_invite_uploads in share row exclusive mode;
insert into stayb_admission_private.drive_registry(upload,digest,phase)
  select id,digest,'protected' from stayb_admission_private.drive_short_uploads
  union all select id,digest,'protected' from stayb_admission_private.drive_staff_uploads
  union all select upload_id,digest,'protected' from stayb_admission_private.drive_invite_uploads
  on conflict do nothing;

create function stayb_admission_private.drive_track() returns trigger
language plpgsql security definer set search_path='' as $$
declare u uuid;
begin
  if tg_table_name='drive_invite_uploads' then u:=new.upload_id; else u:=new.id; end if;
  if tg_op='INSERT' then
    insert into stayb_admission_private.drive_registry(upload,digest,phase)
      values(u,new.digest,case when new.file_id is null then 'pending' else 'committed' end);
  elsif new.file_id is not null then
    update stayb_admission_private.drive_registry set phase='committed'
      where upload=u and phase in ('protected','pending','committed');
    if not found then raise exception 'Reservation retired' using errcode='22023'; end if;
  end if;
  return new;
end $$;
revoke all on function stayb_admission_private.drive_track() from public,anon,authenticated;
create trigger drive_track after insert or update of file_id on stayb_admission_private.drive_short_uploads
  for each row execute function stayb_admission_private.drive_track();
create trigger drive_track after insert or update of file_id on stayb_admission_private.drive_staff_uploads
  for each row execute function stayb_admission_private.drive_track();
create trigger drive_track after insert or update of file_id on stayb_admission_private.drive_invite_uploads
  for each row execute function stayb_admission_private.drive_track();

-- Claims commit before remote cleanup. Lost acknowledgements retry with the same key.
create function public.stayb_drive_recovery(p_ack uuid default null) returns jsonb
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
