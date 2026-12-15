create table public.stayb_requests (
 id uuid primary key default gen_random_uuid(),
 property_id uuid not null references public.properties(id),
 plan text not null check(plan in ('standard','elite','ac')),
 arrival date not null,
 full_name text not null check(length(btrim(full_name)) between 2 and 100),
 phone text not null check(phone ~ '^[6-9][0-9]{9}$'),
 details jsonb not null check(jsonb_typeof(details)='object' and octet_length(details::text)<=3500),
 created_at timestamptz not null default now(),
 closed boolean not null default false
);
create unique index stayb_open_request on public.stayb_requests(phone,arrival) where not closed;
alter table public.stayb_requests enable row level security;
revoke all on public.stayb_requests from public, anon, authenticated;
grant select,update(closed) on public.stayb_requests to authenticated;
create policy stayb_staff on public.stayb_requests for all to authenticated
 using (public.is_org_member('d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid));

create function public.stayb_openings() returns table(plan text, spots bigint)
language sql stable security definer set search_path='' as $$
 select case when r.property_id='ab8a2c26-c6fd-436d-8c10-6fa3a826743c' then 'standard'
 when r.id in ('5825567d-7db9-4cd8-9985-4abaf7832502','47a9cb5d-6730-44c2-a720-98bc0f6d3b39','f79a1f75-e848-46a3-8651-d362a554fecc') then 'ac'
 else 'elite' end,count(*)
 from public.rooms r join public.beds b on b.room_id=r.id
 where r.property_id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4')
 and r.status='active' and r.capacity=4 and b.status='available'
 and not exists(select 1 from public.bookings k where k.bed_id=b.id and k.status='pending')
 group by 1
$$;
create function public.stayb_request(kind text, joining date, resident text, mobile text, info jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
 if joining not between today and today+7 or not exists(select from public.stayb_openings() where plan=kind)
 or info->>'accepted' is distinct from 'true' then raise exception 'Review date, terms and availability'; end if;
 perform pg_advisory_xact_lock(72199204);
 if (select count(*) from public.stayb_requests where created_at > now()-interval '1 hour') >= 50 then
 raise exception 'Please contact management'; end if;
 insert into public.stayb_requests(property_id,plan,arrival,full_name,phone,details)
 values(case when kind='standard' then 'ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid else 'd9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid end,
 kind,joining,trim(resident),mobile,info)
 on conflict(phone,arrival) where not closed do nothing;
end $$;
revoke execute on function public.stayb_openings(), public.stayb_request(text,date,text,text,jsonb) from public;
grant execute on function public.stayb_openings(), public.stayb_request(text,date,text,text,jsonb) to authenticated,anon;
