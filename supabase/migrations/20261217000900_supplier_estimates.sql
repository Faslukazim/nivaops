create table nivaops_review.supplier_plans (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 label text not null,
 amount numeric(12,2) not null check(amount>0),
 starts date not null check(extract(day from starts)=1),
 unique(organization_id,label)
);
alter table nivaops_review.supplier_plans enable row level security;
revoke all on nivaops_review.supplier_plans from public,anon,authenticated,service_role;

alter table public.upcoming_bills add column supplier_plan uuid references nivaops_review.supplier_plans,
 add column supplier_month date,
 add constraint supplier_month_pair check ((supplier_plan is null)=(supplier_month is null));
create unique index one_supplier_total on public.upcoming_bills(supplier_plan,supplier_month)
 where supplier_plan is not null and (end_before is null or end_before>first_due);

create function nivaops_review.pending_suppliers(company uuid, service_date date)
returns setof nivaops_review.supplier_plans language sql stable set search_path='' as $$
 select p.* from nivaops_review.supplier_plans p
 where p.organization_id=company and p.starts<=service_date
 and not exists(select from public.upcoming_bills b where b.organization_id=company
 and b.supplier_plan=p.id and b.supplier_month=service_date and (b.end_before is null or b.end_before>b.first_due))
$$;
revoke all on function nivaops_review.pending_suppliers from public,anon,authenticated,service_role;

alter function nivaops_review.service_costs(uuid,date) rename to costs_before_suppliers;
create function nivaops_review.service_costs(company uuid, first_day date)
returns jsonb language sql stable set search_path='' as $$
 select nivaops_review.costs_before_suppliers(company,first_day) ||
 coalesce((select jsonb_agg(jsonb_build_object('id',id,'category','food','shared',true,
 'estimated',true,'description',label||' · estimate','amount',amount,'expenseDate',first_day)
 order by id) from nivaops_review.pending_suppliers(company,first_day)),'[]'::jsonb)
$$;
revoke all on function nivaops_review.service_costs from public,anon,authenticated,service_role;

create function public.supplier_estimates(p_org uuid,p_month date)
returns table(id uuid,label text,amount numeric) language sql stable security definer set search_path='' as $$
 select p.id,p.label,p.amount from nivaops_review.pending_suppliers(p_org,p_month) p
 where auth.uid() is not null and public.finance_allowed(p_org,'bills') order by p.label
$$;

create function public.record_supplier_bill(p_org uuid,p_plan uuid,p_month date,p_due date,p_amount numeric,p_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare supplier text; lag int;
begin
 if auth.uid() is null or not coalesce(public.finance_allowed(p_org,'bills'),false) then raise exception 'Bill access required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text,512));
 select label into supplier from nivaops_review.supplier_plans where id=p_plan and organization_id=p_org and starts<=p_month;
 if supplier is null or extract(day from p_month)<>1 or p_due is null or p_due<p_month or p_due>=p_month+interval '37 months'
 then raise exception 'Check supplier, service month and due date'; end if;
 lag:=(extract(year from p_due)-extract(year from p_month))*12+extract(month from p_due)-extract(month from p_month);
 if exists(select from public.upcoming_bills where id=p_id) then
   if exists(select from public.upcoming_bills where id=p_id and organization_id=p_org and supplier_plan=p_plan and supplier_month=p_month and first_due=p_due and amount=p_amount and end_before is null) then return p_id; end if;
   raise exception 'Bill request already used';
 end if;
 if not exists(select from nivaops_review.pending_suppliers(p_org,p_month) where id=p_plan)
 then raise exception 'This supplier bill is already recorded. Refresh payments.'; end if;
 perform public.schedule_cost(p_id,p_org,null,true,supplier||' · '||to_char(p_month,'Mon YYYY'),'food',p_amount,p_due,false,lag,1);
 update public.upcoming_bills set supplier_plan=p_plan,supplier_month=p_month where id=p_id and organization_id=p_org;
 return p_id;
end $$;
revoke all on function public.supplier_estimates,public.record_supplier_bill from public,anon;
grant execute on function public.supplier_estimates,public.record_supplier_bill to authenticated;
notify pgrst,'reload schema';
