create function public.finance_rent_receipts_day(company uuid, receipt_day date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
 if auth.uid() is null or not coalesce(public.finance_allowed(company,'reports'),false) then
   raise exception 'Finance reports access required' using errcode='42501';
 end if;
 if receipt_day is null or receipt_day>today or receipt_day<today-31 then
   raise exception 'Choose a receipt date from the last 31 days.' using errcode='22023';
 end if;
 return (
 with scoped as (select id,name from public.properties where organization_id=company and not coalesce(is_demo,false)),
 rows as (
  select r.id::text id,t.name tenant,p.name property,coalesce(r.amount_collected,r.amount) amount,r.receipt_method method,r.receipt_reference reference
  from public.payment_records r join scoped p on r.property_id=p.id
  left join public.tenants t on t.id=r.tenant_id and t.organization_id=company
  where r.status='paid' and r.paid_at >= (receipt_day::timestamp at time zone 'Asia/Kolkata')
    and r.paid_at < ((receipt_day+1)::timestamp at time zone 'Asia/Kolkata')
  union all
  select r.id::text||':'||x.ordinality id,t.name tenant,p.name property,(x.row->>'amount')::numeric amount,
    x.row->>'method' method,x.row->>'reference' reference
  from public.payment_records r join scoped origin on r.property_id=origin.id
  cross join lateral jsonb_array_elements(r.installments) with ordinality x(row,ordinality)
  join scoped p on coalesce((x.row->>'property')::uuid,r.property_id)=p.id
  left join public.tenants t on t.id=r.tenant_id and t.organization_id=company
  where ((x.row->>'at')::timestamptz at time zone 'Asia/Kolkata')::date=receipt_day
 ),
 bounded as (select * from rows where amount>0 and lower(trim(coalesce(method,'')))<>'cash' order by id limit 501)
 select coalesce(jsonb_agg(to_jsonb(bounded) order by id),'[]'::jsonb) from bounded
 );
end $$;
revoke all on function public.finance_rent_receipts_day(uuid,date) from public, anon;
grant execute on function public.finance_rent_receipts_day(uuid,date) to authenticated;
