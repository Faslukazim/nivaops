set local lock_timeout='4s';
create table nivaops_review.finance_access (
 member uuid primary key references public.memberships(id) on delete cascade,
 rights text[] not null
);
create table nivaops_review.ledger (
 id bigint generated always as identity primary key,
 org uuid not null, source text not null, record_id uuid not null,
 event text not null, actor uuid, actor_label text, reason text not null,
 recorded_at timestamptz not null default clock_timestamp(),
 previous jsonb, current_values jsonb
);
create index ledger_time on nivaops_review.ledger(org,id desc);
alter table nivaops_review.finance_access enable row level security;
alter table nivaops_review.ledger enable row level security;
revoke all on nivaops_review.finance_access,nivaops_review.ledger from public,anon,authenticated,service_role;

create function public.finance_allowed(company uuid, capability text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.memberships m left join nivaops_review.finance_access a on a.member=m.id
   where m.user_id=auth.uid() and m.organization_id=company and
     (m.role='owner' or capability=any(a.rights)))
$$;
revoke all on function public.finance_allowed from public,anon;
grant execute on function public.finance_allowed to authenticated;

create function public.finance_staff(company uuid, target uuid default null, permissions text[] default null, explanation text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me public.memberships%rowtype;
 options text[]:=array['collections','expenses','income','stays','reports','adjust','audit','bills'];
 prior text[];
begin
 select * into strict me from public.memberships where organization_id=company and user_id=auth.uid();
 if target is not null then
   if me.role<>'owner' or permissions is null or not permissions <@ options or nullif(trim(explanation),'') is null then
     raise exception 'Only the owner can change permissions. Give a reason.';
   end if;
   perform from public.memberships where id=target and organization_id=company and role<>'owner' for update;
   if not found then raise exception 'Choose a staff member of this organization.';end if;
   select rights into prior from nivaops_review.finance_access where member=target;
   insert into nivaops_review.finance_access values(target,permissions) on conflict(member) do update set rights=excluded.rights;
   insert into nivaops_review.ledger(org,source,record_id,event,actor,actor_label,reason,previous,current_values)
     values(company,'permissions',target,'UPDATE',me.user_id,me.email,trim(explanation),
      jsonb_build_object('rights',coalesce(prior,'{}')),jsonb_build_object('rights',permissions));
 end if;
 return jsonb_build_object('owner',me.role='owner','rights',case when me.role='owner' then options
    else coalesce((select rights from nivaops_review.finance_access where member=me.id),'{}') end,
   'staff',(select jsonb_agg(jsonb_build_object('id',m.id,'email',m.email,'role',m.role,'rights',coalesce(a.rights,'{}')) order by m.id)
     from public.memberships m left join nivaops_review.finance_access a on a.member=m.id
     where me.role='owner' and m.organization_id=company and m.role<>'owner'));
end $$;
revoke all on function public.finance_staff from public,anon;
grant execute on function public.finance_staff to authenticated;

alter table public.income_records add column reversed_at timestamptz;
alter table public.payment_records add column correction_reason varchar(500);
alter table public.occupancies add column correction_reason varchar(500);
alter table public.bookings add column correction_reason varchar(500);
alter table public.income_records add column correction_reason varchar(500);
alter table public.expenses add column correction_reason varchar(500);

-- The original refund trigger handles only linked refunds.
do $$
declare body text;
begin
 body:=pg_get_functiondef('public.link_deposit_refund()'::regprocedure);
 body:=replace(body,'if new.reversed_at is not null then','if new.reversed_at is not null and new.category=''deposit_refund'' and new.refund_stay is not null then');
 body:=replace(body,'not public.is_org_owner_or_manager(old.organization_id)','not public.finance_allowed(old.organization_id,''adjust'')');
 execute body;
end $$;

create function public.audit_money() returns trigger language plpgsql security definer set search_path='' as $$
declare
 a jsonb:=case when tg_op<>'INSERT' then to_jsonb(old) end;
 b jsonb:=case when tg_op<>'DELETE' then to_jsonb(new) end;
 r jsonb:=coalesce(b,a);
 company uuid:=(r->>'organization_id')::uuid;
 prop_org uuid;
 why text:=nullif(trim(b->>'correction_reason'),'');
 sensitive boolean:=false;
 removed text[]:=array['phone','id_photo_url','payment_link','payment_link_id','correction_reason','updated_at'];
begin
 if r->>'property_id' is not null then
   select organization_id into prop_org from public.properties where id=(r->>'property_id')::uuid;
   if company is not null and prop_org is distinct from company then raise exception 'Property mismatch'; end if;
   company:=prop_org;
 end if;
 if tg_op='UPDATE' and a->>'organization_id' is distinct from b->>'organization_id' then raise exception 'Cannot change organization.';end if;
 if tg_op='UPDATE' and (a->>'property_id') is distinct from (b->>'property_id') and a->>'property_id' is not null
    and not exists(select from public.properties where id=(a->>'property_id')::uuid and organization_id=company) then
   raise exception 'Cannot move a financial record between organizations.';
 end if;
 if company is null then raise exception 'Missing financial organization'; end if;
 if tg_op='DELETE' and auth.uid() is not null then raise exception 'Reverse this financial record instead of deleting it.'; end if;
 if tg_op='UPDATE' then
   if a->>'reversed_at' is not null then raise exception 'Reversed record is read only.'; end if;
   if tg_table_name='occupancies' and auth.uid() is not null and not public.finance_allowed(company,'stays') then
     if not ((public.finance_allowed(company,'collections') and
         a-array['payment_status','payment_date','updated_at']=b-array['payment_status','payment_date','updated_at'])
       or (pg_trigger_depth()>1 and public.finance_allowed(company,'expenses') and
         a-array['deposit_status','deposit_settled_at','notice_deposit_action','updated_at']=b-array['deposit_status','deposit_settled_at','notice_deposit_action','updated_at'])) then
       raise exception 'Stay access required.';
     end if;
   end if;
   if a-removed=b-removed then new.correction_reason:=null;return new; end if;
   if tg_table_name='payment_records' then
     sensitive:=(a->>'status'='paid' and (a->>'status',a->>'amount_collected',a->>'paid_at',a->>'amount') is distinct from
        (b->>'status',b->>'amount_collected',b->>'paid_at',b->>'amount'))
      or (a->>'amount'<>b->>'amount' and a->>'partial_total'=b->>'partial_total' and a->>'status'='unpaid' and
       coalesce(b->>'deduction_reason','') not in ('No renewal at checkout','Prorated rent'));
   elsif tg_table_name='occupancies' then
     why:=coalesce(why,nullif(trim(current_setting('nivaops.forfeit_reason',true)),''));
     sensitive:=(a->>'monthly_rent',a->>'admission_fee',a->>'deposit_amount') is distinct from
        (b->>'monthly_rent',b->>'admission_fee',b->>'deposit_amount') or
        (a->>'deposit_status'<>'forfeited' and b->>'deposit_status'='forfeited');
   elsif tg_table_name='bookings' then
     sensitive:=b->>'status'='cancelled' and a->>'status'<>'cancelled';
   elsif tg_table_name in ('expenses','income_records') then
     sensitive:=true;
     why:=coalesce(why,nullif(trim(b->>'reversal_reason'),''));
   end if;
 end if;
 if sensitive and auth.uid() is not null then
   if not public.finance_allowed(company,'adjust') then raise exception 'Financial correction permission required.';end if;
   if why is null then raise exception 'A reason is required for this correction.';end if;
 end if;
 if tg_op<>'DELETE' then new.correction_reason:=null;end if;
 a:=a#-'{checkout_summary,previous_bills}';
 b:=b#-'{checkout_summary,previous_bills}';
 insert into nivaops_review.ledger(org,source,record_id,event,actor,actor_label,reason,previous,current_values)
 values(company,tg_table_name,(r->>'id')::uuid,
 case when b->>'reversed_at' is not null or (tg_table_name='payment_records' and a->>'status'='paid' and b->>'status'='unpaid') then 'REVERSE' else tg_op end,
 auth.uid(),(select email from public.memberships where organization_id=company and user_id=auth.uid() limit 1),
 coalesce(why,b->>'deduction_reason',initcap(lower(tg_op))),a-removed,b-removed);
 if tg_op='DELETE' then return old;end if;
 return new;
end $$;
revoke all on function public.audit_money from public,anon,authenticated;

-- Restrictive policies intersect existing organization checks.
create policy finance_scope on public.payment_records as restrictive for all to authenticated using (public.finance_allowed((select p.organization_id from public.properties p where p.id=property_id),'collections')) with check (public.finance_allowed((select p.organization_id from public.properties p where p.id=property_id),'collections'));
create trigger zz_audit_update before update or delete on public.payment_records for each row execute function public.audit_money();
create trigger zz_audit_insert after insert on public.payment_records for each row execute function public.audit_money();
create policy finance_scope on public.expenses as restrictive for all to authenticated using (public.finance_allowed(organization_id,'expenses')) with check (public.finance_allowed(organization_id,'expenses'));
create trigger zz_audit_update before update or delete on public.expenses for each row execute function public.audit_money();
create trigger zz_audit_insert after insert on public.expenses for each row execute function public.audit_money();
create policy finance_scope on public.income_records as restrictive for all to authenticated using (public.finance_allowed(organization_id,'income')) with check (public.finance_allowed(organization_id,'income'));
create trigger zz_audit_update before update or delete on public.income_records for each row execute function public.audit_money();
create trigger zz_audit_insert after insert on public.income_records for each row execute function public.audit_money();
create policy finance_scope on public.cash_flow_items as restrictive for all to authenticated using (public.finance_allowed(organization_id,'bills')) with check (public.finance_allowed(organization_id,'bills'));
create policy finance_scope on public.upcoming_bills as restrictive for all to authenticated using (public.finance_allowed(organization_id,'bills')) with check (public.finance_allowed(organization_id,'bills'));
create policy finance_scope on public.bookings as restrictive for all to authenticated using (public.finance_allowed(organization_id,'stays')) with check (public.finance_allowed(organization_id,'stays'));
create trigger zz_audit_update before update or delete on public.bookings for each row execute function public.audit_money();
create trigger zz_audit_insert after insert on public.bookings for each row execute function public.audit_money();
create policy finance_scope on public.occupancies as restrictive for all to authenticated using ((public.finance_allowed((select p.organization_id from public.properties p where p.id=property_id),'stays') or public.finance_allowed((select p.organization_id from public.properties p where p.id=property_id),'collections') or public.finance_allowed((select p.organization_id from public.properties p where p.id=property_id),'expenses'))) with check ((public.finance_allowed((select p.organization_id from public.properties p where p.id=property_id),'stays') or public.finance_allowed((select p.organization_id from public.properties p where p.id=property_id),'collections') or public.finance_allowed((select p.organization_id from public.properties p where p.id=property_id),'expenses')));
create trigger zz_audit_update before update or delete on public.occupancies for each row execute function public.audit_money();
create trigger zz_audit_insert after insert on public.occupancies for each row execute function public.audit_money();
create policy finance_scope on public.activity_log as restrictive for select to authenticated using (public.finance_allowed(organization_id,'audit'));

create policy stay_create on public.occupancies as restrictive for insert to authenticated with check(public.finance_allowed((select p.organization_id from public.properties p where p.id=property_id),'stays'));

create function public.reverse_entry(company uuid, source text, entry uuid, explanation text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.finance_allowed(company,'adjust') or not public.finance_allowed(company,source)
   or nullif(trim(explanation),'') is null then raise exception 'Correction permission and reason required.'; end if;
 if source='income' then
   update public.income_records set reversed_at=now(),correction_reason=explanation
   where organization_id=company and id=entry and reversed_at is null;
 elsif source='expenses' then
   update public.expenses set reversed_at=now(),reversed_by=auth.uid(),reversal_reason=explanation,correction_reason=explanation
   where organization_id=company and id=entry and reversed_at is null and not coalesce(is_scheduled_payment,false);
 else raise exception 'Unsupported entry.';end if;
 if not found then raise exception 'Record already reversed or unavailable.';end if;
end $$;
revoke all on function public.reverse_entry from public,anon;
grant execute on function public.reverse_entry to authenticated;

create function public.finance_history(company uuid, before_id bigint default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not public.finance_allowed(company,'audit') then raise exception 'Audit access required.'; end if;
 return coalesce((select jsonb_agg(to_jsonb(t) order by id desc) from
 (select id,source,record_id,event,actor,actor_label,recorded_at,reason,previous,current_values from nivaops_review.ledger
 where org=company and (before_id is null or id<before_id) order by id desc limit 40) t),'[]');
end $$;
revoke all on function public.finance_history from public,anon;
grant execute on function public.finance_history to authenticated;

-- Preserve the original routines except for financial authorization and reversal filters.
do $$
declare f record; body text;
begin
 for f in select proname,pg_get_functiondef(oid) def from pg_proc where pronamespace='public'::regnamespace
 and proname in ('finance_period','stayb_payment_message','create_upcoming_bill','end_upcoming_bill','record_upcoming_bill_payment') loop
   body:=f.def;
   case f.proname
   when 'finance_period' then
     body:=replace(body,'not coalesce(public.is_org_owner_or_manager(company),false)','not public.finance_allowed(company,''reports'')');
     body:=replace(body,'from public.income_records where organization_id=company','from public.income_records where reversed_at is null and organization_id=company');
   when 'stayb_payment_message' then
     body:=replace(body,'elsif not exists(select from public.memberships where user_id=auth.uid() and organization_id=org) then','elsif not public.finance_allowed(org,''stays'') then');
   when 'create_upcoming_bill' then
     body:=replace(body,'role in (''owner'',''manager'')','public.finance_allowed(p_org,''bills'')');
   else body:=replace(body,'m.role in (''owner'',''manager'')','public.finance_allowed(b.organization_id,''bills'')');
   end case;
   if body=f.def then raise exception 'Unexpected version of %',f.proname;end if;
   execute body;
 end loop;
end $$;

create function public.cancel_stay_booking(booking uuid, bed uuid, explanation text)
returns void language plpgsql security invoker set search_path='' as $$
begin
 update public.bookings set status='cancelled',correction_reason=explanation
 where id=booking and bed_id=bed and status='pending';
 if not found then raise exception 'Booking changed. Refresh before cancelling.';end if;
 update public.beds set status='available' where id=bed and status='reserved';
 if not found then raise exception 'Bed changed. Refresh before cancelling.';end if;
end $$;
revoke all on function public.cancel_stay_booking from public,anon;
grant execute on function public.cancel_stay_booking to authenticated;

create function public.finance_health(company uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare today date:=(now() at time zone 'Asia/Kolkata')::date;
begin
 if not public.finance_allowed(company,'audit') then raise exception 'Financial review permission required.';end if;
 return (with stays as (
   select o.*,concat_ws(' · ',t.name,p.name,r.room_number||'/'||b.bed_number) label,
     b.status bed_state,t.status tenant_state
   from public.occupancies o join public.properties p on p.id=o.property_id
   join public.tenants t on t.id=o.tenant_id left join public.rooms r on r.id=o.room_id left join public.beds b on b.id=o.bed_id
   where p.organization_id=company and not coalesce(p.is_demo,false)),
 bills as (select m.*,s.label,s.status stay_status,s.monthly_rent,s.start_date,s.extension_from
   from public.payment_records m join stays s on s.id=m.occupancy_id where m.month>='2026-12'),
 reservations as (select k.*,b.status bed_state from public.bookings k left join public.beds b on b.id=k.bed_id
   where k.organization_id=company and not exists(select from nivaops_review.reconciliation a where a.source_id=k.id and a.action='test_booking')),
 issues as (
   select 1 severity,'Unsettled checkout' issue,label,month detail,amount,tenant_id tenant,'rent' dest
    from bills where stay_status='ended' and status='unpaid' and amount>0
   union all select 2,'Deposit pending',label,end_date::text,deposit_amount,tenant_id,'expenses'
    from stays where status='ended' and deposit_status='held' and deposit_amount>0
   union all select 2,'Notice expired',label,notice_end_date::text,null,tenant_id,'tenant'
    from stays where status='active' and notice_end_date<today
   union all select 1,'Check room assignment',label,'Stay, bed or tenant status disagree',null,tenant_id,'tenant'
    from stays where status='active' and (bed_state is distinct from 'occupied' or tenant_state is distinct from 'active')
   union all select 1,'Missing current bill',label,'Review the current stay',monthly_rent,tenant_id,'rent'
    from stays s where status='active' and start_date<=today and not exists(select from bills m where m.occupancy_id=s.id and m.month=to_char(today,'YYYY-MM'))
   union all select 2,'Check rent',label,month||' · Standard rent ₹'||monthly_rent,amount+partial_total,tenant_id,'rent'
    from bills where stay_status='active' and month=to_char(today,'YYYY-MM') and month>to_char(start_date,'YYYY-MM')
      and amount+partial_total<>monthly_rent and extension_from is null and coalesce(deduction_reason,'')<>'Prorated rent'
   union all select 2,'Review admission charges',s.label,s.start_date::text,s.admission_fee+s.deposit_amount,s.tenant_id,'tenant'
    from stays s join bills m on m.occupancy_id=s.id and m.month=to_char(s.start_date,'YYYY-MM')
    where s.start_date>='2026-12-01' and not coalesce(s.deposit_pre_accounted,false)
    and not exists(select from nivaops_review.reconciliation a where a.action='admission' and a.source_id=s.id)
    and m.amount+m.partial_total+coalesce(s.booking_advance,0)<>s.monthly_rent+coalesce(s.admission_fee,0)+coalesce(s.deposit_amount,0)
   union all select 1,'Booking mismatch',k.name,'Review advance history and reserved bed',k.advance_amount,null,'booking'
    from reservations k where (k.status='pending' and k.bed_state is distinct from 'reserved') or
      k.advance_amount<>coalesce((select sum((x->>'amount')::numeric) from jsonb_array_elements(k.advance_history) x),0)
   union all select 2,'Repeated booking payment',k.name,'Same amount recorded within five minutes',k.advance_amount,null,'booking'
    from reservations k where exists(select from jsonb_array_elements(k.advance_history) with ordinality x(v,i)
      join jsonb_array_elements(k.advance_history) with ordinality y(v,j) on i<j and x.v->>'amount'=y.v->>'amount'
       and abs(extract(epoch from ((x.v->>'recorded_at')::timestamptz-(y.v->>'recorded_at')::timestamptz)))<=300)
   union all select 1,'Repeated payment reference',method,count(*)||' receipts share a reference',sum(value),null,'rent'
    from (select receipt_method method,lower(trim(receipt_reference)) ref,amount_collected value from bills where status='paid'
       union all select x->>'method',lower(trim(x->>'reference')),(x->>'amount')::numeric from bills cross join lateral jsonb_array_elements(installments) x) refs
    where ref<>'' group by method,ref having count(*)>1
   union all select 2,'Possible duplicate expense',trim(description),expense_date::text||' · '||count(*)||' entries',amount,null,'expenses'
    from public.expenses where organization_id=company and expense_date>='2026-12-01' and reversed_at is null
    group by property_id,category,trim(description),amount,expense_date having count(*)>1
   union all select 3,'Unlinked refund',description,expense_date::text,amount,null,'expenses' from public.expenses
    where organization_id=company and category='deposit_refund' and refund_stay is null and reversed_at is null and expense_date>='2026-12-01'
 ) select coalesce(jsonb_agg(to_jsonb(i) order by severity,issue,label),'[]') from issues i);
end $$;
revoke all on function public.finance_health from public,anon;
grant execute on function public.finance_health to authenticated;

create function public.reverse_rent_receipt(bill uuid, expected_at timestamptz, explanation text)
returns void language plpgsql security invoker set search_path='' as $$
declare r public.payment_records;
begin
 update public.payment_records set correction_reason=explanation,status='unpaid',paid_at=null,amount_collected=null,
   deduction_reason=null,receipt_method=null,receipt_reference=null
   where id=bill and paid_at=expected_at and status='paid' and amount>0 returning * into strict r;
 if r.month=to_char(now() at time zone 'Asia/Kolkata','YYYY-MM') then
   update public.occupancies set payment_status='Unpaid',payment_date=null where id=r.occupancy_id and status='active';
   if not found then raise exception 'Stay changed. Review the settlement first.';end if;
 end if;
end $$;
revoke all on function public.reverse_rent_receipt from public,anon;
grant execute on function public.reverse_rent_receipt to authenticated;

create function public.checkout_with_reason(stay uuid,resident uuid,departure date,decision text,
 renewal date,no_food boolean,confirmed numeric,method text,ref text,refund_method text,refund_ref text,
 expected_rent numeric,expected_deposit numeric,explanation text)
returns void language plpgsql security invoker set search_path='' as $$
begin
 perform set_config('nivaops.forfeit_reason',coalesce(explanation,''),true);
 perform public.checkout_stay(stay,resident,departure,decision,renewal,no_food,confirmed,method,ref,refund_method,refund_ref,expected_rent,expected_deposit);
 perform set_config('nivaops.forfeit_reason','',true);
end $$;
revoke all on function public.checkout_with_reason from public,anon;
grant execute on function public.checkout_with_reason to authenticated;

-- Include scheduled commitments and payment links to their expense in the audit.
create function public.log_bill_event() returns trigger language plpgsql security definer set search_path='' as $$
declare
 a jsonb:=case when tg_op<>'INSERT' then to_jsonb(old) end;
 b jsonb:=case when tg_op<>'DELETE' then to_jsonb(new) end;
 r jsonb:=coalesce(b,a);
 company uuid:=(r->>'organization_id')::uuid;
begin
 if company is null then select organization_id into company from public.upcoming_bills where id=(r->>'bill_id')::uuid; end if;
 if company is not null then
 insert into nivaops_review.ledger(org,source,record_id,event,actor,actor_label,reason,previous,current_values)
 values(company,tg_table_name,coalesce(r->>'id',r->>'bill_id')::uuid,tg_op,auth.uid(),
  (select email from public.memberships where organization_id=company and user_id=auth.uid() limit 1),'Scheduled bills',a,b);
 end if;
 return null;
end $$;
revoke all on function public.log_bill_event from public,anon,authenticated;
create trigger audit_schedule after insert or update or delete on public.upcoming_bills for each row execute function public.log_bill_event();
create trigger audit_schedule_payment after insert or update or delete on public.upcoming_bill_payments for each row execute function public.log_bill_event();
create trigger audit_cash_item after insert or update or delete on public.cash_flow_items for each row execute function public.log_bill_event();
