-- Draft: StayB/NivaOps owner cash journal, account allocation and reconciliation.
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
create or replace function nivaops_review.money_sources(company uuid)
returns table(source_key text,day date,value numeric,kind text,label text,method text,reference text)
language sql stable security definer set search_path='' as $$
 with props as(select id,name from public.properties where organization_id=company and not coalesce(is_demo,false)),
 bills as(select b.*,p.name property_name,t.name tenant_name from public.payment_records b join props p on p.id=b.property_id left join public.tenants t on t.id=b.tenant_id),
 stays as(select o.*,p.name property_name,t.name tenant_name from public.occupancies o join props p on p.id=o.property_id left join public.tenants t on t.id=o.tenant_id where exists(select from nivaops_review.reconciliation a where a.source_id=o.id and a.action='admission'))
 select 'rent:'||b.id,(b.paid_at at time zone 'Asia/Kolkata')::date,coalesce(b.amount_collected,b.amount),'rent',coalesce(b.tenant_name,'Rent')||' · '||b.month,b.receipt_method,b.receipt_reference::text from bills b where b.status='paid' and b.paid_at is not null and coalesce(b.amount_collected,b.amount)>0
 union all
 select 'partial:'||b.id||':'||coalesce(x.item->>'id',x.ord::text),((x.item->>'at')::timestamptz at time zone 'Asia/Kolkata')::date,(x.item->>'amount')::numeric,'rent',coalesce(b.tenant_name,'Rent')||' · '||b.month||' partial',x.item->>'method',x.item->>'reference' from bills b cross join lateral jsonb_array_elements(b.installments) with ordinality x(item,ord) where (x.item->>'amount')::numeric>0
 union all
 select 'advance:'||b.id||':'||x.ord,((x.item->>'recorded_at')::timestamptz at time zone 'Asia/Kolkata')::date,(x.item->>'amount')::numeric,'booking_advance',b.name||' · Booking advance',x.item->>'method',x.item->>'reference' from public.bookings b join props p on p.id=b.property_id cross join lateral jsonb_array_elements(b.advance_history) with ordinality x(item,ord)
 where (x.item->>'amount')::numeric>0 and not exists(select from nivaops_review.reconciliation a where a.source_id=b.id and a.action='test_booking')
 union all
 select 'income:'||i.id,i.date,i.amount,'other_income',coalesce(nullif(i.name,''),nullif(i.category,''),'Other income'),i.short_stay_receipt_method,i.short_stay_receipt_reference::text from public.income_records i join props p on p.id=i.property_id where i.organization_id=company and i.reversed_at is null and i.amount>0
 union all
 select 'fee:'||s.id,s.start_date,s.admission_fee,'admission_fee',coalesce(s.tenant_name,'Tenant')||' · Admission fee',null,null from stays s where s.admission_fee>0
 union all
 select 'deposit:'||s.id,s.start_date,s.deposit_amount,'deposit_received',coalesce(s.tenant_name,'Tenant')||' · Deposit',null,null from stays s where s.deposit_amount>0
 union all
 select 'expense:'||e.id,e.expense_date,-e.amount,case when exists(select from public.bookings z where z.refund_expense_id=e.id) then 'booking_refund' else e.category end,coalesce(nullif(e.description,''),e.category),e.payment_method,e.payment_reference::text
 from public.expenses e where e.organization_id=company and (e.property_id in(select id from props) or (e.property_id is null and e.is_shared)) and e.reversed_at is null and e.amount>0
$$;
revoke all on function nivaops_review.money_sources(uuid) from public,anon,authenticated;

create or replace function nivaops_review.money_owner(company uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.memberships m where m.organization_id=company and m.user_id=auth.uid() and m.role='owner')
$$;
revoke all on function nivaops_review.money_owner(uuid) from public,anon,authenticated;

create or replace function nivaops_review.money_balance(company uuid,account_id uuid,asof date)
returns numeric language sql stable security definer set search_path='' as $$
 select a.opening_balance
 +coalesce((select sum(s.value) from nivaops_review.money_sources(company) s join nivaops_review.money_allocations x on x.company=company and x.source_key=s.source_key where x.account=a.id and s.day between a.opened_on and asof),0)
 +coalesce((select sum(case when m.to_account=a.id then m.amount else 0 end - case when m.from_account=a.id then m.amount else 0 end) from nivaops_review.money_movements m where m.company=company and m.reversed_at is null and m.day between a.opened_on and asof and (m.to_account=a.id or m.from_account=a.id)),0)
 from nivaops_review.money_accounts a where a.company=company and a.id=account_id and a.opened_on<=asof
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

create or replace function public.money_ledger(company uuid,period text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare today date:=(now() at time zone 'Asia/Kolkata')::date; first_day date;last_day date;
begin
 if not nivaops_review.money_owner(company) then raise exception 'Owner access required';end if;
 if period is null or period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or period<'2026-12' or period>to_char(today,'YYYY-MM') then raise exception 'Invalid month';end if;
 first_day:=(period||'-01')::date;last_day:=least(today,(first_day+interval '1 month - 1 day')::date);
 return jsonb_build_object(
 'today',today,'period',period,
 'accounts',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'label',a.label,'kind',a.kind,'opened_on',a.opened_on,'opening_balance',a.opening_balance,'expected',nivaops_review.money_balance(company,a.id,today),'reconciliation',(select jsonb_build_object('day',r.checked_on,'actual',r.actual_balance,'expected',nivaops_review.money_balance(company,a.id,r.checked_on),'note',r.note) from nivaops_review.money_reconciliations r where r.account=a.id and r.company=company order by r.checked_on desc,r.created_at desc limit 1)) order by a.label) from nivaops_review.money_accounts a where a.company=company),'[]'::jsonb),
 'loans',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'label',l.label,'opening_principal',l.opening_principal,'opened_on',l.opened_on,'outstanding',l.opening_principal+coalesce((select sum(case when m.kind='loan_received' then m.principal else -m.principal end) from nivaops_review.money_movements m where m.loan=l.id and m.company=company and m.reversed_at is null and m.day<=today),0)) order by l.label) from nivaops_review.money_loans l where l.company=company),'[]'::jsonb),
 'movements',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'day',m.day,'kind',m.kind,'amount',m.amount,'from_account',m.from_account,'to_account',m.to_account,'loan',m.loan,'principal',m.principal,'interest',m.interest,'reference',m.reference,'note',m.note,'reversed_at',m.reversed_at,'reversal_reason',m.reversal_reason) order by m.day desc,m.created_at desc) from nivaops_review.money_movements m where m.company=company and m.day between first_day and last_day),'[]'::jsonb),
 'sources',coalesce((select jsonb_agg(jsonb_build_object('key',s.source_key,'day',s.day,'value',s.value,'kind',s.kind,'label',s.label,'method',s.method,'reference',s.reference,'account',x.account) order by s.day desc,s.source_key) from nivaops_review.money_sources(company) s left join nivaops_review.money_allocations x on x.company=company and x.source_key=s.source_key where s.day between first_day and last_day),'[]'::jsonb),
 'unassigned', (select jsonb_build_object('count',count(*),'incoming',coalesce(sum(s.value) filter(where s.value>0),0),'outgoing',coalesce(-sum(s.value) filter(where s.value<0),0)) from nivaops_review.money_sources(company) s left join nivaops_review.money_allocations x on x.company=company and x.source_key=s.source_key where s.day between coalesce((select min(a.opened_on) from nivaops_review.money_accounts a where a.company=company),first_day) and today and x.source_key is null),
 'legacy', (select jsonb_build_object('withdrawals',coalesce(-sum(s.value) filter(where s.kind='owner_withdrawal'),0),'loan_emi',coalesce(-sum(s.value) filter(where s.kind='loan_emi'),0)) from nivaops_review.money_sources(company) s where s.day between first_day and last_day),
 'closed',coalesce((select e.closed from nivaops_review.period_events e where e.org=company and e.ym=period order by seq desc limit 1),false)
 );
end $$;
revoke all on function public.money_ledger(uuid,text) from public,anon;
grant execute on function public.money_ledger(uuid,text) to authenticated;
