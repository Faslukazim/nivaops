-- Narrow already-adjusted correction. No receipt or bill is written; an existing
-- current paid receipt and explicit coverage evidence are mandatory.
set local lock_timeout='4s';
create table nivaops_review.rent_cycle_adjustments (
 id uuid primary key, company uuid not null references public.organizations(id),
 stay uuid not null references public.occupancies(id),
 bill uuid not null references public.payment_records(id),
 old_day integer not null check(old_day between 1 and 28),
 new_day integer not null check(new_day between 1 and 28 and new_day<>old_day),
 coverage_start date not null, coverage_end date not null,
 paid_at timestamptz not null, evidence text not null check(length(btrim(evidence)) between 10 and 500),
 actor uuid not null, created_at timestamptz not null default now()
);
alter table nivaops_review.rent_cycle_adjustments enable row level security;
revoke all on nivaops_review.rent_cycle_adjustments from public,anon,authenticated;
create or replace function public.stayb_correct_verified_rent_cycle(
 p_request uuid,p_stay uuid,p_bill uuid,p_old_day integer,p_new_day integer,
 p_coverage_start date,p_coverage_end date,p_paid_at timestamptz,p_evidence text
) returns jsonb language plpgsql security definer set search_path='' as $fn$
declare
 company constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
 day_today date:=(now() at time zone 'Asia/Kolkata')::date;
 current_ym text:=to_char(day_today,'YYYY-MM');
 first_day date:=date_trunc('month',day_today)::date;
 o public.occupancies%rowtype;
 b public.payment_records%rowtype;
 prior nivaops_review.rent_cycle_adjustments%rowtype;
 evidence text:=nullif(btrim(p_evidence),'');
begin
 if auth.uid() is null or not nivaops_review.money_owner(company) then raise exception 'StayB owner review required';end if;
 if p_request is null or p_stay is null or p_bill is null or p_old_day is null or p_new_day is null
    or p_old_day not between 1 and 28 or p_new_day not between 1 and 28 or p_new_day=p_old_day
    or evidence is null or length(evidence) not between 10 and 500 or p_paid_at is null then
    raise exception 'Verified paid receipt and coverage evidence required';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,947));
 select * into prior from nivaops_review.rent_cycle_adjustments where id=p_request;
 if found then
   if prior.company=company and prior.stay=p_stay and prior.bill=p_bill and prior.old_day=p_old_day
      and prior.new_day=p_new_day and prior.coverage_start=p_coverage_start and prior.coverage_end=p_coverage_end
      and prior.paid_at=p_paid_at and prior.evidence=evidence and prior.actor=auth.uid()
     then return jsonb_build_object('ok',true,'repeat',true,'new_day',p_new_day);end if;
   raise exception 'This review request was already used';end if;
 if p_coverage_start is distinct from first_day+(p_new_day-1)
    or p_coverage_end is distinct from (first_day+interval '1 month')::date+(p_new_day-1)
    or p_coverage_start>day_today then raise exception 'Verify actual coverage for the current cycle';end if;
 select o1.* into o from public.occupancies o1 join public.properties p on p.id=o1.property_id
 where o1.id=p_stay and o1.status='active' and p.organization_id=company and p.status='active' and not coalesce(p.is_demo,false)
 for update of o1;
 if not found or o.rent_due_day is distinct from p_old_day or o.notice_end_date is not null
    or to_char(o.start_date,'YYYY-MM')=current_ym then raise exception 'Stay changed or requires manual settlement review';end if;
 if coalesce((select closed from nivaops_review.period_events where org=company and ym=to_char(day_today,'YYYY-MM') order by seq desc limit 1),false)
 then raise exception 'The current financial month is closed';end if;
 select * into b from public.payment_records p where p.id=p_bill and p.occupancy_id=o.id and p.tenant_id=o.tenant_id
    and p.property_id=o.property_id and p.month=to_char(day_today,'YYYY-MM') for update;
 if not found or b.status is distinct from 'paid' or b.paid_at is distinct from p_paid_at
   or b.paid_at>now() or b.amount_collected is null or nullif(btrim(b.receipt_method),'') is null
   or not(b.amount_collected<'Infinity'::numeric) or b.amount_collected<0
   or not(coalesce(b.partial_total,0)<'Infinity'::numeric) or coalesce(b.partial_total,0)<0
   or b.amount_collected+coalesce(b.partial_total,0)<o.monthly_rent then
   raise exception 'Reconcile the actual paid current bill first. No rent-date changes made.';end if;
 if exists(select 1 from public.payment_records p where p.occupancy_id=o.id and p.month>to_char(day_today,'YYYY-MM'))
    or exists(select 1 from public.payment_records p where p.occupancy_id=o.id and p.month=to_char(day_today,'YYYY-MM') and p.id<>b.id)
 then raise exception 'Existing future or duplicate bill needs review';end if;
 -- Existing trigger only updates unpaid current bill; there is exactly one
 -- current bill and it is verified paid. Stay/current bill locks serialize cron.
 update public.occupancies set rent_due_day=p_new_day where id=o.id and rent_due_day=p_old_day;
 if not found then raise exception 'Stay changed. Refresh and review.';end if;
 insert into nivaops_review.rent_cycle_adjustments(id,company,stay,bill,old_day,new_day,coverage_start,coverage_end,paid_at,evidence,actor)
 values(p_request,company,o.id,b.id,p_old_day,p_new_day,p_coverage_start,p_coverage_end,p_paid_at,evidence,auth.uid());
 return jsonb_build_object('ok',true,'repeat',false,'new_day',p_new_day);
end $fn$;
revoke all on function public.stayb_correct_verified_rent_cycle(uuid,uuid,uuid,integer,integer,date,date,timestamptz,text) from public,anon;
grant execute on function public.stayb_correct_verified_rent_cycle(uuid,uuid,uuid,integer,integer,date,date,timestamptz,text) to authenticated;
