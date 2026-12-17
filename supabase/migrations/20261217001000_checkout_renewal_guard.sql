-- The departure date is exclusive. Never waive the admission month.
create function public.renewal_excluded(joined date, departure date, bill_month text, due_day int)
returns boolean language sql stable set search_path='' as $$
 select departure is not null and joined is not null
   and bill_month > to_char(joined,'YYYY-MM')
   and (bill_month > to_char(departure,'YYYY-MM') or
     (bill_month = to_char(departure,'YYYY-MM') and extract(day from departure)<=due_day))
$$;

-- checkout_stay already snapshots and closes renewals. Cover other status
-- transitions too, including stays ended from an older client.
create function public.close_departure_renewals() returns trigger
language plpgsql security definer set search_path='' as $$
declare b public.payment_records%rowtype; snapshots jsonb;
begin
 if new.status<>'ended' or new.end_date is null then return new; end if;
 if new.tenant_id is distinct from old.tenant_id or new.property_id is distinct from old.property_id
    or new.start_date is distinct from old.start_date then
   raise exception 'Save stay details separately before checkout.';
 end if;
 for b in select * from public.payment_records
   where occupancy_id=old.id and tenant_id=old.tenant_id and property_id=old.property_id
     and status='unpaid' and paid_at is null and amount_collected is null
     and partial_total=0 and installments='[]'::jsonb
     and public.renewal_excluded(old.start_date,new.end_date,month,coalesce(due_day,old.rent_due_day,1))
   order by month for update
 loop
   if auth.uid() is not null and not coalesce(public.finance_allowed(
     (select organization_id from public.properties where id=old.property_id),'stays'),false) then
     raise exception 'Stay management access required to close renewal charges.';
   end if;
   snapshots:=coalesce(snapshots,'[]'::jsonb)||jsonb_build_array(to_jsonb(b));
   update public.payment_records set amount=0,status='paid',paid_at=now(),amount_collected=0,
     deduction_reason='No renewal at checkout',payment_link=null,payment_link_id=null where id=b.id;
 end loop;
 if snapshots is not null then
   new.checkout_summary:=coalesce(new.checkout_summary,'{}'::jsonb)||jsonb_build_object(
     'previous_bills',coalesce(nullif(new.checkout_summary->'previous_bills','null'::jsonb),'[]'::jsonb)||snapshots);
 end if;
 return new;
end $$;
revoke all on function public.close_departure_renewals from public,anon,authenticated;
create trigger close_departure_renewals before update of status,end_date on public.occupancies
 for each row when (new.status='ended' and (old.status is distinct from new.status or old.end_date is distinct from new.end_date))
 execute function public.close_departure_renewals();

-- Serialize a refresh with checkout. Ignore stale auto-generated bills so
-- the remaining active stays in a batch upsert still get their bills.
create function public.guard_departed_renewal() returns trigger
language plpgsql security definer set search_path='' as $$
declare o public.occupancies%rowtype;
begin
 if new.status<>'unpaid' or new.amount<=0 then return new; end if;
 select * into o from public.occupancies where id=new.occupancy_id
   and tenant_id=new.tenant_id and property_id=new.property_id for share;
 if found and o.status='ended' and public.renewal_excluded(o.start_date,o.end_date,new.month,coalesce(new.due_day,o.rent_due_day,1)) then
   if tg_op='INSERT' and new.partial_total=0 and new.installments='[]'::jsonb and new.amount_collected is null then
     return null;
   end if;
   if tg_op='INSERT' or old.status='paid' or old.amount=0 then
     raise exception 'No renewal owed for this checkout date. Review the stay first.';
   end if;
 end if;
 return new;
end $$;
revoke all on function public.guard_departed_renewal from public,anon,authenticated;
create trigger guard_departed_renewal before insert or update of status,amount on public.payment_records
 for each row execute function public.guard_departed_renewal();
