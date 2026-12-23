-- STAGING FIXTURE ONLY; never run on production. Uses temporary schema additions and rolls everything back.
begin;
do $begin if exists(select from public.organizations where id='d58a3cb8-9b68-4947-b743-0da9f0e27a41') then raise exception 'Fixture requires isolated empty staging; do not run on production';end if;end$;
create schema nivaops_review;
alter table public.occupancies add column paid_bill_month text, add column booking_advance numeric default 0;
alter table public.payment_records add column partial_total numeric not null default 0,add column installments jsonb not null default '[]'::jsonb;
create table nivaops_review.period_events(seq bigint generated always as identity,org uuid,ym text,closed boolean);
create table nivaops_review.reopened_changes(event_seq bigint,actor uuid,source_table text,action text,before_values jsonb,after_values jsonb);
-- Generate current-cycle StayB bills on IST calendar, without requiring app activity.
-- The dated worker is private and is called only by trusted wrappers using the server clock.
create or replace function nivaops_review.generate_stayb_rent_for_day(p_property uuid, p_today date)
returns jsonb language plpgsql security invoker set search_path to '' as $fn$
declare
  ym text := to_char(p_today,'YYYY-MM');
  stay record;
  charge numeric;
  inserted_id uuid;
  created integer := 0;
  needs_review integer := 0;
begin
  if p_today is null or p_today < date '2027-01-01' then
    return jsonb_build_object('month',ym,'created',0,'needs_review',0);
  end if;
  for stay in
    select o.* from public.occupancies o
    join public.properties p on p.id=o.property_id
    where p.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid
      and p.status='active' and not coalesce(p.is_demo,false)
      and (p_property is null or o.property_id=p_property)
      and o.status='active' and o.start_date<=p_today
      and not exists(select 1 from public.payment_records b where b.occupancy_id=o.id and b.month=ym)
    order by o.id for no key update of o
  loop
    -- A previously stamped paid stay is not evidence of how much cash was collected.
    -- If its bill is missing, surface it for owner review instead of inventing a receipt.
    if stay.payment_status='Paid' and
      (stay.paid_bill_month=ym or (stay.paid_bill_month is null and
       (stay.payment_date is null or to_char(stay.payment_date,'YYYY-MM')=ym))) then
      needs_review:=needs_review+1; continue;
    end if;
    charge:=stay.monthly_rent+case when to_char(stay.start_date,'YYYY-MM')=ym then
      coalesce(stay.admission_fee,0)+case when stay.deposit_pre_accounted then 0
       else coalesce(stay.deposit_amount,0) end-coalesce(stay.booking_advance,0)
      else 0 end;
    if charge is null or charge<0 or not (charge<'Infinity'::numeric)
      or coalesce(stay.rent_due_day,1) not between 1 and 31 then
      needs_review:=needs_review+1; continue;
    end if;
    inserted_id:=null;
    insert into public.payment_records
      (property_id,tenant_id,occupancy_id,month,amount,due_day,status,paid_at,amount_collected)
      values(stay.property_id,stay.tenant_id,stay.id,ym,charge,coalesce(stay.rent_due_day,1),
        case when charge=0 then 'paid' else 'unpaid' end,
        case when charge=0 then now() end,case when charge=0 then 0 end)
      on conflict(occupancy_id,month) do nothing returning id into inserted_id;
    if inserted_id is not null then
      created:=created+1;
      if charge=0 then
        -- Advance covered all charges: this is a zero-value settlement, not a new receipt.
        update public.occupancies set payment_status='Paid',payment_date=p_today,paid_bill_month=ym
          where id=stay.id and status='active';
      end if;
    end if;
  end loop;
  if needs_review>0 then
    raise warning 'StayB monthly rent generation: % stays require owner review for %',needs_review,ym;
  end if;
  return jsonb_build_object('month',ym,'created',created,'needs_review',needs_review);
end $fn$;
revoke all on function nivaops_review.generate_stayb_rent_for_day(uuid,date) from public,anon,authenticated,service_role;

create or replace function nivaops_review.generate_stayb_monthly_bills()
returns jsonb language sql security invoker set search_path to '' as $fn$
  select nivaops_review.generate_stayb_rent_for_day(null,(now() at time zone 'Asia/Kolkata')::date)
$fn$;
revoke all on function nivaops_review.generate_stayb_monthly_bills() from public,anon,authenticated,service_role;

-- The app uses exactly the same generator for StayB; other properties retain their existing path.
create or replace function public.ensure_stayb_monthly_rent(p_property uuid)
returns jsonb language plpgsql security definer set search_path to '' as $fn$
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if not exists(select 1 from public.properties p where p.id=p_property
    and p.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid
    and p.status='active' and not coalesce(p.is_demo,false)) then
    return jsonb_build_object('handled',false);
  end if;
  if not public.is_property_member(p_property) then raise exception 'Property access required'; end if;
  return nivaops_review.generate_stayb_rent_for_day(p_property,(now() at time zone 'Asia/Kolkata')::date)
    ||jsonb_build_object('handled',true);
end $fn$;
revoke all on function public.ensure_stayb_monthly_rent(uuid) from public,anon,service_role;
grant execute on function public.ensure_stayb_monthly_rent(uuid) to authenticated;


CREATE OR REPLACE FUNCTION public.guard_finance_period()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 row_data jsonb; company uuid; bill_month text; event_month text; is_late boolean:=false; x jsonb; logged bigint[]:='{}'; ev bigint;
begin
 if tg_table_name='payment_records' then if tg_op='UPDATE' then
   is_late:=old.status='unpaid' and new.month=old.month and new.property_id=old.property_id
     and new.occupancy_id=old.occupancy_id and new.tenant_id=old.tenant_id and new.due_day=old.due_day
     and new.amount+new.partial_total=old.amount+old.partial_total
     and ((new.status='paid' and new.paid_at is not null and new.amount_collected=new.amount
        and new.installments=old.installments and new.amount=old.amount)
       or (new.status='unpaid' and new.partial_total>old.partial_total
        and new.installments=old.installments||jsonb_build_array(new.installments->-1)
        and (new.installments->-1->>'amount')::numeric=new.partial_total-old.partial_total));
   is_late:=coalesce(is_late,false); end if;
 end if;
 for row_data in select r from unnest(array[case when tg_op<>'INSERT' then to_jsonb(old) end,
       case when tg_op<>'DELETE' then to_jsonb(new) end]) r where r is not null loop
   company:=(row_data->>'organization_id')::uuid;
   if company is null then select organization_id into company from public.properties where id=(row_data->>'property_id')::uuid; end if;
   perform pg_advisory_xact_lock(hashtextextended(company::text,512));
   bill_month:=left(coalesce(row_data->>'month',row_data->>'expense_date',row_data->>'date'),7);
   event_month:=to_char((row_data->>'paid_at')::timestamptz at time zone 'Asia/Kolkata','YYYY-MM');
   if tg_table_name='bookings' then
     if tg_op='UPDATE' and old.advance_history is not distinct from new.advance_history then continue; end if;
     for x in select value from jsonb_array_elements(row_data->'advance_history') loop
       if tg_op='UPDATE' and old.advance_history @> jsonb_build_array(x) and new.advance_history @> jsonb_build_array(x) then continue; end if;
       if coalesce((select closed from nivaops_review.period_events where org=company and period_events.ym=to_char((x->>'recorded_at')::timestamptz at time zone 'Asia/Kolkata','YYYY-MM') order by seq desc limit 1),false) then raise exception 'Booking receipt month is closed.';end if;
     end loop;
   elsif tg_table_name='payment_records' then
     -- Protect installments recorded in a closed cash period, even for earlier bills.
     for x in select value from jsonb_array_elements(row_data->'installments') loop
       if tg_op='UPDATE' and old.installments @> jsonb_build_array(x) and new.installments @> jsonb_build_array(x) then continue; end if;
       if coalesce((select closed from nivaops_review.period_events where org=company and period_events.ym=to_char((x->>'at')::timestamptz at time zone 'Asia/Kolkata','YYYY-MM') order by seq desc limit 1),false) then raise exception 'Installment month is closed.';end if;
     end loop;
     if is_late and new.status='paid' then event_month:=to_char(new.paid_at at time zone 'Asia/Kolkata','YYYY-MM');
     elsif is_late and new.status='unpaid' then
       event_month:=to_char((new.installments->-1->>'at')::timestamptz at time zone 'Asia/Kolkata','YYYY-MM');
     end if;
     if is_late and event_month is not null and event_month>bill_month then bill_month:=null; end if;
   end if;
   if exists(select from (select distinct on (e.ym) e.closed from nivaops_review.period_events e
     where e.org=company and e.ym in (bill_month,event_month) order by e.ym,e.seq desc) a where a.closed) then
     raise exception 'This finance month is closed. A manager must reopen it first.';
   end if;
   for ev in select distinct on (e.ym) e.seq from nivaops_review.period_events e
      where e.org=company and e.ym in (bill_month,event_month) order by e.ym,e.seq desc loop
     if not (ev=any(logged)) then
       insert into nivaops_review.reopened_changes(event_seq,actor,source_table,action,before_values,after_values)
       values(ev,auth.uid(),tg_table_name,tg_op,
        case when tg_op<>'INSERT' then to_jsonb(old)-'payment_link'-'phone'-'id_photo_url' end,
        case when tg_op<>'DELETE' then to_jsonb(new)-'payment_link'-'phone'-'id_photo_url' end);
       logged:=array_append(logged,ev);
     end if;
   end loop;
 end loop;
 if tg_op='DELETE' then return old; end if;
 return new;
end $function$;

create trigger period_lock after insert or update or delete on public.payment_records for each row execute function public.guard_finance_period();

insert into public.organizations(id,name,approved) values ('d58a3cb8-9b68-4947-b743-0da9f0e27a41','Synthetic rollover owner',true),('00000000-0000-4000-8000-000000009000','Synthetic outsider',true);
insert into auth.users(id,email) values ('00000000-0000-4000-8000-000000009001','rollover-owner@example.invalid'),('00000000-0000-4000-8000-000000009002','rollover-other@example.invalid');
insert into public.memberships(organization_id,user_id,role,email) values
 ('d58a3cb8-9b68-4947-b743-0da9f0e27a41','00000000-0000-4000-8000-000000009001','owner','rollover-owner@example.invalid'),
 ('00000000-0000-4000-8000-000000009000','00000000-0000-4000-8000-000000009002','owner','rollover-other@example.invalid');
insert into public.properties(id,organization_id,name,status,is_demo) values
 ('00000000-0000-4000-8000-000000009010','d58a3cb8-9b68-4947-b743-0da9f0e27a41','Fixture A','active',false),
 ('00000000-0000-4000-8000-000000009011','d58a3cb8-9b68-4947-b743-0da9f0e27a41','Fixture B','active',false),
 ('00000000-0000-4000-8000-000000009012','d58a3cb8-9b68-4947-b743-0da9f0e27a41','Fixture Demo','active',true),
 ('00000000-0000-4000-8000-000000009013','d58a3cb8-9b68-4947-b743-0da9f0e27a41','Fixture Archived','archived',false),
 ('00000000-0000-4000-8000-000000009014','00000000-0000-4000-8000-000000009000','Fixture Other Org','active',false);

create temporary table scenarios as
select label,prop::uuid,gen_random_uuid() as room_id,gen_random_uuid() as bed_id,gen_random_uuid() as tenant_id,gen_random_uuid() as stay_id,
 start_on::date,monthly_rent,fee,deposit,prepaid,advance,due_day,pay_status,pay_date::date,stamp,stay_status,notice_date::date
from (values
 ('old paid','00000000-0000-4000-8000-000000009010','2026-11-01',7500,500,500,false,4000,1,'Paid','2026-12-01','2026-12','active',null),
 ('active notice','00000000-0000-4000-8000-000000009010','2026-11-01',9000,500,500,false,0,8,'Unpaid',null,null,'active','2026-12-31'),
 ('paid stamp anomaly','00000000-0000-4000-8000-000000009010','2026-11-01',7500,500,500,false,0,2,'Paid','2027-01-01','2027-01','active',null),
 ('ended','00000000-0000-4000-8000-000000009010','2026-11-01',7500,500,500,false,0,1,'Unpaid',null,null,'ended',null),
 ('new advance','00000000-0000-4000-8000-000000009011','2027-01-02',7500,500,500,false,4000,2,'Unpaid',null,null,'active',null),
 ('zero due','00000000-0000-4000-8000-000000009011','2027-01-02',7500,500,500,false,8500,2,'Unpaid',null,null,'active',null),
 ('prepaid deposit','00000000-0000-4000-8000-000000009011','2027-01-02',7500,500,500,true,4000,2,'Unpaid',null,null,'active',null),
 ('overadvance anomaly','00000000-0000-4000-8000-000000009011','2027-01-02',7500,500,500,false,8600,2,'Unpaid',null,null,'active',null),
 ('demo','00000000-0000-4000-8000-000000009012','2026-11-01',7500,500,500,false,0,1,'Unpaid',null,null,'active',null),
 ('archived','00000000-0000-4000-8000-000000009013','2026-11-01',7500,500,500,false,0,1,'Unpaid',null,null,'active',null),
 ('other org','00000000-0000-4000-8000-000000009014','2026-11-01',7500,500,500,false,0,1,'Unpaid',null,null,'active',null)
 ) x(label,prop,start_on,monthly_rent,fee,deposit,prepaid,advance,due_day,pay_status,pay_date,stamp,stay_status,notice_date);
insert into public.rooms(id,property_id,room_number,capacity) select room_id,prop,label,1 from scenarios;
insert into public.beds(id,room_id,bed_number) select bed_id,room_id,'1' from scenarios;
insert into public.tenants(id,organization_id,property_id,name,phone,join_date)
 select s.tenant_id,p.organization_id,s.prop,'Synthetic '||label,'+910000000000',start_on from scenarios s join public.properties p on p.id=s.prop;
insert into public.occupancies(id,tenant_id,property_id,room_id,bed_id,start_date,monthly_rent,admission_fee,deposit_amount,deposit_pre_accounted,booking_advance,rent_due_day,payment_status,payment_date,paid_bill_month,status,notice_end_date)
 select stay_id,tenant_id,prop,room_id,bed_id,start_on,monthly_rent,fee,deposit,prepaid,advance,due_day,pay_status,pay_date,stamp,stay_status,notice_date from scenarios;
-- Current staging occupancy trigger predates month scope; exclude its generated Dec rows for future synthetic stays only.

do $check$
declare r jsonb;
begin
 r:=nivaops_review.generate_stayb_rent_for_day(null,date '2026-12-31');
 if (r->>'created')::int<>0 then raise exception 'activation cutoff failed';end if;
 r:=nivaops_review.generate_stayb_rent_for_day('00000000-0000-4000-8000-000000009010',date '2027-01-01');
 if (r->>'created')::int<>2 or (r->>'needs_review')::int<>1 then raise exception 'property generation %, expected 2 and 1 review',r;end if;
 r:=nivaops_review.generate_stayb_rent_for_day(null,date '2027-01-01');
 if (r->>'created')::int<>0 or (r->>'needs_review')::int<>1 then raise exception 'same-day retry/future exclusion %',r;end if;
 r:=nivaops_review.generate_stayb_rent_for_day(null,date '2027-01-02');
 if (r->>'created')::int<>3 or (r->>'needs_review')::int<>2 then raise exception 'Jan2 check-in generation %',r;end if;
 r:=nivaops_review.generate_stayb_rent_for_day('00000000-0000-4000-8000-000000009011',date '2027-01-02');
 if (r->>'created')::int<>0 or (r->>'needs_review')::int<>1 then raise exception 'app/cron replay %',r;end if;
 if exists(select 1 from scenarios s join public.payment_records b on b.occupancy_id=s.stay_id and b.month='2027-01' where (label='old paid' and (b.amount<>7500 or b.status<>'unpaid' or b.due_day<>1)) or (label='active notice' and (b.amount<>9000 or b.status<>'unpaid' or b.due_day<>8)) or (label='new advance' and b.amount<>4500) or (label='prepaid deposit' and b.amount<>4000) or (label='zero due' and (b.amount<>0 or b.status<>'paid' or b.amount_collected is distinct from 0::numeric)) or label in('ended','demo','archived','other org','paid stamp anomaly','overadvance anomaly')) then raise exception 'charge, scope or settlement incorrect';end if;
 if (select count(*) from public.payment_records b join scenarios s on s.stay_id=b.occupancy_id where b.month='2027-01')<>5 then raise exception 'wrong Jan count';end if;
 if not exists(select 1 from public.occupancies o join scenarios s on o.id=s.stay_id where s.label='zero due' and o.payment_status='Paid' and o.paid_bill_month='2027-01') then raise exception 'zero settlement occupancy mismatch';end if;
 if has_function_privilege('authenticated','nivaops_review.generate_stayb_rent_for_day(uuid,date)','execute') or has_function_privilege('anon','public.ensure_stayb_monthly_rent(uuid)','execute') then raise exception 'private or anonymous grant leak';end if;
 r:=nivaops_review.generate_stayb_rent_for_day(null,date '2028-02-29');
 if (r->>'created')::int<>7 then raise exception 'future leap-year generation %',r;end if;
 r:=nivaops_review.generate_stayb_rent_for_day(null,date '2029-01-01');
 if (r->>'created')::int<>7 then raise exception 'future year generation %',r;end if;
end $check$;
-- Existing production period guard instantiated on stage. Close synthetic Dec, then exact later receipt succeeds.
insert into nivaops_review.period_events(org,ym,closed) values('d58a3cb8-9b68-4947-b743-0da9f0e27a41','2026-12',true);
update public.payment_records b set status='paid',paid_at='2027-01-03T06:00:00Z',amount_collected=amount
 from scenarios s where s.stay_id=b.occupancy_id and s.label='old paid' and b.month='2026-12';
do $check$ begin
 if not exists(select 1 from scenarios s join public.payment_records b on b.occupancy_id=s.stay_id where label='old paid' and b.month='2026-12' and status='paid') then raise exception 'late full receipt failed';end if;
 if not exists(select 1 from scenarios s join public.payment_records b on b.occupancy_id=s.stay_id where label='old paid' and b.month='2027-01' and status='unpaid') then raise exception 'late receipt altered Jan';end if;
 begin
 update public.payment_records b set status='paid',paid_at='2027-01-03T06:00:00Z',amount_collected=amount-100
 from scenarios s where s.stay_id=b.occupancy_id and s.label='active notice' and b.month='2026-12';
 raise exception 'closed discount unexpectedly allowed';
 exception when others then if sqlerrm not like '%month is closed%' then raise;end if;end;
end $check$;
-- Verify actual public wrapper membership / handled behavior at today's date without changing generated rows.
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000009001',true);
do $check$ declare r jsonb;begin
 r:=public.ensure_stayb_monthly_rent('00000000-0000-4000-8000-000000009010');
 if r->>'handled'<>'true' or (r->>'created')::int<>0 then raise exception 'owner wrapper/cutoff %',r; end if;
 r:=public.ensure_stayb_monthly_rent('00000000-0000-4000-8000-000000009014');
 if r->>'handled'<>'false' then raise exception 'other org fallback %',r;end if;
end $check$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000009002',true);
do $check$ begin
 begin
 perform public.ensure_stayb_monthly_rent('00000000-0000-4000-8000-000000009010');
 raise exception 'outsider unexpectedly allowed';
 exception when others then if sqlerrm<>'Property access required' then raise;end if; end;
end $check$;
reset role;
select 'PASS: generation cutoff, scope, duplicate retries, amount/advance, zero, review, 2028 leap, 2029 year, closed late receipts, wrapper membership and grants; all rolled back' as result;
rollback;