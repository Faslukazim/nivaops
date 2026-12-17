-- Provisional service costs have no payment action and never enter the cash ledger.
create table nivaops_review.electricity_estimates (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 property_id uuid not null references public.properties(id),
 service_month date not null check(extract(day from service_month)=1),
 amount numeric(12,2) not null check(amount>0),
 basis_expense uuid not null references public.expenses(id),
 created_at timestamptz not null default now(),
 unique (organization_id,property_id,service_month)
);
alter table nivaops_review.electricity_estimates enable row level security;
revoke all on nivaops_review.electricity_estimates from public,anon,authenticated,service_role;

alter function nivaops_review.service_costs(uuid,date) rename to scheduled_costs;
create function nivaops_review.service_costs(company uuid, first_day date)
returns jsonb language sql stable set search_path='' as $$
 with actual as (select nivaops_review.scheduled_costs(company, first_day) bills)
 select bills || coalesce((
   select jsonb_agg(jsonb_build_object(
     'id',e.id,'propertyId',e.property_id,'shared',false,'category','electricity',
     'description','Electricity estimate · half the last two-month bill',
     'expenseDate',first_day,'amount',e.amount,'estimated',true) order by e.id)
   from nivaops_review.electricity_estimates e
   where e.organization_id=company and e.service_month=first_day
   and not exists(select from jsonb_array_elements(bills) r
     where r->>'category'='electricity' and r->>'propertyId'=e.property_id::text
       and r->>'shared'='false')
   and not exists(select from public.expenses x
     where x.organization_id=company and x.property_id=e.property_id and not x.is_shared
       and x.category='electricity' and x.reversed_at is null and not x.is_scheduled_payment
       and x.expense_date>=first_day and x.expense_date<first_day+interval '1 month'
       and not exists(select from nivaops_review.opening_costs o where o.id=x.id))
 ),'[]'::jsonb) from actual
$$;
revoke all on function nivaops_review.service_costs(uuid,date) from public,anon,authenticated,service_role;
