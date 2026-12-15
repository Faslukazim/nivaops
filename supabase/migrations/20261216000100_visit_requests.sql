-- A request UUID is reused by the existing booking/admission RPCs.
-- Resolve it in the same transaction as the new booking or tenant.
create function public.finish_stayb_request() returns trigger
language plpgsql security definer set search_path='' as $$
declare was_closed boolean;
begin
  if new.organization_id is distinct from 'd58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid then return new; end if;
  select closed into was_closed from public.stayb_requests where id=new.id for update;
  if not found then return new; end if;
  if was_closed then raise exception 'This request was already processed. Refresh the request list.'; end if;
  update public.stayb_requests set closed=true where id=new.id;
  return new;
end $$;
revoke all on function public.finish_stayb_request() from public,anon,authenticated;
create trigger complete_stayb_booking after insert on public.bookings for each row execute function public.finish_stayb_request();
create trigger complete_stayb_admission after insert on public.tenants for each row execute function public.finish_stayb_request();

-- Reopen unconverted requests, preserving the most recent per phone/date.
with recent as (
 select distinct on (phone,arrival) id from public.stayb_requests
 order by phone,arrival,closed,created_at desc
)
update public.stayb_requests r set closed=false
where closed and id in (select id from recent)
and not exists(select from public.bookings where id=r.id)
and not exists(select from public.tenants where id=r.id);
revoke update(closed) on public.stayb_requests from authenticated;

-- Enquiries do not consume inventory. Staff verify a bed at conversion.
create or replace function public.stayb_request(kind text, joining date, resident text, mobile text, info jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
 if joining not between today and today+7 or kind not in ('ac','standard','elite')
 or info->>'accepted' is distinct from 'true' then raise exception 'Review date and contact details'; end if;
 perform pg_advisory_xact_lock(72199204);
 if (select count(*) from public.stayb_requests where created_at > now()-interval '1 hour') >= 50 then
 raise exception 'Please contact management'; end if;
 insert into public.stayb_requests(property_id,plan,arrival,full_name,phone,details)
 values(case when kind='standard' then 'ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid else 'd9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid end,
 kind,joining,trim(resident),mobile,info);
end $$;
