-- Temporary actual stays, separate from monthly occupancies and financial receipts.
create table public.stayb_short_stays (
 id uuid primary key,
 organization_id uuid not null references public.organizations(id),
 property_id uuid not null references public.properties(id),
 bed_id uuid not null references public.beds(id),
 guest_name text not null check(length(btrim(guest_name)) between 2 and 100),
 checked_in_at timestamptz not null default now(),
 expected_checkout timestamp not null,
 checked_out_at timestamptz
);
create unique index stayb_one_active_short_stay on public.stayb_short_stays(bed_id) where checked_out_at is null;
create index on public.stayb_short_stays(property_id) where checked_out_at is null;
alter table public.stayb_short_stays enable row level security;
revoke all on public.stayb_short_stays from public,anon,authenticated;
grant select on public.stayb_short_stays to authenticated;
create policy stayb_short_stays_member_read on public.stayb_short_stays for select to authenticated
 using (public.is_org_member(organization_id));

create function public.stayb_grid_short_checkin(p_id uuid,p_bed uuid,p_name text,p_checkout timestamp)
returns uuid language plpgsql security definer set search_path='' as $$
declare company uuid; property uuid; bed_status text; previous public.stayb_short_stays%rowtype;
declare current_local timestamp := now() at time zone 'Asia/Kolkata';
begin
 if p_id is null or p_bed is null or length(btrim(coalesce(p_name,''))) not between 2 and 100
   or p_checkout is null or p_checkout<=current_local or p_checkout>current_local+interval '7 days'
 then raise exception 'Enter the guest and expected checkout within 7 days.' using errcode='22023'; end if;
 select p.organization_id,p.id,b.status::text into company,property,bed_status from public.beds b
 join public.rooms r on r.id=b.room_id join public.properties p on p.id=r.property_id
 where b.id=p_bed and r.status='active' for update of b;
 if not found or auth.uid() is null or company is distinct from 'd58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid
   or public.is_org_owner_or_manager(company) is not true then raise exception 'StayB manager access required.' using errcode='42501'; end if;
 select * into previous from public.stayb_short_stays where id=p_id;
 if found then
  if previous.bed_id=p_bed and previous.guest_name=btrim(p_name) and previous.expected_checkout=p_checkout and previous.checked_out_at is null then return p_id; end if;
  raise exception 'Short stay changed. Refresh and review before retrying.';
 end if;
 if bed_status<>'available' or exists(select from public.occupancies where bed_id=p_bed and status='active')
   or exists(select from public.bookings where bed_id=p_bed and status='pending')
   or exists(select from public.stayb_short_stays where bed_id=p_bed and checked_out_at is null)
 then raise exception 'Bed is occupied or reserved for a monthly stay. Choose a free bed.'; end if;
 insert into public.stayb_short_stays(id,organization_id,property_id,bed_id,guest_name,expected_checkout)
   values(p_id,company,property,p_bed,btrim(p_name),p_checkout);
 update public.beds set status='occupied' where id=p_bed;
 return p_id;
end $$;

create function public.stayb_grid_short_checkout(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare job public.stayb_short_stays%rowtype;
begin
 select * into job from public.stayb_short_stays where id=p_id;
 if not found or auth.uid() is null or public.is_org_owner_or_manager(job.organization_id) is not true
    or job.organization_id is distinct from 'd58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid
 then raise exception 'StayB manager access required.' using errcode='42501'; end if;
 perform 1 from public.beds where id=job.bed_id for update;
 select * into job from public.stayb_short_stays where id=p_id for update;
 if job.checked_out_at is not null then return true; end if;
 if exists(select from public.occupancies where bed_id=job.bed_id and status='active')
   or exists(select from public.bookings where bed_id=job.bed_id and status='pending')
 then raise exception 'Bed has another assignment. Review before checkout.'; end if;
 update public.stayb_short_stays set checked_out_at=now() where id=p_id;
 update public.beds set status='available' where id=job.bed_id;
 return true;
end $$;
revoke all on function public.stayb_grid_short_checkin(uuid,uuid,text,timestamp), public.stayb_grid_short_checkout(uuid) from public,anon;
grant execute on function public.stayb_grid_short_checkin(uuid,uuid,text,timestamp), public.stayb_grid_short_checkout(uuid) to authenticated;

-- Serialize monthly assignments and reservations against actual temporary occupancy.
create function public.stayb_short_guard_monthly_bed() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if (tg_table_name='occupancies' and new.status::text<>'active') or (tg_table_name='bookings' and new.status::text<>'pending') then return new; end if;
 if new.bed_id is null then return new; end if;
 perform 1 from public.beds b join public.rooms r on r.id=b.room_id join public.properties p on p.id=r.property_id
  where b.id=new.bed_id and p.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' for update of b;
 if found and exists(select from public.stayb_short_stays where bed_id=new.bed_id and checked_out_at is null)
 then raise exception 'Short-stay guest is still checked in. Confirm checkout before allocating this bed.'; end if;
 return new;
end $$;
revoke all on function public.stayb_short_guard_monthly_bed() from public,anon,authenticated;
create trigger stayb_short_guard_occupancy before insert or update of bed_id,status on public.occupancies for each row execute function public.stayb_short_guard_monthly_bed();
create trigger stayb_short_guard_booking before insert or update of bed_id,status on public.bookings for each row execute function public.stayb_short_guard_monthly_bed();

create function public.stayb_short_guard_bed_state() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.status::text<>'occupied' and exists(select from public.stayb_short_stays where bed_id=new.id and checked_out_at is null)
 then raise exception 'Confirm short-stay checkout first.'; end if;
 return new;
end $$;
revoke all on function public.stayb_short_guard_bed_state() from public,anon,authenticated;
create trigger stayb_short_guard_bed before update of status on public.beds for each row execute function public.stayb_short_guard_bed_state();
