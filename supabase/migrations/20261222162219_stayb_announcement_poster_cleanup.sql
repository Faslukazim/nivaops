set local lock_timeout='4s';

-- Retire completed or unwanted poster drafts without losing their history.
-- Archive before file deletion so no new upload or edit can race a retry.
alter table nivaops_review.stayb_announcement_drafts
 add column archived_at timestamptz,
 add column poster_removed_at timestamptz,
 drop constraint stayb_announcement_drafts_body_check,
 add constraint stayb_announcement_drafts_body_check
  check (length(body)<=1024 and (length(trim(body))>0 or media or poster_removed_at is not null)),
 add constraint stayb_announcement_poster_cleanup_check
  check (poster_removed_at is null or (archived_at is not null and not media));

create function stayb_admission_private.can_write_announcement_poster(object_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select stayb_admission_private.can_manage_announcement_poster(object_name)
    and exists(select from nivaops_review.stayb_announcement_drafts
      where id::text=split_part(object_name,'/',1) and archived_at is null)
$$;
revoke all on function stayb_admission_private.can_write_announcement_poster(text) from public,anon;
grant execute on function stayb_admission_private.can_write_announcement_poster(text) to authenticated;
alter policy stayb_announcement_poster_insert on storage.objects
 with check (bucket_id='stayb-announcement-posters' and stayb_admission_private.can_write_announcement_poster(name));
alter policy stayb_announcement_poster_update on storage.objects
 using (bucket_id='stayb-announcement-posters' and stayb_admission_private.can_write_announcement_poster(name))
 with check (bucket_id='stayb-announcement-posters' and stayb_admission_private.can_write_announcement_poster(name));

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
     where id=(payload->>'id')::uuid and archived_at is null returning id into new_id;
     if not found then raise exception 'Draft not found or archived'; end if;
   end if;
 elsif op='archive_poster' then
   if payload->>'confirmed' is distinct from 'true' then raise exception 'Confirm poster deletion first'; end if;
   update nivaops_review.stayb_announcement_drafts
     set archived_at=coalesce(archived_at,now()),updated_at=now()
     where id=(payload->>'id')::uuid and (media or archived_at is not null)
     returning id into new_id;
   if not found then raise exception 'Saved poster not found'; end if;
 elsif op='finish_poster_cleanup' then
   select id into new_id from nivaops_review.stayb_announcement_drafts
     where id=(payload->>'id')::uuid and archived_at is not null for update;
   if not found then raise exception 'Archive poster first'; end if;
   -- Storage API removes the binary; this records completion only when metadata is absent.
   if exists(select from storage.objects where bucket_id='stayb-announcement-posters' and name=new_id::text||'/poster.jpg')
   then raise exception 'Poster is still stored'; end if;
   update nivaops_review.stayb_announcement_drafts
     set media=false,poster_removed_at=coalesce(poster_removed_at,now()),updated_at=now() where id=new_id;
 elsif op is distinct from 'list' then raise exception 'Invalid action'; end if;
 return jsonb_build_object('saved',new_id,'rows',coalesce((select jsonb_agg(to_jsonb(r) order by r.building,r.name) from nivaops_review.stayb_announcement_audience() r),'[]'::jsonb),
 'drafts',coalesce((select jsonb_agg(to_jsonb(d) order by d.updated_at desc) from
   (select id,category,audience,recipient_group,title,body,media,archived_at,poster_removed_at,updated_at from nivaops_review.stayb_announcement_drafts order by updated_at desc limit 50)d),'[]'::jsonb));
end $$;
revoke all on function public.stayb_announcement_admin(text,jsonb) from public,anon;
grant execute on function public.stayb_announcement_admin(text,jsonb) to authenticated;
