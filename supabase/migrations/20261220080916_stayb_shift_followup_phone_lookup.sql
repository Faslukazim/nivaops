-- Store the number of requested beds without moving the matched current tenant or reserving beds.
alter table public.stayb_followups drop constraint stayb_followups_check;
alter table public.stayb_followups add constraint stayb_followups_kind_link_check
  check ((kind='shift' and occupancy_id is not null) or (kind='enquiry' and occupancy_id is null));

create or replace function public.stayb_bot_followup(p_action text,p_event text,p_id uuid default null,p_data jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 org constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
 stayb constant uuid:='ab8a2c26-c6fd-436d-8c10-6fa3a826743c';
 elite constant uuid:='d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4';
 today date:=(now() at time zone 'Asia/Kolkata')::date;
 d nivaops_review.whatsapp_followup_drafts%rowtype;
 entry jsonb; x record; occ uuid; prop uuid;
 contact text; phone_digits text; label text; kind text; rt text; beds integer; target date; next_on date;
 new_id uuid; matched_by_phone boolean:=false; name_differs boolean:=false;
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
     if kind is null or kind not in ('enquiry','shift','auto') or rt is null or rt not in ('ac','nonac','any') or
       beds is null or beds<1 or beds>20 or
       (kind<>'auto' and contact is null) or (contact is not null and char_length(contact) not between 2 and 80) or target is null or next_on is null or
       target not between today and today+365 or next_on not between today and today+365 then
       return jsonb_build_object('state','invalid');
     end if;
     prop:=case p_data->>'property' when 'stayb' then stayb when 'elite' then elite else null end;
     phone_digits:=regexp_replace(coalesce(p_data->>'phone',''),'[^0-9]','','g');
     if phone_digits ~ '^[6-9][0-9]{9}$' then phone_digits:='91'||phone_digits;end if;
     if kind='auto' and phone_digits !~ '^[1-9][0-9]{9,14}$' then return jsonb_build_object('state','phone');end if;
     if kind in ('shift','auto') then
       select count(*) as hits,(array_agg(o.id))[1] as occ,(array_agg(t.name))[1] as name,
         (array_agg(n.phone))[1] as phone,(array_agg(r.room_number::text))[1] as room
       into x from public.occupancies o join public.tenants t on t.id=o.tenant_id and t.organization_id=org and t.status='active'
         join public.properties p on p.id=o.property_id and p.organization_id=org and p.status='active' and not coalesce(p.is_demo,false)
         join public.rooms r on r.id=o.room_id and r.property_id=p.id and r.status='active'
         cross join lateral (select regexp_replace(coalesce(t.phone,''),'[^0-9]','','g') as digits) z
         cross join lateral (select case when z.digits ~ '^[6-9][0-9]{9}$' then '91'||z.digits else z.digits end as phone) n
       where o.status='active' and o.property_id in (stayb,elite)
         and ((kind='auto' and n.phone=phone_digits) or
           (kind='shift' and lower(r.room_number::text)=lower(trim(p_data->>'room'))
            and (lower(t.name)=lower(contact) or left(lower(t.name),char_length(contact)+1)=lower(contact)||' ')));
       if x.hits>1 then return jsonb_build_object('state','ambiguous');end if;
       if x.hits=1 then
         matched_by_phone:=kind='auto';
         name_differs:=matched_by_phone and contact is not null and lower(x.name)<>lower(contact)
           and left(lower(x.name),char_length(contact)+1)<>lower(contact)||' ';
         kind:='shift';occ:=x.occ;contact:=x.name;phone_digits:=x.phone;label:=x.room;
       elsif kind='shift' then
         return jsonb_build_object('state','not_found');
       elsif contact is null or coalesce(p_data->'require_shift'='true'::jsonb,false) then
         return jsonb_build_object('state','phone_not_found');
       else
         kind:='enquiry';
       end if;
     end if;
     if phone_digits is null or phone_digits !~ '^[1-9][0-9]{9,14}$' then return jsonb_build_object('state','phone');end if;
     entry:=jsonb_build_object('kind',kind,'name',contact,'phone',phone_digits,'occupancy',occ,'room',label,'property_id',prop,
       'room_type',rt,'beds',beds,'matched_by_phone',matched_by_phone,'name_differs',name_differs,'split_rooms',coalesce(p_data->'split_rooms'='true'::jsonb,false),'target',target,'follow_on',next_on);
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
     join public.tenants t on t.id=o.tenant_id and t.organization_id=org and t.status='active'
     cross join lateral (select regexp_replace(coalesce(t.phone,''),'[^0-9]','','g') as digits) z
     where o.id=(entry->>'occupancy')::uuid and o.status='active' and p.organization_id=org and not coalesce(p.is_demo,false)
     and (case when z.digits ~ '^[6-9][0-9]{9}$' then '91'||z.digits else z.digits end) = entry->>'phone') then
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
