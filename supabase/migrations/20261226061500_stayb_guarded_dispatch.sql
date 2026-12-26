-- No triggers or workers. One durable claim immediately before each Graph POST.
create table nivaops_review.announcement_attempt (
 id uuid primary key default gen_random_uuid(),
 draft uuid not null references nivaops_review.stayb_announcement_drafts(id),
 version_at timestamptz not null, poster text not null, actor uuid not null,
 source text not null, stay uuid not null, destination bytea not null,
 claimed_at timestamptz not null default now(), event_at timestamptz,
 state text not null default 'pending' check(state in ('pending','unknown','rejected','accepted','sent','failed','delivered','read')),
 wamid text unique, code integer,
 unique(draft,source,stay),unique(draft,destination)
);
alter table nivaops_review.announcement_attempt enable row level security;
revoke all on nivaops_review.announcement_attempt from public,anon,authenticated,service_role;
create index announcement_recent on nivaops_review.announcement_attempt(claimed_at);

create function public.stayb_dispatch(op text,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 d nivaops_review.stayb_announcement_drafts;
 actor uuid;
 targets jsonb;
 summary jsonb;
 item jsonb;
 claim uuid;
 ranks text[]:=array['accepted','sent','failed','delivered','read'];
begin
 if op='event' then
   if not (p->>'status'=any(ranks)) or (p->>'time')::bigint not between 1 and extract(epoch from now())+300 then return 'true'; end if;
   update nivaops_review.announcement_attempt set state=p->>'status',event_at=to_timestamp((p->>'time')::bigint),
     code=case when p->>'status'='failed' then (p->>'code')::int end
   where wamid=p->>'id' and array_position(ranks,state)<array_position(ranks,p->>'status');
   if found then return 'true'; end if;
   return to_jsonb(exists(select from nivaops_review.announcement_attempt where wamid=p->>'id')
     or not exists(select from nivaops_review.announcement_attempt where state='pending' and claimed_at>now()-interval '2 minutes'));
 end if;
 if op='finish' then
   update nivaops_review.announcement_attempt set state=p->>'state',wamid=p->>'wamid',code=(p->>'code')::int
   where id=(p->>'claim')::uuid and state='pending' and p->>'state' in ('accepted','rejected','unknown');
   return to_jsonb(found);
 end if;
 actor:=(p->>'actor')::uuid;
 if op='claim' then perform pg_advisory_xact_lock(261226,2); end if;
 if not exists(select from public.memberships where user_id=actor and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and role='owner')
 then raise exception 'Owner required'; end if;
 select * into d from nivaops_review.stayb_announcement_drafts where id=(p->>'draft')::uuid;
 if not found then raise exception 'No draft'; end if;
 if op='status' then
   select coalesce(jsonb_agg(jsonb_build_object('state',state,'code',code,'count',n)),'[]') into summary
   from (select state,code,count(*) n from nivaops_review.announcement_attempt where draft=d.id group by state,code order by state,code) t;
   return summary;
 end if;
 if exists(select from nivaops_review.announcement_attempt where code=131042 and state in ('failed','rejected') and greatest(event_at,claimed_at)>now()-interval '1 hour') then
   if op='review' then return '{"blocked":"billing"}'::jsonb; end if;
   return null;
 end if;
 if d.archived_at is not null or not d.media or d.updated_at is distinct from (p->>'version')::timestamptz
   or coalesce(p->>'poster','') !~ '^[a-f0-9]{64}$'
   or exists(select from nivaops_review.announcement_attempt where draft=d.id and (version_at<>d.updated_at or poster<>p->>'poster'))
 then raise exception 'Draft changed'; end if;
 select coalesce(jsonb_agg(to_jsonb(t) order by t.source,t.stay),'[]') into targets from (
   select r.source,r.stay,r.name,r.building,r.room,r.phone from nivaops_review.stayb_announcement_audience() r
   where (d.audience='all' or d.audience=r.scope) and (d.recipient_group='all' or d.recipient_group=r.source)
   and r.phone is not null and not r.duplicate and case when d.category='notice' then r.notice else r.marketing end is true
   and (r.source<>'booking' or r.arrival>=(now() at time zone 'Asia/Kolkata')::date)
   and (r.source<>'short' or r.checkout>=(now() at time zone 'Asia/Kolkata')::date)
   and not exists(select from nivaops_review.announcement_attempt a where
     (a.draft=d.id and a.source=r.source and a.stay=r.stay) or
     (a.destination=sha256(convert_to(r.phone,'UTF8')) and (a.draft=d.id or (a.poster=p->>'poster' and a.claimed_at>now()-interval '24 hours'))))
 ) t;
 if op='review' and (select count(*) from nivaops_review.announcement_attempt where claimed_at>now()-interval '24 hours')+least(10,jsonb_array_length(targets))>150 then return '{"blocked":"limit"}'::jsonb;end if;
 if op='review' then return jsonb_build_object('category',d.category,'title',d.title,'audience',d.audience,'group',d.recipient_group,'targets',targets); end if;
 if op is distinct from 'claim' or not exists(select from jsonb_array_elements(targets) as x where x=p->'item') then return null; end if;
 if (select count(*) from nivaops_review.announcement_attempt where claimed_at>now()-interval '24 hours')>=150 then return null; end if;
 item:=p->'item';
 insert into nivaops_review.announcement_attempt(draft,version_at,poster,actor,source,stay,destination)
 values(d.id,d.updated_at,p->>'poster',actor,item->>'source',(item->>'stay')::uuid,sha256(convert_to(item->>'phone','UTF8')))
 on conflict do nothing returning id into claim;
 return to_jsonb(claim);
end $$;
revoke all on function public.stayb_dispatch(text,jsonb) from public,anon,authenticated;
grant execute on function public.stayb_dispatch(text,jsonb) to service_role;
