create function public.sync_current_unpaid_rent_day() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 update public.payment_records set due_day=coalesce(new.rent_due_day,1)
 where occupancy_id=new.id and tenant_id=new.tenant_id and property_id=new.property_id
 and month=to_char(now() at time zone 'Asia/Kolkata','YYYY-MM')
 and status='unpaid' and paid_at is null
 and due_day is distinct from coalesce(new.rent_due_day,1);
 return new;
end;
$$;
revoke execute on function public.sync_current_unpaid_rent_day() from public,anon,authenticated;
create trigger sync_current_unpaid_rent_day after update of rent_due_day on public.occupancies for each row when (new.status='active' and old.rent_due_day is distinct from new.rent_due_day) execute function public.sync_current_unpaid_rent_day();
