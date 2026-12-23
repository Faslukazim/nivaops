-- Generate current-cycle StayB bills on IST calendar, without requiring app activity.
-- The dated worker is private and is called only by trusted wrappers using the server clock.
create or replace function nivaops_review.generate_stayb_rent_for_day(p_property uuid, p_today date)
returns jsonb language plpgsql security invoker set search_path to '' as $fn$
declare
  ym text := to_char(p_today,'YYYY-MM');
  stay record;
  charge numeric;
  inserted_id uuid;
  created integer := 0;
  needs_review integer := 0;
begin
  if p_today is null or p_today < date '2027-01-01' then
    return jsonb_build_object('month',ym,'created',0,'needs_review',0);
  end if;
  for stay in
    select o.* from public.occupancies o
    join public.properties p on p.id=o.property_id
    where p.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid
      and p.status='active' and not coalesce(p.is_demo,false)
      and (p_property is null or o.property_id=p_property)
      and o.status='active' and o.start_date<=p_today
      and not exists(select 1 from public.payment_records b where b.occupancy_id=o.id and b.month=ym)
    order by o.id for no key update of o
  loop
    -- A previously stamped paid stay is not evidence of how much cash was collected.
    -- If its bill is missing, surface it for owner review instead of inventing a receipt.
    if stay.payment_status='Paid' and
      (stay.paid_bill_month=ym or (stay.paid_bill_month is null and
       (stay.payment_date is null or to_char(stay.payment_date,'YYYY-MM')=ym))) then
      needs_review:=needs_review+1; continue;
    end if;
    charge:=stay.monthly_rent+case when to_char(stay.start_date,'YYYY-MM')=ym then
      coalesce(stay.admission_fee,0)+case when stay.deposit_pre_accounted then 0
       else coalesce(stay.deposit_amount,0) end-coalesce(stay.booking_advance,0)
      else 0 end;
    if charge is null or charge<0 or not (charge<'Infinity'::numeric)
      or coalesce(stay.rent_due_day,1) not between 1 and 31 then
      needs_review:=needs_review+1; continue;
    end if;
    inserted_id:=null;
    insert into public.payment_records
      (property_id,tenant_id,occupancy_id,month,amount,due_day,status,paid_at,amount_collected)
      values(stay.property_id,stay.tenant_id,stay.id,ym,charge,coalesce(stay.rent_due_day,1),
        case when charge=0 then 'paid' else 'unpaid' end,
        case when charge=0 then now() end,case when charge=0 then 0 end)
      on conflict(occupancy_id,month) do nothing returning id into inserted_id;
    if inserted_id is not null then
      created:=created+1;
      if charge=0 then
        -- Advance covered all charges: this is a zero-value settlement, not a new receipt.
        update public.occupancies set payment_status='Paid',payment_date=p_today,paid_bill_month=ym
          where id=stay.id and status='active';
      end if;
    end if;
  end loop;
  if needs_review>0 then
    raise warning 'StayB monthly rent generation: % stays require owner review for %',needs_review,ym;
  end if;
  return jsonb_build_object('month',ym,'created',created,'needs_review',needs_review);
end $fn$;
revoke all on function nivaops_review.generate_stayb_rent_for_day(uuid,date) from public,anon,authenticated,service_role;

create or replace function nivaops_review.generate_stayb_monthly_bills()
returns jsonb language sql security invoker set search_path to '' as $fn$
  select nivaops_review.generate_stayb_rent_for_day(null,(now() at time zone 'Asia/Kolkata')::date)
$fn$;
revoke all on function nivaops_review.generate_stayb_monthly_bills() from public,anon,authenticated,service_role;

-- The app uses exactly the same generator for StayB; other properties retain their existing path.
create or replace function public.ensure_stayb_monthly_rent(p_property uuid)
returns jsonb language plpgsql security definer set search_path to '' as $fn$
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if not exists(select 1 from public.properties p where p.id=p_property
    and p.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid
    and p.status='active' and not coalesce(p.is_demo,false)) then
    return jsonb_build_object('handled',false);
  end if;
  if not public.is_property_member(p_property) then raise exception 'Property access required'; end if;
  return nivaops_review.generate_stayb_rent_for_day(p_property,(now() at time zone 'Asia/Kolkata')::date)
    ||jsonb_build_object('handled',true);
end $fn$;
revoke all on function public.ensure_stayb_monthly_rent(uuid) from public,anon,service_role;
grant execute on function public.ensure_stayb_monthly_rent(uuid) to authenticated;

-- pg_cron timezone in production is GMT; 00:05 IST and 14:05 IST,
-- the latter a retry before the existing daily 14:30 IST reminder.
-- December is guarded above: installing does not generate any December or January bill now.
select cron.schedule('stayb-generate-monthly-rent','35 8,18 * * *',
  'select nivaops_review.generate_stayb_monthly_bills();');
