-- Only management sees personal details. Public links return payment instructions only.
create table public.stayb_payment_passes(
 digest bytea primary key, source_id uuid not null, admission boolean not null,
 snapshot bytea not null, expires timestamptz not null
);
alter table public.stayb_payment_passes enable row level security;
revoke all on public.stayb_payment_passes from public,anon,authenticated;

create function public.stayb_payment_message(source_id uuid, admission boolean, pass text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  ref uuid:=source_id; direct boolean:=admission;
  ticket public.stayb_payment_passes%rowtype;
  today date:=(now() at time zone 'Asia/Kolkata')::date;
  org uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
  guest text; mobile text; building text; vpa text; arrival date;
  rent numeric; fee numeric; deposit numeric; paid numeric; due numeric; total numeric;
  result jsonb; fingerprint bytea; secret text;
begin
  if pass is not null then
    select * into ticket from public.stayb_payment_passes
      where digest=sha256(convert_to(pass,'UTF8')) and expires>now();
    if not found then return null; end if;
    ref:=ticket.source_id; direct:=ticket.admission;
  elsif not exists(select from public.memberships where user_id=auth.uid() and organization_id=org) then
    raise exception 'Staff access required';
  end if;

  if direct then
    select t.name,t.phone,p.name,trim(p.upi_id),o.start_date,o.monthly_rent,
      coalesce(o.admission_fee,0),coalesce(o.deposit_amount,0),coalesce(o.booking_advance,0)
    into guest,mobile,building,vpa,arrival,rent,fee,deposit,paid
    from public.occupancies o join public.properties p on p.id=o.property_id
      join public.tenants t on t.id=o.tenant_id
    where o.id=ref and o.status='active' and p.organization_id=org and t.organization_id=org
      and o.start_date=today and lower(o.payment_status::text)='unpaid'
      and not exists(select from public.payment_records m where m.occupancy_id=o.id
        and m.month=to_char(o.start_date,'YYYY-MM') and (m.status<>'unpaid' or coalesce(m.amount_collected,0)>0 or m.deduction_reason is not null));
  else
    select b.name,b.phone,p.name,trim(p.upi_id),b.expected_join_date,
      (b.move_in_terms->>'monthlyRent')::numeric,(b.move_in_terms->>'admissionFee')::numeric,
      (b.move_in_terms->>'depositAmount')::numeric,coalesce(b.advance_amount,0)
    into guest,mobile,building,vpa,arrival,rent,fee,deposit,paid
    from public.bookings b join public.properties p on p.id=b.property_id
    where b.id=ref and b.status='pending' and b.organization_id=org and p.organization_id=org;
  end if;
  if arrival is null or arrival<today or rent is null or rent<=0 or fee is null or deposit is null or paid<0 then return null; end if;
  total:=rent+fee+deposit;
  if paid>total then return null; end if;
  due:=greatest(0,(case when arrival=today then rent else ceil(rent/2) end)+fee+deposit-paid);
  if vpa !~ '^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$' then vpa:=null; end if;
  result:=jsonb_build_object('name',guest,'phone',mobile,'building',building,'arrival',arrival,
    'paid',paid,'due',due,'remaining',total-paid-due,'admission',direct,'sameDay',arrival=today,'upi',vpa);
  fingerprint:=sha256(convert_to(result::text,'UTF8'));
  if pass is not null then
    if ticket.snapshot<>fingerprint or due<=0 or vpa is null then return null; end if;
    return jsonb_build_object('due',due,'upi',vpa,'building',building);
  end if;
  if due>0 and vpa is not null then
    secret:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    delete from public.stayb_payment_passes where expires<=now();
    insert into public.stayb_payment_passes values(sha256(convert_to(secret,'UTF8')),ref,direct,fingerprint,now()+interval '24 hours');
  end if;
  return result||jsonb_build_object('pass',secret);
end $$;
revoke all on function public.stayb_payment_message(uuid,boolean,text) from public;
grant execute on function public.stayb_payment_message(uuid,boolean,text) to anon,authenticated;
