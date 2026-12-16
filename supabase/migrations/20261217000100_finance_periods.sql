-- One consolidated close per organization. No public table access.
create schema if not exists nivaops_review;
revoke all on schema nivaops_review from public,anon,authenticated;
create table nivaops_review.period_events(
 seq bigint generated always as identity primary key, org uuid not null, ym text not null,
 closed boolean not null, reason text not null, actor uuid not null, event_at timestamptz default now(),
 snapshot jsonb
);
create index period_lookup on nivaops_review.period_events(org,ym,seq desc);
alter table nivaops_review.period_events enable row level security;

create table nivaops_review.reopened_changes(
  event_seq bigint not null references nivaops_review.period_events(seq),
  changed_at timestamptz default clock_timestamp(), actor uuid,
  source_table text not null, action text not null, before_values jsonb, after_values jsonb
);
alter table nivaops_review.reopened_changes enable row level security;
revoke all on nivaops_review.period_events,nivaops_review.reopened_changes from public,anon,authenticated,service_role;

create function public.finance_period(company uuid, period text, operation text default 'view',
 note text default null, expected text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 today date:=(now() at time zone 'Asia/Kolkata')::date;
 first_day date; last_day date; result jsonb; latest nivaops_review.period_events%rowtype;
 manager boolean; locked boolean; fingerprint text;
begin
 if auth.uid() is null or not coalesce(public.is_org_owner_or_manager(company),false) then raise exception 'Owner or manager access required'; end if;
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
   union all select property_id,date,amount,'other' from public.income_records where organization_id=company and property_id in (select id from props)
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
   'expenses',coalesce((select jsonb_agg(jsonb_build_object('id',id,'propertyId',property_id,'shared',is_shared,'category',category,'description',description,'amount',amount,'expenseDate',expense_date) order by id)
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
end $$;
revoke all on function public.finance_period from public,anon;
grant execute on function public.finance_period to authenticated;

-- Serialize changes with close. Later receipts on outstanding bills are allowed
-- only when dated in an open month and the original charge is preserved.
create function public.guard_finance_period() returns trigger language plpgsql security definer set search_path='' as $$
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
end $$;
create trigger period_lock after insert or update or delete on public.expenses for each row execute function public.guard_finance_period();
create trigger period_lock after insert or update or delete on public.income_records for each row execute function public.guard_finance_period();
create trigger period_lock after insert or update or delete on public.payment_records for each row execute function public.guard_finance_period();
create trigger period_lock after insert or update or delete on public.bookings for each row execute function public.guard_finance_period();
