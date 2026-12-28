-- StayB verified extension settlements. Controlled separately by the owner receipt gate.
create or replace function nivaops_review.money_sources(p_company uuid)
returns table(source_key text,day date,value numeric,kind text,label text,method text,reference text)
language sql stable security definer set search_path='' as $$
 with props as(select id,name from public.properties where organization_id=p_company and not coalesce(is_demo,false)),
 bills as(select b.*,p.name property_name,t.name tenant_name from public.payment_records b join props p on p.id=b.property_id left join public.tenants t on t.id=b.tenant_id),
 stays as(select o.*,p.name property_name,t.name tenant_name from public.occupancies o join props p on p.id=o.property_id left join public.tenants t on t.id=o.tenant_id where exists(select from nivaops_review.reconciliation a where a.source_id=o.id and a.action='admission'))
 select 'rent:'||b.id,(b.paid_at at time zone 'Asia/Kolkata')::date,coalesce(b.amount_collected,b.amount),'rent',coalesce(b.tenant_name,'Rent')||' · '||b.month,b.receipt_method,b.receipt_reference::text from bills b where b.status='paid' and not exists(select from nivaops_review.extension_early_agreements a where a.bill=b.id) and b.paid_at is not null and coalesce(b.amount_collected,b.amount)>0
 union all
 select 'partial:'||b.id||':'||coalesce(x.item->>'id',x.ord::text),((x.item->>'at')::timestamptz at time zone 'Asia/Kolkata')::date,(x.item->>'amount')::numeric,'rent',coalesce(b.tenant_name,'Rent')||' · '||b.month||' partial',x.item->>'method',x.item->>'reference' from bills b cross join lateral jsonb_array_elements(b.installments) with ordinality x(item,ord) where (x.item->>'amount')::numeric>0
 union all
 -- Verified early rent-extension money is cash on its ACTUAL receipt date.
 -- Original ordinary bill and partial keys remain unchanged.
 select 'extension:'||r.id::text,r.receipt_date,r.amount::numeric/100,'rent',
   coalesce(b.tenant_name,'Rent')||' · '||b.month||' extension receipt',
   case r.method when 'upi' then 'UPI' when 'bank' then 'Bank transfer' else 'Cash' end,
   nullif(r.reference,'')
 from nivaops_review.extension_effective_receipts r
 join nivaops_review.extension_early_agreements a on a.bill=r.bill and a.org=r.org
 join bills b on b.id=a.bill and b.occupancy_id=a.stay and b.property_id=a.property and b.tenant_id=a.tenant
 where r.org=p_company and r.amount>0
 union all
 select 'extension-refund:'||r.id::text,r.refund_date,-r.amount::numeric/100,'extension_refund',
   coalesce(b.tenant_name,'Rent')||' · '||b.month||' extension overpayment refund',
   case r.method when 'upi' then 'UPI' when 'bank' then 'Bank transfer' else 'Cash' end,
   nullif(r.reference,'')
 from nivaops_review.extension_actual_refunds r
 join nivaops_review.extension_early_agreements a on a.bill=r.bill and a.org=r.org
 join bills b on b.id=a.bill and b.occupancy_id=a.stay and b.property_id=a.property and b.tenant_id=a.tenant
 where r.org=p_company
 union all
 select 'advance:'||b.id||':'||x.ord,((x.item->>'recorded_at')::timestamptz at time zone 'Asia/Kolkata')::date,(x.item->>'amount')::numeric,'booking_advance',b.name||' · Booking advance',x.item->>'method',x.item->>'reference' from public.bookings b join props p on p.id=b.property_id cross join lateral jsonb_array_elements(b.advance_history) with ordinality x(item,ord)
 where (x.item->>'amount')::numeric>0 and not exists(select from nivaops_review.reconciliation a where a.source_id=b.id and a.action='test_booking')
 union all
 select 'income:'||i.id,i.date,i.amount,'other_income',coalesce(nullif(i.name,''),nullif(i.category,''),'Other income'),i.short_stay_receipt_method,i.short_stay_receipt_reference::text from public.income_records i join props p on p.id=i.property_id where i.organization_id=p_company and i.reversed_at is null and i.amount>0
 union all
 select 'fee:'||s.id,s.start_date,s.admission_fee,'admission_fee',coalesce(s.tenant_name,'Tenant')||' · Admission fee',null,null from stays s where s.admission_fee>0
 union all
 select 'deposit:'||s.id,s.start_date,s.deposit_amount,'deposit_received',coalesce(s.tenant_name,'Tenant')||' · Deposit',null,null from stays s where s.deposit_amount>0
 union all
 select 'expense:'||e.id,e.expense_date,-e.amount,case when exists(select from public.bookings z where z.refund_expense_id=e.id) then 'booking_refund' else e.category end,coalesce(nullif(e.description,''),e.category),e.payment_method,e.payment_reference::text
 from public.expenses e where e.organization_id=p_company and (e.property_id in(select id from props) or (e.property_id is null and e.is_shared)) and e.reversed_at is null and e.amount>0
$$;
revoke all on function nivaops_review.money_sources(uuid) from public,anon,authenticated;
