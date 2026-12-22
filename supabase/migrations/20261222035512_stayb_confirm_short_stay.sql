alter table public.stayb_short_stays add column source_request_id uuid unique references public.stayb_requests(id);
alter table public.income_records add column short_stay_request_id uuid unique references public.stayb_requests(id),
 add column short_stay_receipt_method text check(short_stay_receipt_method in ('Cash','UPI','Bank transfer','Other')),
 add column short_stay_receipt_reference text;

create function public.stayb_confirm_short_stay(p_request uuid,p_bed uuid,p_checkout timestamp,p_amount numeric,
 p_method text,p_reference text,p_receipt_date date)
returns uuid language plpgsql security definer set search_path='' as $$
declare req public.stayb_requests%rowtype;
declare existing public.stayb_short_stays%rowtype;
declare receipt public.income_records%rowtype;
declare company uuid; prop uuid; nights integer;
declare stayb constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
declare today date:=(now() at time zone 'Asia/Kolkata')::date;
declare ref text:=nullif(btrim(p_reference),'');
begin
 select p.id,p.organization_id into prop,company from public.beds b join public.rooms r on r.id=b.room_id join public.properties p on p.id=r.property_id where b.id=p_bed;
 if auth.uid() is null or company is distinct from stayb or public.is_org_owner_or_manager(company) is not true
 or not coalesce(public.finance_allowed(company,'stays'),false)
 or not coalesce(public.finance_allowed(company,'income'),false)
 then raise exception 'StayB stay and payment access required.' using errcode='42501';end if;
 if p_request is null or p_checkout is null or p_amount is null or p_amount='NaN'::numeric or p_amount<=0 or p_amount>100000 or p_amount<>round(p_amount,2)
 or p_method is null or p_method not in ('Cash','UPI','Bank transfer','Other') or length(ref)>100
 or p_receipt_date is null or p_receipt_date<date '2026-12-01' or p_receipt_date>today
 then raise exception 'Review actual amount, payment method and receipt date.' using errcode='22023'; end if;
 select * into req from public.stayb_requests where id=p_request for update;
 if not found or req.property_id not in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4')
 or coalesce(req.details->>'flow','') not in ('short_stay_request_v2','short_stay_request_v3','short_stay_request_v4','short_stay_request_v5')
 then raise exception 'Short-stay request unavailable.'; end if;
 select * into existing from public.stayb_short_stays where source_request_id=p_request;
 if found then
   select * into receipt from public.income_records where short_stay_request_id=p_request;
   if found and receipt.reversed_at is null and existing.bed_id=p_bed and existing.expected_checkout=p_checkout
      and receipt.amount=p_amount and receipt.date=p_receipt_date and receipt.short_stay_receipt_method=p_method
      and receipt.short_stay_receipt_reference is not distinct from ref
   then return existing.id; end if;
   raise exception 'This stay was already confirmed. Review the saved stay and Finance; no new payment was recorded.';
 end if;
 if req.closed then raise exception 'Reopen the request before checking in.';end if;
 if req.arrival is null or req.arrival>today then raise exception 'Confirm and assign only after the guest arrives.';end if;
 if p_checkout<=(now() at time zone 'Asia/Kolkata') then raise exception 'Choose a future checkout time.';end if;
 perform pg_advisory_xact_lock(hashtextextended(stayb::text||':short-phone:'||coalesce(public.stay_phone_key(req.phone),lower(btrim(req.full_name))),0));
 if ref is not null then perform pg_advisory_xact_lock(hashtextextended(stayb::text||':short-ref:'||p_method||':'||ref,0)); end if;
 if exists(select 1 from public.stayb_short_stays s where s.organization_id=stayb and s.checked_out_at is null
 and s.source_request_id is null and lower(btrim(s.guest_name))=lower(btrim(req.full_name))) then
 raise exception 'A matching short-stay guest is already on the grid. Review it before checking in again.'; end if;
 -- Detect potentially already-posted Day Guest receipts and require the owner to review instead of doubling income.
 if exists(select from public.income_records i where i.organization_id=stayb and i.type='day_guest' and i.reversed_at is null
   and ((ref is not null and i.short_stay_receipt_reference=ref and i.short_stay_receipt_method=p_method)
   or (i.date=p_receipt_date and i.amount=p_amount and (
       public.stay_phone_key(i.phone)=public.stay_phone_key(req.phone)
       or lower(btrim(i.name))=lower(btrim(req.full_name))))))
 then raise exception 'A matching Day Guest payment is already in Finance. Review it before recording again.'; end if;
 -- The existing check-in RPC locks and verifies the physical bed: no monthly or future reservations.
 perform public.stayb_grid_short_checkin(p_request,p_bed,req.full_name,p_checkout);
 update public.stayb_short_stays set source_request_id=p_request where id=p_request and source_request_id is null;
 if not found then raise exception 'Could not link the check-in to the request.'; end if;
 nights:=greatest(1,p_checkout::date-req.arrival);
 insert into public.income_records(id,organization_id,property_id,type,amount,date,days,daily_rate,name,phone,note,
 short_stay_request_id,short_stay_receipt_method,short_stay_receipt_reference)
 values(p_request,stayb,prop,'day_guest',p_amount,p_receipt_date,nights,p_amount/nights,req.full_name,req.phone,'Short stay',p_request,p_method,ref);
 update public.stayb_requests set closed=true,short_stay_resolution='confirmed',short_stay_resolved_at=now() where id=p_request;
 return p_request;
end $$;
revoke all on function public.stayb_confirm_short_stay(uuid,uuid,timestamp,numeric,text,text,date) from public,anon;
grant execute on function public.stayb_confirm_short_stay(uuid,uuid,timestamp,numeric,text,text,date) to authenticated;

-- A linked request is historical evidence. Reopening it would encourage a second collection.
create function public.stayb_short_confirmation_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (new.closed is distinct from true or new.short_stay_resolution is distinct from 'confirmed') and
 exists(select from public.stayb_short_stays s where s.source_request_id=new.id)
 then raise exception 'This stay is already linked to a check-in and payment.';end if;
 return new;
end $$;
revoke all on function public.stayb_short_confirmation_guard() from public,anon,authenticated;
create trigger stayb_short_confirmation_guard before update of closed,short_stay_resolution on public.stayb_requests
 for each row execute function public.stayb_short_confirmation_guard();
