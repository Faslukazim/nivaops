-- StayB verified extension settlements. Controlled separately by the owner receipt gate.
create schema if not exists nivaops_review;
create table nivaops_review.extension_rollout_gate (
 singleton boolean primary key check(singleton), receipt_enabled boolean not null default false
);
insert into nivaops_review.extension_rollout_gate(singleton,receipt_enabled) values(true,false);
create table nivaops_review.extension_early_agreements (
 bill uuid primary key references public.payment_records(id) on delete restrict,
 stay uuid not null unique references public.occupancies(id) on delete restrict,
 org uuid not null, property uuid not null, tenant uuid not null,
 bill_month text not null,
 starts date not null, ends date not null check(ends>starts and ends-starts<=31),
 ordinary_gross bigint not null check(ordinary_gross>0),
 extension_gross bigint not null check(extension_gross>=0),
 held_deposit bigint not null check(held_deposit>=0),
 created_at timestamptz not null default clock_timestamp(),
 actor uuid not null
);
-- Write-once evidence; no status rewrite, no cash implied by a provisional quote.
create table nivaops_review.extension_early_receipts (
 id uuid primary key,
 bill uuid not null references nivaops_review.extension_early_agreements(bill) on delete restrict,
 org uuid not null,
 amount bigint not null check(amount>0),
 receipt_date date not null,
 method text not null check(method in ('upi','cash','bank')),
 reference text not null check(length(reference)<=100),
 reference_key text not null,
 reason text not null check(length(reason) between 1 and 500),
 actor uuid not null,
 recorded_at timestamptz not null default clock_timestamp(),
 reviewed_request jsonb not null
);
create unique index extension_receipt_ref_unique on nivaops_review.extension_early_receipts(org,reference_key) where reference_key<>'';
-- Append-only corrections to inaccurate receipt evidence, not cash refunds.
-- The effective source key remains the original receipt ID across corrections.
create table nivaops_review.extension_receipt_corrections (
 seq bigint generated always as identity primary key, id uuid not null unique,
 receipt uuid not null references nivaops_review.extension_early_receipts(id) on delete restrict,
 org uuid not null, amount bigint not null check(amount>=0), receipt_date date not null,
 method text not null check(method in ('upi','cash','bank')),
 reference text not null check(length(reference)<=100), reference_key text not null,
 reason text not null check(length(reason) between 1 and 500),
 actor uuid not null, recorded_at timestamptz not null default clock_timestamp(),
 reviewed_request jsonb not null
);
create index extension_correction_receipt on nivaops_review.extension_receipt_corrections(receipt,seq desc);
create index extension_correction_ref on nivaops_review.extension_receipt_corrections(org,reference_key);
alter table nivaops_review.extension_receipt_corrections enable row level security;
revoke all on nivaops_review.extension_receipt_corrections from public,anon,authenticated,service_role;
create view nivaops_review.extension_effective_receipts with (security_invoker=true) as
 select r.id,r.bill,r.org,coalesce(c.amount,r.amount) amount,
 coalesce(c.receipt_date,r.receipt_date) receipt_date,coalesce(c.method,r.method) method,
 coalesce(c.reference,r.reference) reference,coalesce(c.reference_key,r.reference_key) reference_key,
 coalesce(c.reason,r.reason) reason,c.id correction_id
 from nivaops_review.extension_early_receipts r
 left join lateral (select * from nivaops_review.extension_receipt_corrections x where x.receipt=r.id order by seq desc limit 1) c on true;
revoke all on nivaops_review.extension_effective_receipts from public,anon,authenticated,service_role;
-- Verified actual refund evidence, never initiates a transfer. An immutable
-- negative cash source offsets the excess receipt only after owner confirmation.
create table nivaops_review.extension_actual_refunds (
 id uuid primary key,
 bill uuid not null references nivaops_review.extension_early_agreements(bill) on delete restrict,
 org uuid not null, amount bigint not null check(amount>0),
 refund_date date not null, method text not null check(method in ('upi','cash','bank')),
 reference text not null check(length(reference)<=100), reference_key text not null,
 reason text not null check(length(reason) between 1 and 500),
 actor uuid not null, recorded_at timestamptz not null default clock_timestamp(),
 reviewed_request jsonb not null
);
create unique index extension_refund_ref_unique on nivaops_review.extension_actual_refunds(org,reference_key) where reference_key<>'';
alter table nivaops_review.extension_actual_refunds enable row level security;
revoke all on nivaops_review.extension_actual_refunds from public,anon,authenticated,service_role;
-- Durable claim BEFORE provider call. Unknown external outcome remains blocked,
-- not automatically expired/retried or cleared by a client.
create table nivaops_review.extension_provider_claims (
 bill uuid primary key references public.payment_records(id) on delete restrict,
 id uuid not null unique,
 org uuid not null, actor uuid not null,
 created_at timestamptz not null default clock_timestamp()
);
alter table nivaops_review.extension_rollout_gate enable row level security;
alter table nivaops_review.extension_early_agreements enable row level security;
alter table nivaops_review.extension_early_receipts enable row level security;
alter table nivaops_review.extension_provider_claims enable row level security;
revoke all on nivaops_review.extension_rollout_gate,nivaops_review.extension_early_agreements,nivaops_review.extension_early_receipts,nivaops_review.extension_provider_claims from public,anon,authenticated,service_role;

create function nivaops_review.extension_ref_key(ref text)
 returns text language sql immutable set search_path='' as $$
 select lower(regexp_replace(coalesce(ref,''),'[[:space:]]','','g'));
$$;

-- An owner decision fixes the balance. It never creates cash or performs checkout.
create table nivaops_review.extension_decisions(
 bill uuid primary key references nivaops_review.extension_early_agreements(bill),
 actor uuid not null, recorded_at timestamptz not null default now(),
 posting boolean not null default false,posted_at timestamptz,posted_by uuid,
 outcome text not null check(outcome in ('extension','renewal')),
 credit bigint not null check(credit>=0 and (outcome='extension' or credit=0)),
 reviewed jsonb not null
);
alter table nivaops_review.extension_decisions enable row level security;
revoke all on nivaops_review.extension_decisions from public,anon,authenticated,service_role;
-- Date amendments keep the originally agreed charge and later revisions audited.
-- Only shortening an unposted stay is supported here; further extension and
-- incoming bed reallocation remain a separate availability decision.
create table nivaops_review.extension_departure_amendments(
 id uuid primary key,bill uuid not null references nivaops_review.extension_early_agreements(bill),
 stay uuid not null,org uuid not null,old_end date not null,new_end date not null check(new_end<old_end),
 old_gross bigint not null,new_gross bigint not null,old_decision jsonb,new_credit bigint,
 actor uuid not null,recorded_at timestamptz not null default clock_timestamp(),
 applying boolean not null default false,reviewed_request jsonb not null
);
alter table nivaops_review.extension_departure_amendments enable row level security;
revoke all on nivaops_review.extension_departure_amendments from public,anon,authenticated,service_role;
-- Private canonical snapshot; caller has already established read ACL.
-- Derive quote from stored occupancy notice and ordinary bill, never client values.
create function nivaops_review.early_extension_projection(bill_id uuid)
 returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 b public.payment_records%rowtype;
 o public.occupancies%rowtype;
 a nivaops_review.extension_early_agreements%rowtype;
 company uuid;
 gross bigint; ordinary bigint; deposit bigint; actual bigint := 0; gross_received bigint:=0; refunded bigint:=0; evidence text;
 begin_day date; end_day date; rev text; state text := 'provisional';
 credit bigint:=0; balance bigint; candidate boolean; locked boolean :=false;
begin
 select * into strict b from public.payment_records where id=bill_id;
 select * into strict o from public.occupancies where id=b.occupancy_id;
 select organization_id into strict company from public.properties where id=b.property_id;
 select * into a from nivaops_review.extension_early_agreements where bill=bill_id;
 if found then
   if a.org<>company or a.stay<>o.id or a.property<>b.property_id or a.tenant<>b.tenant_id then
     raise exception 'Linked extension identity drift. Owner review required.';
   end if;
   ordinary:=a.ordinary_gross; gross:=a.extension_gross; deposit:=a.held_deposit;
   begin_day:=a.starts; end_day:=a.ends;
   select coalesce(sum(r.amount),0) into gross_received from nivaops_review.extension_effective_receipts r where r.bill=bill_id;
   select coalesce(sum(r.amount),0) into refunded from nivaops_review.extension_actual_refunds r where r.bill=bill_id;
   actual:=gross_received-refunded;
   if actual<0 then raise exception 'Invalid net receipt';end if;
   select md5(coalesce(string_agg(id::text,',' order by id),'')) into evidence from
   (select id from nivaops_review.extension_early_receipts where bill=bill_id
    union all select id from nivaops_review.extension_actual_refunds where bill=bill_id
    union all select c.id from nivaops_review.extension_receipt_corrections c join nivaops_review.extension_early_receipts r on r.id=c.receipt where r.bill=bill_id) e;
   locked:=true;
 else
   -- A generated later-cycle placeholder is review-only, not a second cash or
   -- rent obligation. Return explicit hold metadata, no replicated primary cash,
   -- no deposit amount and no actionable signed balance.
   select * into a from nivaops_review.extension_early_agreements e where e.stay=o.id and b.month>=e.bill_month and e.bill<>bill_id and not exists(select from nivaops_review.extension_decisions d where d.bill=e.bill and d.posted_at is not null);
   if found then
     if a.org<>company or a.property<>b.property_id or a.tenant<>b.tenant_id or o.property_id<>b.property_id or o.tenant_id<>b.tenant_id then
       raise exception 'Related extension identity drift. Owner review required.';
     end if;
     rev:=md5(jsonb_build_array(b.id,b.occupancy_id,b.month,b.status,b.amount,b.partial_total,b.installments,a.bill,a.bill_month)::text);
     return jsonb_build_object('billId',b.id,'stayId',o.id,'orgId',company,'revision',rev,'state','provisional',
       'holdReason','linked_prior_extension','linkedBillId',a.bill,'received',0,'extensionGross',0,'depositHeld',0,'approvedCredit',0,
       'extensionNet',0,'renewalBalance',0,'extensionBalance',0,'signedBalance',null,'due',null,'refund',null,'review',true,'ordinaryActionAllowed',false);
   end if;
   candidate:=o.status='active' and o.end_date is null and o.property_id=b.property_id
     and o.tenant_id=b.tenant_id and o.notice_end_date is not null and o.extension_from is not null
     and o.extension_from>o.start_date and to_char(o.extension_from,'YYYY-MM')=b.month
     and to_char(o.start_date,'YYYY-MM')<>b.month
     and o.extension_from=(b.month||'-01')::date+least(b.due_day,
       extract(day from date_trunc('month',(b.month||'-01')::date)+interval '1 month - 1 day')::integer)-1
     and o.notice_end_date-o.extension_from between 1 and 31
     and b.status='unpaid' and b.amount>0 and b.amount=o.monthly_rent
     and b.partial_total=0 and b.installments='[]'::jsonb and b.paid_at is null and b.amount_collected is null
     and b.payment_link is null and b.payment_link_id is null
     and not exists(select 1 from nivaops_review.extension_provider_claims c where c.bill=bill_id)
     and (o.extension_daily_rate is null or o.extension_daily_rate in (350,450));
   if not coalesce(candidate,false) then return null; end if;
   begin_day:=o.extension_from; end_day:=o.notice_end_date;
   ordinary:=(b.amount*100)::bigint;
   gross:=(round(case when o.extension_daily_rate is not null then o.extension_daily_rate*(end_day-begin_day)
     else (o.monthly_rent-case when coalesce(o.extension_no_food,false) then 2000 else 0 end)*(end_day-begin_day)/30 end)*100)::bigint;
   if gross<0 then return null; end if;
   deposit:=case when o.deposit_status='held' then (coalesce(o.deposit_amount,0)*100)::bigint else 0 end;
 end if;
 rev:=md5(jsonb_build_array(b.id,b.property_id,b.tenant_id,b.occupancy_id,b.month,b.status,b.amount,b.due_day,b.partial_total,b.installments,b.paid_at,b.amount_collected,
   b.payment_link is not null,b.payment_link_id is not null,
   o.status,o.end_date,o.property_id,o.tenant_id,o.monthly_rent,o.start_date,o.notice_end_date,o.extension_from,o.extension_no_food,o.extension_daily_rate,o.rent_due_day,o.deposit_status,o.deposit_amount,
   begin_day,end_day,ordinary,gross,deposit,actual,gross_received,refunded,evidence,locked)::text);
 if locked then
   select d.outcome,d.credit into state,credit from nivaops_review.extension_decisions d where d.bill=b.id;
   if found then
    balance:=(case when state='extension' then gross-credit else ordinary end)-actual;
    return jsonb_build_object('billId',b.id,'stayId',o.id,'orgId',company,'revision',md5(rev||state||credit::text),'state',state,
     'posted',exists(select from nivaops_review.extension_decisions d where d.bill=b.id and d.posted_at is not null),'received',actual,'grossReceived',gross_received,'refunded',refunded,'hasReceiptHistory',locked,'starts',begin_day,'ends',end_day,'pricingMonthlyPaise',((o.monthly_rent-case when coalesce(o.extension_no_food,false) then 2000 else 0 end)*100)::bigint,'pricingDailyPaise',case when o.extension_daily_rate is not null then o.extension_daily_rate::bigint*100 end,'extensionGross',gross,'depositHeld',deposit,'approvedCredit',credit,'extensionNet',gross-credit,
     'renewalBalance',ordinary-actual,'extensionBalance',gross-credit-actual,'signedBalance',balance,
     'due',greatest(0,balance),'refund',greatest(0,-balance),'review',false,'ordinaryActionAllowed',false);
   end if;
   state:='provisional';
 end if;
 return jsonb_build_object('billId',b.id,'stayId',o.id,'orgId',company,'revision',rev,'state',state,
   'received',actual,'grossReceived',gross_received,'refunded',refunded,'hasReceiptHistory',locked,'starts',begin_day,'ends',end_day,'pricingMonthlyPaise',((o.monthly_rent-case when coalesce(o.extension_no_food,false) then 2000 else 0 end)*100)::bigint,'pricingDailyPaise',case when o.extension_daily_rate is not null then o.extension_daily_rate::bigint*100 end,'extensionGross',gross,'depositHeld',deposit,'approvedCredit',0,'extensionNet',gross,
   'renewalBalance',ordinary-actual,'extensionBalance',gross-actual,'signedBalance',null,'due',null,'refund',null,'review',true,'ordinaryActionAllowed',false);
end $$;
revoke all on function nivaops_review.early_extension_projection(uuid),nivaops_review.extension_ref_key(text) from public,anon,authenticated,service_role;

create function public.stayb_extension_projection_snapshot(bill_ids uuid[])
 returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r record; item jsonb; confirmed uuid[]:='{}'; results jsonb:='[]';
begin
 if auth.uid() is null or bill_ids is null or cardinality(bill_ids)>2000 or
    cardinality(bill_ids)<>(select count(distinct id) from unnest(bill_ids) as u(id)) then
   raise exception 'Bill snapshot unavailable.';
 end if;
 for r in
   select b.id,b.property_id,p.organization_id as org
   from public.payment_records b join public.properties p on p.id=b.property_id
   where b.id=any(bill_ids) order by b.id
 loop
   if not public.is_property_member(r.property_id) or not public.finance_allowed(r.org,'collections') then
     raise exception 'Bill snapshot unavailable.';
   end if;
   confirmed:=array_append(confirmed,r.id);
   item:=nivaops_review.early_extension_projection(r.id);
   if item is not null then results:=results||jsonb_build_array(item); end if;
 end loop;
 if cardinality(confirmed)<>cardinality(bill_ids) then raise exception 'Bill snapshot unavailable.'; end if;
 return jsonb_build_object('verified_bill_ids',to_jsonb(confirmed),'projections',results);
end $$;
revoke all on function public.stayb_extension_projection_snapshot(uuid[]) from public,anon,service_role;
grant execute on function public.stayb_extension_projection_snapshot(uuid[]) to authenticated;

-- Shared reference and period locks, matching checked_rent_payment and finance_period.
create function public.stayb_record_extension_early_receipt(request jsonb)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare
 bill_id uuid:= (request->>'billId')::uuid; stay_id uuid:= (request->>'stayId')::uuid;
 org_id uuid:= (request->>'orgId')::uuid; attempt uuid:= (request->>'id')::uuid;
 receipt_day date:= (request->>'date')::date; money numeric:= (request->>'amount')::numeric;
 mode text:= request->>'method'; ref text:= trim(coalesce(request->>'reference','')); why text:=trim(coalesce(request->>'reason',''));
 key text; projection jsonb; b public.payment_records%rowtype; o public.occupancies%rowtype;
 existing nivaops_review.extension_early_receipts%rowtype; company uuid; period_id bigint;
begin
 if auth.uid() is null or not coalesce(public.is_org_owner(org_id),false) then raise exception 'Owner access required.'; end if;
 -- Read immutable identity first, then lock occupancy followed by bill (checkout/generator order).
 select * into b from public.payment_records where id=bill_id;
 if not found or b.occupancy_id<>stay_id or not public.is_property_member(b.property_id) then raise exception 'Bill unavailable.'; end if;
 select organization_id into company from public.properties where id=b.property_id;
 if company is distinct from org_id then raise exception 'Bill unavailable.'; end if;
 select * into strict o from public.occupancies where id=stay_id for update;
 select * into strict b from public.payment_records where id=bill_id and occupancy_id=stay_id for update;
 if b.property_id<>o.property_id or b.tenant_id<>o.tenant_id or not exists(select 1 from public.properties p where p.id=b.property_id and p.organization_id=org_id) then raise exception 'Stay changed.'; end if;
 -- Exact same reviewed payload replay only. Duplicate UUID on another bill cannot be reused.
 select * into existing from nivaops_review.extension_early_receipts where id=attempt;
 if found then
   if existing.bill=bill_id and existing.org=org_id and existing.reviewed_request=request then
     return nivaops_review.early_extension_projection(bill_id);
   end if;
   raise exception 'Receipt attempt already used. Review existing record.';
 end if;
 if not exists(select 1 from nivaops_review.extension_rollout_gate where singleton and receipt_enabled) then raise exception 'Extension receipt recording is not enabled.'; end if;
 if attempt is null or money is null or money<=0 or money<>trunc(money) or money>9007199254740991 or
   receipt_day is null or receipt_day not between date '2026-12-01' and (now() at time zone 'Asia/Kolkata')::date
   or mode is null or mode not in ('upi','cash','bank') or length(ref)>100 or length(why) not between 1 and 500
   or request->'actualReceiptConfirmed' is distinct from 'true'::jsonb then raise exception 'Verify actual receipt details.'; end if;
 projection:=nivaops_review.early_extension_projection(bill_id);
 if projection is null or coalesce((projection->>'posted')::boolean,false) or projection->>'holdReason' is not null or projection->>'revision' is distinct from request->>'expectedRevision' or
   (projection->>'received')::bigint is distinct from (request->>'expectedReceived')::bigint or
   o.status<>'active' or o.end_date is not null or b.status<>'unpaid' or b.paid_at is not null or b.amount_collected is not null
   or b.partial_total<>0 or b.installments<>'[]'::jsonb or b.payment_link_id is not null or b.payment_link is not null
   or exists(select 1 from nivaops_review.extension_provider_claims c where c.bill=bill_id)
 then raise exception 'Bill or notice changed. Refresh and review.'; end if;
 if projection->>'state'<>'provisional' and money>coalesce((projection->>'due')::bigint,0) then raise exception 'Bill or notice changed. Check balance.';end if;
 if money>greatest((projection->>'renewalBalance')::bigint,(projection->>'extensionBalance')::bigint) then raise exception 'Amount exceeds both provisional balances.';end if;
 key:=nivaops_review.extension_ref_key(ref);
 if key<>'' then
   perform pg_advisory_xact_lock(hashtextextended(org_id::text||':'||key,812));
   if exists(select 1 from nivaops_review.extension_early_receipts e where e.org=org_id and e.reference_key=key)
     or exists(select 1 from nivaops_review.extension_actual_refunds e where e.org=org_id and e.reference_key=key)
     or exists(select 1 from nivaops_review.extension_receipt_corrections e where e.org=org_id and e.reference_key=key)
     or exists(select 1 from public.payment_records p join public.properties pr on pr.id=p.property_id where pr.organization_id=org_id and
        ((p.status='paid' and nivaops_review.extension_ref_key(p.receipt_reference)=key) or exists(select 1 from jsonb_array_elements(p.installments) x where nivaops_review.extension_ref_key(x->>'reference')=key)))
   then raise exception 'Receipt reference already recorded.'; end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(org_id::text,512));
 select seq into period_id from nivaops_review.period_events where org=org_id and ym=to_char(receipt_day,'YYYY-MM') order by seq desc limit 1;
 if exists(select 1 from nivaops_review.period_events where seq=period_id and closed) then raise exception 'Receipt month is closed.'; end if;
 insert into nivaops_review.extension_early_agreements(bill,stay,org,property,tenant,bill_month,starts,ends,ordinary_gross,extension_gross,held_deposit,actor)
 values(b.id,o.id,org_id,b.property_id,b.tenant_id,b.month,o.extension_from,o.notice_end_date,
   (projection->>'renewalBalance')::bigint+(projection->>'received')::bigint,(projection->>'extensionGross')::bigint,(projection->>'depositHeld')::bigint,auth.uid())
 on conflict(bill) do nothing;
 insert into nivaops_review.extension_early_receipts(id,bill,org,amount,receipt_date,method,reference,reference_key,reason,actor,reviewed_request)
 values(attempt,bill_id,org_id,money::bigint,receipt_day,mode,ref,key,why,auth.uid(),request);
 if period_id is not null then
   insert into nivaops_review.reopened_changes(event_seq,actor,source_table,action,after_values)
   values(period_id,auth.uid(),'extension_early_receipts','INSERT',jsonb_build_object('id',attempt,'bill',bill_id,'amount_paise',money,'date',receipt_day,'method',mode));
 end if;
 return nivaops_review.early_extension_projection(bill_id);
end $$;
revoke all on function public.stayb_record_extension_early_receipt(jsonb) from public,anon,service_role;
grant execute on function public.stayb_record_extension_early_receipt(jsonb) to authenticated;

-- Server-side fence for old clients. The future dedicated finalize/renew/undo
-- transaction must replace these conservative hard blocks atomically.
create function nivaops_review.guard_early_extension_bill() returns trigger
 language plpgsql security definer set search_path='' as $$
declare key text; company uuid; x jsonb;
begin
 if tg_op='UPDATE' and exists(select from nivaops_review.extension_early_agreements a join nivaops_review.extension_decisions d using(bill)
    where a.stay=old.occupancy_id and d.posting and old.status='unpaid' and new.status='paid'
      and (a.bill=old.id or (old.month>a.bill_month and new.amount=0))) then return new;end if;
 if tg_op<>'INSERT' and exists(select 1 from nivaops_review.extension_early_agreements a where a.stay=old.occupancy_id and old.month>=a.bill_month and (old.id=a.bill or not exists(select from nivaops_review.extension_decisions d where d.bill=a.bill and d.posted_at is not null))) then
   raise exception 'Linked extension: use dedicated settlement review; ordinary bill is frozen.';
 end if;
 if tg_op='UPDATE' and exists(select from nivaops_review.extension_rollout_gate where singleton and receipt_enabled)
   and nivaops_review.early_extension_projection(old.id) is not null then
   raise exception 'Use dedicated extension review before collecting.';
 end if;
 if tg_op<>'INSERT' and EXISTS(select 1 from nivaops_review.extension_provider_claims c where c.bill=old.id)
   and old.payment_link_id is null then
   if tg_op='DELETE' then raise exception 'Provider outcome pending; review before changing bill.'; end if;
   -- Do not allow a cash receipt or amount change to race the provider request.
   if new.payment_link_id is null or new.payment_link is null or
     (to_jsonb(old)-'payment_link'-'payment_link_id') is distinct from (to_jsonb(new)-'payment_link'-'payment_link_id')
   then raise exception 'Provider outcome pending; review before changing bill.'; end if;
 end if;
 if tg_op='DELETE' then return old; end if;
 if exists(select 1 from nivaops_review.extension_early_agreements a where a.stay=new.occupancy_id and new.month>=a.bill_month and not exists(select from nivaops_review.extension_decisions d where d.bill=a.bill and d.posted_at is not null)) then
   -- Allow generation of an untouched ordinary placeholder only. Never stamp cash
   -- or move an ordinary historical row into a frozen linked cycle.
   if tg_op='UPDATE' or new.status<>'unpaid' or new.partial_total<>0 or new.installments<>'[]'::jsonb
     or new.paid_at is not null or new.amount_collected is not null or new.payment_link_id is not null or new.payment_link is not null
   then raise exception 'Linked extension ordinary bill is frozen.'; end if;
 end if;
 -- Legacy direct collection and checked_rent_payment share the receipt reference
 -- namespace with the new ledger, not merely a UI warning.
 select organization_id into company from public.properties where id=new.property_id;
 if new.status='paid' and (tg_op='INSERT' or old.status<>'paid' or new.receipt_reference is distinct from old.receipt_reference) then
   key:=nivaops_review.extension_ref_key(new.receipt_reference);
   if key<>'' then perform pg_advisory_xact_lock(hashtextextended(company::text||':'||key,812));
     if exists(select 1 from nivaops_review.extension_early_receipts r where r.org=company and r.reference_key=key)
       or exists(select from nivaops_review.extension_receipt_corrections r where r.org=company and r.reference_key=key)
       or exists(select from nivaops_review.extension_actual_refunds r where r.org=company and r.reference_key=key)
       then raise exception 'Reference already belongs to an extension receipt.';end if;
   end if;
 end if;
 if tg_op='INSERT' or new.installments is distinct from old.installments then
  for x in select value from jsonb_array_elements(new.installments) where tg_op='INSERT' or not old.installments @> jsonb_build_array(value) loop
   key:=nivaops_review.extension_ref_key(x->>'reference');
   if key<>'' then perform pg_advisory_xact_lock(hashtextextended(company::text||':'||key,812));
     if exists(select 1 from nivaops_review.extension_early_receipts r where r.org=company and r.reference_key=key)
       or exists(select from nivaops_review.extension_receipt_corrections r where r.org=company and r.reference_key=key)
       or exists(select from nivaops_review.extension_actual_refunds r where r.org=company and r.reference_key=key)
       then raise exception 'Reference already belongs to an extension receipt.';end if;
   end if;
  end loop;
 end if;
 return new;
end $$;
create trigger aa_early_extension_bill_fence before insert or update or delete on public.payment_records for each row execute function nivaops_review.guard_early_extension_bill();

create function nivaops_review.guard_early_extension_stay() returns trigger
 language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and exists(select from nivaops_review.extension_departure_amendments m where m.stay=old.id and m.applying
    and old.notice_end_date=m.old_end and new.notice_end_date=m.new_end)
    and (to_jsonb(old)-'notice_end_date'-'updated_at') is not distinct from (to_jsonb(new)-'notice_end_date'-'updated_at')
 then return new;end if;

 if exists(select 1 from nivaops_review.extension_early_agreements a where a.stay=old.id and not exists(select from nivaops_review.extension_decisions d where d.bill=a.bill and (d.posting or d.posted_at is not null))) then
   if tg_op='DELETE' then raise exception 'Linked extension requires dedicated settlement review.'; end if;
   if (old.status,old.end_date,old.notice_end_date,old.extension_from,old.extension_no_food,old.extension_daily_rate,old.monthly_rent,old.rent_due_day,old.deposit_amount,old.deposit_status,old.property_id,old.tenant_id,old.start_date,old.payment_status,old.payment_date,old.paid_bill_month)
      is distinct from (new.status,new.end_date,new.notice_end_date,new.extension_from,new.extension_no_food,new.extension_daily_rate,new.monthly_rent,new.rent_due_day,new.deposit_amount,new.deposit_status,new.property_id,new.tenant_id,new.start_date,new.payment_status,new.payment_date,new.paid_bill_month)
   then raise exception 'Linked extension requires dedicated settlement review.'; end if;
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
create trigger aa_early_extension_stay_fence before update or delete on public.occupancies for each row execute function nivaops_review.guard_early_extension_stay();
revoke all on function nivaops_review.guard_early_extension_bill(),nivaops_review.guard_early_extension_stay() from public,anon,authenticated,service_role;

-- Authenticated provider claim. Edge must call BEFORE any network request, and
-- retain the claim even if provider outcome is uncertain. Does not create link.
create function public.stayb_claim_ordinary_payment_link(bill_id uuid, claim_id uuid, expected_paise bigint)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.payment_records%rowtype; company uuid; durable_claim uuid;
begin
 if claim_id is null or auth.uid() is null then raise exception 'Bill unavailable.';end if;
 select * into strict b from public.payment_records where id=bill_id for update;
 select organization_id into strict company from public.properties where id=b.property_id;
 if not public.is_property_member(b.property_id) or not public.finance_allowed(company,'collections') then raise exception 'Bill unavailable.';end if;
 if b.status<>'unpaid' or (b.amount*100)::bigint is distinct from expected_paise or expected_paise<=0
   or b.payment_link_id is not null or b.payment_link is not null
   or exists(select 1 from nivaops_review.extension_early_agreements a where a.stay=b.occupancy_id and b.month>=a.bill_month and not exists(select from nivaops_review.extension_decisions d where d.bill=a.bill and d.posted_at is not null))
   or nivaops_review.early_extension_projection(b.id) is not null then raise exception 'Bill is not eligible for a payment link.';end if;
 insert into nivaops_review.extension_provider_claims(bill,id,org,actor) values(b.id,claim_id,company,auth.uid()) on conflict do nothing;
 if found then return jsonb_build_object('id',claim_id,'created',true);end if;
 select id into strict durable_claim from nivaops_review.extension_provider_claims c where c.bill=bill_id and c.org=company;
 return jsonb_build_object('id',durable_claim,'created',false);
end $$;
revoke all on function public.stayb_claim_ordinary_payment_link(uuid,uuid,bigint) from public,anon,service_role;
grant execute on function public.stayb_claim_ordinary_payment_link(uuid,uuid,bigint) to authenticated;

-- Owner-only stable source keys for the future unified cash reader. Not itself
-- a financial report or account allocation; old source keys remain untouched.
create function public.stayb_extension_cash_audit(company uuid, first_day date,last_day date)
 returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(public.is_org_owner(company),false) or first_day is null or last_day is null or last_day<first_day then raise exception 'Owner access required.';end if;
 return coalesce((select jsonb_agg(jsonb_build_object('source_key',r.source_key,'bill_id',r.bill,'property_id',a.property,'receipt_date',r.cash_day,'amount_paise',r.amount,'method',r.method,'reference',r.reference,'reason',r.reason) order by r.cash_day,r.source_key)
 from (select 'extension:'||id::text source_key,bill,org,receipt_date as cash_day,amount,method,reference,reason from nivaops_review.extension_effective_receipts where amount>0
 union all select 'extension-refund:'||id::text,bill,org,refund_date,-amount,method,reference,reason from nivaops_review.extension_actual_refunds) r
 join nivaops_review.extension_early_agreements a on a.bill=r.bill and a.org=r.org where r.org=company and r.cash_day between first_day and last_day),'[]'::jsonb);
end $$;
revoke all on function public.stayb_extension_cash_audit(uuid,date,date) from public,anon,service_role;
grant execute on function public.stayb_extension_cash_audit(uuid,date,date) to authenticated;

create function public.stayb_decide_extension(request jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 a nivaops_review.extension_early_agreements%rowtype; prior nivaops_review.extension_decisions%rowtype;
 snapshot jsonb; choice text:=request->>'outcome'; credit bigint; balance bigint;
begin
 select * into a from nivaops_review.extension_early_agreements where bill=(request->>'billId')::uuid;
 if not found or auth.uid() is null or not coalesce(public.is_org_owner(a.org),false)
    or not coalesce(public.is_property_member(a.property),false) then raise exception 'Owner access required';end if;
 perform 1 from public.occupancies where id=a.stay and tenant_id=a.tenant and property_id=a.property and status='active' for update;
 if not found then raise exception 'Stay changed';end if;
 perform 1 from public.payment_records where id=a.bill and occupancy_id=a.stay for update;
 select * into prior from nivaops_review.extension_decisions where bill=a.bill;
 if found then
   if prior.actor=auth.uid() and prior.reviewed=request then return nivaops_review.early_extension_projection(a.bill); end if;
   raise exception 'Balance already decided';
 end if;
 if not exists(select from nivaops_review.extension_rollout_gate where singleton and receipt_enabled)
   or choice is null or choice not in ('extension','renewal') or request->'confirmed' is distinct from 'true'::jsonb
   or length(trim(coalesce(request->>'reason',''))) not between 1 and 500
   or coalesce(request->>'credit','') !~ '^[0-9]{1,12}$' then raise exception 'Review decision';end if;
 credit:=(request->>'credit')::bigint;
 if credit>least(a.extension_gross,a.held_deposit) or (credit>0 and (choice<>'extension' or credit<>a.held_deposit)) then raise exception 'Check deposit'; end if;
 snapshot:=nivaops_review.early_extension_projection(a.bill);
 balance:=(case when choice='renewal' then a.ordinary_gross else a.extension_gross-credit end)-(snapshot->>'received')::bigint;
 if snapshot->>'revision' is distinct from request->>'revision' or balance is distinct from (request->>'balance')::bigint then raise exception 'Review updated balance';end if;
 perform pg_advisory_xact_lock(hashtextextended(a.org::text,512));
 if coalesce((select closed from nivaops_review.period_events where org=a.org and ym=a.bill_month order by seq desc limit 1),false)
 then raise exception 'Bill month is closed';end if;
 insert into nivaops_review.extension_decisions(bill,actor,outcome,credit,reviewed) values(a.bill,auth.uid(),choice,credit,request);
 return nivaops_review.early_extension_projection(a.bill);
end $$;
revoke all on function public.stayb_decide_extension(jsonb) from public,anon,service_role;
grant execute on function public.stayb_decide_extension(jsonb) to authenticated;

-- Owner-only read of exact current evidence and audit history for this bill.
create function public.stayb_extension_receipt_history(p_bill uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare a nivaops_review.extension_early_agreements%rowtype;
begin
 select * into a from nivaops_review.extension_early_agreements where bill=p_bill;
 if not found or auth.uid() is null or not coalesce(public.is_org_owner(a.org),false) or not coalesce(public.is_property_member(a.property),false)
 then raise exception 'Owner access required';end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'amount',r.amount,'date',r.receipt_date,'method',r.method,'reference',r.reference,'reason',r.reason,
    'corrected',r.correction_id is not null,
    'history',(select jsonb_agg(jsonb_build_object('amount',x.amount,'date',x.receipt_date,'method',x.method,'reference',x.reference,'reason',x.reason) order by x.seq)
         from nivaops_review.extension_receipt_corrections x where x.receipt=r.id)) order by r.receipt_date,r.id)
    from nivaops_review.extension_effective_receipts r where r.bill=p_bill and r.org=a.org),'[]'::jsonb);
end $$;
revoke all on function public.stayb_extension_receipt_history(uuid) from public,anon,service_role;
grant execute on function public.stayb_extension_receipt_history(uuid) to authenticated;

-- Correct a mis-entered receipt only before settlement and before allocation
-- to a real business account. A zero amount states no payment actually happened.
-- Do not use for money actually returned. Only the explicit refund RPC records that.
create function public.stayb_correct_extension_receipt(request jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 a nivaops_review.extension_early_agreements%rowtype;
 original nivaops_review.extension_early_receipts%rowtype;
 effective nivaops_review.extension_effective_receipts%rowtype;
 prior nivaops_review.extension_receipt_corrections%rowtype;
 attempt uuid:=(request->>'id')::uuid; receipt_id uuid:=(request->>'receiptId')::uuid;
 corrected_day date:=(request->>'date')::date;
 amount numeric:=(request->>'amount')::numeric; mode text:=request->>'method';
 ref text:=trim(coalesce(request->>'reference','')); why text:=trim(coalesce(request->>'reason',''));
 key text; snapshot jsonb; period_id bigint;
begin
 select * into a from nivaops_review.extension_early_agreements where bill=(request->>'billId')::uuid;
 if not found or auth.uid() is null or not coalesce(public.is_org_owner(a.org),false)
  or not coalesce(public.is_property_member(a.property),false) or a.org is distinct from (request->>'orgId')::uuid
  or a.stay is distinct from (request->>'stayId')::uuid then raise exception 'Owner access required';end if;
 perform 1 from public.occupancies where id=a.stay and tenant_id=a.tenant and property_id=a.property for update;
 if not found then raise exception 'Stay changed';end if;
 perform 1 from public.payment_records where id=a.bill and occupancy_id=a.stay for update;
 select * into original from nivaops_review.extension_early_receipts where id=receipt_id and bill=a.bill and org=a.org;
 if not found then raise exception 'Receipt unavailable';end if;
 select * into prior from nivaops_review.extension_receipt_corrections where id=attempt;
 if found then
   if prior.receipt=receipt_id and prior.org=a.org and prior.actor=auth.uid() and prior.reviewed_request=request then return nivaops_review.early_extension_projection(a.bill);end if;
   raise exception 'Correction attempt already used';
 end if;
 if not exists(select from nivaops_review.extension_rollout_gate where singleton and receipt_enabled)
  or exists(select from nivaops_review.extension_decisions where bill=a.bill)
  or exists(select from nivaops_review.extension_actual_refunds where bill=a.bill)
 then raise exception 'Correction requires unfinalized receipt review';end if;
 select * into strict effective from nivaops_review.extension_effective_receipts where id=receipt_id;
 snapshot:=nivaops_review.early_extension_projection(a.bill);
 if request->'incorrectEntryConfirmed' is distinct from 'true'::jsonb or attempt is null
  or amount is null or amount<0 or amount<>trunc(amount)
  or amount+(snapshot->>'received')::bigint-effective.amount>greatest(a.ordinary_gross,a.extension_gross)
  or snapshot->>'revision' is distinct from request->>'expectedRevision'
  or effective.amount is distinct from (request->>'expectedAmount')::bigint
  or corrected_day is null or corrected_day not between date '2026-12-01' and (now() at time zone 'Asia/Kolkata')::date
  or mode is null or mode not in ('upi','cash','bank') or length(why) not between 1 and 500 or length(ref)>100
  or (amount=0 and request->'noMoneyReceivedConfirmed' is distinct from 'true'::jsonb)
 then raise exception 'Verify correction and actual receipts';end if;
 key:=nivaops_review.extension_ref_key(ref);
 if key<>'' then
   perform pg_advisory_xact_lock(hashtextextended(a.org::text||':'||key,812));
   if exists(select from nivaops_review.extension_early_receipts r where r.org=a.org and r.reference_key=key and r.id<>receipt_id)
    or exists(select from nivaops_review.extension_receipt_corrections r where r.org=a.org and r.reference_key=key and r.receipt<>receipt_id)
    or exists(select from nivaops_review.extension_actual_refunds r where r.org=a.org and r.reference_key=key)
    or exists(select from public.payment_records p join public.properties pr on pr.id=p.property_id where pr.organization_id=a.org and
      ((p.status='paid' and nivaops_review.extension_ref_key(p.receipt_reference)=key) or exists(select from jsonb_array_elements(p.installments) x where nivaops_review.extension_ref_key(x->>'reference')=key)))
   then raise exception 'Reference already recorded';end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(a.org::text,512));
 if exists(select from nivaops_review.money_allocations x where x.company=a.org and x.source_key='extension:'||receipt_id::text)
 then raise exception 'Allocated receipt requires separate reconciliation review';end if;
 if exists(select from (select distinct on(ym) closed from nivaops_review.period_events where org=a.org and ym in
   (to_char(effective.receipt_date,'YYYY-MM'),to_char(corrected_day,'YYYY-MM')) order by ym,seq desc) p where closed)
 then raise exception 'Receipt month is closed';end if;
 insert into nivaops_review.extension_receipt_corrections(id,receipt,org,amount,receipt_date,method,reference,reference_key,reason,actor,reviewed_request)
 values(attempt,receipt_id,a.org,amount::bigint,corrected_day,mode,ref,key,why,auth.uid(),request);
 for period_id in select seq from (select distinct on(ym) seq from nivaops_review.period_events where org=a.org and ym in
  (to_char(effective.receipt_date,'YYYY-MM'),to_char(corrected_day,'YYYY-MM')) order by ym,seq desc) p loop
  insert into nivaops_review.reopened_changes(event_seq,actor,source_table,action,after_values)
  values(period_id,auth.uid(),'extension_receipt_corrections','INSERT',jsonb_build_object('id',attempt,'receipt',receipt_id,'old_amount_paise',effective.amount,'amount_paise',amount,'old_date',effective.receipt_date,'date',corrected_day));
 end loop;
 return nivaops_review.early_extension_projection(a.bill);
end $$;
revoke all on function public.stayb_correct_extension_receipt(jsonb) from public,anon,service_role;
grant execute on function public.stayb_correct_extension_receipt(jsonb) to authenticated;

-- Confirm a shorter actual departure date with a fresh settlement calculation.
-- This does NOT check out the resident or send money. If a decision exists,
-- owner explicitly reviews the new extension charge and chooses deposit credit.
create function public.stayb_revise_extension_departure(request jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a nivaops_review.extension_early_agreements%rowtype;
 o public.occupancies%rowtype; d nivaops_review.extension_decisions%rowtype;
 prior nivaops_review.extension_departure_amendments%rowtype;
 attempt uuid:=(request->>'id')::uuid; departure date:=(request->>'departure')::date;
 credit bigint; new_gross bigint; snapshot jsonb; had_decision boolean;
begin
 select * into a from nivaops_review.extension_early_agreements where bill=(request->>'billId')::uuid;
 if not found or auth.uid() is null or not coalesce(public.is_org_owner(a.org),false)
  or not coalesce(public.is_property_member(a.property),false) or a.org is distinct from (request->>'orgId')::uuid
  or a.stay is distinct from (request->>'stayId')::uuid then raise exception 'Owner access required';end if;
 select * into strict o from public.occupancies where id=a.stay and tenant_id=a.tenant and property_id=a.property for update;
 perform 1 from public.payment_records where id=a.bill and occupancy_id=a.stay for update;
 select * into prior from nivaops_review.extension_departure_amendments where id=attempt;
 if found then
  if prior.bill=a.bill and prior.actor=auth.uid() and prior.reviewed_request=request then return nivaops_review.early_extension_projection(a.bill);end if;
  raise exception 'Departure revision already used';
 end if;
 -- Re-read agreement only after row locks, never trust the first unlocked read.
 select * into strict a from nivaops_review.extension_early_agreements where bill=a.bill for update;
 select * into d from nivaops_review.extension_decisions where bill=a.bill for update;
 had_decision:=found;
 snapshot:=nivaops_review.early_extension_projection(a.bill);
 if attempt is null or not exists(select from nivaops_review.extension_rollout_gate where singleton and receipt_enabled)
  or o.status<>'active' or o.end_date is not null or o.notice_end_date is distinct from a.ends or o.extension_from is distinct from a.starts
  or snapshot->>'revision' is distinct from request->>'expectedRevision'
  or request->'physicalDepartureConfirmed' is distinct from 'true'::jsonb
  or departure is null or departure<=a.starts or departure>=a.ends or departure>(now() at time zone 'Asia/Kolkata')::date
  or length(trim(coalesce(request->>'reason',''))) not between 1 and 500
  or (had_decision and d.posted_at is not null)
  or exists(select from nivaops_review.extension_actual_refunds where bill=a.bill)
 then raise exception 'Verify the earlier physical departure and current settlement';end if;
 new_gross:=(round(case when o.extension_daily_rate is not null then o.extension_daily_rate*(departure-a.starts)
   else (o.monthly_rent-case when coalesce(o.extension_no_food,false) then 2000 else 0 end)*(departure-a.starts)/30 end)*100)::bigint;
 if new_gross<0 or new_gross>a.extension_gross or (request->>'expectedGross')::bigint is distinct from new_gross then raise exception 'Review the revised stay charge';end if;
 credit:=coalesce((request->>'credit')::bigint,0);
 if (not had_decision and credit<>0) or credit<0 or credit>least(new_gross,a.held_deposit) or (credit<>0 and credit<>a.held_deposit)
   or (had_decision and request->'confirmRevisedDecision' is distinct from 'true'::jsonb)
 then raise exception 'Review the deposit choice and revised decision';end if;
 perform pg_advisory_xact_lock(hashtextextended(a.org::text,512));
 if exists(select from (select distinct on(ym) closed from nivaops_review.period_events where org=a.org
   and ym in(a.bill_month,to_char(a.ends,'YYYY-MM'),to_char(departure,'YYYY-MM')) order by ym,seq desc) p where closed)
 then raise exception 'Settlement period closed';end if;
 insert into nivaops_review.extension_departure_amendments(id,bill,stay,org,old_end,new_end,old_gross,new_gross,old_decision,new_credit,actor,applying,reviewed_request)
 values(attempt,a.bill,a.stay,a.org,a.ends,departure,a.extension_gross,new_gross,case when had_decision then to_jsonb(d) end,credit,auth.uid(),true,request);
 update public.occupancies set notice_end_date=departure where id=a.stay and notice_end_date=a.ends and status='active';
 if not found then raise exception 'Stay changed';end if;
 update nivaops_review.extension_early_agreements set ends=departure,extension_gross=new_gross where bill=a.bill;
 if had_decision then update nivaops_review.extension_decisions set outcome='extension',credit=(request->>'credit')::bigint where bill=a.bill;end if;
 update nivaops_review.extension_departure_amendments set applying=false where id=attempt;
 return nivaops_review.early_extension_projection(a.bill);
end $$;
revoke all on function public.stayb_revise_extension_departure(jsonb) from public,anon,service_role;
grant execute on function public.stayb_revise_extension_departure(jsonb) to authenticated;

-- Record money explicitly verified as already returned. No gateway/bank call.
-- Preserve the original receipt, prevent refunding a provisional estimate,
-- and lock the stay, bill, decision, period and reference before accepting cash evidence.
create function public.stayb_record_extension_refund(request jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 a nivaops_review.extension_early_agreements%rowtype;
 d nivaops_review.extension_decisions%rowtype;
 prior nivaops_review.extension_actual_refunds%rowtype;
 attempt uuid:=(request->>'id')::uuid;
 refund_day date:=(request->>'date')::date;
 amount numeric:=(request->>'amount')::numeric;
 mode text:=request->>'method';
 ref text:=trim(coalesce(request->>'reference',''));
 why text:=trim(coalesce(request->>'reason',''));
 key text; snapshot jsonb; period_id bigint;
begin
 select * into a from nivaops_review.extension_early_agreements where bill=(request->>'billId')::uuid;
 if not found or auth.uid() is null or not coalesce(public.is_org_owner(a.org),false)
   or not coalesce(public.is_property_member(a.property),false)
   or a.org is distinct from (request->>'orgId')::uuid or a.stay is distinct from (request->>'stayId')::uuid
 then raise exception 'Owner access required';end if;
 perform 1 from public.occupancies where id=a.stay and property_id=a.property and tenant_id=a.tenant for update;
 if not found then raise exception 'Stay changed';end if;
 perform 1 from public.payment_records where id=a.bill and occupancy_id=a.stay for update;
 select * into prior from nivaops_review.extension_actual_refunds where id=attempt;
 if found then
   if prior.bill=a.bill and prior.org=a.org and prior.actor=auth.uid() and prior.reviewed_request=request
   then return nivaops_review.early_extension_projection(a.bill);end if;
   raise exception 'Refund attempt already used';
 end if;
 select * into d from nivaops_review.extension_decisions where bill=a.bill for update;
 if not found or d.posted_at is not null or not exists(select from nivaops_review.extension_rollout_gate where singleton and receipt_enabled)
 then raise exception 'Unposted confirmed decision required';end if;
 snapshot:=nivaops_review.early_extension_projection(a.bill);
 if request->'actualRefundConfirmed' is distinct from 'true'::jsonb or attempt is null
   or amount is null or amount<=0 or amount<>trunc(amount) or amount>coalesce((snapshot->>'refund')::bigint,0)
   or snapshot->>'revision' is distinct from request->>'expectedRevision'
   or (snapshot->>'refund')::bigint is distinct from (request->>'expectedRefund')::bigint
   or refund_day is null or refund_day>(now() at time zone 'Asia/Kolkata')::date
   or refund_day<(select max(r.receipt_date) from nivaops_review.extension_effective_receipts r where r.bill=a.bill and r.amount>0)
   or mode is null or mode not in ('upi','cash','bank')
   or length(why) not between 1 and 500 or length(ref)>100
   or (mode in ('upi','bank') and length(ref)=0)
 then raise exception 'Verify actual refund and remaining balance';end if;
 key:=nivaops_review.extension_ref_key(ref);
 if key<>'' then
   perform pg_advisory_xact_lock(hashtextextended(a.org::text||':'||key,812));
   if exists(select from nivaops_review.extension_actual_refunds r where r.org=a.org and r.reference_key=key)
   or exists(select from nivaops_review.extension_early_receipts r where r.org=a.org and r.reference_key=key)
   or exists(select from nivaops_review.extension_receipt_corrections r where r.org=a.org and r.reference_key=key)
   then raise exception 'Reference already recorded';end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(a.org::text,512));
 select seq into period_id from nivaops_review.period_events where org=a.org and ym=to_char(refund_day,'YYYY-MM') order by seq desc limit 1;
 if exists(select from nivaops_review.period_events where seq=period_id and closed)
 then raise exception 'Refund month is closed';end if;
 insert into nivaops_review.extension_actual_refunds(id,bill,org,amount,refund_date,method,reference,reference_key,reason,actor,reviewed_request)
 values(attempt,a.bill,a.org,amount::bigint,refund_day,mode,ref,key,why,auth.uid(),request);
 if period_id is not null then
   insert into nivaops_review.reopened_changes(event_seq,actor,source_table,action,after_values)
   values(period_id,auth.uid(),'extension_actual_refunds','INSERT',jsonb_build_object('id',attempt,'bill',a.bill,'amount_paise',amount,'date',refund_day,'method',mode));
 end if;
 return nivaops_review.early_extension_projection(a.bill);
end $$;
revoke all on function public.stayb_record_extension_refund(jsonb) from public,anon,service_role;
grant execute on function public.stayb_record_extension_refund(jsonb) to authenticated;

-- Close only against exact evidence. The transient posting flag is private,
-- held under row locks, and rolls back with the transaction on failure.
create function public.stayb_post_extension(p_bill uuid,p_revision text,p_confirmed boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare a nivaops_review.extension_early_agreements; d nivaops_review.extension_decisions;
 o public.occupancies; p jsonb; last_receipt date; locked_bed uuid; today date:=(now() at time zone 'Asia/Kolkata')::date;
begin
 select * into strict a from nivaops_review.extension_early_agreements where bill=p_bill;
 if auth.uid() is null or p_confirmed is not true or not coalesce(public.is_org_owner(a.org),false)
  or not coalesce(public.is_property_member(a.property),false) then raise exception 'Owner confirmation required';end if;
 -- Match reservation lock order before taking the finance period lock.
 select bed_id into strict locked_bed from public.occupancies where id=a.stay;
 perform 1 from public.beds where id=locked_bed for update;
 select * into strict o from public.occupancies where id=a.stay and tenant_id=a.tenant and property_id=a.property for update;
 if locked_bed is distinct from o.bed_id then raise exception 'Placement changed. Refresh.';end if;
 perform 1 from public.payment_records where occupancy_id=o.id and month>=a.bill_month order by month for update;
 select * into strict d from nivaops_review.extension_decisions where bill=p_bill for update;
 if d.posted_at is not null then return p_bill;end if;
 p:=nivaops_review.early_extension_projection(p_bill);
 if o.status<>'active' or o.notice_end_date is distinct from a.ends or o.extension_from is distinct from a.starts
  or p_revision is distinct from p->>'revision' or (p->>'signedBalance')::bigint is distinct from 0
  or not exists(select from nivaops_review.extension_rollout_gate where singleton and receipt_enabled)
 then raise exception 'Review balance, dates and verified receipts';end if;
 perform pg_advisory_xact_lock(hashtextextended(a.org::text,512));
 if exists(select 1 from (select distinct on(ym) closed from nivaops_review.period_events where org=a.org
    and ym in (a.bill_month,to_char(today,'YYYY-MM'),to_char(a.ends,'YYYY-MM')) order by ym,seq desc) x where closed)
 then raise exception 'Settlement period closed';end if;
 update nivaops_review.extension_decisions set posting=true where bill=p_bill;
 if d.outcome='extension' then
   if today<a.ends then raise exception 'Confirm physical departure on or after agreed date';end if;
   perform public.checkout_stay(o.id,o.tenant_id,a.ends,case when d.credit>0 then 'adjusted' else 'later' end,
     a.starts,o.extension_no_food,(a.extension_gross-d.credit)::numeric/100,'Other',null,null,null,o.monthly_rent,o.deposit_amount);
 else
   -- Cancelling a notice must not displace an existing incoming reservation.

   if exists(select from public.bookings where bed_id=o.bed_id and status='pending') then
     raise exception 'Incoming bed booking requires management resolution before renewal';end if;
   select max(r.receipt_date) into last_receipt from nivaops_review.extension_effective_receipts r where r.bill=p_bill and r.amount>0;
   if last_receipt is null then raise exception 'Verified receipt date required';end if;
   update public.payment_records set status='paid',amount_collected=amount,paid_at=last_receipt::timestamp at time zone 'Asia/Kolkata',receipt_method='Other'
     where id=p_bill and status='unpaid' and amount*100=a.ordinary_gross and partial_total=0;
   if not found then raise exception 'Renewal changed';end if;
   update public.occupancies set notice_end_date=null,extension_from=null,extension_daily_rate=null,extension_no_food=false,
     payment_status='Paid',payment_date=last_receipt,paid_bill_month=a.bill_month
     where id=o.id and status='active';
 end if;
 update nivaops_review.extension_decisions set posting=false,posted_at=clock_timestamp(),posted_by=auth.uid() where bill=p_bill;
 return p_bill;
end $$;
revoke all on function public.stayb_post_extension(uuid,text,boolean) from public,anon,service_role;
grant execute on function public.stayb_post_extension(uuid,text,boolean) to authenticated;

-- StayB verified extension settlements. Controlled separately by the owner receipt gate.
create or replace function nivaops_review.money_sources(p_company uuid)
returns table(source_key text,day date,value numeric,kind text,label text,method text,reference text)
language sql stable security definer set search_path='' as $$
 with props as(select id,name from public.properties where organization_id=p_company and not coalesce(is_demo,false)),
 bills as(select b.*,p.name property_name,t.name tenant_name from public.payment_records b join props p on p.id=b.property_id left join public.tenants t on t.id=b.tenant_id),
 stays as(select o.*,p.name property_name,t.name tenant_name from public.occupancies o join props p on p.id=o.property_id left join public.tenants t on t.id=o.tenant_id where exists(select from nivaops_review.reconciliation a where a.source_id=o.id and a.action='admission'))
 select 'rent:'||b.id,(b.paid_at at time zone 'Asia/Kolkata')::date,coalesce(b.amount_collected,b.amount),'rent',coalesce(b.tenant_name,'Rent')||' · '||b.month,b.receipt_method,b.receipt_reference::text from bills b where b.status='paid' and not exists(select from nivaops_review.extension_early_agreements a where a.bill=b.id) and b.paid_at is not null and coalesce(b.amount_collected,b.amount)>0
 union all
 select 'partial:'||b.id||':'||coalesce(x.item->>'id',x.ord::text),((x.item->>'at')::timestamptz at time zone 'Asia/Kolkata')::date,(x.item->>'amount')::numeric,'rent',coalesce(b.tenant_name,'Rent')||' · '||b.month||' partial',x.item->>'method',x.item->>'reference' from bills b cross join lateral jsonb_array_elements(b.installments) with ordinality x(item,ord) where (x.item->>'amount')::numeric>0
 union all
 -- Verified early rent-extension money is cash on its ACTUAL receipt date.
 -- Original ordinary bill and partial keys remain unchanged.
 select 'extension:'||r.id::text,r.receipt_date,r.amount::numeric/100,'rent',
   coalesce(b.tenant_name,'Rent')||' · '||b.month||' extension receipt',
   case r.method when 'upi' then 'UPI' when 'bank' then 'Bank transfer' else 'Cash' end,
   nullif(r.reference,'')
 from nivaops_review.extension_effective_receipts r
 join nivaops_review.extension_early_agreements a on a.bill=r.bill and a.org=r.org
 join bills b on b.id=a.bill and b.occupancy_id=a.stay and b.property_id=a.property and b.tenant_id=a.tenant
 where r.org=p_company and r.amount>0
 union all
 select 'extension-refund:'||r.id::text,r.refund_date,-r.amount::numeric/100,'extension_refund',
   coalesce(b.tenant_name,'Rent')||' · '||b.month||' extension overpayment refund',
   case r.method when 'upi' then 'UPI' when 'bank' then 'Bank transfer' else 'Cash' end,
   nullif(r.reference,'')
 from nivaops_review.extension_actual_refunds r
 join nivaops_review.extension_early_agreements a on a.bill=r.bill and a.org=r.org
 join bills b on b.id=a.bill and b.occupancy_id=a.stay and b.property_id=a.property and b.tenant_id=a.tenant
 where r.org=p_company
 union all
 select 'advance:'||b.id||':'||x.ord,((x.item->>'recorded_at')::timestamptz at time zone 'Asia/Kolkata')::date,(x.item->>'amount')::numeric,'booking_advance',b.name||' · Booking advance',x.item->>'method',x.item->>'reference' from public.bookings b join props p on p.id=b.property_id cross join lateral jsonb_array_elements(b.advance_history) with ordinality x(item,ord)
 where (x.item->>'amount')::numeric>0 and not exists(select from nivaops_review.reconciliation a where a.source_id=b.id and a.action='test_booking')
 union all
 select 'income:'||i.id,i.date,i.amount,'other_income',coalesce(nullif(i.name,''),nullif(i.category,''),'Other income'),i.short_stay_receipt_method,i.short_stay_receipt_reference::text from public.income_records i join props p on p.id=i.property_id where i.organization_id=p_company and i.reversed_at is null and i.amount>0
 union all
 select 'fee:'||s.id,s.start_date,s.admission_fee,'admission_fee',coalesce(s.tenant_name,'Tenant')||' · Admission fee',null,null from stays s where s.admission_fee>0
 union all
 select 'deposit:'||s.id,s.start_date,s.deposit_amount,'deposit_received',coalesce(s.tenant_name,'Tenant')||' · Deposit',null,null from stays s where s.deposit_amount>0
 union all
 select 'expense:'||e.id,e.expense_date,-e.amount,case when exists(select from public.bookings z where z.refund_expense_id=e.id) then 'booking_refund' else e.category end,coalesce(nullif(e.description,''),e.category),e.payment_method,e.payment_reference::text
 from public.expenses e where e.organization_id=p_company and (e.property_id in(select id from props) or (e.property_id is null and e.is_shared)) and e.reversed_at is null and e.amount>0
$$;
revoke all on function nivaops_review.money_sources(uuid) from public,anon,authenticated;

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
