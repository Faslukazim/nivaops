-- StayB enquiry follow-up queue. This migration never writes to bookings, occupancies, beds, or payments.
create table public.stayb_followups (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  source text not null check (source in ('whatsapp','website')),
  source_request_id uuid,
  kind text not null check (kind in ('enquiry','shift')),
  contact_name text not null check (char_length(trim(contact_name)) between 2 and 80),
  phone text not null check (phone ~ '^[1-9][0-9]{9,14}$'),
  occupancy_id uuid,
  room_label text,
  room_type text not null check (room_type in ('ac','nonac','any')),
  beds integer not null check (beds between 1 and 20),
  split_rooms boolean not null default false,
  property_id uuid,
  target_date date not null,
  follow_on date not null,
  status text not null default 'waiting' check (status in ('waiting','offered','booked','closed')),
  created_at timestamptz not null default now(),
  check ((kind='shift' and occupancy_id is not null and beds=1) or (kind='enquiry' and occupancy_id is null))
);
alter table public.stayb_followups enable row level security;
revoke all on public.stayb_followups from public, anon, authenticated;
grant select on public.stayb_followups to authenticated, service_role;
grant insert (organization_id,source,source_request_id,kind,contact_name,phone,room_type,beds,split_rooms,property_id,target_date,follow_on)
  on public.stayb_followups to authenticated;
grant update (status,follow_on,split_rooms) on public.stayb_followups to authenticated;
create policy stayb_followups_read on public.stayb_followups for select to authenticated
 using (organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid and public.is_org_owner_or_manager(organization_id));
create policy stayb_followups_insert on public.stayb_followups for insert to authenticated
 with check (organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid and public.is_org_owner_or_manager(organization_id)
   and source='website' and kind='enquiry' and status='waiting' and source_request_id is not null
   and exists(select from public.stayb_requests r where r.id=source_request_id and not r.closed
     and r.property_id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid,'d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid)
     and r.property_id=public.stayb_followups.property_id and r.arrival=target_date)
   and follow_on between (now() at time zone 'Asia/Kolkata')::date and (now() at time zone 'Asia/Kolkata')::date+365);
create policy stayb_followups_update on public.stayb_followups for update to authenticated
 using (organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid and public.is_org_owner_or_manager(organization_id))
 with check (organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid and public.is_org_owner_or_manager(organization_id));
create index stayb_followups_due on public.stayb_followups(organization_id,follow_on) where status in ('waiting','offered');
create unique index stayb_followups_open_enquiry on public.stayb_followups(organization_id,phone,target_date)
  where kind='enquiry' and status in ('waiting','offered');
create unique index stayb_followups_open_shift on public.stayb_followups(organization_id,occupancy_id)
  where kind='shift' and status in ('waiting','offered');
create unique index stayb_followups_website_source on public.stayb_followups(source_request_id)
  where source_request_id is not null and status in ('waiting','offered');

create table nivaops_review.whatsapp_followup_drafts (
  id uuid primary key default gen_random_uuid(),
  event_digest text unique not null,
  data jsonb not null,
  state text not null default 'preview' check (state in ('preview','saved','cancelled','duplicate')),
  saved_id uuid,
  expires_at timestamptz not null default (now()+interval '15 minutes')
);
alter table nivaops_review.whatsapp_followup_drafts enable row level security;
revoke all on nivaops_review.whatsapp_followup_drafts from public, anon, authenticated, service_role;

create function public.stayb_bot_followup(p_action text,p_event text,p_id uuid default null,p_data jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 org constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
 stayb constant uuid:='ab8a2c26-c6fd-436d-8c10-6fa3a826743c';
 elite constant uuid:='d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4';
 today date:=(now() at time zone 'Asia/Kolkata')::date;
 d nivaops_review.whatsapp_followup_drafts%rowtype;
 entry jsonb; x record; occ uuid; prop uuid;
 contact text; phone_digits text; label text; kind text; rt text; beds integer; target date; next_on date;
 new_id uuid;
begin
 if p_event is null or p_event !~ '^[0-9a-f]{64}$' or p_action not in ('stage','confirm','cancel') then
   return jsonb_build_object('state','invalid');
 end if;
 if p_action='stage' then
   select * into d from nivaops_review.whatsapp_followup_drafts where event_digest=p_event;
   if not found then
     begin
       kind:=p_data->>'kind'; rt:=p_data->>'room_type'; beds:=(p_data->>'beds')::integer;
       contact:=trim(p_data->>'name'); target:=(p_data->>'target')::date; next_on:=(p_data->>'follow_on')::date;
     exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
       return jsonb_build_object('state','invalid');
     end;
     if kind is null or kind not in ('enquiry','shift') or rt is null or rt not in ('ac','nonac','any') or
       beds is null or beds<1 or beds>20 or (kind='shift' and beds<>1) or
       contact is null or char_length(contact) not between 2 and 80 or target is null or next_on is null or
       target not between today and today+365 or next_on not between today and today+365 then
       return jsonb_build_object('state','invalid');
     end if;
     prop:=case p_data->>'property' when 'stayb' then stayb when 'elite' then elite else null end;
     if kind='shift' then
       select count(*) as hits,(array_agg(o.id))[1] as occ,(array_agg(t.name))[1] as name,
         (array_agg(regexp_replace(t.phone,'[^0-9]','','g')))[1] as phone,(array_agg(r.room_number::text))[1] as room
       into x from public.occupancies o join public.tenants t on t.id=o.tenant_id and t.organization_id=org and t.status='active'
         join public.properties p on p.id=o.property_id and p.organization_id=org and p.status='active' and not coalesce(p.is_demo,false)
         join public.rooms r on r.id=o.room_id and r.property_id=p.id and r.status='active'
       where o.status='active' and o.property_id in (stayb,elite)
         and lower(r.room_number::text)=lower(trim(p_data->>'room'))
         and (lower(t.name)=lower(contact) or left(lower(t.name),char_length(contact)+1)=lower(contact)||' ');
       if x.hits<>1 then return jsonb_build_object('state',case when x.hits>1 then 'ambiguous' else 'not_found' end);end if;
       occ:=x.occ;contact:=x.name;phone_digits:=x.phone;label:=x.room;
     else
       phone_digits:=regexp_replace(coalesce(p_data->>'phone',''),'[^0-9]','','g');
     end if;
     if phone_digits ~ '^[6-9][0-9]{9}$' then phone_digits:='91'||phone_digits;end if;
     if phone_digits is null or phone_digits !~ '^[1-9][0-9]{9,14}$' then return jsonb_build_object('state','phone');end if;
     entry:=jsonb_build_object('kind',kind,'name',contact,'phone',phone_digits,'occupancy',occ,'room',label,'property_id',prop,
       'room_type',rt,'beds',beds,'split_rooms',coalesce(p_data->'split_rooms'='true'::jsonb,false),'target',target,'follow_on',next_on);
     delete from nivaops_review.whatsapp_followup_drafts where state in ('preview','cancelled') and expires_at<now()-interval '7 days';
     insert into nivaops_review.whatsapp_followup_drafts(event_digest,data) values(p_event,entry)
       on conflict(event_digest) do nothing;
     select * into d from nivaops_review.whatsapp_followup_drafts where event_digest=p_event;
   end if;
 else
   select * into d from nivaops_review.whatsapp_followup_drafts where id=p_id for update;
   if not found then return jsonb_build_object('state','expired');end if;
 end if;
 if d.state='preview' and d.expires_at<=now() then return jsonb_build_object('state','expired');end if;
 if d.state='preview' and p_action='cancel' then
   update nivaops_review.whatsapp_followup_drafts set state='cancelled' where id=d.id returning * into d;
 elsif d.state='preview' and p_action='confirm' then
   entry:=d.data;
   if entry->>'kind'='shift' and not exists(select from public.occupancies o join public.properties p on p.id=o.property_id
     where o.id=(entry->>'occupancy')::uuid and o.status='active' and p.organization_id=org and not coalesce(p.is_demo,false)) then
     return jsonb_build_object('state','not_found');
   end if;
   insert into public.stayb_followups(organization_id,source,kind,contact_name,phone,occupancy_id,room_label,room_type,beds,split_rooms,property_id,target_date,follow_on)
   values(org,'whatsapp',entry->>'kind',entry->>'name',entry->>'phone',(entry->>'occupancy')::uuid,entry->>'room',entry->>'room_type',
     (entry->>'beds')::integer,(entry->>'split_rooms')::boolean,(entry->>'property_id')::uuid,(entry->>'target')::date,(entry->>'follow_on')::date)
   on conflict do nothing returning id into new_id;
   update nivaops_review.whatsapp_followup_drafts set state=case when new_id is null then 'duplicate' else 'saved' end,saved_id=new_id
     where id=d.id returning * into d;
 end if;
 return (d.data-'phone'-'occupancy')||jsonb_build_object('state',d.state,'id',d.id,'phone_end',right(d.data->>'phone',4));
end $$;
revoke all on function public.stayb_bot_followup(text,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.stayb_bot_followup(text,text,uuid,jsonb) to service_role;

create function public.stayb_followup_queue(p_due_only boolean default false)
returns jsonb language sql stable security invoker set search_path='' as $$
with clock as (select (now() at time zone 'Asia/Kolkata')::date today),
props as (
 select id,name from public.properties where organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid and status='active'
 and not coalesce(is_demo,false) and id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4')
),
room_free as (
 select r.id,r.property_id,
 r.id in ('5825567d-7db9-4cd8-9985-4abaf7832502','47a9cb5d-6730-44c2-a720-98bc0f6d3b39','f79a1f75-e848-46a3-8651-d362a554fecc') ac,
 count(*)::integer free
 from public.rooms r join props p on p.id=r.property_id join public.beds b on b.room_id=r.id
 where r.status='active' and b.status='available' and (case when b.bed_number::text ~ '^[0-9]{1,4}$' then b.bed_number::text::integer between 1 and r.capacity else false end)
 and not exists(select from public.occupancies o where o.bed_id=b.id and o.status='active')
 and not exists(select from public.bookings k where k.bed_id=b.id and k.status='pending')
 group by r.id,r.property_id
),
open_list as (
 select f.*,c.today
 from public.stayb_followups f cross join clock c
 where f.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid and f.status in ('waiting','offered')
 and (not coalesce(p_due_only,false) or f.follow_on<=c.today)
 order by f.follow_on,f.created_at,f.id limit 100
),
scored as (
 select f.*,coalesce((select max(z.fit) from (
  select case when f.split_rooms then sum(b.free)::integer else max(b.free) end fit
  from room_free b where (f.property_id is null or b.property_id=f.property_id)
    and (f.room_type='any' or (f.room_type='ac' and b.ac) or (f.room_type='nonac' and not b.ac))
  group by b.property_id
 ) z),0) capacity_now from open_list f
)
select coalesce(jsonb_agg((to_jsonb(s)-'today'-'phone'-'organization_id')||jsonb_build_object(
 'due',s.follow_on<=s.today,'possible',s.target_date between s.today and s.today+14 and s.capacity_now>=s.beds)
 order by s.follow_on,s.created_at,s.id),'[]'::jsonb) from scored s;
$$;
revoke all on function public.stayb_followup_queue(boolean) from public, anon;
grant execute on function public.stayb_followup_queue(boolean) to authenticated, service_role;
