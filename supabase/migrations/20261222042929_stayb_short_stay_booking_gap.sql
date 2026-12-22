create or replace function public.stayb_grid_short_checkin(p_id uuid,p_bed uuid,p_name text,p_checkout timestamp)
returns uuid language plpgsql security definer set search_path='' as $$
declare company uuid; property uuid; bed_status text; previous public.stayb_short_stays%rowtype;
declare current_local timestamp := now() at time zone 'Asia/Kolkata';
begin
 if p_id is null or p_bed is null or length(btrim(coalesce(p_name,''))) not between 2 and 100
   or p_checkout is null or p_checkout<=current_local or p_checkout>current_local+interval '7 days'
 then raise exception 'Enter the guest and expected checkout within 7 days.' using errcode='22023'; end if;
 select p.organization_id,p.id,b.status::text into company,property,bed_status from public.beds b
 join public.rooms r on r.id=b.room_id join public.properties p on p.id=r.property_id
 where b.id=p_bed and r.status='active' and p.status='active' for update of b;
 if not found or auth.uid() is null or company is distinct from 'd58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid
   or public.is_org_owner_or_manager(company) is not true then raise exception 'StayB manager access required.' using errcode='42501'; end if;
 select * into previous from public.stayb_short_stays where id=p_id;
 if found then
  if previous.bed_id=p_bed and previous.guest_name=btrim(p_name) and previous.expected_checkout=p_checkout and previous.checked_out_at is null then return p_id; end if;
  raise exception 'Short stay changed. Refresh and review before retrying.';
 end if;
 -- Pending monthly bookings remain in place. A joining date has no time,
 -- so protect the entire joining day and allow only earlier checkouts.
 if exists(select from public.occupancies where bed_id=p_bed and status='active')
    or exists(select from public.stayb_short_stays where bed_id=p_bed and checked_out_at is null)
 then raise exception 'Bed is already occupied. Choose another bed.'; end if;
 if bed_status='available' then
   if exists(select from public.bookings where bed_id=p_bed and status='pending') then
     raise exception 'Bed reservation changed. Refresh and choose again.'; end if;
 elsif bed_status='reserved' then
   if not exists(select from public.bookings where bed_id=p_bed and status='pending')
      or exists(select from public.bookings where bed_id=p_bed and status='pending'
        and (expected_join_date is null or expected_join_date<=p_checkout::date))
   then raise exception 'Short stay must end before the monthly joining date.'; end if;
 else raise exception 'Bed is unavailable. Choose another bed.'; end if;
 insert into public.stayb_short_stays(id,organization_id,property_id,bed_id,guest_name,expected_checkout)
   values(p_id,company,property,p_bed,btrim(p_name),p_checkout);
 update public.beds set status='occupied' where id=p_bed;
 return p_id;
end $$;

create or replace function public.stayb_grid_short_checkout(p_id uuid)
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
 then raise exception 'Bed has another occupant. Review before checkout.'; end if;
 update public.stayb_short_stays set checked_out_at=now() where id=p_id;
 if exists(select from public.bookings where bed_id=job.bed_id and status='pending') then
   update public.beds set status='reserved' where id=job.bed_id;
 else
   update public.beds set status='available' where id=job.bed_id;
 end if;
 return true;
end $$;
-- The existing monthly guards still block new assignments or reservations
-- while the short-stay guest occupies a bed. Also protect direct date edits.
create function public.stayb_short_guard_booked_date() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.status::text<>'pending' or new.expected_join_date is not distinct from old.expected_join_date then
   return new;
 end if;
 perform 1 from public.beds b join public.rooms r on r.id=b.room_id join public.properties p on p.id=r.property_id
 where b.id=new.bed_id and p.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' for update of b;
 if found and exists(select from public.stayb_short_stays s where s.bed_id=new.bed_id
   and s.checked_out_at is null and (new.expected_join_date is null or new.expected_join_date<=s.expected_checkout::date))
 then raise exception 'Monthly joining must be after the short-stay checkout date.'; end if;
 return new;
end $$;
revoke all on function public.stayb_short_guard_booked_date() from public,anon,authenticated;
create trigger stayb_short_guard_booked_date before update of expected_join_date on public.bookings
 for each row execute function public.stayb_short_guard_booked_date();
