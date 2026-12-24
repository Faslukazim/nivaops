-- A goodwill rent refund is a cash outflow and contra-rent, not an operating
-- expense or deposit refund. The expense row is the single cash source;
-- private metadata identifies the paid rent bill, stay, owner, and evidence.
-- No historical rows are modified and no payment is sent.
set local lock_timeout='4s';
alter table public.expenses drop constraint expenses_category_check,
 add constraint expenses_category_check check (category in (
 'building_rent','food','kitchen','salary','electricity','internet','cleaning','maintenance','water','marketing','office_software','misc','loan_emi','deposit_refund','asset_purchase','owner_withdrawal','opening_supplier','goodwill_rent_refund'));
create table nivaops_review.goodwill_rent_refunds (
 id uuid primary key references public.expenses(id) deferrable initially deferred,
 company uuid not null references public.organizations(id),
 stay uuid not null references public.occupancies(id),
 bill uuid not null references public.payment_records(id),
 property_id uuid not null references public.properties(id),
 amount numeric(14,2) not null check(amount>0 and amount<'Infinity'::numeric),
 paid_on date not null,
 method text not null check(method in ('UPI','Cash','Bank transfer','Other')),
 reference text not null check(length(btrim(reference)) between 3 and 100),
 reason text not null check(length(btrim(reason)) between 5 and 500),
 source_paid_at timestamptz not null,
 source_receipt_method text,
 source_verification text,
 check (nullif(btrim(source_receipt_method),'') is not null or (source_verification is not null and length(btrim(source_verification)) between 12 and 500)),
 cap_at_approval numeric(14,2) not null check(cap_at_approval>=amount),
 actor uuid not null,
 created_at timestamptz not null default now(),
 void_request uuid unique,
 voided_at timestamptz,
 voided_by uuid,
 void_reason text,
 check ((voided_at is null and voided_by is null and void_reason is null and void_request is null)
  or (voided_at is not null and voided_by is not null and length(btrim(void_reason)) between 5 and 500 and void_request is not null))
);
create index goodwill_refunds_bill on nivaops_review.goodwill_rent_refunds(bill) where voided_at is null;
create index goodwill_refunds_stay on nivaops_review.goodwill_rent_refunds(stay) where voided_at is null;
create unique index goodwill_refund_unique_reference on nivaops_review.goodwill_rent_refunds(company,lower(reference)) where voided_at is null;
alter table nivaops_review.goodwill_rent_refunds enable row level security;
revoke all on nivaops_review.goodwill_rent_refunds from public,anon,authenticated;

-- Conservative rent-only cap from an actual paid receipt. Move-in cash may mix
-- charges; exclude admission and refundable deposit before capping at rent.
-- For normal renewal receipts, limit to actual settled rent and billed amount.
create function nivaops_review.goodwill_rent_cap(o public.occupancies,b public.payment_records)
returns numeric language plpgsql immutable set search_path='' as $fn$
declare partial numeric:=0; received numeric; nonrent numeric:=0; item jsonb; piece numeric;
begin
 if o.status is distinct from 'ended' or o.end_date is null or b.occupancy_id is distinct from o.id
    or b.tenant_id is distinct from o.tenant_id or b.property_id is distinct from o.property_id
    or b.status is distinct from 'paid' or b.paid_at is null or b.amount_collected is null
    or b.amount_collected<0 or not(b.amount_collected<'Infinity'::numeric)
    or b.amount<0 or not(b.amount<'Infinity'::numeric)
    or b.partial_total is null or b.partial_total<0 or not(b.partial_total<'Infinity'::numeric)
    or jsonb_typeof(b.installments) is distinct from 'array'
    or o.monthly_rent<=0 or not(o.monthly_rent<'Infinity'::numeric)
 then return 0;end if;
 for item in select value from jsonb_array_elements(b.installments) loop
   if coalesce(item->>'amount','') !~ '^[0-9]+(\.[0-9]{1,2})?$'
      or nullif(btrim(coalesce(item->>'method','')),'') is null
      or nullif(btrim(coalesce(item->>'at','')),'') is null then return 0;end if;
   piece:=(item->>'amount')::numeric;
   if piece<=0 or not(piece<'Infinity'::numeric) then return 0;end if;
   partial:=partial+piece;
 end loop;
 if partial<>b.partial_total then return 0;end if;
 received:=least(b.amount_collected,b.amount)+partial;
 if b.month=to_char(o.start_date,'YYYY-MM') then
   -- Deliberately conservative even for historical pre-accounted deposits:
   -- only actual cash unequivocally attributable to rent is refundable here.
   nonrent:=greatest(coalesce(o.admission_fee,0),0)+greatest(coalesce(o.deposit_amount,0),0);
 end if;
 return greatest(0,round(least(o.monthly_rent,received-nonrent),2));
end $fn$;
revoke all on function nivaops_review.goodwill_rent_cap(public.occupancies,public.payment_records) from public,anon,authenticated;

-- Generic expense APIs cannot create, modify, or reverse a goodwill entry.
-- Metadata is private and inserted/voided only by the owner RPC. The cash
-- row cannot be linked through refund_stay, which is deposit-specific.
create function nivaops_review.guard_goodwill_expense()
returns trigger language plpgsql security definer set search_path='' as $fn$
declare g nivaops_review.goodwill_rent_refunds%rowtype;
begin
 if tg_op='DELETE' then
   if old.category='goodwill_rent_refund' then raise exception 'Use the audited goodwill refund correction';end if;
   return old;
 end if;
 if tg_op='UPDATE' and (old.category='goodwill_rent_refund' or new.category='goodwill_rent_refund') then
   select * into g from nivaops_review.goodwill_rent_refunds where id=old.id;
   if not found or old.category<>'goodwill_rent_refund' or old.reversed_at is not null
      or g.voided_at is null or new.reversed_at is distinct from g.voided_at
      or new.reversed_by is distinct from g.voided_by or new.reversal_reason is distinct from g.void_reason
      or auth.uid() is distinct from g.voided_by
      or to_jsonb(new)-array['reversed_at','reversed_by','reversal_reason','correction_reason']
          is distinct from to_jsonb(old)-array['reversed_at','reversed_by','reversal_reason','correction_reason']
   then raise exception 'Use the audited goodwill refund correction';end if;
 elsif tg_op='INSERT' and new.category='goodwill_rent_refund' then
   select * into g from nivaops_review.goodwill_rent_refunds where id=new.id;
   if not found or g.voided_at is not null or auth.uid() is distinct from g.actor
      or new.organization_id is distinct from g.company or new.property_id is distinct from g.property_id
      or new.amount is distinct from g.amount or new.expense_date is distinct from g.paid_on
      or new.payment_method is distinct from g.method or new.payment_reference is distinct from g.reference
      or new.is_shared or new.is_scheduled_payment or new.refund_stay is not null or new.reversed_at is not null
   then raise exception 'Use the owner goodwill rent refund workflow';end if;
 end if;
 return new;
end $fn$;
revoke all on function nivaops_review.guard_goodwill_expense() from public,anon,authenticated;
create trigger goodwill_expense_guard before insert or update or delete on public.expenses
 for each row execute function nivaops_review.guard_goodwill_expense();

-- Preserve the evidence and underlying stay until an owner voids any
-- incorrect refund record. Ordinary deposit refunds are unaffected.
create function nivaops_review.guard_goodwill_source()
returns trigger language plpgsql security definer set search_path='' as $fn$
begin
 if tg_table_name='payment_records' then
   if exists(select 1 from nivaops_review.goodwill_rent_refunds g where g.bill=old.id and g.voided_at is null) then
     if tg_op='DELETE' then raise exception 'An active goodwill refund relies on this paid receipt';end if;
     if (old.occupancy_id,old.tenant_id,old.property_id,old.month,old.status,old.amount,old.amount_collected,old.partial_total,old.installments,old.paid_at,old.receipt_method,old.receipt_reference)
        is distinct from
        (new.occupancy_id,new.tenant_id,new.property_id,new.month,new.status,new.amount,new.amount_collected,new.partial_total,new.installments,new.paid_at,new.receipt_method,new.receipt_reference)
      then raise exception 'An active goodwill refund relies on this paid receipt';end if;
   end if;
 elsif tg_table_name='occupancies' then
   if exists(select 1 from nivaops_review.goodwill_rent_refunds g where g.stay=old.id and g.voided_at is null) then
     if tg_op='DELETE' then raise exception 'Review the active goodwill rent refund before changing this stay';end if;
     if (old.status,old.start_date,old.end_date,old.property_id,old.tenant_id,old.monthly_rent,old.deposit_amount,old.admission_fee)
        is distinct from
        (new.status,new.start_date,new.end_date,new.property_id,new.tenant_id,new.monthly_rent,new.deposit_amount,new.admission_fee)
      then raise exception 'Review the active goodwill rent refund before changing this stay';end if;
   end if;
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end $fn$;
revoke all on function nivaops_review.guard_goodwill_source() from public,anon,authenticated;
create trigger goodwill_source_guard before update or delete on public.payment_records
 for each row execute function nivaops_review.guard_goodwill_source();
create trigger goodwill_stay_guard before update or delete on public.occupancies
 for each row execute function nivaops_review.guard_goodwill_source();

create function public.stayb_goodwill_refund_options(p_stay uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare v_company constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41'; o public.occupancies%rowtype;
begin
 if auth.uid() is null or not nivaops_review.money_owner(v_company) then raise exception 'StayB owner access required';end if;
 select o1.* into o from public.occupancies o1 join public.properties p on p.id=o1.property_id
 where o1.id=p_stay and o1.status='ended' and p.organization_id=v_company and not coalesce(p.is_demo,false);
 if not found then raise exception 'Ended stay unavailable';end if;
 return jsonb_build_object('bills',coalesce((
   select jsonb_agg(jsonb_build_object('id',b.id,'month',b.month,'paid_at',b.paid_at,'cap',c.cap,
     'refunded',r.amount,'remaining',greatest(c.cap-r.amount,0),'receipt_method',b.receipt_method,'requires_source_confirmation',nullif(btrim(b.receipt_method),'') is null)
       order by b.month desc,b.id)
   from public.payment_records b
   cross join lateral (select nivaops_review.goodwill_rent_cap(o,b) cap) c
   cross join lateral (select coalesce(sum(g.amount),0) amount from nivaops_review.goodwill_rent_refunds g where g.bill=b.id and g.voided_at is null) r
   where b.occupancy_id=o.id and c.cap>0 and b.paid_at<=now()
 ),'[]'::jsonb),'history',coalesce((
   select jsonb_agg(jsonb_build_object('id',g.id,'bill_month',b.month,'amount',g.amount,'paid_on',g.paid_on,'method',g.method,
    'reference',g.reference,'reason',g.reason,'source_verification',g.source_verification,'voided_at',g.voided_at,'void_reason',g.void_reason) order by g.created_at desc)
   from nivaops_review.goodwill_rent_refunds g join public.payment_records b on b.id=g.bill where g.stay=o.id
 ),'[]'::jsonb));
end $fn$;
revoke all on function public.stayb_goodwill_refund_options(uuid) from public,anon;
grant execute on function public.stayb_goodwill_refund_options(uuid) to authenticated;

create function public.stayb_record_goodwill_refund(
 p_request uuid,p_stay uuid,p_bill uuid,p_amount numeric,p_expected_remaining numeric,
 p_paid_on date,p_method text,p_reference text,p_reason text,p_source_confirmed boolean DEFAULT false,p_source_evidence text DEFAULT null
) returns jsonb language plpgsql security definer set search_path='' as $fn$
declare v_company constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
 today date:=(now() at time zone 'Asia/Kolkata')::date;
 o public.occupancies%rowtype; b public.payment_records%rowtype; g nivaops_review.goodwill_rent_refunds%rowtype;
 cap numeric; refunded numeric; v_reference text:=nullif(btrim(p_reference),''); v_reason text:=nullif(btrim(p_reason),''); v_evidence text:=nullif(btrim(p_source_evidence),'');
begin
 if auth.uid() is null or not nivaops_review.money_owner(v_company) then raise exception 'StayB owner access required';end if;
 if p_request is null or p_stay is null or p_bill is null or p_amount is null or p_amount<=0 or not(p_amount<'Infinity'::numeric)
    or p_amount<>round(p_amount,2) or p_amount>1000000000 or p_expected_remaining is null
    or p_paid_on is null or p_paid_on>today or p_paid_on<date '2026-12-01'
    or p_method is null or p_method not in ('UPI','Cash','Bank transfer','Other')
    or v_reference is null or length(v_reference) not between 3 and 100
    or v_reason is null or length(v_reason) not between 5 and 500 then raise exception 'Enter actual paid amount, date, method, reference and approval reason';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,771));
 select * into g from nivaops_review.goodwill_rent_refunds where id=p_request;
 if found then
   if g.company=v_company and g.actor=auth.uid() and g.stay=p_stay and g.bill=p_bill and g.amount=p_amount
    and g.paid_on=p_paid_on and g.method=p_method and g.reference=v_reference and g.reason=v_reason and g.cap_at_approval=p_expected_remaining
    and g.source_verification is not distinct from v_evidence
    and (g.source_verification is null or p_source_confirmed is true)
    then return jsonb_build_object('ok',true,'id',g.id,'repeat',true,'voided',g.voided_at is not null);end if;
   raise exception 'This refund request was already used';
 end if;
 select o1.* into o from public.occupancies o1 join public.properties p on p.id=o1.property_id
 where o1.id=p_stay and o1.status='ended' and p.organization_id=v_company and not coalesce(p.is_demo,false)
 for update of o1;
 if not found or p_paid_on<o.end_date then raise exception 'Verify the actual checkout and refund date';end if;
 select * into b from public.payment_records p where p.id=p_bill and p.occupancy_id=o.id and p.tenant_id=o.tenant_id and p.property_id=o.property_id for update;
 if not found or b.paid_at is null or b.paid_at>now() or p_paid_on<(b.paid_at at time zone 'Asia/Kolkata')::date then raise exception 'Verify the paid rent receipt';end if;
 perform pg_advisory_xact_lock(hashtextextended(v_company::text,512));
 if coalesce((select closed from nivaops_review.period_events where org=v_company and ym=to_char(p_paid_on,'YYYY-MM') order by seq desc limit 1),false)
 then raise exception 'Refund cash month is closed. Reopen first.';end if;
 if nullif(btrim(b.receipt_method),'') is null then
   if p_source_confirmed is distinct from true or v_evidence is null or length(v_evidence) not between 12 and 500
   then raise exception 'Legacy receipt requires owner confirmation and original payment evidence';end if;
   if lower(v_evidence)=lower(v_reference) then raise exception 'Original receipt evidence must be distinct from the refund reference';end if;
 elsif v_evidence is not null or p_source_confirmed is true then raise exception 'Source confirmation is only required for legacy receipts';end if;
 cap:=nivaops_review.goodwill_rent_cap(o,b);
 select coalesce(sum(r.amount),0) into refunded from nivaops_review.goodwill_rent_refunds r where r.bill=b.id and r.voided_at is null;
 if cap-refunded is distinct from p_expected_remaining or p_amount>cap-refunded then raise exception 'Available paid rent changed. Refresh and review the refund amount.';end if;
 if exists(select 1 from nivaops_review.money_sources(v_company) s
     where lower(btrim(s.reference))=lower(v_reference)
       and not exists(select 1 from public.expenses e where s.source_key='expense:'||e.id and e.category='deposit_refund' and e.refund_stay=o.id))
    or exists(select 1 from nivaops_review.money_movements m where m.company=v_company and m.reversed_at is null and lower(btrim(m.reference))=lower(v_reference))
 then raise exception 'A transaction already uses this payment reference';end if;
 insert into nivaops_review.goodwill_rent_refunds(id,company,stay,bill,property_id,amount,paid_on,method,reference,reason,source_paid_at,source_receipt_method,source_verification,cap_at_approval,actor)
 values(p_request,v_company,o.id,b.id,o.property_id,p_amount,p_paid_on,p_method,v_reference,v_reason,b.paid_at,b.receipt_method,v_evidence,cap-refunded,auth.uid());
 insert into public.expenses(id,property_id,organization_id,category,amount,description,expense_date,is_shared,is_scheduled_payment,payment_method,payment_reference)
 values(p_request,o.property_id,v_company,'goodwill_rent_refund',p_amount,'Goodwill rent refund · '||b.month,p_paid_on,false,false,p_method,v_reference);
 return jsonb_build_object('ok',true,'id',p_request,'repeat',false);
end $fn$;
revoke all on function public.stayb_record_goodwill_refund(uuid,uuid,uuid,numeric,numeric,date,text,text,text,boolean,text) from public,anon;
grant execute on function public.stayb_record_goodwill_refund(uuid,uuid,uuid,numeric,numeric,date,text,text,text,boolean,text) to authenticated;

-- Void an incorrect recording only. Never claim that actual refunded money
-- has been recovered. The original expense and private audit remain.
create function public.stayb_void_goodwill_refund(p_request uuid,p_refund uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare v_company constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
 g nivaops_review.goodwill_rent_refunds%rowtype; v_reason text:=nullif(btrim(p_reason),''); at_time timestamptz:=now();
begin
 if auth.uid() is null or not nivaops_review.money_owner(v_company) then raise exception 'StayB owner access required';end if;
 if p_request is null or p_refund is null or v_reason is null or length(v_reason) not between 5 and 500 then raise exception 'Enter a reason for voiding the incorrect record';end if;
 select * into g from nivaops_review.goodwill_rent_refunds r where r.id=p_refund and r.company=v_company for update;
 if not found then raise exception 'Refund record unavailable';end if;
 if g.voided_at is not null then
   if g.void_request=p_request and g.voided_by=auth.uid() and g.void_reason=v_reason then return jsonb_build_object('ok',true,'repeat',true);end if;
   raise exception 'Record already voided';
 end if;
 -- Serialize against new refunds for the same source and month closure.
 perform 1 from public.payment_records where id=g.bill for update;
 perform pg_advisory_xact_lock(hashtextextended(v_company::text,512));
 if coalesce((select closed from nivaops_review.period_events where org=v_company and ym=to_char(g.paid_on,'YYYY-MM') order by seq desc limit 1),false)
 then raise exception 'Refund cash month is closed. Reopen first.';end if;
 update nivaops_review.goodwill_rent_refunds set void_request=p_request,voided_at=at_time,voided_by=auth.uid(),void_reason=v_reason where id=p_refund;
 update public.expenses set reversed_at=at_time,reversed_by=auth.uid(),reversal_reason=v_reason where id=p_refund and category='goodwill_rent_refund' and reversed_at is null;
 if not found then raise exception 'Cash record changed. Refresh and review.';end if;
 return jsonb_build_object('ok',true,'repeat',false);
end $fn$;
revoke all on function public.stayb_void_goodwill_refund(uuid,uuid,text) from public,anon;
grant execute on function public.stayb_void_goodwill_refund(uuid,uuid,text) to authenticated;
