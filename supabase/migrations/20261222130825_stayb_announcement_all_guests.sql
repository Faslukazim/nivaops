set local lock_timeout='4s';

-- Preserve existing monthly consent records and draft audiences. Guest consent
-- belongs to a specific confirmed booking or checked-in short stay and phone.
create table nivaops_review.stayb_announcement_guest_consent (
 source text not null check (source in ('booking','short')),
 stay uuid not null,
 phone text not null check (nivaops_review.stayb_announcement_phone_format(phone)),
 notice boolean,
 marketing boolean,
 changed_by uuid not null,
 changed_at timestamptz not null default now(),
 primary key (source,stay)
);
alter table nivaops_review.stayb_announcement_guest_consent enable row level security;
revoke all on nivaops_review.stayb_announcement_guest_consent from public,anon,authenticated,service_role;
alter table nivaops_review.stayb_announcement_drafts add column recipient_group text not null default 'monthly'
 check (recipient_group in ('all','monthly','booking','short'));

create function nivaops_review.stayb_announcement_audience()
returns table(stay uuid,name text,building text,scope text,room text,phone text,duplicate boolean,notice boolean,marketing boolean,source text,arrival date,checkout date)
language sql stable set search_path='' as $$
 with props as (
  select p.id,p.name,case when p.id='ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid then 'stayb' else 'elite' end scope
  from public.properties p where p.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
   and p.id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4')
   and p.status='active' and not coalesce(p.is_demo,false)
 ), guest_raw as (
  select b.id stay,b.name,p.name building,p.scope,r.room_number room,b.phone,'booking'::text source,b.expected_join_date::date arrival,null::date checkout
  from public.bookings b join props p on p.id=b.property_id left join public.rooms r on r.id=b.room_id
  where b.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and b.status='pending' and b.advance_amount>0 and b.expired_at is null
  union all
  select s.id,s.guest_name,p.name,p.scope,r.room_number,q.phone,'short'::text,(s.checked_in_at at time zone 'Asia/Kolkata')::date,s.expected_checkout::date
  from public.stayb_short_stays s join props p on p.id=s.property_id left join public.beds b on b.id=s.bed_id
  left join public.rooms r on r.id=b.room_id left join public.stayb_requests q on q.id=s.source_request_id
  where s.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and s.checked_out_at is null
 ), normalized as (
  select g.*,regexp_replace(coalesce(g.phone,''),'[[:space:]().-]','','g') digits from guest_raw g
 ), guest_numbers as (
  select g.stay,g.name,g.building,g.scope,g.room,g.source,g.arrival,g.checkout,
   case when digits ~ '^([+]91|91|0)?[6-9][0-9]{9}$' then right(digits,10)
    when digits like '+%' and nivaops_review.stayb_announcement_phone_format(digits) then digits end phone
  from normalized g
 ), combined as (
  select m.stay,m.name,m.building,m.scope,m.room,m.phone,m.notice,m.marketing,'monthly'::text source,null::date arrival,null::date checkout
  from nivaops_review.stayb_announcement_roster() m
  union all
  select g.stay,g.name,g.building,g.scope,g.room,g.phone,c.notice,c.marketing,g.source,g.arrival,g.checkout
  from guest_numbers g left join nivaops_review.stayb_announcement_guest_consent c on c.source=g.source and c.stay=g.stay and c.phone=g.phone
 ), counted as (
  select c.*,count(*) over(partition by c.phone) multiple from combined c
 )
 select c.stay,c.name,c.building,c.scope,c.room,c.phone,c.phone is not null and c.multiple>1,
   case when c.phone is not null and c.multiple=1 then c.notice end,
   case when c.phone is not null and c.multiple=1 then c.marketing end,
   c.source,c.arrival,c.checkout from counted c
$$;
revoke all on function nivaops_review.stayb_announcement_audience() from public,anon,authenticated,service_role;
-- A poster-only announcement can be saved as a draft; no send action exists.
create or replace function public.stayb_announcement_admin(op text, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid();
 contact record;
 kind text;
 contact_source text;
 selected_group text;
 permission boolean;
 new_id uuid;
begin
 if not exists(select from public.memberships where user_id=actor and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and role::text in ('owner','manager'))
 then raise exception 'Manager access required'; end if;
 if op='consent' then
   kind:=payload->>'category';
   if kind is null or kind not in ('notice','marketing') or jsonb_typeof(payload->'allowed') not in ('boolean','null') or not payload ? 'allowed'
   then raise exception 'Invalid consent'; end if;
   permission:=(payload->>'allowed')::boolean;
   contact_source:=coalesce(payload->>'source','monthly');
   if contact_source not in ('monthly','booking','short') then raise exception 'Invalid contact source'; end if;
   select * into contact from nivaops_review.stayb_announcement_audience() where stay=(payload->>'stay')::uuid and source=contact_source;
   if not found or contact.phone is null or contact.duplicate or contact.phone is distinct from payload->>'phone'
   then raise exception 'Current contact must be checked first'; end if;
   if permission is true and payload->>'verified' is distinct from 'true' then raise exception 'Confirm resident permission first'; end if;
   if contact_source='monthly' then
   insert into nivaops_review.stayb_announcement_consent as current(stay,phone,notice,marketing,changed_by)
   values(contact.stay,contact.phone,case when kind='notice' then permission end,case when kind='marketing' then permission end,actor)
   on conflict(stay) do update set phone=excluded.phone,
     notice=case when kind='notice' then excluded.notice when current.phone=excluded.phone then current.notice end,
     marketing=case when kind='marketing' then excluded.marketing when current.phone=excluded.phone then current.marketing end,
     changed_by=actor,changed_at=now();
   else
    insert into nivaops_review.stayb_announcement_guest_consent as current(source,stay,phone,notice,marketing,changed_by)
    values(contact_source,contact.stay,contact.phone,case when kind='notice' then permission end,case when kind='marketing' then permission end,actor)
    on conflict(source,stay) do update set phone=excluded.phone,
      notice=case when kind='notice' then excluded.notice when current.phone=excluded.phone then current.notice end,
      marketing=case when kind='marketing' then excluded.marketing when current.phone=excluded.phone then current.marketing end,
      changed_by=actor,changed_at=now();
   end if;
 elsif op='save' then
   selected_group:=coalesce(payload->>'recipient_group','monthly');
   if selected_group not in ('all','monthly','booking','short') then raise exception 'Invalid audience'; end if;
   if payload->>'category' is null or payload->>'audience' is null or nullif(trim(payload->>'title'),'') is null or (nullif(trim(payload->>'body'),'') is null and not coalesce((payload->>'media')::boolean,false))
   then raise exception 'Enter draft details'; end if;
   if payload->>'id' is null then
     insert into nivaops_review.stayb_announcement_drafts(category,audience,recipient_group,title,body,media,created_by)
     values(payload->>'category',payload->>'audience',selected_group,trim(payload->>'title'),coalesce(trim(payload->>'body'),''),coalesce((payload->>'media')::boolean,false),actor) returning id into new_id;
   else
     update nivaops_review.stayb_announcement_drafts set category=payload->>'category',audience=payload->>'audience',recipient_group=selected_group,
       title=trim(payload->>'title'),body=coalesce(trim(payload->>'body'),''),media=coalesce((payload->>'media')::boolean,false),updated_at=now()
     where id=(payload->>'id')::uuid returning id into new_id;
     if not found then raise exception 'Draft not found'; end if;
   end if;
 elsif op is distinct from 'list' then raise exception 'Invalid action'; end if;
 return jsonb_build_object('saved',new_id,'rows',coalesce((select jsonb_agg(to_jsonb(r) order by r.building,r.name) from nivaops_review.stayb_announcement_audience() r),'[]'::jsonb),
 'drafts',coalesce((select jsonb_agg(to_jsonb(d) order by d.updated_at desc) from
   (select id,category,audience,recipient_group,title,body,media,updated_at from nivaops_review.stayb_announcement_drafts order by updated_at desc limit 50)d),'[]'::jsonb));
end $$;
revoke all on function public.stayb_announcement_admin(text,jsonb) from public,anon;
grant execute on function public.stayb_announcement_admin(text,jsonb) to authenticated;
