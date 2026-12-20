-- Read-only matches for the NivaOps enquiry list. A notice is never a confirmed vacancy.
create function public.stayb_vacancy_followups()
returns jsonb language sql stable security invoker set search_path='' as $$
with clock as (
  select (now() at time zone 'Asia/Kolkata')::date as today
), props as (
  select id from public.properties
  where organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid
    and id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid,'d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid)
    and status='active' and not coalesce(is_demo,false)
), active_stays as (
  select o.bed_id,count(*) as residents,max(o.notice_end_date) as notice_end_date
  from public.occupancies o join public.beds b on b.id=o.bed_id
    join public.rooms r on r.id=b.room_id join props p on p.id=r.property_id
  where o.status='active' group by o.bed_id
), candidates as (
  select b.id as bed_id,r.id as room_id,r.property_id,
    r.id in ('5825567d-7db9-4cd8-9985-4abaf7832502'::uuid,'47a9cb5d-6730-44c2-a720-98bc0f6d3b39'::uuid,'f79a1f75-e848-46a3-8651-d362a554fecc'::uuid) as ac,
    case when a.residents is null then c.today else a.notice_end_date end as available_on,
    (a.residents is not null) as on_notice
  from public.rooms r join props p on p.id=r.property_id
    join public.beds b on b.room_id=r.id cross join clock c
    left join active_stays a on a.bed_id=b.id
  where r.status='active'
    and case when b.bed_number ~ '^[0-9]{1,4}$' then b.bed_number::integer between 1 and r.capacity else false end
    and ((b.status='available' and a.residents is null)
      or (b.status='occupied' and a.residents=1 and a.notice_end_date>=c.today))
    and not exists (select 1 from public.bookings k where k.bed_id=b.id and k.status='pending')
), matches as (
  select f.id,f.contact_name,f.kind,f.room_type,f.beds,f.split_rooms,f.target_date,f.status,
    case when m.available_on is null then null when m.on_notice then 'notice' else 'free' end as match_kind,
    m.available_on as match_available_on,
    f.created_at
  from public.stayb_followups f cross join clock c
  left join public.occupancies current_stay on f.kind='shift' and current_stay.id=f.occupancy_id and current_stay.status='active'
  left join lateral (
    select ranked.available_on,ranked.on_notice
    from (
      select b.available_on,b.on_notice,
        row_number() over (
          partition by b.property_id,case when f.split_rooms then null::uuid else b.room_id end
          order by b.available_on,b.on_notice,b.bed_id
        ) as bed_rank
      from candidates b
      where b.available_on<=f.target_date
        and (f.property_id is null or b.property_id=f.property_id)
        and (f.kind<>'shift' or (current_stay.id is not null and b.room_id<>current_stay.room_id))
        and (f.room_type='any' or (f.room_type='ac' and b.ac) or (f.room_type='nonac' and not b.ac))
    ) ranked
    where ranked.bed_rank=f.beds
    order by ranked.available_on,ranked.on_notice
    limit 1
  ) m on f.target_date>=c.today
  where f.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid and f.status in ('waiting','offered')
  order by (m.available_on is null),f.target_date,f.created_at,f.id
  limit 100
)
select coalesce(jsonb_agg(to_jsonb(f)-'created_at'
  order by (f.match_available_on is null),f.target_date,f.created_at,f.id),'[]'::jsonb) from matches f;
$$;
revoke all on function public.stayb_vacancy_followups() from public, anon, authenticated, service_role;
grant execute on function public.stayb_vacancy_followups() to authenticated, service_role;
