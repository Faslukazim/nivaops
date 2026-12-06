begin;

alter table public.expenses add column is_shared boolean not null default false,
  add column is_scheduled_payment boolean not null default false;

create table public.upcoming_bills (
  id uuid primary key,
  organization_id uuid not null references public.organizations on delete cascade,
  property_id uuid not null references public.properties on delete cascade,
  is_shared boolean not null,
  label text not null check (length(label) between 1 and 120),
  category text not null check (category in ('building_rent','food','salary','electricity','internet','maintenance','misc')),
  amount numeric(12,2) not null check (amount > 0 and amount <= 9999999999.99),
  first_due date not null,
  monthly boolean not null,
  end_before date
);

create table public.upcoming_bill_payments (
  bill_id uuid not null references public.upcoming_bills on delete cascade,
  due_on date not null,
  expense_id uuid not null unique references public.expenses deferrable initially deferred,
  paid_on date not null,
  amount numeric(12,2) not null,
  primary key (bill_id, due_on)
);

create index upcoming_bills_org_idx on public.upcoming_bills (organization_id);
alter table public.upcoming_bills enable row level security;
alter table public.upcoming_bill_payments enable row level security;
revoke all on public.upcoming_bills, public.upcoming_bill_payments from anon, authenticated;
grant select on public.upcoming_bills, public.upcoming_bill_payments to authenticated;
create policy upcoming_bills_read on public.upcoming_bills for select to authenticated
  using (public.is_org_member(organization_id));
create policy upcoming_bill_payments_read on public.upcoming_bill_payments for select to authenticated
  using (exists (select 1 from public.upcoming_bills where id = bill_id));

create function public.create_upcoming_bill(p_id uuid, p_org uuid, p_property uuid, p_shared boolean,
  p_label text, p_category text, p_amount numeric, p_first_due date, p_monthly boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  anchor uuid;
  saved uuid;
begin
  if not exists (select 1 from public.memberships where organization_id = p_org
    and user_id = auth.uid() and role in ('owner','manager')) then
    raise exception 'Only an owner or manager can schedule a bill' using errcode = '42501';
  end if;
  select id into anchor from public.properties where organization_id = p_org
    and (id = p_property or p_shared and p_property is null)
    order by is_demo asc nulls last, id limit 1;
  if anchor is null or p_shared is distinct from (p_property is null) then
    raise exception 'Choose a property or Shared in this workspace';
  end if;
  if p_amount is null or not (p_amount > 0 and p_amount <= 9999999999.99) or round(p_amount,2) <> p_amount then
    raise exception 'Enter a valid amount';
  end if;
  if not isfinite(p_first_due) or p_first_due < date '2000-01-01' or p_first_due > date '2100-12-31' then
    raise exception 'Invalid due date';
  end if;
  insert into public.upcoming_bills (id, organization_id, property_id, is_shared, label, category, amount, first_due, monthly)
    values (p_id,p_org,anchor,p_shared,btrim(p_label),p_category,p_amount,p_first_due,p_monthly)
    on conflict (id) do nothing returning id into saved;
  if saved is null then
    select id into saved from public.upcoming_bills where id=p_id and organization_id=p_org
      and property_id=anchor and is_shared=p_shared and label=btrim(p_label) and category=p_category
      and amount=p_amount and first_due=p_first_due and monthly=p_monthly;
  end if;
  if saved is null then raise exception 'This bill request has already been used'; end if;
  return saved;
end;
$$;

create function public.record_upcoming_bill_payment(p_bill uuid, p_due date, p_paid date, p_amount numeric)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  bill public.upcoming_bills%rowtype;
  payment public.upcoming_bill_payments%rowtype;
  occurrence date;
  exp uuid;
begin
  select b.* into bill from public.upcoming_bills b where b.id = p_bill and exists (
    select 1 from public.memberships m where m.organization_id = b.organization_id
    and m.user_id = auth.uid() and m.role in ('owner','manager')) for update;
  if not found then raise exception 'Bill unavailable' using errcode = '42501'; end if;
  select * into payment from public.upcoming_bill_payments where bill_id=p_bill and due_on=p_due;
  if found then
    if payment.amount is distinct from p_amount or payment.paid_on is distinct from p_paid then
      raise exception 'This bill is already marked paid with different details';
    end if;
    return payment.expense_id;
  end if;
  if p_due is null or not isfinite(p_due) or p_due > date '2100-12-31' or p_due < bill.first_due
    or (bill.end_before is not null and p_due >= bill.end_before) then raise exception 'Invalid bill occurrence'; end if;
  occurrence := bill.first_due;
  if bill.monthly then
    occurrence := make_date(extract(year from p_due)::int,extract(month from p_due)::int,1);
    occurrence := occurrence + least(extract(day from bill.first_due)::int,
      extract(day from occurrence + interval '1 month - 1 day')::int) - 1;
  end if;
  if p_due <> occurrence then raise exception 'Invalid bill occurrence'; end if;
  if p_paid is null or p_paid < date '2000-01-01' or p_paid > (now() at time zone 'Asia/Kolkata')::date
    or p_amount is null or not (p_amount > 0 and p_amount <= 9999999999.99) or round(p_amount,2) <> p_amount then
    raise exception 'Enter a valid amount and a payment date no later than today';
  end if;
  if not exists (select 1 from public.properties where id=bill.property_id and organization_id=bill.organization_id) then
    raise exception 'Bill property is unavailable';
  end if;
  insert into public.expenses (property_id,organization_id,is_shared,is_scheduled_payment,category,amount,description,expense_date)
    values (bill.property_id,bill.organization_id,bill.is_shared,true,bill.category,p_amount,bill.label,p_paid)
    returning id into exp;
  insert into public.upcoming_bill_payments (bill_id,due_on,expense_id,paid_on,amount)
    values (p_bill,p_due,exp,p_paid,p_amount);
  return exp;
end;
$$;

create function public.end_upcoming_bill(p_bill uuid, p_before date)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.upcoming_bills b where id=p_bill
    and exists (select 1 from public.memberships m where m.organization_id = b.organization_id
      and m.user_id=auth.uid() and m.role in ('owner','manager')) for update;
  if not found then raise exception 'Bill unavailable' using errcode = '42501'; end if;
  update public.upcoming_bills b set end_before = p_before
    where id=p_bill and p_before >= (now() at time zone 'Asia/Kolkata')::date
    and (b.end_before is null or p_before <= b.end_before)
    and not exists (select 1 from public.upcoming_bill_payments p where p.bill_id=b.id and p.due_on >= p_before)
    and exists (select 1 from public.memberships m where m.organization_id = b.organization_id
      and m.user_id=auth.uid() and m.role in ('owner','manager'));
  if not found then raise exception 'Choose a future stop date after any recorded payments'; end if;
end;
$$;

revoke execute on function public.create_upcoming_bill(uuid,uuid,uuid,boolean,text,text,numeric,date,boolean),
  public.record_upcoming_bill_payment(uuid,date,date,numeric), public.end_upcoming_bill(uuid,date) from public,anon;
grant execute on function public.create_upcoming_bill(uuid,uuid,uuid,boolean,text,text,numeric,date,boolean),
  public.record_upcoming_bill_payment(uuid,date,date,numeric), public.end_upcoming_bill(uuid,date) to authenticated;

commit;
