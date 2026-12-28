-- The scheduler never discovers drafts. Only explicit owner approvals create work.
create table nivaops_review.announcement_job (
 id uuid primary key default gen_random_uuid(),
 draft uuid not null references nivaops_review.stayb_announcement_drafts(id),
 actor uuid not null, approval text unique not null,
 payload jsonb not null, total integer not null check(total between 1 and 150),
 accepted integer not null default 0 check(accepted between 0 and total),
 created_at timestamptz not null default clock_timestamp(),
 changed_at timestamptz not null default clock_timestamp(),
 state text not null default 'queued' check(state in ('queued','starting','running','stopping','stopped','completed','paused')),
 reason text, ticket uuid unique, lease uuid unique
);
alter table nivaops_review.announcement_job enable row level security;
revoke all on nivaops_review.announcement_job from public,anon,authenticated,service_role;
create unique index announcement_one_active on nivaops_review.announcement_job(draft)
 where state in ('queued','starting','running','stopping');

create function public.stayb_announcement_job(op text,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j nivaops_review.announcement_job; owner_id uuid; target uuid;
begin
 if op='take' then
   update nivaops_review.announcement_job set ticket=null,lease=gen_random_uuid(),state='running',changed_at=now()
    where ticket=(p->>'ticket')::uuid and state='starting' and changed_at>now()-interval '90 seconds'
    returning * into j;
   if not found then return null; end if;
   return jsonb_build_object('actor',j.actor,'lease',j.lease,'payload',j.payload);
 end if;
 if op='finish' then
   select * into j from nivaops_review.announcement_job where lease=(p->>'lease')::uuid and state in ('running','stopping') for update;
   if not found then return null; end if;
   j.accepted:=j.accepted+coalesce((p->>'count')::int,0);
   update nivaops_review.announcement_job set accepted=j.accepted,
    state=case when p->>'state' is distinct from 'submitted' then 'paused'
      when j.accepted=j.total then 'completed'
      when j.state='stopping' then 'stopped'
      when p->'next'->>'review' is not null then 'queued' else 'paused' end,
    reason=case when p->>'state'<>'submitted' then p->>'state' end,
    payload=case when j.state='running' and p->>'state'='submitted' and p->'next'->>'review' is not null
      then j.payload||(p->'next') else '{}'::jsonb end,
    lease=null,changed_at=now() where id=j.id;
   return 'true';
 end if;
 owner_id:=(p->>'actor')::uuid;
 target:=(p->>'draft')::uuid;
 if not exists(select from public.memberships where user_id=owner_id and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and role='owner')
 then raise exception 'Owner required'; end if;
 if op='queue' then
   if (p->>'expires')::bigint<=extract(epoch from now())*1000 then return null; end if;
   insert into nivaops_review.announcement_job(draft,actor,approval,payload,total)
   values(target,owner_id,p->>'approval',p-'actor'-'total'-'approval',(p->>'total')::int)
   on conflict do nothing;
 elsif op='stop' then
   update nivaops_review.announcement_job set state=case when state='running' then 'stopping' else 'stopped' end,
     ticket=null,payload='{}',changed_at=now()
   where id=(p->>'id')::uuid and draft=target and state in ('queued','starting','running');
 elsif op is distinct from 'status' then raise exception 'Invalid operation';
 end if;
 select * into j from nivaops_review.announcement_job where draft=target order by created_at desc limit 1;
 if not found then return null; end if;
 return jsonb_build_object('id',j.id,'state',j.state,'accepted',j.accepted,'total',j.total,'reason',j.reason);
end $$;
revoke all on function public.stayb_announcement_job(text,jsonb) from public,anon,authenticated;
grant execute on function public.stayb_announcement_job(text,jsonb) to service_role;

create function nivaops_review.announcement_tick() returns void
language plpgsql security definer set search_path='' as $$
declare nonce uuid;
begin
 -- Fail closed on a lost HTTP response or expired review. Never replay a batch.
 update nivaops_review.announcement_job set state='paused',reason='timeout',ticket=null,lease=null,payload='{}',changed_at=now()
 where (state in ('starting','running','stopping') and changed_at<now()-interval '3 minutes')
    or (state='queued' and (payload->>'expires')::bigint<=extract(epoch from now())*1000);
 -- Only one worker may be active across drafts. This keeps dispatch at one
 -- batch per scheduler tick, even if several notices are approved.
 perform pg_advisory_xact_lock(261226,3);
 if exists(select 1 from nivaops_review.announcement_job where state in ('starting','running','stopping')) then return; end if;
 for nonce in update nivaops_review.announcement_job set state='starting',ticket=gen_random_uuid(),changed_at=now()
  where id=(select id from nivaops_review.announcement_job where state='queued' order by created_at,id limit 1 for update skip locked) returning ticket
 loop
  perform net.http_post(url:='https://drlkmfhpthhkvnljuprm.supabase.co/functions/v1/stayb-announcement-send',
   headers:='{"Content-Type":"application/json"}'::jsonb,
   body:=jsonb_build_object('ticket',nonce),timeout_milliseconds:=120000);
 end loop;
end $$;
revoke all on function nivaops_review.announcement_tick() from public,anon,authenticated,service_role;
select cron.schedule('stayb-announcement-tick','* * * * *','select nivaops_review.announcement_tick()');
