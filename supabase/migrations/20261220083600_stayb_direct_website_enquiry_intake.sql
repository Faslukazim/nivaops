-- Public website ingestion is accepted only through the authenticated production relay.
-- Website submissions create follow-ups, never bookings, bed assignments or messages.
alter table public.stayb_followups drop constraint stayb_followups_beds_check;
alter table public.stayb_followups add constraint stayb_followups_beds_check check (beds between 1 and 103);

create table nivaops_review.stayb_website_enquiry_limits (
  bucket timestamptz not null,
  client_digest text not null,
  hits integer not null check (hits>0),
  primary key(bucket,client_digest)
);
alter table nivaops_review.stayb_website_enquiry_limits enable row level security;
revoke all on nivaops_review.stayb_website_enquiry_limits from public, anon, authenticated, service_role;

create function public.stayb_record_website_enquiry(p_name text,p_phone text,p_date date,p_beds integer,
  p_type text,p_split boolean,p_digest text)
returns text language plpgsql security definer set search_path='' as $$
declare
  org constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
  today date:=(now() at time zone 'Asia/Kolkata')::date;
  hour_bucket timestamptz:=date_trunc('hour',now());
  n text:=trim(p_name);
begin
  if n is null or char_length(n) not between 2 and 80 or n ~ '[[:cntrl:]]'
    or p_phone is null or p_phone !~ '^[1-9][0-9]{9,14}$'
    or p_date is null or p_date not between today and today+365
    or p_beds is null or p_beds not between 1 and 103
    or p_type is null or p_type not in ('ac','nonac','any')
    or p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then return 'invalid';end if;

  delete from nivaops_review.stayb_website_enquiry_limits where bucket<now()-interval '2 days';
  insert into nivaops_review.stayb_website_enquiry_limits as q(bucket,client_digest,hits) values(hour_bucket,p_digest,1)
    on conflict(bucket,client_digest) do update set hits=q.hits+1 where q.hits<12;
  if not found then return 'rate';end if;
  insert into nivaops_review.stayb_website_enquiry_limits as q(bucket,client_digest,hits) values(hour_bucket,'all',1)
    on conflict(bucket,client_digest) do update set hits=q.hits+1 where q.hits<180;
  if not found then return 'rate';end if;

  -- The existing open enquiry key handles browser retries without overwriting a prior request.
  insert into public.stayb_followups(organization_id,source,kind,contact_name,phone,room_type,beds,split_rooms,target_date,follow_on)
    values(org,'website','enquiry',n,p_phone,p_type,p_beds,coalesce(p_split,false) and p_beds>1,p_date,today)
    on conflict do nothing;
  return 'accepted';
end $$;
revoke all on function public.stayb_record_website_enquiry(text,text,date,integer,text,boolean,text) from public, anon, authenticated;
grant execute on function public.stayb_record_website_enquiry(text,text,date,integer,text,boolean,text) to service_role;
