-- Additive manager ledger. Existing organizations stay on their existing workflow
-- until the owner enables manager operations after a verified import.
begin;

create schema if not exists manager_ops;
revoke all on schema manager_ops from public, anon, authenticated;

create table public.manager_settings (
  organization_id uuid primary key references public.organizations(id),
  enabled boolean not null default false,
  advance_percent numeric(5,2) not null default 50 check (advance_percent between 0 and 100),
  admission_paise bigint not null default 50000 check (admission_paise >= 0),
  deposit_paise bigint not null default 50000 check (deposit_paise >= 0),
  notice_days integer not null default 14 check (notice_days between 0 and 365),
  rent_defaults jsonb not null default '{}' check (jsonb_typeof(rent_defaults) = 'object')
);

alter table public.tenants add column if not exists emergency_contact text, add column if not exists employer text;
alter table public.bookings add column if not exists agreed_rent_paise bigint;
alter table public.occupancies
  add column if not exists manager_booking_id uuid unique references public.bookings(id),
  add column if not exists notice_given_on date,
  add column if not exists notice_channel text check (notice_channel in ('verbal', 'whatsapp', 'other'));

create table public.manager_billing (
  occupancy_id uuid primary key references public.occupancies(id),
  organization_id uuid not null references public.organizations(id),
  property_id uuid not null references public.properties(id),
  anchor_day integer not null check (anchor_day between 1 and 31),
  next_start date not null,
  opening_reference text
);

create table manager_ops.bed_moves (
  occupancy_id uuid not null references public.occupancies(id),
  request_id uuid not null,
  moved_on date not null,
  from_bed uuid not null references public.beds(id),
  to_bed uuid not null references public.beds(id),
  actor uuid not null,
  recorded_at timestamptz not null default now(),
  primary key (occupancy_id, request_id)
);

create table public.manager_rent_bills (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  property_id uuid not null references public.properties(id),
  occupancy_id uuid not null references public.occupancies(id),
  kind text not null check (kind in ('regular', 'bridge', 'opening')),
  starts_on date not null,
  ends_before date not null,
  due_on date not null,
  charge_paise bigint not null check (charge_paise > 0),
  void_reason text,
  source_reference text,
  check (starts_on < ends_before)
);

create unique index manager_rent_cycle on public.manager_rent_bills(occupancy_id, starts_on)
  where void_reason is null;
create index manager_rent_due on public.manager_rent_bills(property_id, due_on);

create table public.manager_payables (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  property_id uuid references public.properties(id),
  supplier text not null,
  category text not null,
  bill_on date not null,
  due_on date not null,
  amount_paise bigint not null check (amount_paise > 0),
  reference text not null,
  statement_reference text,
  schedule_key text,
  check (due_on >= bill_on),
  unique (organization_id, supplier, reference),
  unique (organization_id, schedule_key)
);

create table public.manager_recurring (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  property_id uuid references public.properties(id),
  label text not null,
  category text not null,
  due_day integer not null check (due_day between 1 and 31),
  amount_paise bigint not null check (amount_paise > 0),
  active boolean not null default true
);

create table public.manager_leads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  property_id uuid references public.properties(id),
  name text not null,
  phone text not null,
  source text not null check (source in ('maps', 'olx', 'walk_in', 'other')),
  move_in_on date,
  room_preference text,
  follow_up_on date,
  status text not null default 'new' check (status in ('new','contacted','closed','booked')),
  note text,
  booking_id uuid unique references public.bookings(id),
  created_at timestamptz not null default now()
);
create index manager_leads_follow_up on public.manager_leads(organization_id, follow_up_on);

-- Every component of a transaction has its own sign and classification. A cash
-- receipt can be split across rent, admission and deposit under one request.
create table public.manager_postings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  property_id uuid references public.properties(id),
  request_id uuid not null,
  occurred_on date not null,
  kind text not null check (kind in (
    'rent_receipt','rent_adjustment','rent_refund','booking_advance','advance_applied','booking_refund','advance_retained',
    'admission','deposit_held','deposit_returned','deposit_retained','opening_deposit','opening_advance',
    'paid_expense','other_income','supplier_payment','owner_draw','loan_principal','finance_cost','transfer','correction'
  )),
  category text,
  cash_paise bigint not null default 0,
  applied_paise bigint not null default 0,
  adjustment_paise bigint not null default 0,
  deposit_paise bigint not null default 0,
  advance_paise bigint not null default 0,
  income_paise bigint not null default 0,
  operating_cost_paise bigint not null default 0,
  finance_cost_paise bigint not null default 0,
  transfer_paise bigint not null default 0,
  bill_id uuid references public.manager_rent_bills(id),
  occupancy_id uuid references public.occupancies(id),
  booking_id uuid references public.bookings(id),
  payable_id uuid references public.manager_payables(id),
  method text,
  reference text,
  note text,
  actor uuid not null,
  recorded_at timestamptz not null default now(),
  reverses uuid unique references public.manager_postings(id)
);

create index manager_bank_reference on public.manager_postings(organization_id, occurred_on, lower(reference))
  where cash_paise > 0 and method in ('upi','bank','card') and kind <> 'correction';

create index manager_postings_date on public.manager_postings(organization_id, occurred_on);
create index manager_postings_bill on public.manager_postings(bill_id) where bill_id is not null;
create index manager_postings_stay on public.manager_postings(occupancy_id) where occupancy_id is not null;
create index manager_postings_booking on public.manager_postings(booking_id) where booking_id is not null;
create index manager_postings_payable on public.manager_postings(payable_id) where payable_id is not null;

create table manager_ops.commands (
  organization_id uuid not null references public.organizations(id),
  request_id uuid not null,
  actor uuid not null,
  action text not null,
  payload_checksum bytea not null,
  result jsonb not null,
  recorded_at timestamptz not null default now(),
  primary key (organization_id, request_id)
);

do $$
declare tbl text;
begin
  foreach tbl in array array['manager_settings','manager_billing','manager_rent_bills','manager_payables','manager_recurring','manager_leads','manager_postings'] loop
    execute format('alter table public.%I enable row level security', tbl);
    execute format('revoke all on public.%I from anon, authenticated', tbl);
    execute format('grant select on public.%I to authenticated', tbl);
    execute format('create policy manager_read on public.%I for select to authenticated using (exists (
      select 1 from public.memberships m where m.organization_id = %I.organization_id
        and m.user_id = auth.uid() and m.role in (''owner'', ''manager'')
    ))', tbl, tbl);
  end loop;
end $$;

grant select on public.manager_settings to service_role;
create policy member_manager_settings on public.manager_settings for select to authenticated using (exists (
  select 1 from public.memberships m where m.organization_id = manager_settings.organization_id and m.user_id = auth.uid()
));

create function manager_ops.today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Kolkata')::date
$$;

create function manager_ops.anchor(p_month date, p_day integer) returns date
language sql immutable strict set search_path = '' as $$
  select date_trunc('month', p_month)::date
    + (least(p_day, extract(day from date_trunc('month', p_month) + interval '1 month - 1 day')::integer) - 1)
$$;

create function manager_ops.amount(p_value text, p_positive boolean default true) returns bigint
language plpgsql immutable set search_path = '' as $$
declare result bigint;
begin
  if p_value is null or p_value !~ '^[0-9]{1,12}$' then
    raise exception 'Enter a valid amount in paise';
  end if;
  result := p_value::bigint;
  if p_positive and result = 0 then raise exception 'Amount must be greater than zero'; end if;
  return result;
end;
$$;

create function manager_ops.required(p_value text, p_label text) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if nullif(btrim(p_value), '') is null then raise exception '% is required', p_label; end if;
  return btrim(p_value);
end;
$$;

create function manager_ops.verify_date(p_value text) returns date
language plpgsql stable set search_path = '' as $$
declare result date := p_value::date;
begin
  if result is null or result > manager_ops.today() then raise exception 'Enter the actual verified transaction date'; end if;
  return result;
end;
$$;

create function manager_ops.require_role(p_org uuid, p_owner boolean default false) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.memberships m join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_org and m.user_id = auth.uid() and o.approved
      and (m.role = 'owner' or (not p_owner and m.role = 'manager'))
  ) then raise exception 'Manager access is required' using errcode = '42501'; end if;
end;
$$;

create function manager_ops.require_property(p_org uuid, p_property uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (select 1 from public.properties where id = p_property and organization_id = p_org and status = 'active') then
    raise exception 'Choose an active property in this workspace' using errcode = '42501';
  end if;
end;
$$;

create function manager_ops.add_bill(
  p_org uuid, p_property uuid, p_stay uuid, p_kind text,
  p_start date, p_end date, p_due date, p_charge bigint
) returns uuid language plpgsql set search_path = '' as $$
declare bill uuid;
begin
  if exists (select 1 from public.manager_rent_bills
    where occupancy_id = p_stay and void_reason is null and starts_on < p_end and ends_before > p_start) then
    raise exception 'This stay already has a bill covering those dates';
  end if;
  insert into public.manager_rent_bills (organization_id, property_id, occupancy_id, kind, starts_on, ends_before, due_on, charge_paise)
    values (p_org, p_property, p_stay, p_kind, p_start, p_end, p_due, p_charge) returning id into bill;
  return bill;
end;
$$;

create function manager_ops.add_posting(
  p_org uuid, p_property uuid, p_key uuid, p_on date, p_kind text,
  p_cash bigint default 0, p_bill uuid default null, p_stay uuid default null, p_booking uuid default null,
  p_payable uuid default null, p_applied bigint default 0, p_adjustment bigint default 0,
  p_deposit bigint default 0, p_advance bigint default 0, p_income bigint default 0, p_cost bigint default 0,
  p_finance_cost bigint default 0, p_transfer bigint default 0, p_category text default null,
  p_method text default null, p_reference text default null, p_note text default null
) returns uuid language plpgsql set search_path = '' as $$
declare entry uuid;
begin
  if p_cash > 0 and p_method in ('upi','bank','card') and exists (
    select 1 from public.manager_postings p where p.organization_id = p_org and p.occurred_on = p_on
      and p.cash_paise > 0 and p.method in ('upi','bank','card') and p.kind <> 'correction'
      and lower(p.reference) = lower(p_reference) and p.request_id <> p_key
      and not exists (select 1 from public.manager_postings undo where undo.reverses = p.id)
  ) then raise exception 'This credit reference has already been recorded for that date'; end if;
  insert into public.manager_postings (
    organization_id, property_id, request_id, occurred_on, kind, cash_paise, bill_id, occupancy_id,
    booking_id, payable_id, applied_paise, adjustment_paise, deposit_paise, advance_paise, income_paise,
    operating_cost_paise, finance_cost_paise, transfer_paise, category, method, reference, note, actor
  ) values (
    p_org, p_property, p_key, p_on, p_kind, p_cash, p_bill, p_stay,
    p_booking, p_payable, p_applied, p_adjustment, p_deposit, p_advance, p_income,
    p_cost, p_finance_cost, p_transfer, p_category, p_method, p_reference, p_note, auth.uid()
  ) returning id into entry;
  return entry;
end;
$$;

create function manager_ops.generate_bills(p_org uuid, p_property uuid, p_until date) returns integer
language plpgsql set search_path = '' as $$
declare
  billing record;
  next_date date;
  created integer := 0;
begin
  if p_until is null or p_until > manager_ops.today() + 62 then raise exception 'Choose a billing horizon within the next 62 days'; end if;
  for billing in
    select b.*, o.monthly_rent
    from public.manager_billing b join public.occupancies o on o.id = b.occupancy_id
    where b.organization_id = p_org and (p_property is null or b.property_id = p_property)
      and o.status = 'active' and b.next_start <= p_until
    order by b.occupancy_id for update of b
  loop
    while billing.next_start <= p_until loop
      next_date := manager_ops.anchor((billing.next_start + interval '1 month')::date, billing.anchor_day);
      perform manager_ops.add_bill(p_org, billing.property_id, billing.occupancy_id, 'regular',
        billing.next_start, next_date, billing.next_start, round(billing.monthly_rent * 100)::bigint);
      billing.next_start := next_date;
      created := created + 1;
    end loop;
    update public.manager_billing set next_start = billing.next_start where occupancy_id = billing.occupancy_id;
  end loop;
  return created;
end;
$$;

-- The managed roster and report never infer cash or an opening liability from
-- legacy status flags. Those balances enter via reviewed opening records.
create function public.manager_snapshot(p_org uuid, p_property uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform manager_ops.require_role(p_org);
  perform manager_ops.require_property(p_org, p_property);
  return jsonb_build_object(
    'today', manager_ops.today(),
    'stays', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'tenant_id', t.id, 'name', t.name, 'phone', t.phone, 'employer', t.employer,
        'emergency_contact', t.emergency_contact, 'property_id', o.property_id, 'room_id', o.room_id,
        'photo_path', case when split_part(t.id_photo_url,'/',1) = p_org::text then t.id_photo_url end,
        'room_number', r.room_number, 'bed_id', o.bed_id, 'bed_number', bd.bed_number, 'joined_on', t.join_date,
        'rent_paise', round(o.monthly_rent * 100), 'status', o.status, 'left_on', o.end_date,
        'notice_given_on', o.notice_given_on, 'planned_departure', o.notice_end_date, 'notice_channel', o.notice_channel,
        'billing', (select to_jsonb(b) from public.manager_billing b where b.occupancy_id = o.id),
        'bed_moves', coalesce((select jsonb_agg(jsonb_build_object('id',m.request_id,'date',m.moved_on,
          'from_room',fr.room_number,'from_bed',fb.bed_number,'to_room',tr.room_number,'to_bed',tb.bed_number)
          order by m.moved_on desc,m.recorded_at desc) from manager_ops.bed_moves m
          join public.beds fb on fb.id = m.from_bed join public.rooms fr on fr.id = fb.room_id
          join public.beds tb on tb.id = m.to_bed join public.rooms tr on tr.id = tb.room_id
          where m.occupancy_id = o.id),'[]'::jsonb),
        'deposit_paise', coalesce((select sum(p.deposit_paise) from public.manager_postings p where p.occupancy_id = o.id), 0)
      ) order by t.name, o.start_date desc)
      from public.occupancies o join public.tenants t on t.id = o.tenant_id and t.organization_id = p_org
      join public.rooms r on r.id = o.room_id and r.property_id = p_property
      join public.beds bd on bd.id = o.bed_id and bd.room_id = r.id
      where o.property_id = p_property and t.status <> 'deleted'
    ), '[]'::jsonb),
    'rooms', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'room_number', r.room_number, 'beds', coalesce((
          select jsonb_agg(jsonb_build_object('id', bd.id, 'bed_number', bd.bed_number, 'status', bd.status) order by bd.bed_number)
          from public.beds bd where bd.room_id = r.id and bd.status not in ('archived', 'maintenance')
        ), '[]'::jsonb)
      ) order by r.room_number) from public.rooms r where r.property_id = p_property and r.status = 'active'
    ), '[]'::jsonb),
    'bookings', coalesce((
      select jsonb_agg(to_jsonb(b) || jsonb_build_object(
        'held_paise', coalesce((select sum(p.advance_paise) from public.manager_postings p where p.booking_id = b.id), 0)
      ) order by b.expected_join_date, b.created_at)
      from public.bookings b where b.organization_id = p_org and b.property_id = p_property and (b.status = 'pending' or (b.status = 'cancelled' and coalesce(
        (select sum(p.advance_paise) from public.manager_postings p where p.booking_id = b.id),0
      ) > 0))
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.manager_snapshot(uuid,uuid) from public, anon;
grant execute on function public.manager_snapshot(uuid,uuid) to authenticated;

commit;
