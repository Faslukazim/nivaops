-- Keep ID bytes out of the enquiries table, public URLs and WhatsApp.
alter table public.stayb_requests add column short_id_attached boolean not null default false;
create table stayb_admission_private.request_ids (
  request_id uuid primary key references public.stayb_requests(id) on delete cascade,
  content_type text not null check (content_type in ('image/jpeg','image/png','image/webp','application/pdf')),
  proof bytea not null check (octet_length(proof) between 12 and 5242880),
  uploaded_at timestamptz not null default now()
);
alter table stayb_admission_private.request_ids enable row level security;
revoke all on table stayb_admission_private.request_ids from public, anon, authenticated;

create function stayb_admission_private.save_request_with_id(
  kind text, joining date, resident text, mobile text, info jsonb, id_base64 text
) returns void language plpgsql security definer set search_path to '' as $$
declare
  d date := (now() at time zone 'Asia/Kolkata')::date;
  bytes bytea;
  mime text;
  request uuid;
  room_type text := info->>'room';
  food text := info->>'food';
  checkout date;
  arrival_time text := info->>'arrivalTime';
begin
  if joining is null or joining not between d and d+7
    or length(btrim(coalesce(resident,''))) not between 2 and 100
    or coalesce(mobile,'') !~ '^[6-9][0-9]{9}$'
    or room_type is null or room_type not in ('ac','nonac')
    or kind is distinct from (case when room_type='ac' then 'ac' else 'standard' end)
    or food is null or food not in ('with','without')
    or info->>'flow' is distinct from 'short_stay_request_v5'
    or info->>'accepted' is distinct from 'true'
    or coalesce(arrival_time,'') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or coalesce(info->>'checkout','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  then raise exception 'Review date and contact details' using errcode='22023'; end if;
  checkout:=(info->>'checkout')::date;
  if checkout not between joining+1 and joining+7 then
    raise exception 'Review the stay dates' using errcode='22023';
  end if;

  -- Same lock as stayb_request, so request creation and duplicate recovery stay consistent.
  perform pg_advisory_xact_lock(72199204);
  if exists(select from public.stayb_requests r
    where r.phone=mobile and r.arrival=joining and not r.closed) then
    raise exception 'Already requested' using errcode='23505';
  end if;
  if (select count(*) from stayb_admission_private.request_ids where uploaded_at>now()-interval '1 day')>=40
   or (select count(*) from public.stayb_requests r where r.phone=mobile and r.created_at>now()-interval '1 day')>=5
    then raise exception 'Please contact management' using errcode='P0001'; end if;
  if id_base64 is null or octet_length(id_base64)>6990508 then
    raise exception 'Choose a photo or PDF up to 5 MB' using errcode='22023';
  end if;
  bytes:=decode(id_base64,'base64');
  if octet_length(bytes) not between 12 and 5242880 then
    raise exception 'Choose a photo or PDF up to 5 MB' using errcode='22023';
  end if;
  mime:=case
    when substring(bytes from 1 for 3)=decode('ffd8ff','hex') then 'image/jpeg'
    when substring(bytes from 1 for 8)=decode('89504e470d0a1a0a','hex') then 'image/png'
    when substring(bytes from 1 for 5)=decode('255044462d','hex') then 'application/pdf'
    when substring(bytes from 1 for 4)=decode('52494646','hex')
     and substring(bytes from 9 for 4)=decode('57454250','hex') then 'image/webp'
  end;
  if mime is null then raise exception 'Unsupported ID file' using errcode='22023'; end if;

  perform public.stayb_request(kind,joining,resident,mobile,
    jsonb_build_object('flow','short_stay_request_v5','accepted',true,'room',room_type,'food',food,
      'arrivalTime',arrival_time,'checkout',checkout,
      'early',case when arrival_time<'10:00' then arrival_time end,'late',null));
  update public.stayb_requests r set short_id_attached=true
    where r.phone=mobile and r.arrival=joining and not r.closed
    returning r.id into strict request;
  insert into stayb_admission_private.request_ids(request_id,content_type,proof) values(request,mime,bytes);
end $$;

create function public.stayb_short_request_with_id(
  kind text, joining date, resident text, mobile text, info jsonb, id_base64 text
) returns void language sql security invoker set search_path to '' as $$
  select stayb_admission_private.save_request_with_id(kind,joining,resident,mobile,info,id_base64);
$$;

create function stayb_admission_private.manage_request_id(p_id uuid, p_remove boolean)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare result jsonb;
begin
  if not stayb_admission_private.is_manager() then
    raise exception 'StayB manager access required' using errcode='42501';
  end if;
  if p_remove then
    delete from stayb_admission_private.request_ids where request_id=p_id;
    if not found then return null; end if;
    update public.stayb_requests set short_id_attached=false where id=p_id;
    return jsonb_build_object('removed',true);
  end if;
  perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
  select jsonb_build_object('type',content_type,'base64',encode(proof,'base64')) into result
    from stayb_admission_private.request_ids where request_id=p_id;
  return result;
end $$;

create function public.stayb_short_request_id(p_id uuid, p_remove boolean default false)
returns jsonb language sql security invoker set search_path to '' as $$
  select stayb_admission_private.manage_request_id(p_id,p_remove);
$$;

revoke all on function stayb_admission_private.save_request_with_id(text,date,text,text,jsonb,text), public.stayb_short_request_with_id(text,date,text,text,jsonb,text) from public;
grant execute on function stayb_admission_private.save_request_with_id(text,date,text,text,jsonb,text), public.stayb_short_request_with_id(text,date,text,text,jsonb,text) to anon,authenticated;
revoke all on function stayb_admission_private.manage_request_id(uuid,boolean), public.stayb_short_request_id(uuid,boolean) from public,anon;
grant execute on function stayb_admission_private.manage_request_id(uuid,boolean), public.stayb_short_request_id(uuid,boolean) to authenticated;
