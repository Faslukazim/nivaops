-- Functions only. No backfill or changes to existing stays.
create function public.restore_ended_stay(p_stay uuid, p_tenant uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare
  o public.occupancies;
  t public.tenants;
begin
  select * into strict o from public.occupancies where id=p_stay and tenant_id=p_tenant and status='ended' for update;
  if public.is_property_member(o.property_id) is not true then raise exception 'Property access required'; end if;
  select * into strict t from public.tenants where id=p_tenant and status='archived' for update;
  if o.deposit_status in ('returned','adjusted','forfeited') or o.deposit_settled_at is not null
     or coalesce(o.checkout_summary->>'previous_bills','[]') <> '[]'
     or coalesce((o.checkout_summary->>'days')::int,0) <> 0
     or coalesce((o.checkout_summary->>'credit')::numeric,0) <> 0 then
    raise exception 'Review the financial settlement before reopening this stay.';
  end if;
  if exists(select from public.occupancies where previous_stay_id=o.id or (tenant_id=p_tenant and status='active'))
    or exists(select from public.find_stays_by_phone(o.property_id,t.phone) where current_stay)
    or not exists(select from public.beds b join public.rooms r on r.id=b.room_id
      where b.id=o.bed_id and r.id=o.room_id and r.property_id=o.property_id and r.status='active'
        and b.status='available' for update of b)
    or exists(select from public.bookings where bed_id=o.bed_id and status='pending')
    or exists(select from public.occupancies where bed_id=o.bed_id and status='active') then
    raise exception 'Check for a later stay, current tenant or unavailable bed.';
  end if;
  update public.beds set status='occupied' where id=o.bed_id and status='available';
  if not found then raise exception 'Cannot restore bed'; end if;
  update public.tenants set status='active' where id=t.id;
  if not found then raise exception 'Cannot restore tenant'; end if;
  update public.occupancies set status='active',end_date=null,notice_end_date=null,notice_deposit_action=null,
    checkout_summary=null, extension_from=null,extension_no_food=false where id=o.id;
  if not found then raise exception 'Cannot restore stay'; end if;
end;
$$;

create function public.edit_current_stay(p_stay uuid, p_tenant uuid, p_bed uuid, p_person jsonb, p_terms jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  o public.occupancies;
  t public.tenants;
  changed public.occupancies;
begin
  select * into strict o from public.occupancies where id=p_stay and tenant_id=p_tenant and bed_id=p_bed and status='active' for update;
  if public.is_property_member(o.property_id) is not true then raise exception 'Property access required'; end if;
  select * into strict t from public.tenants where id=p_tenant and status='active' for update;
  if public.stay_phone_key(t.phone) is distinct from public.stay_phone_key(p_person->>'phone')
    and exists(select from public.find_stays_by_phone(o.property_id,p_person->>'phone') where current_stay and stay_id<>o.id) then
    raise exception 'This phone belongs to a current tenant.';
  end if;
  changed := jsonb_populate_record(o,p_terms);
  if nullif(trim(p_person->>'name'),'') is null or nullif(p_person->>'phone','') is null
     or changed.monthly_rent<=0 or changed.rent_due_day not between 1 and 28
     or changed.deposit_amount<0 or changed.admission_fee<0 then raise exception 'Review tenant details.'; end if;
  if changed.start_date>o.notice_end_date or exists(select from public.occupancies where id=o.previous_stay_id and end_date>changed.start_date)
    then raise exception 'Check the joining date against the previous stay and notice.'; end if;
  update public.tenants set name=trim(p_person->>'name'),phone=p_person->>'phone',join_date=changed.start_date where id=t.id;
  if not found then raise exception 'Cannot save tenant'; end if;
  update public.occupancies set start_date=changed.start_date,monthly_rent=changed.monthly_rent,
    rent_due_day=changed.rent_due_day,deposit_amount=changed.deposit_amount,admission_fee=changed.admission_fee,
    move_in_collection=changed.move_in_collection,correction_reason=p_terms->>'correction_reason' where id=o.id;
  if not found then raise exception 'Cannot save stay'; end if;
end;
$$;
revoke all on function public.restore_ended_stay(uuid,uuid),public.edit_current_stay(uuid,uuid,uuid,jsonb,jsonb) from public,anon;
grant execute on function public.restore_ended_stay(uuid,uuid),public.edit_current_stay(uuid,uuid,uuid,jsonb,jsonb) to authenticated;

-- No access to the full kitchen roster or portal credentials.
create function public.current_stay_meals(p_stay uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select f.included from public.occupancies o
  join public.stayb_food f on f.stay=o.id
  join public.properties p on p.id=o.property_id
  where o.id=p_stay and o.status='active' and public.is_org_owner_or_manager(p.organization_id);
$$;
revoke all on function public.current_stay_meals(uuid) from public,anon;
grant execute on function public.current_stay_meals(uuid) to authenticated;
