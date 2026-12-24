-- Distinct alternative-only match opens To do, not Waiting. No message side effects.
-- Existing owner push text remains generic (Check availability), no AC offer promise.
create or replace function nivaops_review.stayb_owner_push_snapshot()
returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_object_agg(x->>'id',jsonb_build_object(
   'beds',x->>'beds','type',x->>'room_type','arrival',x->>'target_date',
   'kind',coalesce(x->>'match_kind',case when jsonb_typeof(x->'nonac_alternative')='object' then 'nonac_alternative' end,'none'),
   'property',x->>'match_property','room',x->>'match_room','available',x->>'match_available_on',
   'count',coalesce(x->>'match_count',x#>>'{nonac_alternative,count}'),
   'free',coalesce(x->>'match_free_count',x#>>'{nonac_alternative,free_count}'),
   'total',coalesce(x->>'match_total_count',x#>>'{nonac_alternative,count}'),
   'later',x->>'match_later_on','split',x->>'match_split'
 )), '{}'::jsonb)
 from jsonb_array_elements(public.stayb_vacancy_followups()) x
 where x->>'kind'='enquiry' and (x->>'target_date')::date >= (now() at time zone 'Asia/Kolkata')::date
$$;
revoke all on function nivaops_review.stayb_owner_push_snapshot() from public,anon,authenticated,service_role;

-- A changed snapshot is not itself a reason to notify (e.g. an option worsened).
create or replace function nivaops_review.stayb_match_improved(old jsonb,new jsonb)
returns boolean language sql immutable set search_path='' as $$
  with rank as (
    select case old->>'kind' when 'free' then 6 when 'notice' then 5 when 'short' then 5 when 'relocate' then 4 when 'alternative' then 3 when 'staged' then 2 when 'partial' then 1 when 'nonac_alternative' then 0.5 else 0 end before,
      case new->>'kind' when 'free' then 6 when 'notice' then 5 when 'short' then 5 when 'relocate' then 4 when 'alternative' then 3 when 'staged' then 2 when 'partial' then 1 when 'nonac_alternative' then 0.5 else 0 end after
  )
  select after>before or (after=before and after>0 and (
    coalesce((new->>'count')::int,0)>coalesce((old->>'count')::int,case when before>=3 then (old->>'beds')::int else 0 end)
    or (old->>'free' is not null and (new->>'free')::int>(old->>'free')::int)
    or coalesce((new->>'total')::int,0)>coalesce((old->>'total')::int,case when before>=3 then (old->>'beds')::int else 0 end)
    or (old->>'available' is not null and new->>'available'<old->>'available')
    or (old->>'later' is not null and new->>'later'<old->>'later')
    or (old->>'split'='true' and new->>'split'='false')
  )) from rank
$$;
revoke all on function nivaops_review.stayb_match_improved(jsonb,jsonb) from public,anon,authenticated,service_role;
