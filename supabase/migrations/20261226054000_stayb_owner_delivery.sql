-- The existing row stays attempt 1. No default can create a second send.
alter table public.stayb_owner_message_test
  drop constraint stayb_owner_message_test_pkey,
  add column attempt smallint default 1 primary key check (attempt between 1 and 3),
  add column delivery text check (delivery in ('sent','failed','delivered','read')),
  add column event_at timestamptz,
  add column failure_code integer,
  add column retry_owner uuid,
  add unique(wamid);

create function public.stayb_test_retry(p_attempt integer,p_owner uuid)
returns integer language plpgsql set search_path='' as $$
declare last_test public.stayb_owner_message_test;
begin
  perform pg_advisory_xact_lock(261225, 1);
  if not exists(select from public.memberships where user_id=p_owner
    and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and role='owner') then return null; end if;
  select * into last_test from public.stayb_owner_message_test order by attempt desc limit 1 for update;
  if not found or last_test.attempt is distinct from p_attempt or p_attempt>=3
    or exists(select from public.stayb_owner_message_test where
       state<>'rejected' and delivery is distinct from 'failed')
    or greatest(last_test.event_at,last_test.attempted_at)>now()-interval '5 minutes'
    then return null; end if;
  insert into public.stayb_owner_message_test(attempt,retry_owner) values(p_attempt+1,p_owner);
  return p_attempt+1;
end $$;

create function public.stayb_test_event(p_id text,p_status text,p_time bigint,p_code integer)
returns boolean language plpgsql set search_path='' as $$
declare ranks text[]:=array['sent','failed','delivered','read']; current_test public.stayb_owner_message_test;
begin
  if p_status is null or not p_status=any(ranks) or p_time is null
     or p_time<1 or p_time>extract(epoch from now())+300 then return true; end if;
  perform pg_advisory_xact_lock(261225,1);
  select * into current_test from public.stayb_owner_message_test where wamid=p_id for update;
  if not found then
    -- Meta can beat persistence of the accepted ID. Ask for redelivery briefly.
    return not exists(select from public.stayb_owner_message_test
      where state='pending' and attempted_at>now()-interval '2 minutes');
  end if;
  if array_position(ranks,p_status)>coalesce(array_position(ranks,current_test.delivery),0) then
    update public.stayb_owner_message_test set delivery=p_status,event_at=to_timestamp(p_time),
       failure_code=case when p_status='failed' then p_code end
    where wamid=p_id;
  end if;
  return true;
end $$;

revoke all on function public.stayb_test_retry(integer,uuid),public.stayb_test_event(text,text,bigint,integer)
 from public,anon,authenticated;
grant execute on function public.stayb_test_retry(integer,uuid),public.stayb_test_event(text,text,bigint,integer) to service_role;
grant update(delivery,event_at,failure_code) on public.stayb_owner_message_test to service_role;
