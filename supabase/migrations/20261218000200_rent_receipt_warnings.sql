-- Guard the shared Rooms and Finance collection endpoint. Keep the original
-- eight-argument entry point for clients already open during rollout.
create function public.checked_rent_payment(
 bill uuid, expected numeric, received numeric, receipt_at timestamptz,
 method text, reference_text text, keep_due boolean, reason text, confirm_duplicate boolean
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  company uuid;
  current_status text;
  ref_key text:=lower(regexp_replace(reference_text,'[[:space:]]','','g'));
begin
  select p.organization_id,r.status into company,current_status
    from public.payment_records r join public.properties p on p.id=r.property_id
    where r.id=bill and public.is_property_member(r.property_id) for update of r;
  if not found or company is null then raise exception 'Bill unavailable. Refresh and check the tenant.'; end if;
  if current_status='paid' then
    raise exception 'This bill is already settled. No payment was added. Refresh to see the receipt.' using errcode='P4101';
  end if;
  if coalesce(ref_key,'')<>'' then
    perform pg_advisory_xact_lock(hashtextextended(company::text||':'||ref_key,812));
    if not coalesce(confirm_duplicate,false) and exists(
      select from public.payment_records r join public.properties p on p.id=r.property_id
      where p.organization_id=company and (
        (r.status='paid' and lower(regexp_replace(r.receipt_reference,'[[:space:]]','','g'))=ref_key)
        or exists(select from jsonb_array_elements(r.installments) x
          where lower(regexp_replace(x->>'reference','[[:space:]]','','g'))=ref_key)
      )
    ) then
      raise exception 'This reference is already on a rent receipt. Check the transfer before recording it again.' using errcode='P4102';
    end if;
  end if;
  return public.collect_rent_payment(bill,expected,received,receipt_at,method,reference_text,keep_due,reason);
end $$;
revoke all on function public.checked_rent_payment from public,anon;
grant execute on function public.checked_rent_payment to authenticated;
notify pgrst,'reload schema';
