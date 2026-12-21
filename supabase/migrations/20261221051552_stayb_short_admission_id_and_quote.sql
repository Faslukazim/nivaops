create schema if not exists stayb_admission_private;
revoke all on schema stayb_admission_private from public;
grant usage on schema stayb_admission_private to anon, authenticated;

create table public.stayb_short_admissions (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '48 hours'),
  submitted_at timestamptz,
  full_name text,
  phone text,
  check_in timestamp not null,
  check_out timestamp not null,
  stay_price numeric(9,2) not null,
  early_fee numeric(9,2) not null,
  late_fee numeric(9,2) not null
);
alter table public.stayb_short_admissions enable row level security;
revoke all on public.stayb_short_admissions from public, anon, authenticated;
grant select on public.stayb_short_admissions to authenticated;

create function stayb_admission_private.is_manager()
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select from public.memberships
    where user_id=auth.uid()
      and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
      and role::text in ('owner','manager')
  );
$$;
revoke all on function stayb_admission_private.is_manager() from public;
grant execute on function stayb_admission_private.is_manager() to authenticated;

create policy short_admissions_staff_read on public.stayb_short_admissions for select
to authenticated using ((select stayb_admission_private.is_manager()));

create function stayb_admission_private.new_invite(p_in timestamp, p_out timestamp, p_price numeric, p_early boolean, p_early_fee numeric, p_late boolean, p_late_fee numeric)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid;
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not stayb_admission_private.is_manager() then raise exception 'Manager access required'; end if;
  if p_in is null or p_out is null or p_in::date not between today and today+7
     or p_out<=p_in or p_out>p_in+interval '48 hours'
     or (p_in::time<'12:00'::time and p_early is distinct from true)
     or (p_out::time>'11:00'::time and p_late is distinct from true)
     or (p_in::time>='12:00'::time and p_early is true)
     or (p_out::time<='11:00'::time and p_late is true)
     or p_price is null or p_price not between 0 and 100000
     or p_early_fee is null or p_early_fee not between 0 and 100000
     or p_late_fee is null or p_late_fee not between 0 and 100000
     or (p_early is distinct from true and p_early_fee<>0)
     or (p_late is distinct from true and p_late_fee<>0)
     or p_price+p_early_fee+p_late_fee>100000
  then raise exception 'Review the stay price and timings'; end if;
  insert into public.stayb_short_admissions(check_in,check_out,stay_price,early_fee,late_fee)
    values(p_in,p_out,p_price,p_early_fee,p_late_fee) returning id into result;
  return result;
end
$$;
revoke all on function stayb_admission_private.new_invite(timestamp,timestamp,numeric,boolean,numeric,boolean,numeric) from public;
grant execute on function stayb_admission_private.new_invite(timestamp,timestamp,numeric,boolean,numeric,boolean,numeric) to authenticated;

create function public.new_stayb_short_invite(p_in timestamp, p_out timestamp, p_price numeric, p_early boolean, p_early_fee numeric, p_late boolean, p_late_fee numeric)
returns uuid language sql security invoker set search_path='' as $$
  select stayb_admission_private.new_invite(p_in,p_out,p_price,p_early,p_early_fee,p_late,p_late_fee);
$$;
revoke all on function public.new_stayb_short_invite(timestamp,timestamp,numeric,boolean,numeric,boolean,numeric) from public, anon;
grant execute on function public.new_stayb_short_invite(timestamp,timestamp,numeric,boolean,numeric,boolean,numeric) to authenticated;

create function stayb_admission_private.quote(p_invite uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when submitted_at is not null then jsonb_build_object('submitted',true) else
    jsonb_build_object('check_in',check_in,'check_out',check_out,'stay_price',stay_price,'early_fee',early_fee,'late_fee',late_fee)
  end from public.stayb_short_admissions where id=p_invite and expires_at>now();
$$;
revoke all on function stayb_admission_private.quote(uuid) from public;
grant execute on function stayb_admission_private.quote(uuid) to anon, authenticated;

create function public.get_stayb_short_quote(p_invite uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select stayb_admission_private.quote(p_invite);
$$;
revoke all on function public.get_stayb_short_quote(uuid) from public;
grant execute on function public.get_stayb_short_quote(uuid) to anon, authenticated;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('stayb-short-ids','stayb-short-ids',false,5242880,
        array['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf']);

create function stayb_admission_private.can_upload(object_name text)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
  if object_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/proof$' then return false; end if;
  return exists (
    select from public.stayb_short_admissions
    where id=split_part(object_name,'/',1)::uuid and submitted_at is null and expires_at > now()
  );
end
$$;
revoke all on function stayb_admission_private.can_upload(text) from public;
grant execute on function stayb_admission_private.can_upload(text) to anon, authenticated;

create policy short_ids_guest_insert on storage.objects for insert to anon, authenticated
with check (bucket_id='stayb-short-ids' and stayb_admission_private.can_upload(name));
create policy short_ids_staff_read on storage.objects for select to authenticated
using (bucket_id='stayb-short-ids' and (select stayb_admission_private.is_manager()));

create function stayb_admission_private.submit(p_invite uuid,p_name text,p_phone text,p_rules boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare row_state public.stayb_short_admissions%rowtype;
begin
  select * into row_state from public.stayb_short_admissions where id=p_invite for update;
  if not found or row_state.expires_at<=now() then raise exception 'This link is expired or invalid'; end if;
  if row_state.submitted_at is not null then return true; end if;
  if p_rules is distinct from true or length(trim(coalesce(p_name,''))) not between 2 and 100
    or coalesce(p_phone,'') !~ '^[6-9][0-9]{9}$' then raise exception 'Review your admission details'; end if;
  if not exists (
    select from storage.objects where bucket_id='stayb-short-ids' and name=p_invite::text||'/proof'
      and metadata->>'mimetype' in ('image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf')
      and case when metadata->>'size' ~ '^[0-9]{1,10}$' then (metadata->>'size')::bigint between 1 and 5242880 else false end
  ) then raise exception 'Upload a supported ID file'; end if;
  update public.stayb_short_admissions set submitted_at=now(), full_name=trim(p_name), phone=p_phone where id=p_invite;
  return true;
end
$$;
revoke all on function stayb_admission_private.submit(uuid,text,text,boolean) from public;
grant execute on function stayb_admission_private.submit(uuid,text,text,boolean) to anon, authenticated;

create function public.submit_stayb_short_admission(p_invite uuid,p_name text,p_phone text,p_rules boolean)
returns boolean language sql security invoker set search_path='' as $$
  select stayb_admission_private.submit(p_invite,p_name,p_phone,p_rules);
$$;
revoke all on function public.submit_stayb_short_admission(uuid,text,text,boolean) from public;
grant execute on function public.submit_stayb_short_admission(uuid,text,text,boolean) to anon, authenticated;
