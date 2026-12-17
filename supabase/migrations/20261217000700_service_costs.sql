alter table public.upcoming_bills add column lag_months int not null default 0 check(lag_months between 0 and 36),
 add column coverage int not null default 1 check(coverage=1 or (coverage=2 and not monthly and category='electricity'));
alter table public.upcoming_bill_payments drop constraint upcoming_bill_payments_pkey,
 add primary key(bill_id,due_on,expense_id);

create table nivaops_review.opening_costs(
 id uuid primary key references public.expenses(id), organization_id uuid not null,
 service_period text not null, amount numeric not null, classified_at timestamptz default now());
alter table nivaops_review.opening_costs enable row level security;
revoke all on nivaops_review.opening_costs from public,anon,authenticated,service_role;
create trigger audit_opening after insert on nivaops_review.opening_costs for each row execute function public.log_bill_event();

create function nivaops_review.check_service_month() returns trigger language plpgsql security definer set search_path='' as $$
declare start_month date; stop_month date;
begin
 perform pg_advisory_xact_lock(hashtextextended(new.organization_id::text,512));
 start_month:=date_trunc('month',coalesce(new.end_before,new.first_due))::date - make_interval(months=>new.lag_months);
 stop_month:=start_month+make_interval(months=>new.coverage);
 if exists(select from (select distinct on (ym) closed from nivaops_review.period_events
 where org=new.organization_id and ym>=to_char(start_month,'YYYY-MM')
 and (new.monthly or ym<to_char(stop_month,'YYYY-MM')) order by ym,seq desc) x where closed)
 then raise exception 'Reopen the affected service month first'; end if;
 return new;
end $$;
create trigger check_service before insert or update on public.upcoming_bills for each row execute function nivaops_review.check_service_month();

CREATE OR REPLACE FUNCTION public.schedule_cost(p_id uuid, p_org uuid, p_property uuid, p_shared boolean, p_label text, p_category text, p_amount numeric, p_first_due date, p_monthly boolean, p_lag int, p_coverage int)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  anchor uuid;
  saved uuid;
begin
  if not exists (select 1 from public.memberships where organization_id = p_org
    and user_id = auth.uid() and public.finance_allowed(p_org,'bills')) then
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
  insert into public.upcoming_bills (id, organization_id, property_id, is_shared, label, category, amount, first_due, monthly,lag_months,coverage)
    values (p_id,p_org,anchor,p_shared,btrim(p_label),p_category,p_amount,p_first_due,p_monthly,p_lag,p_coverage)
    on conflict (id) do nothing returning id into saved;
  if saved is null then
    select id into saved from public.upcoming_bills where id=p_id and organization_id=p_org
      and property_id=anchor and is_shared=p_shared and label=btrim(p_label) and category=p_category
      and amount=p_amount and first_due=p_first_due and monthly=p_monthly and lag_months=p_lag and coverage=p_coverage;
  end if;
  if saved is null then raise exception 'This bill request has already been used'; end if;
  return saved;
end;
$function$
;
revoke all on function public.schedule_cost from public,anon;
grant execute on function public.schedule_cost to authenticated;

CREATE OR REPLACE FUNCTION public.pay_cost(p_bill uuid, p_due date, p_paid date, p_amount numeric,p_remaining numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bill public.upcoming_bills%rowtype;
  balance numeric;
  occurrence date;
  exp uuid;
begin
  select b.* into bill from public.upcoming_bills b where b.id = p_bill and exists (
    select 1 from public.memberships m where m.organization_id = b.organization_id
    and m.user_id = auth.uid() and public.finance_allowed(b.organization_id,'bills')) for update;
  if not found then raise exception 'Bill unavailable' using errcode = '42501'; end if;
  select bill.amount-coalesce(sum(amount),0) into balance from public.upcoming_bill_payments where bill_id=p_bill and due_on=p_due;
  if balance is distinct from p_remaining or p_amount>balance then raise exception 'Balance changed or payment exceeds balance. Refresh the bill.'; end if;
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
$function$
;
revoke all on function public.pay_cost from public,anon;
grant execute on function public.pay_cost to authenticated;
create or replace function public.record_upcoming_bill_payment(p_bill uuid,p_due date,p_paid date,p_amount numeric) returns uuid language sql security invoker set search_path='' as $$
 select public.pay_cost(p_bill,p_due,p_paid,p_amount,p_amount)
$$;

create function nivaops_review.service_costs(company uuid, first_day date) returns jsonb language sql stable set search_path='' as $$
 with occurrences as (
 select b.*,i, (m + least(extract(day from first_due)::int,extract(day from m+interval '1 month - 1 day')::int)-1) due
 from public.upcoming_bills b cross join lateral generate_series(0,b.coverage-1) i
 cross join lateral (select (first_day+make_interval(months=>b.lag_months+i))::date m) dt
 where organization_id=company)
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'propertyId',property_id,'shared',is_shared,'category',category,
 'description',label||' · due '||due,'expenseDate',first_day,'amount',case when coverage=1 then amount
 when i=1 then round(amount/2,2) else amount-round(amount/2,2) end) order by id),'[]')
 from occurrences where due>=first_due and (monthly or due=first_due) and (end_before is null or due<end_before)
$$;
CREATE OR REPLACE FUNCTION public.finance_period(company uuid, period text, operation text DEFAULT 'view'::text, note text DEFAULT NULL::text, expected text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 today date:=(now() at time zone 'Asia/Kolkata')::date;
 first_day date; last_day date; result jsonb; latest nivaops_review.period_events%rowtype;
 manager boolean; locked boolean; fingerprint text;
begin
 if auth.uid() is null or not public.finance_allowed(company,'reports') then raise exception 'Owner or manager access required'; end if;
 manager:=coalesce(public.is_org_owner_or_manager(company),false);
 if period is null or period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or period<'2026-12' or period>to_char(today,'YYYY-MM') then raise exception 'Invalid reporting month'; end if;
 first_day:=(period||'-01')::date;
 last_day:=least(today,(first_day+interval '1 month - 1 day')::date);
 if operation<>'view' then
   if not manager or operation not in ('close','reopen') or period>=to_char(today,'YYYY-MM') then raise exception 'Only managers can change completed months'; end if;
   perform pg_advisory_xact_lock(hashtextextended(company::text, 512));
 end if;
 select * into latest from nivaops_review.period_events where org=company and ym=period order by seq desc limit 1;
 locked:=coalesce(latest.closed,false);
 if locked then result:=latest.snapshot;
 else
 with props as (select id,name from public.properties where organization_id=company and not coalesce(is_demo,false)),
 stays as (select o.*,f.included,exists(select from nivaops_review.reconciliation a where a.action='admission' and a.source_id=o.id) verified
   from public.occupancies o join props p on p.id=o.property_id left join public.stayb_food f on f.stay=o.id),
 weights as (
   select s.property_id,count(*) beds,count(*) filter(where included is null) unknown,
     count(*) filter(where included is not false and not (extension_no_food and d>=extension_from and d<coalesce(end_date,notice_end_date,last_day+1))) meals
   from stays s cross join lateral generate_series(greatest(s.start_date,first_day)::timestamp,least(last_day,coalesce(s.end_date-1,last_day))::timestamp,interval '1 day') d
   where s.status in ('active','ended') group by 1),
 bills as (
   select m.* from public.payment_records m join props p on m.property_id=p.id),
 cash as (
   select property_id,(paid_at at time zone 'Asia/Kolkata')::date as day,coalesce(amount_collected,amount) value,'receipts' kind
     from bills where status='paid'
   union all select coalesce((x->>'property')::uuid,property_id),((x->>'at')::timestamptz at time zone 'Asia/Kolkata')::date,(x->>'amount')::numeric,'receipts'
     from bills cross join lateral jsonb_array_elements(installments) x
   union all select b.property_id,((x->>'recorded_at')::timestamptz at time zone 'Asia/Kolkata')::date,(x->>'amount')::numeric,'advances'
     from public.bookings b join props p on p.id=b.property_id cross join lateral jsonb_array_elements(b.advance_history) x
     where not exists(select from nivaops_review.reconciliation a where a.source_id=b.id and a.action='test_booking')
   union all select property_id,date,amount,'other' from public.income_records where reversed_at is null and organization_id=company and property_id in (select id from props)
   union all select property_id,start_date,admission_fee,'fees' from stays where verified
   union all select property_id,start_date,deposit_amount,'deposits' from stays where verified),
 ledger as (
   select property_id,day,value,kind from cash where day between first_day and last_day and value>0),
 accrual as (
   select b.property_id,
     sum(b.amount+b.partial_total) gross,
     sum(case when b.status='paid' then b.amount-coalesce(b.amount_collected,b.amount) else 0 end) deductions,
     sum(case when b.status='unpaid' then b.amount else 0 end) outstanding,
     sum(case when s.start_date between first_day and last_day then
       case when s.verified then coalesce(s.admission_fee,0) else coalesce(s.booking_advance,0)-case when s.deposit_pre_accounted then 0 else coalesce(s.deposit_amount,0) end end
       else 0 end + case when to_char(s.extension_from,'YYYY-MM')=period then coalesce((s.checkout_summary->>'credit')::numeric,0) else 0 end) adjustments
   from bills b join stays s on s.id=b.occupancy_id where b.month=period group by 1)
 select jsonb_build_object(
   'properties',(select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'beds',coalesce(w.beds,0),'meals',coalesce(w.meals,0),'unknown',coalesce(w.unknown,0),
     'gross',a.gross,'deductions',a.deductions,'outstanding',a.outstanding,'adjustments',a.adjustments,
     'forfeited',(select coalesce(sum(deposit_amount),0) from stays where property_id=p.id and deposit_status='forfeited' and (deposit_settled_at at time zone 'Asia/Kolkata')::date between first_day and last_day),
     'pending',(select count(*) from stays where property_id=p.id and status='ended' and deposit_status='held' and deposit_amount>0 and end_date<=last_day),
     'missing',(select count(*) from stays s where s.property_id=p.id and s.start_date<=last_day and coalesce(s.end_date,last_day+1)>first_day and s.status='active' and not exists(select from bills b where b.occupancy_id=s.id and b.month=period))
     ) order by p.id) from props p left join weights w on w.property_id=p.id left join accrual a on a.property_id=p.id),
   'cash',coalesce((select jsonb_agg(to_jsonb(l) order by l.day,l.property_id,l.kind,l.value) from ledger l),'[]'),
   'accruals',nivaops_review.service_costs(company,first_day),
   'expenses',coalesce((select jsonb_agg(jsonb_build_object('id',id,'propertyId',property_id,'shared',is_shared,'category',category,'description',description,'amount',amount,'expenseDate',expense_date,'scheduled',is_scheduled_payment,
       'opening',(select o.service_period from nivaops_review.opening_costs o where o.id=expenses.id and o.organization_id=company)) order by id)
     from public.expenses where organization_id=company and (property_id in (select id from props) or (property_id is null and is_shared)) and reversed_at is null and expense_date between first_day and last_day),'[]')
 ) into result;
 end if;
 fingerprint:=md5(result::text||coalesce(latest.seq,0)::text);
 if operation<>'view' then
   if expected is distinct from fingerprint or locked=(operation='close') then raise exception 'Report changed. Refresh and review again.'; end if;
   if nullif(trim(note),'') is null then raise exception 'Enter a reason.'; end if;
   locked:=not locked;
   insert into nivaops_review.period_events(org,ym,closed,actor,reason,snapshot)
     values(company,period,locked,auth.uid(),trim(note),result);
   return jsonb_build_object('closed',locked);
 end if;
 return result || jsonb_build_object('closed',locked,'manager',manager,'version',fingerprint,
 'history',(select jsonb_agg(jsonb_build_object('closed',closed,'date',event_at,'note',reason,'changes',(select count(*) from nivaops_review.reopened_changes where event_seq=seq)) order by seq desc) from nivaops_review.period_events where org=company and ym=period));
end $function$
;
notify pgrst,'reload schema';
