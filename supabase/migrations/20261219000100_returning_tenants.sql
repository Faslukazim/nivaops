alter table public.occupancies add column previous_stay_id uuid references public.occupancies(id);
create unique index occupancy_one_return on public.occupancies(previous_stay_id) where previous_stay_id is not null;

create function public.stay_phone_key(raw text) returns text
language sql immutable strict security invoker set search_path = '' as $$
  select case when left(ltrim(raw),1)<>'+' and digits ~ '^[0-9]{10}$' then '91' || digits
              when digits like '00%' then substr(digits,3)
              else digits end
  from (select regexp_replace(raw,'[^0-9]','','g') digits) normalized;
$$;

create function public.find_stays_by_phone(p_property uuid, p_phone text)
returns table(stay_id uuid, resident_name text, property_name text, room_number text,
              bed_number text, left_on date, current_stay boolean, held_deposit numeric)
language sql stable security invoker set search_path = '' as $$
  select o.id,t.name::text,p.name::text,r.room_number::text,b.bed_number::text,o.end_date,
         o.status='active',case when o.deposit_status='held' then o.deposit_amount else 0 end
  from public.properties scope
  join public.properties p on p.organization_id=scope.organization_id
  join public.occupancies o on o.property_id=p.id
  join public.tenants t on t.id=o.tenant_id and t.organization_id=p.organization_id
  left join public.rooms r on r.id=o.room_id
  left join public.beds b on b.id=o.bed_id
  where scope.id=p_property and public.is_property_member(scope.id)
    and t.status <> 'deleted' and o.status in ('ended','active')
    and length(public.stay_phone_key(p_phone)) between 7 and 15
    and public.stay_phone_key(t.phone)=public.stay_phone_key(p_phone)
    and not exists(select from public.occupancies newer where newer.previous_stay_id=o.id)
  order by (o.status='active') desc,o.end_date desc;
$$;

create function public.readmit_tenant(p_request uuid, p_input jsonb, p_previous uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  destination uuid := (p_input->>'propertyId')::uuid;
  result jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
  if exists(select from public.tenants where id=p_request) then
    result := public.admit_tenant(p_request,p_input);
    if p_previous is null or (result->>'previous_stay_id')::uuid is distinct from p_previous then
      raise exception 'Admission changed. Refresh tenants.';
    end if;
    return result;
  end if;
  perform 1 from public.occupancies where id=p_previous and status='ended' for update;
  if not found or not exists (
    select from public.find_stays_by_phone(destination,p_input->>'phone') m
    where m.stay_id=p_previous and not m.current_stay and m.left_on <= (p_input->>'joinDate')::date
  ) or exists (
    select from public.find_stays_by_phone(destination,p_input->>'phone') m where m.current_stay
  ) then raise exception 'Previous stay or phone changed. Check the phone and joining date again.'; end if;
  result := public.admit_tenant(p_request,p_input);
  update public.occupancies set previous_stay_id=p_previous
    where id=(result->>'id')::uuid and tenant_id=p_request and previous_stay_id is null;
  if not found then raise exception 'Could not link the previous stay.'; end if;
  return result || jsonb_build_object('previous_stay_id',p_previous);
end;
$$;
revoke execute on function public.stay_phone_key(text), public.find_stays_by_phone(uuid,text), public.readmit_tenant(uuid,jsonb,uuid) from public, anon;
grant execute on function public.stay_phone_key(text), public.find_stays_by_phone(uuid,text), public.readmit_tenant(uuid,jsonb,uuid) to authenticated;
