-- A single durable attempt across all sessions. Never expire an uncertain send.
create table public.stayb_owner_message_test (
  singleton boolean primary key default true check (singleton),
  attempted_at timestamptz not null default now(),
  state text not null default 'pending' check (state in ('pending','accepted','held','rejected','unknown')),
  wamid text,
  meta_code integer,
  check ((state in ('accepted','held')) = (wamid is not null))
);
alter table public.stayb_owner_message_test enable row level security;
revoke all on public.stayb_owner_message_test from public, anon, authenticated, service_role;
grant select, insert, update(state,wamid,meta_code) on public.stayb_owner_message_test to service_role;
