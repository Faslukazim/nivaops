set local lock_timeout='4s';

alter table nivaops_review.stayb_announcement_drafts
  drop constraint stayb_announcement_drafts_body_check,
  add constraint stayb_announcement_drafts_body_check check (length(body)<=1024 and (length(trim(body))>0 or media));

-- A poster-only announcement can be saved as a draft; no send action exists.
create or replace function public.stayb_announcement_admin(op text, payload jsonb default '{}')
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
   if payload->>'category' is null or payload->>'audience' is null or nullif(trim(payload->>'title'),'') is null or (nullif(trim(payload->>'body'),'') is null and not coalesce((payload->>'media')::boolean,false))
   then raise exception 'Enter draft details'; end if;
   if payload->>'id' is null then
     insert into nivaops_review.stayb_announcement_drafts(category,audience,title,body,media,created_by)
     values(payload->>'category',payload->>'audience',trim(payload->>'title'),coalesce(trim(payload->>'body'),''),coalesce((payload->>'media')::boolean,false),actor) returning id into new_id;
   else
     update nivaops_review.stayb_announcement_drafts set category=payload->>'category',audience=payload->>'audience',
       title=trim(payload->>'title'),body=coalesce(trim(payload->>'body'),''),media=coalesce((payload->>'media')::boolean,false),updated_at=now()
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
