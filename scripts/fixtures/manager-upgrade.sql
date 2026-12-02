-- Sanitized contract fixture for an upgraded legacy workspace. It supplies the
-- pre-existing columns used by the additive manager migrations. It is not a
-- replacement for a real Supabase schema export or production migration history.
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
grant usage on schema auth to authenticated;
create table public.organizations(id uuid primary key default gen_random_uuid(), name text not null, approved boolean not null default true);
create table public.memberships(organization_id uuid not null references public.organizations, user_id uuid not null, role text not null);
grant select on public.memberships to authenticated;
create table public.properties(id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations, status text not null default 'active');
create table public.rooms(id uuid primary key default gen_random_uuid(), property_id uuid not null references public.properties, room_number text not null, status text not null default 'active');
create table public.beds(id uuid primary key default gen_random_uuid(), room_id uuid not null references public.rooms, bed_number text not null, status text not null default 'available');
create table public.tenants(
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations,
  property_id uuid not null references public.properties, name text not null, phone text not null,
  join_date date not null, status text not null default 'active'
);
create table public.bookings(
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations, property_id uuid not null references public.properties,
  room_id uuid not null references public.rooms, bed_id uuid not null references public.beds, tenant_id uuid references public.tenants,
  name text not null, phone text not null, status text not null, advance_amount numeric not null default 0,
  expected_join_date date, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index booking_one_pending_fixture on public.bookings(bed_id) where status = 'pending';
create table public.occupancies(
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants, property_id uuid not null references public.properties,
  room_id uuid not null references public.rooms, bed_id uuid not null references public.beds, status text not null default 'active',
  start_date date not null, end_date date, monthly_rent numeric not null, rent_due_day integer check(rent_due_day between 1 and 28),
  admission_fee numeric default 0, deposit_amount numeric default 0, deposit_status text default 'none',
  deposit_settled_at timestamptz, booking_advance numeric default 0, move_in_collection numeric default 0,
  notice_end_date date, notice_deposit_action text
);
create unique index one_active_stay_fixture on public.occupancies(bed_id) where status = 'active';
create table public.payment_records (
  id uuid primary key default gen_random_uuid(), property_id uuid not null references public.properties,
  tenant_id uuid not null references public.tenants, occupancy_id uuid not null references public.occupancies,
  month text not null, amount numeric not null, due_day integer not null, status text not null, unique(occupancy_id,month)
);
create table public.expenses (
  id uuid primary key default gen_random_uuid(), property_id uuid not null references public.properties, amount numeric not null
);
alter table public.memberships add column created_at timestamptz default now();
alter table public.properties add column name text, add column total_beds integer, add column is_demo boolean not null default false;
alter table public.rooms add column capacity integer not null default 1;
alter table public.tenants add column id_photo_url text;
alter table public.occupancies add column payment_status text, add column payment_date date;
alter table public.payment_records add column paid_at timestamptz;
alter table public.expenses add column organization_id uuid, add column category text, add column description text, add column expense_date date;
create table public.cash_flow_items(property_id uuid, organization_id uuid, label text, amount numeric, type text, due_day integer);
create table public.income_records(property_id uuid, organization_id uuid, type text, category text, amount numeric, date date, name text, phone text);
create schema storage;
create table storage.buckets(id text primary key, public boolean not null);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text not null references storage.buckets, name text not null);
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated;
grant select,insert,update,delete on storage.objects to authenticated;
create policy fixture_storage_access on storage.objects to authenticated using (true) with check (true);
insert into storage.buckets values ('tenant-photos',true);
grant select,insert,update,delete on public.occupancies,public.bookings,public.payment_records to authenticated;
grant select,insert,update,delete on public.rooms,public.beds to authenticated;
