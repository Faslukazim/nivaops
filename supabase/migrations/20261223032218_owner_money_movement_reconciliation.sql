-- Owner-approved money movements and account reconciliation; no transaction data is seeded.
create table nivaops_review.money_accounts (
 id uuid primary key, company uuid not null references public.organizations(id), label text not null,
 kind text not null check(kind in ('bank','cash','clearing')), opened_on date not null,
 opening_balance numeric(14,2) not null, created_by uuid not null, created_at timestamptz not null default now(),
 check(length(btrim(label)) between 2 and 80)
);
create unique index money_account_label on nivaops_review.money_accounts(company,lower(label));
create table nivaops_review.money_loans (
 id uuid primary key, company uuid not null references public.organizations(id), label text not null,
 opened_on date not null, opening_principal numeric(14,2) not null check(opening_principal>=0),
 reference text, created_by uuid not null, created_at timestamptz not null default now()
);
create unique index money_loan_label on nivaops_review.money_loans(company,lower(label));
create table nivaops_review.money_movements (
 id uuid primary key, company uuid not null references public.organizations(id), day date not null,
 kind text not null check(kind in ('owner_funding','owner_withdrawal','loan_received','loan_repayment','account_transfer')),
 amount numeric(14,2) not null check(amount>0),
 from_account uuid references nivaops_review.money_accounts(id), to_account uuid references nivaops_review.money_accounts(id),
 loan uuid references nivaops_review.money_loans(id), principal numeric(14,2) not null default 0 check(principal>=0),
 interest numeric(14,2) not null default 0 check(interest>=0), reference text, note text,
 created_by uuid not null, created_at timestamptz not null default now(), reversed_at timestamptz, reversal_reason text,
 check (case kind
  when 'owner_funding' then from_account is null and to_account is not null and loan is null and principal=0 and interest=0
  when 'owner_withdrawal' then from_account is not null and to_account is null and loan is null and principal=0 and interest=0
  when 'loan_received' then from_account is null and to_account is not null and loan is not null and principal=amount and interest=0
  when 'loan_repayment' then from_account is not null and to_account is null and loan is not null and principal+interest=amount
  when 'account_transfer' then from_account is not null and to_account is not null and from_account<>to_account and loan is null and principal=0 and interest=0
 end)
);
create index money_movements_company_day on nivaops_review.money_movements(company,day);
create table nivaops_review.money_allocations (
 company uuid not null references public.organizations(id), source_key text not null,
 account uuid not null references nivaops_review.money_accounts(id), updated_by uuid not null, updated_at timestamptz not null default now(),
 primary key(company,source_key)
);
create table nivaops_review.money_reconciliations (
 id uuid primary key, company uuid not null references public.organizations(id), account uuid not null references nivaops_review.money_accounts(id),
 checked_on date not null, actual_balance numeric(14,2) not null, note text, created_by uuid not null, created_at timestamptz not null default now()
);
create index money_reconciliation_account_day on nivaops_review.money_reconciliations(account,checked_on desc,created_at desc);
create table nivaops_review.money_requests (
 id uuid primary key, company uuid not null references public.organizations(id), operation text not null,payload jsonb not null,
 actor uuid not null, created_at timestamptz not null default now()
);
alter table nivaops_review.money_accounts enable row level security;
alter table nivaops_review.money_loans enable row level security;
alter table nivaops_review.money_movements enable row level security;
alter table nivaops_review.money_allocations enable row level security;
alter table nivaops_review.money_reconciliations enable row level security;
alter table nivaops_review.money_requests enable row level security;
revoke all on nivaops_review.money_accounts,nivaops_review.money_loans,nivaops_review.money_movements,nivaops_review.money_allocations,nivaops_review.money_reconciliations,nivaops_review.money_requests from public,anon,authenticated;

-- Derive, never duplicate, the same recorded cash sources as finance_period.
create or replace function nivaops_review.money_sources(p_company uuid)
returns table(source_key text,day date,value numeric,kind text,label text,method text,reference text)
language sql stable security definer set search_path='' as $$
 with props as(select id,name from public.properties where organization_id=p_company and not coalesce(is_demo,false)),
 bills as(select b.*,p.name property_name,t.name tenant_name from public.payment_records b join props p on p.id=b.property_id left join public.tenants t on t.id=b.tenant_id),
 stays as(select o.*,p.name property_name,t.name tenant_name from public.occupancies o join props p on p.id=o.property_id left join public.tenants t on t.id=o.tenant_id where exists(select from nivaops_review.reconciliation a where a.source_id=o.id and a.action='admission'))
 select 'rent:'||b.id,(b.paid_at at time zone 'Asia/Kolkata')::date,coalesce(b.amount_collected,b.amount),'rent',coalesce(b.tenant_name,'Rent')||' · '||b.month,b.receipt_method,b.receipt_reference::text from bills b where b.status='paid' and b.paid_at is not null and coalesce(b.amount_collected,b.amount)>0
 union all
 select 'partial:'||b.id||':'||coalesce(x.item->>'id',x.ord::text),((x.item->>'at')::timestamptz at time zone 'Asia/Kolkata')::date,(x.item->>'amount')::numeric,'rent',coalesce(b.tenant_name,'Rent')||' · '||b.month||' partial',x.item->>'method',x.item->>'reference' from bills b cross join lateral jsonb_array_elements(b.installments) with ordinality x(item,ord) where (x.item->>'amount')::numeric>0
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

create or replace function nivaops_review.money_owner(p_company uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.memberships m where m.organization_id=p_company and m.user_id=auth.uid() and m.role='owner')
$$;
revoke all on function nivaops_review.money_owner(uuid) from public,anon,authenticated;

create or replace function nivaops_review.money_balance(p_company uuid,p_account_id uuid,p_asof date)
returns numeric language sql stable security definer set search_path='' as $$
 select a.opening_balance
 +coalesce((select sum(s.value) from nivaops_review.money_sources(p_company) s join nivaops_review.money_allocations x on x.company=p_company and x.source_key=s.source_key where x.account=a.id and s.day between a.opened_on and p_asof),0)
 +coalesce((select sum(case when m.to_account=a.id then m.amount else 0 end - case when m.from_account=a.id then m.amount else 0 end) from nivaops_review.money_movements m where m.company=p_company and m.reversed_at is null and m.day between a.opened_on and p_asof and (m.to_account=a.id or m.from_account=a.id)),0)
 from nivaops_review.money_accounts a where a.company=p_company and a.id=p_account_id and a.opened_on<=p_asof
$$;
revoke all on function nivaops_review.money_balance(uuid,uuid,date) from public,anon,authenticated;

create or replace function nivaops_review.check_money_loan(company_id uuid,loan_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if exists(with daily as(select m.day,sum(case when m.kind='loan_received' then m.principal else -m.principal end) delta from nivaops_review.money_movements m where m.company=company_id and m.loan=loan_id and m.reversed_at is null group by m.day)
 select 1 from (select l.opening_principal+sum(d.delta) over(order by d.day) balance from daily d cross join nivaops_review.money_loans l where l.id=loan_id and l.company=company_id) x where x.balance<0)
 then raise exception 'Loan principal repayment exceeds recorded outstanding balance';end if;
end $$;
revoke all on function nivaops_review.check_money_loan(uuid,uuid) from public,anon,authenticated;

create or replace function public.money_ledger(p_company uuid,p_period text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare today date:=(now() at time zone 'Asia/Kolkata')::date; first_day date;last_day date;
begin
 if not nivaops_review.money_owner(p_company) then raise exception 'Owner access required';end if;
 if p_period is null or p_period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or p_period<'2026-12' or p_period>to_char(today,'YYYY-MM') then raise exception 'Invalid month';end if;
 first_day:=(p_period||'-01')::date;last_day:=least(today,(first_day+interval '1 month - 1 day')::date);
 return jsonb_build_object(
 'today',today,'period',p_period,
 'accounts',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'label',a.label,'kind',a.kind,'opened_on',a.opened_on,'opening_balance',a.opening_balance,'expected',nivaops_review.money_balance(p_company,a.id,today),'reconciliation',(select jsonb_build_object('day',r.checked_on,'actual',r.actual_balance,'expected',nivaops_review.money_balance(p_company,a.id,r.checked_on),'note',r.note) from nivaops_review.money_reconciliations r where r.account=a.id and r.company=p_company order by r.checked_on desc,r.created_at desc limit 1)) order by a.label) from nivaops_review.money_accounts a where a.company=p_company),'[]'::jsonb),
 'loans',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'label',l.label,'opening_principal',l.opening_principal,'opened_on',l.opened_on,'outstanding',l.opening_principal+coalesce((select sum(case when m.kind='loan_received' then m.principal else -m.principal end) from nivaops_review.money_movements m where m.loan=l.id and m.company=p_company and m.reversed_at is null and m.day<=today),0)) order by l.label) from nivaops_review.money_loans l where l.company=p_company),'[]'::jsonb),
 'movements',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'day',m.day,'kind',m.kind,'amount',m.amount,'from_account',m.from_account,'to_account',m.to_account,'loan',m.loan,'principal',m.principal,'interest',m.interest,'reference',m.reference,'note',m.note,'reversed_at',m.reversed_at,'reversal_reason',m.reversal_reason) order by m.day desc,m.created_at desc) from nivaops_review.money_movements m where m.company=p_company and m.day between first_day and last_day),'[]'::jsonb),
 'sources',coalesce((select jsonb_agg(jsonb_build_object('key',s.source_key,'day',s.day,'value',s.value,'kind',s.kind,'label',s.label,'method',s.method,'reference',s.reference,'account',x.account) order by s.day desc,s.source_key) from nivaops_review.money_sources(p_company) s left join nivaops_review.money_allocations x on x.company=p_company and x.source_key=s.source_key where s.day between first_day and last_day),'[]'::jsonb),
 'unassigned', (select jsonb_build_object('count',count(*),'incoming',coalesce(sum(s.value) filter(where s.value>0),0),'outgoing',coalesce(-sum(s.value) filter(where s.value<0),0)) from nivaops_review.money_sources(p_company) s left join nivaops_review.money_allocations x on x.company=p_company and x.source_key=s.source_key where s.day between coalesce((select min(a.opened_on) from nivaops_review.money_accounts a where a.company=p_company),first_day) and today and x.source_key is null),
 'ownerActivity', jsonb_build_object('funding',coalesce((select sum(m.amount) from nivaops_review.money_movements m where m.company=p_company and m.kind='owner_funding' and m.reversed_at is null and m.day<=today),0),'withdrawals',coalesce((select sum(m.amount) from nivaops_review.money_movements m where m.company=p_company and m.kind='owner_withdrawal' and m.reversed_at is null and m.day<=today),0)+coalesce((select -sum(s.value) from nivaops_review.money_sources(p_company) s where s.kind='owner_withdrawal' and s.day between date '2026-12-01' and today),0)),
 'legacy', (select jsonb_build_object('withdrawals',coalesce(-sum(s.value) filter(where s.kind='owner_withdrawal'),0),'loan_emi',coalesce(-sum(s.value) filter(where s.kind='loan_emi'),0)) from nivaops_review.money_sources(p_company) s where s.day between first_day and last_day),
 'closed',coalesce((select e.closed from nivaops_review.period_events e where e.org=p_company and e.ym=p_period order by seq desc limit 1),false)
 );
end $$;
revoke all on function public.money_ledger(uuid,text) from public,anon;
grant execute on function public.money_ledger(uuid,text) to authenticated;


create or replace function public.money_manage(p_company uuid,p_request uuid,p_operation text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); today date:=(now() at time zone 'Asia/Kolkata')::date;
 prior nivaops_review.money_requests%rowtype; d date; amt numeric; principal_amt numeric:=0;interest_amt numeric:=0;
 k text; lbl text; ref text; descr text; src text; a_from uuid; a_to uuid; loan_id uuid; account_id uuid;
 existing nivaops_review.money_movements%rowtype; source_day date; current_loan nivaops_review.money_loans%rowtype;
begin
 if not nivaops_review.money_owner(p_company) then raise exception 'Owner access required';end if;
 if p_request is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>4000 then raise exception 'Invalid request';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_company::text,512));
 select * into prior from nivaops_review.money_requests where id=p_request;
 if found then
   if prior.company=p_company and prior.operation=p_operation and prior.payload=p_payload then return jsonb_build_object('ok',true,'id',p_request,'repeat',true);end if;
   raise exception 'This request was already used';
 end if;
 d:=nullif(p_payload->>'day','')::date;
 amt:=nullif(p_payload->>'amount','')::numeric;
 k:=p_payload->>'kind';lbl:=nullif(btrim(p_payload->>'label'),'');ref:=nullif(btrim(p_payload->>'reference'),'');descr:=nullif(btrim(p_payload->>'note'),'');
 a_from:=nullif(p_payload->>'from_account','')::uuid;a_to:=nullif(p_payload->>'to_account','')::uuid;loan_id:=nullif(p_payload->>'loan','')::uuid;account_id:=nullif(p_payload->>'account','')::uuid;
 if length(ref)>100 or length(descr)>500 then raise exception 'Review reference and note length';end if;
 if p_operation in ('account','loan','movement','reconcile') then
  if d is null or d not between date '2026-12-01' and today then raise exception 'Choose a date from 1 December 2026 through today';end if;
  if amt is null or amt='NaN'::numeric or abs(amt)>1000000000 or amt<>round(amt,2) then raise exception 'Enter a valid rupee amount';end if;
 end if;
 if p_operation='account' then
  if lbl is null or length(lbl) not between 2 and 80 or k is null or k not in ('bank','cash','clearing') then raise exception 'Choose account type and name';end if;
  insert into nivaops_review.money_accounts(id,company,label,kind,opened_on,opening_balance,created_by) values(p_request,p_company,lbl,k,d,amt,actor);
 elsif p_operation='loan' then
  if lbl is null or length(lbl) not between 2 and 80 or amt<0 then raise exception 'Enter loan name and non-negative opening principal';end if;
  insert into nivaops_review.money_loans(id,company,label,opened_on,opening_principal,reference,created_by) values(p_request,p_company,lbl,d,amt,ref,actor);
 elsif p_operation='movement' then
  if k is null or k not in ('owner_funding','owner_withdrawal','loan_received','loan_repayment','account_transfer') or amt<=0 then raise exception 'Choose movement and positive amount';end if;
  if coalesce((select closed from nivaops_review.period_events where org=p_company and ym=to_char(d,'YYYY-MM') order by seq desc limit 1),false) then raise exception 'Reopen the closed month before adding a movement';end if;
  if a_from is not null and not exists(select 1 from nivaops_review.money_accounts a where a.id=a_from and a.company=p_company and a.opened_on<=d) then raise exception 'Source account unavailable on that date';end if;
  if a_to is not null and not exists(select 1 from nivaops_review.money_accounts a where a.id=a_to and a.company=p_company and a.opened_on<=d) then raise exception 'Destination account unavailable on that date';end if;
  if k in ('loan_received','loan_repayment') then
   select * into current_loan from nivaops_review.money_loans l where l.id=loan_id and l.company=p_company and l.opened_on<=d for update;
   if not found then raise exception 'Choose a valid business loan';end if;
   if k='loan_received' then principal_amt:=amt;
   else principal_amt:=coalesce(nullif(p_payload->>'principal','')::numeric,0);interest_amt:=coalesce(nullif(p_payload->>'interest','')::numeric,0);
    if principal_amt<0 or interest_amt<0 or principal_amt='NaN'::numeric or interest_amt='NaN'::numeric or principal_amt<>round(principal_amt,2) or interest_amt<>round(interest_amt,2) or principal_amt+interest_amt<>amt then raise exception 'Principal plus interest must equal the payment';end if;
   end if;
  elsif loan_id is not null then raise exception 'Loan is not applicable to this movement';end if;
  if ref is not null and (exists(select 1 from nivaops_review.money_movements m where m.company=p_company and m.reversed_at is null and m.day=d and m.amount=amt and lower(m.reference)=lower(ref)) or exists(select 1 from nivaops_review.money_sources(p_company) s where s.day=d and abs(s.value)=amt and lower(s.reference)=lower(ref))) then raise exception 'A matching transaction is already recorded. Review it before adding another.';end if;
  insert into nivaops_review.money_movements(id,company,day,kind,amount,from_account,to_account,loan,principal,interest,reference,note,created_by)
  values(p_request,p_company,d,k,amt,a_from,a_to,loan_id,principal_amt,interest_amt,ref,descr,actor);
  if loan_id is not null then perform nivaops_review.check_money_loan(p_company,loan_id);end if;
 elsif p_operation='reverse' then
  if descr is null then raise exception 'Enter a reason for reversing';end if;
  select * into existing from nivaops_review.money_movements m where m.id=nullif(p_payload->>'movement','')::uuid and m.company=p_company and m.reversed_at is null for update;
  if not found then raise exception 'Movement unavailable';end if;
  if coalesce((select closed from nivaops_review.period_events where org=p_company and ym=to_char(existing.day,'YYYY-MM') order by seq desc limit 1),false) then raise exception 'Reopen the closed month before reversing';end if;
  update nivaops_review.money_movements set reversed_at=now(),reversal_reason=descr where id=existing.id;
  if existing.loan is not null then perform nivaops_review.check_money_loan(p_company,existing.loan);end if;
 elsif p_operation='assign' then
  src:=p_payload->>'source';select s.day into source_day from nivaops_review.money_sources(p_company) s where s.source_key=src;
  if not found or source_day is null or source_day>today then raise exception 'Recorded transaction unavailable';end if;
  if account_id is null then delete from nivaops_review.money_allocations x where x.company=p_company and x.source_key=src;
  else
   if not exists(select 1 from nivaops_review.money_accounts a where a.id=account_id and a.company=p_company and a.opened_on<=source_day) then raise exception 'Account unavailable on transaction date';end if;
   insert into nivaops_review.money_allocations(company,source_key,account,updated_by) values(p_company,src,account_id,actor)
    on conflict(company,source_key) do update set account=excluded.account,updated_by=excluded.updated_by,updated_at=now();
  end if;
 elsif p_operation='reconcile' then
  if not exists(select 1 from nivaops_review.money_accounts a where a.id=account_id and a.company=p_company and a.opened_on<=d) then raise exception 'Account unavailable on reconciliation date';end if;
  insert into nivaops_review.money_reconciliations(id,company,account,checked_on,actual_balance,note,created_by) values(p_request,p_company,account_id,d,amt,descr,actor);
 else raise exception 'Unknown money operation';end if;
 insert into nivaops_review.money_requests(id,company,operation,payload,actor) values(p_request,p_company,p_operation,p_payload,actor);
 return jsonb_build_object('ok',true,'id',p_request);
end $$;
revoke all on function public.money_manage(uuid,uuid,text,jsonb) from public,anon;
grant execute on function public.money_manage(uuid,uuid,text,jsonb) to authenticated;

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
