-- Default OFF. Flip only after production Drive and current clients pass smoke tests.
create table stayb_admission_private.drive_cutover (
  singleton boolean primary key default true check (singleton),
  legacy_writes_blocked boolean not null default false
);
alter table stayb_admission_private.drive_cutover enable row level security;
revoke all on stayb_admission_private.drive_cutover from public, anon, authenticated;
insert into stayb_admission_private.drive_cutover default values;
grant usage on schema stayb_admission_private to anon, authenticated;

create function stayb_admission_private.drive_legacy_writes_open()
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((select not legacy_writes_blocked from stayb_admission_private.drive_cutover where singleton),false);
$$;
revoke all on function stayb_admission_private.drive_legacy_writes_open() from public;
grant execute on function stayb_admission_private.drive_legacy_writes_open() to anon, authenticated;

create function stayb_admission_private.block_legacy_request_id()
returns trigger language plpgsql set search_path='' as $$
begin
  if not stayb_admission_private.drive_legacy_writes_open()
    then raise exception 'Refresh the booking page before uploading ID' using errcode='55000'; end if;
  return new;
end $$;
revoke all on function stayb_admission_private.block_legacy_request_id() from public,anon,authenticated;
create trigger block_legacy_stayb_request_id_write before insert or update
  on stayb_admission_private.request_ids for each row execute function stayb_admission_private.block_legacy_request_id();

-- Restrictive conditions coexist with current permissive policies. They do not modify reads,
-- remove old files, or affect other NivaOps organizations. Prevent changing a protected
-- old object via upsert/update, including attempts to move an object into the old namespace.
create policy stayb_legacy_id_cutover_insert on storage.objects as restrictive for insert to anon, authenticated
with check (
  not (bucket_id='stayb-short-ids' or
    (bucket_id='tenant-photos' and split_part(name,'/',1)='d58a3cb8-9b68-4947-b743-0da9f0e27a41'))
  or (select stayb_admission_private.drive_legacy_writes_open())
);
create policy stayb_legacy_id_cutover_update on storage.objects as restrictive for update to anon, authenticated
using (
  not (bucket_id='stayb-short-ids' or
    (bucket_id='tenant-photos' and split_part(name,'/',1)='d58a3cb8-9b68-4947-b743-0da9f0e27a41'))
  or (select stayb_admission_private.drive_legacy_writes_open())
)
with check (
  not (bucket_id='stayb-short-ids' or
    (bucket_id='tenant-photos' and split_part(name,'/',1)='d58a3cb8-9b68-4947-b743-0da9f0e27a41'))
  or (select stayb_admission_private.drive_legacy_writes_open())
);
