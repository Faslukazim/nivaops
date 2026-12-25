-- Ensure the previously validated paid-receipt correction has not changed.
DO $guard$ BEGIN
 IF (SELECT md5(pg_get_functiondef('public.stayb_correct_verified_rent_cycle(uuid,uuid,uuid,integer,integer,date,date,timestamp with time zone,text)'::regprocedure))) <> '61b58d79cd9fda6e81fea022558ac299' THEN RAISE EXCEPTION 'Verified rent cycle correction changed; review before adding bridge settlement'; END IF;
END $guard$;
-- A rent-cycle correction optionally records exactly one independently verified bridge receipt.
-- The existing monthly payment and verified correction rules are intentionally unchanged.
create table nivaops_review.rent_cycle_bridge_settlements (
  adjustment_id uuid primary key references nivaops_review.rent_cycle_adjustments(id) on delete restrict,
  income_id uuid unique references public.income_records(id) on delete restrict,
  bridge_start date not null,
  bridge_end date not null,
  quote_amount numeric not null check(quote_amount>=0),
  actual_amount numeric not null check(actual_amount>=0),
  decision text not null check(decision in ('received','not_required','already_recorded')),
  request_payload jsonb not null,
  actor uuid not null,
  created_at timestamptz not null default now(),
  check(bridge_end>bridge_start),
  check((decision='received' and actual_amount>0 and income_id is not null)
      or (decision in ('not_required','already_recorded') and actual_amount=0 and income_id is null))
);
alter table nivaops_review.rent_cycle_bridge_settlements enable row level security;
revoke all on nivaops_review.rent_cycle_bridge_settlements from public, anon, authenticated;

create function public.stayb_settle_verified_rent_cycle(
 p_request uuid,p_stay uuid,p_bill uuid,p_old_day integer,p_new_day integer,
 p_coverage_start date,p_coverage_end date,p_paid_at timestamptz,p_evidence text,
 p_decision text,p_extra_amount numeric,p_extra_date date,p_extra_method text,p_extra_reference text,p_note text
) returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
 company constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
 today date:=(now() at time zone 'Asia/Kolkata')::date;
 o public.occupancies%rowtype;
 b public.payment_records%rowtype;
 prior nivaops_review.rent_cycle_bridge_settlements%rowtype;
 payload jsonb;
 start_day date;
 quote numeric;
 n integer;
 income uuid;
 method text:=nullif(btrim(p_extra_method),'');
 reference_text text:=nullif(btrim(p_extra_reference),'');
 note_text text:=nullif(btrim(p_note),'');
 base_result jsonb;
 resident_name text;
begin
 if auth.uid() is null or not nivaops_review.money_owner(company) then raise exception 'StayB owner review required';end if;
 if p_request is null or p_stay is null or p_bill is null or p_old_day is null or p_new_day is null or p_paid_at is null
    or p_old_day not between 1 and 28 or p_new_day not between 1 and 28 or p_new_day=p_old_day
    or p_coverage_start is null or p_coverage_end is null or p_decision is null
    or p_decision not in ('received','not_required','already_recorded')
    or length(coalesce(reference_text,''))>120 or length(coalesce(note_text,''))>200
    or p_extra_amount is null or p_extra_amount<0 or not(p_extra_amount<'Infinity'::numeric)
    or p_extra_amount<>round(p_extra_amount,2) then
   raise exception 'Review the rent-cycle and extra receipt details';end if;
 if p_decision='received' then
   if p_extra_amount<=0 or p_extra_date is null or p_extra_date<date '2026-12-01' or p_extra_date>today
      or method is null or method not in ('UPI','Cash','Bank transfer','Other') then
     raise exception 'Confirm the actual extra payment, date and method';end if;
 elsif p_extra_amount<>0 or p_extra_date is not null or method is not null or reference_text is not null then
   raise exception 'No new receipt selected; clear extra payment details';
 end if;
 payload:=jsonb_build_object('stay',p_stay,'bill',p_bill,'old_day',p_old_day,'new_day',p_new_day,
  'coverage_start',p_coverage_start,'coverage_end',p_coverage_end,'paid_at',p_paid_at,'evidence',p_evidence,
  'decision',p_decision,'extra_amount',p_extra_amount,'extra_date',p_extra_date,'method',method,'reference',reference_text,'note',note_text);
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,947));
 select * into prior from nivaops_review.rent_cycle_bridge_settlements where adjustment_id=p_request;
 if found then
   if prior.actor=auth.uid() and prior.request_payload=payload then
     return jsonb_build_object('ok',true,'repeat',true,'new_day',p_new_day,'income_id',prior.income_id,'quote',prior.quote_amount,'extra',prior.actual_amount);
   end if;
   raise exception 'This review request was already used';
 end if;
 if exists(select 1 from nivaops_review.rent_cycle_adjustments where id=p_request) then
   raise exception 'Previous correction exists; review the receipt before retrying';
 end if;
 select o1.* into o from public.occupancies o1 join public.properties pr on pr.id=o1.property_id
 where o1.id=p_stay and o1.status='active' and pr.organization_id=company
   and pr.status='active' and not coalesce(pr.is_demo,false)
 for update of o1;
 if not found or o.rent_due_day is distinct from p_old_day then raise exception 'Stay changed. Refresh and review';end if;
 if o.monthly_rent is null or not(o.monthly_rent<'Infinity'::numeric) or o.monthly_rent<=0 then raise exception 'Invalid monthly rent';end if;
 -- Calculate the preceding old renewal, not a future boundary or an assumed payment.
 start_day:=date_trunc('month',p_coverage_start)::date+(p_old_day-1);
 if start_day>=p_coverage_start then start_day:=(date_trunc('month',p_coverage_start)-interval '1 month')::date+(p_old_day-1);end if;
 n:=p_coverage_start-start_day;
 if n not between 1 and 31 then raise exception 'Review the bridge period';end if;
 quote:=round(o.monthly_rent*n/30,2);
 if p_decision='received' then
   select * into b from public.payment_records r where r.id=p_bill and r.occupancy_id=o.id and r.tenant_id=o.tenant_id and r.property_id=o.property_id for update;
   if not found or b.status is distinct from 'paid' or b.amount_collected is null or b.amount_collected+coalesce(b.partial_total,0) is distinct from o.monthly_rent then
     raise exception 'Monthly receipt may already include the difference. Review before recording extra income';
   end if;
   select name into resident_name from public.tenants where id=o.tenant_id and organization_id=company;
   if not found then raise exception 'Tenant changed. Refresh and review';end if;
   if p_extra_amount>o.monthly_rent then raise exception 'Extra amount exceeds monthly rent; review manually';end if;
   -- Lock alongside financial period updates and re-check potentially duplicated cash.
   perform pg_advisory_xact_lock(hashtextextended(company::text,512));
   if exists(select 1 from public.income_records i where i.organization_id=company
      and (i.tenant_id=o.tenant_id or (i.tenant_id is null and i.property_id=o.property_id and lower(btrim(coalesce(i.name,'')))=lower(btrim(resident_name)))) and i.reversed_at is null and
      ((i.date=p_extra_date and i.amount=p_extra_amount)
        or (i.category='Rent cycle adjustment' and i.date between start_day and today))) then
     raise exception 'Possible existing extra income. Review the original receipt before adding again';
   end if;
 end if;
 -- Retain the original owner-only current paid receipt checks, future-bill and period fences and audit.
 base_result:=public.stayb_correct_verified_rent_cycle(p_request,p_stay,p_bill,p_old_day,p_new_day,
   p_coverage_start,p_coverage_end,p_paid_at,p_evidence);
 if not coalesce((base_result->>'ok')::boolean,false) or coalesce((base_result->>'repeat')::boolean,false) then
   raise exception 'Rent-cycle correction was not confirmed';
 end if;
 if p_decision='received' then
   insert into public.income_records(organization_id,property_id,tenant_id,type,category,amount,date,name,note,
     short_stay_receipt_method,short_stay_receipt_reference)
   values(company,o.property_id,o.tenant_id,'extra_charge','Rent cycle adjustment',p_extra_amount,p_extra_date,resident_name,
     'Rent cycle day '||p_old_day||' → '||p_new_day||'; bridge '||start_day||' to '||p_coverage_start||' (exclusive), '||n||
     ' nights; calculated INR '||quote||'; owner-confirmed received INR '||p_extra_amount||
     case when note_text is not null then '. '||note_text else '' end,method,reference_text)
   returning id into income;
 end if;
 insert into nivaops_review.rent_cycle_bridge_settlements(adjustment_id,income_id,bridge_start,bridge_end,quote_amount,actual_amount,decision,request_payload,actor)
 values(p_request,income,start_day,p_coverage_start,quote,p_extra_amount,p_decision,payload,auth.uid());
 return jsonb_build_object('ok',true,'repeat',false,'new_day',p_new_day,'income_id',income,'quote',quote,'extra',p_extra_amount);
end $function$;
revoke all on function public.stayb_settle_verified_rent_cycle(uuid,uuid,uuid,integer,integer,date,date,timestamptz,text,text,numeric,date,text,text,text) from public,anon,authenticated;
grant execute on function public.stayb_settle_verified_rent_cycle(uuid,uuid,uuid,integer,integer,date,date,timestamptz,text,text,numeric,date,text,text,text) to authenticated;
