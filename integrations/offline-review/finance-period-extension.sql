-- StayB verified extension settlements. Controlled separately by the owner receipt gate.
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
     from bills b where status='paid' and not exists(select from nivaops_review.extension_early_agreements a where a.bill=b.id)
   union all select coalesce((x->>'property')::uuid,property_id),((x->>'at')::timestamptz at time zone 'Asia/Kolkata')::date,(x->>'amount')::numeric,'receipts'
     from bills cross join lateral jsonb_array_elements(installments) x
   union all select a.property,r.receipt_date,r.amount::numeric/100,'receipts'
     from nivaops_review.extension_effective_receipts r join nivaops_review.extension_early_agreements a on a.bill=r.bill and a.org=r.org
     join bills b on b.id=a.bill and b.property_id=a.property and b.tenant_id=a.tenant and b.occupancy_id=a.stay
     where a.org=company and r.amount>0
   union all select a.property,r.refund_date,-r.amount::numeric/100,'extension_refund'
     from nivaops_review.extension_actual_refunds r join nivaops_review.extension_early_agreements a on a.bill=r.bill and a.org=r.org
     join bills b on b.id=a.bill and b.property_id=a.property and b.tenant_id=a.tenant and b.occupancy_id=a.stay
     where a.org=company
   union all select b.property_id,((x->>'recorded_at')::timestamptz at time zone 'Asia/Kolkata')::date,(x->>'amount')::numeric,'advances'
     from public.bookings b join props p on p.id=b.property_id cross join lateral jsonb_array_elements(b.advance_history) x
     where not exists(select from nivaops_review.reconciliation a where a.source_id=b.id and a.action='test_booking')
   union all select property_id,date,amount,'other' from public.income_records where reversed_at is null and organization_id=company and property_id in (select id from props)
   union all select property_id,start_date,admission_fee,'fees' from stays where verified
   union all select property_id,start_date,deposit_amount,'deposits' from stays where verified),
 ledger as (
   select property_id,day,value,kind from cash where day between first_day and last_day and (value>0 or (kind='extension_refund' and value<0))),
 accrual_rows as (
   select b.*,a.bill linked_bill,a.ordinary_gross,a.extension_gross,d.outcome,
     case when a.bill is not null then nivaops_review.early_extension_projection(b.id) end extension_projection,
     exists(select from nivaops_review.extension_early_agreements l where l.stay=b.occupancy_id and l.bill<>b.id and b.month>=l.bill_month
       and not exists(select from nivaops_review.extension_decisions ld where ld.bill=l.bill and ld.posted_at is not null)) linked_hold
   from bills b left join nivaops_review.extension_early_agreements a on a.bill=b.id and a.org=company
   left join nivaops_review.extension_decisions d on d.bill=a.bill where b.month=period),
 accrual as (
   select b.property_id,
     sum(case when b.linked_hold then 0 when b.linked_bill is not null then
       case b.outcome when 'extension' then b.extension_gross::numeric/100 when 'renewal' then b.ordinary_gross::numeric/100 else 0 end
       else b.amount+b.partial_total end) gross,
     sum(case when b.linked_hold or b.linked_bill is not null then 0 when b.status='paid' then b.amount-coalesce(b.amount_collected,b.amount) else 0 end) deductions,
     sum(case when b.linked_hold then 0 when b.linked_bill is not null then coalesce((b.extension_projection->>'due')::numeric,0)/100 when b.status='unpaid' then b.amount else 0 end) outstanding,
     count(*) filter(where b.linked_hold or (b.linked_bill is not null and b.outcome is null)) extension_review_count,
     sum(case when b.linked_hold then 0 when b.linked_bill is not null and b.outcome is null then coalesce((b.extension_projection->>'received')::numeric,0)/100 else 0 end) extension_unallocated_receipts,
     sum(case when s.start_date between first_day and last_day then
       case when s.verified then coalesce(s.admission_fee,0) else coalesce(s.booking_advance,0)-case when s.deposit_pre_accounted then 0 else coalesce(s.deposit_amount,0) end end
       else 0 end + case when b.linked_bill is null and not b.linked_hold and to_char(s.extension_from,'YYYY-MM')=period then coalesce((s.checkout_summary->>'credit')::numeric,0) else 0 end) adjustments
   from accrual_rows b join stays s on s.id=b.occupancy_id group by 1)
 select jsonb_build_object(
   'properties',(select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'beds',coalesce(w.beds,0),'meals',coalesce(w.meals,0),'unknown',coalesce(w.unknown,0),
     'gross',a.gross,'deductions',a.deductions,'outstanding',a.outstanding,'adjustments',a.adjustments,'extensionReviewCount',coalesce(a.extension_review_count,0),'extensionUnallocatedReceipts',coalesce(a.extension_unallocated_receipts,0),
     'cancellations',(select coalesce(sum(advance_amount-refund_due),0) from public.bookings where property_id=p.id and status='cancelled' and cancelled_on between first_day and last_day),
     'forfeited',(select coalesce(sum(deposit_amount),0) from stays where property_id=p.id and deposit_status='forfeited' and (deposit_settled_at at time zone 'Asia/Kolkata')::date between first_day and last_day),
     'pending',(select count(*) from stays where property_id=p.id and status='ended' and deposit_status='held' and deposit_amount>0 and end_date<=last_day),
     'missing',(select count(*) from stays s where s.property_id=p.id and s.start_date<=last_day and coalesce(s.end_date,last_day+1)>first_day and s.status='active' and not exists(select from bills b where b.occupancy_id=s.id and b.month=period))
     ) order by p.id) from props p left join weights w on w.property_id=p.id left join accrual a on a.property_id=p.id),
   'cash',coalesce((select jsonb_agg(to_jsonb(l) order by l.day,l.property_id,l.kind,l.value) from ledger l),'[]'),
   'movements',coalesce((select jsonb_agg(to_jsonb(m) order by m.kind) from (select j.kind,sum(j.amount) amount,sum(j.principal) principal,sum(j.interest) interest from nivaops_review.money_movements j where j.company=finance_period.company and j.reversed_at is null and j.day between first_day and last_day group by j.kind) m),'[]'::jsonb),
   'accruals',nivaops_review.service_costs(company,first_day),
   'expenses',coalesce((select jsonb_agg(jsonb_build_object('id',id,'propertyId',property_id,'shared',is_shared,'category',case when exists(select from public.bookings z where z.refund_expense_id=expenses.id) then 'booking_refund' else category end,'description',description,'amount',amount,'expenseDate',expense_date,'scheduled',is_scheduled_payment,
       'opening',(select o.service_period from nivaops_review.opening_costs o where o.id=expenses.id and o.organization_id=company)) order by id)
     from public.expenses where organization_id=company and (property_id in (select id from props) or (property_id is null and is_shared)) and reversed_at is null and expense_date between first_day and last_day),'[]')
 ) into result;
 end if;
 fingerprint:=md5(result::text||coalesce(latest.seq,0)::text);
 if operation<>'view' then
   if operation='close' and exists(select from jsonb_array_elements(coalesce(result->'properties','[]'::jsonb)) p where coalesce((p->>'extensionReviewCount')::int,0)>0)
   then raise exception 'Resolve linked extension decisions before closing the month.';end if;
   if expected is distinct from fingerprint or locked=(operation='close') then raise exception 'Report changed. Refresh and review again.'; end if;
   if nullif(trim(note),'') is null then raise exception 'Enter a reason.'; end if;
   locked:=not locked;
   insert into nivaops_review.period_events(org,ym,closed,actor,reason,snapshot)
     values(company,period,locked,auth.uid(),trim(note),result);
   return jsonb_build_object('closed',locked);
 end if;
 return result || jsonb_build_object('closed',locked,'manager',manager,'version',fingerprint,
 'history',(select jsonb_agg(jsonb_build_object('closed',closed,'date',event_at,'note',reason,'changes',(select count(*) from nivaops_review.reopened_changes where event_seq=seq)) order by seq desc) from nivaops_review.period_events where org=company and ym=period));
end $function$;

-- Property-scoped rent cash detail for the existing dashboard and deductions
-- reader. Query within a single database snapshot; never duplicate a posted
-- extension as a fresh cash receipt on posting day.
create function public.stayb_property_rent_cash(p_property uuid,p_month text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare company uuid; first_day date; next_day date;
begin
 select organization_id into company from public.properties where id=p_property and not coalesce(is_demo,false);
 if auth.uid() is null or company is null or not coalesce(public.is_property_member(p_property),false)
 or not (coalesce(public.finance_allowed(company,'reports'),false) or coalesce(public.finance_allowed(company,'collections'),false))
 or p_month is null or p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Property receipt access required';end if;
 first_day:=(p_month||'-01')::date;next_day:=(first_day+interval '1 month')::date;
 return coalesce((with bills as (
  select b.*,coalesce(t.name,'Unknown tenant') resident from public.payment_records b left join public.tenants t on t.id=b.tenant_id where b.property_id=p_property),
 rows as (
  select b.id::text id,b.tenant_id,b.resident,b.month,b.amount,b.amount_collected collected,b.paid_at as paid_at,b.receipt_method method,b.receipt_reference::text reference,b.deduction_reason reason,'rent' kind
   from bills b where b.status='paid' and (b.paid_at at time zone 'Asia/Kolkata')::date>=first_day and (b.paid_at at time zone 'Asia/Kolkata')::date<next_day
     and not exists(select from nivaops_review.extension_early_agreements a where a.bill=b.id)
  union all
  select coalesce(x.item->>'id','partial:'||b.id::text||':'||x.ord),b.tenant_id,b.resident,b.month,(x.item->>'amount')::numeric,(x.item->>'amount')::numeric,
    (x.item->>'at')::timestamptz,x.item->>'method',x.item->>'reference',null,'partial'
   from bills b cross join lateral jsonb_array_elements(b.installments) with ordinality x(item,ord)
   where b.partial_total>0 and ((x.item->>'at')::timestamptz at time zone 'Asia/Kolkata')::date>=first_day and ((x.item->>'at')::timestamptz at time zone 'Asia/Kolkata')::date<next_day
  union all
  select 'extension:'||r.id::text,b.tenant_id,b.resident,b.month,r.amount::numeric/100,r.amount::numeric/100,
    r.receipt_date::timestamp at time zone 'Asia/Kolkata',case r.method when 'upi' then 'UPI' when 'bank' then 'Bank transfer' else 'Cash' end,nullif(r.reference,''),null,'extension_receipt'
  from nivaops_review.extension_effective_receipts r join nivaops_review.extension_early_agreements a on a.bill=r.bill and a.org=r.org
  join bills b on b.id=a.bill and b.occupancy_id=a.stay and b.tenant_id=a.tenant and b.property_id=a.property
  where r.org=company and r.amount>0 and r.receipt_date>=first_day and r.receipt_date<next_day
  union all
  select 'extension-refund:'||r.id::text,b.tenant_id,b.resident,b.month,-r.amount::numeric/100,-r.amount::numeric/100,
    r.refund_date::timestamp at time zone 'Asia/Kolkata',case r.method when 'upi' then 'UPI' when 'bank' then 'Bank transfer' else 'Cash' end,nullif(r.reference,''),null,'extension_refund'
  from nivaops_review.extension_actual_refunds r join nivaops_review.extension_early_agreements a on a.bill=r.bill and a.org=r.org
  join bills b on b.id=a.bill and b.occupancy_id=a.stay and b.tenant_id=a.tenant and b.property_id=a.property
  where r.org=company and r.refund_date>=first_day and r.refund_date<next_day )
 select jsonb_agg(jsonb_build_object('id',r.id,'tenant_id',r.tenant_id,'name',r.resident,'month',r.month,'status','paid','paidAt',r.paid_at,'amount',r.amount,'amountCollected',r.collected,
   'method',r.method,'reference',r.reference,'deductionReason',r.reason,'kind',r.kind) order by r.paid_at,r.id) from rows r),'[]'::jsonb);
end $$;
revoke all on function public.stayb_property_rent_cash(uuid,text) from public,anon,service_role;
grant execute on function public.stayb_property_rent_cash(uuid,text) to authenticated;
