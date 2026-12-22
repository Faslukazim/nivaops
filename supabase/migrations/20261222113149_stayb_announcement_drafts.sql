set local lock_timeout='4s';

create table nivaops_review.stayb_announcement_consent (
  stay uuid primary key references public.occupancies(id) on delete cascade,
  phone text not null check (phone ~ '^[6-9][0-9]{9}$'),
  notice boolean,
  marketing boolean,
  changed_by uuid not null,
  changed_at timestamptz not null default now()
);
create table nivaops_review.stayb_announcement_drafts (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('notice','marketing')),
  audience text not null check (audience in ('all','stayb','elite')),
  title text not null check (length(title) between 1 and 100),
  body text not null check (length(body) between 1 and 1024),
  media boolean not null default false,
  created_by uuid not null,
  updated_at timestamptz not null default now()
);
alter table nivaops_review.stayb_announcement_consent enable row level security;
alter table nivaops_review.stayb_announcement_drafts enable row level security;
revoke all on nivaops_review.stayb_announcement_consent,nivaops_review.stayb_announcement_drafts from public,anon,authenticated,service_role;

create function nivaops_review.stayb_announcement_roster()
returns table(stay uuid, name text, building text, scope text, room text, phone text, duplicate boolean, notice boolean, marketing boolean)
language sql stable set search_path='' as $$
 with raw as (
   select o.id stay,t.name,p.name building,
     case p.id when 'ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid then 'stayb' else 'elite' end scope,
     r.room_number room,regexp_replace(coalesce(t.phone,''),'[[:space:]().\-]','','g') digits
   from public.occupancies o join public.tenants t on o.tenant_id=t.id
   join public.properties p on p.id=o.property_id
   left join public.rooms r on r.id=o.room_id
   where p.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
     and p.id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4')
     and p.status='active' and not coalesce(p.is_demo,false) and o.status='active'
     and t.status='active' and t.organization_id=p.organization_id
     and o.start_date<=(now() at time zone 'Asia/Kolkata')::date
 ), normalized as (
   select raw.*,case when digits ~ '^(\+91|91|0)?[6-9][0-9]{9}$' then right(digits,10) end mobile from raw
 ), counted as (
   select normalized.*,count(*) over(partition by mobile) multiple from normalized
 )
 select c.stay,c.name,c.building,c.scope,c.room,c.mobile,c.mobile is not null and c.multiple>1,
   case when c.mobile is not null and c.multiple=1 then s.notice end,
   case when c.mobile is not null and c.multiple=1 then s.marketing end
 from counted c left join nivaops_review.stayb_announcement_consent s on s.stay=c.stay and s.phone=c.mobile
$$;
revoke all on function nivaops_review.stayb_announcement_roster() from public,anon,authenticated,service_role;

create function public.stayb_announcement_admin(op text, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid();
 contact record;
 kind text;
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
   select * into contact from nivaops_review.stayb_announcement_roster() where stay=(payload->>'stay')::uuid;
   if not found or contact.phone is null or contact.duplicate or contact.phone is distinct from payload->>'phone'
   then raise exception 'Current contact must be checked first'; end if;
   if permission is true and payload->>'verified' is distinct from 'true' then raise exception 'Confirm resident permission first'; end if;
   insert into nivaops_review.stayb_announcement_consent as current(stay,phone,notice,marketing,changed_by)
   values(contact.stay,contact.phone,case when kind='notice' then permission end,case when kind='marketing' then permission end,actor)
   on conflict(stay) do update set phone=excluded.phone,
     notice=case when kind='notice' then excluded.notice when current.phone=excluded.phone then current.notice end,
     marketing=case when kind='marketing' then excluded.marketing when current.phone=excluded.phone then current.marketing end,
     changed_by=actor,changed_at=now();
 elsif op='save' then
   if payload->>'category' is null or payload->>'audience' is null or nullif(trim(payload->>'title'),'') is null or nullif(trim(payload->>'body'),'') is null
   then raise exception 'Enter draft details'; end if;
   if payload->>'id' is null then
     insert into nivaops_review.stayb_announcement_drafts(category,audience,title,body,media,created_by)
     values(payload->>'category',payload->>'audience',trim(payload->>'title'),trim(payload->>'body'),coalesce((payload->>'media')::boolean,false),actor) returning id into new_id;
   else
     update nivaops_review.stayb_announcement_drafts set category=payload->>'category',audience=payload->>'audience',
       title=trim(payload->>'title'),body=trim(payload->>'body'),media=coalesce((payload->>'media')::boolean,false),updated_at=now()
     where id=(payload->>'id')::uuid returning id into new_id;
     if not found then raise exception 'Draft not found'; end if;
   end if;
 elsif op is distinct from 'list' then raise exception 'Invalid action'; end if;
 return jsonb_build_object('saved',new_id,'rows',coalesce((select jsonb_agg(to_jsonb(r) order by r.building,r.name) from nivaops_review.stayb_announcement_roster() r),'[]'::jsonb),
 'drafts',coalesce((select jsonb_agg(to_jsonb(d) order by d.updated_at desc) from
   (select id,category,audience,title,body,media,updated_at from nivaops_review.stayb_announcement_drafts order by updated_at desc limit 50)d),'[]'::jsonb));
end $$;
revoke all on function public.stayb_announcement_admin(text,jsonb) from public,anon;
grant execute on function public.stayb_announcement_admin(text,jsonb) to authenticated;
