-- Reuse the existing admission, billing trigger, and checked receipt in one transaction.
create function public.admit_tenant_with_receipt(
  p_request uuid, p_input jsonb, p_receipt jsonb, p_previous uuid default null
)
returns jsonb language plpgsql security invoker set search_path to ''
as $$
declare
  company uuid;
  property uuid := (p_input->>'propertyId')::uuid;
  joined date := (p_input->>'joinDate')::date;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  bill_month text := to_char(joined,'YYYY-MM');
  receipt_day date := (p_receipt->>'date')::date;
  receipt_at timestamptz;
  received numeric := (p_receipt->>'amount')::numeric;
  expected numeric := (p_input->>'moveInCollection')::numeric;
  method text := p_receipt->>'method';
  reference_text text := nullif(btrim(p_receipt->>'reference'),'');
  stay jsonb;
  bill public.payment_records%rowtype;
  first_receipt jsonb;
  existing boolean;
begin
  select organization_id into company from public.properties where id=property;
  if auth.uid() is null or company is null
    or not coalesce(public.finance_allowed(company,'stays'),false)
    or not coalesce(public.finance_allowed(company,'collections'),false)
  then raise exception 'Stay and payment access required.' using errcode='42501'; end if;

  if p_request is null or joined is null or joined>today or bill_month<'2026-12'
    or nullif(p_input->>'bookingId','') is not null
    or expected is null or received is null or received<=0 or received>expected or received<>round(received,2)
    or method is null or method not in ('UPI','Cash','Bank transfer','Other')
    or receipt_day is null or receipt_day not between date '2026-12-01' and today
    or length(reference_text)>100
  then raise exception 'Check the direct move-in amount, payment method and receipt date.'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
  existing := exists(select from public.tenants where id=p_request);
  if not existing and bill_month<>to_char(today,'YYYY-MM') then
    raise exception 'Record payment separately for a move-in from an earlier month.';
  end if;

  p_input := p_input || jsonb_build_object('paymentStatus','Unpaid','paymentDate','');
  if p_previous is null then
    stay := public.admit_tenant(p_request,p_input);
  else
    stay := public.readmit_tenant(p_request,p_input,p_previous);
  end if;

  select * into strict bill from public.payment_records
    where occupancy_id=(stay->>'id')::uuid and tenant_id=p_request
      and property_id=property and month=bill_month for update;

  if existing then
    -- A retry can acknowledge the original receipt, never apply a second payment
    -- to an already admitted tenant, even if the amount or method was changed.
    first_receipt := bill.installments->0;
    if not coalesce(
      (first_receipt is not null
        and (first_receipt->>'amount')::numeric=received
        and first_receipt->>'method'=method
        and (first_receipt->>'reference') is not distinct from reference_text
        and ((first_receipt->>'at')::timestamptz at time zone 'Asia/Kolkata')::date=receipt_day)
      or (first_receipt is null and bill.status='paid' and bill.amount_collected=received
        and bill.receipt_method=method and bill.receipt_reference is not distinct from reference_text
        and (bill.paid_at at time zone 'Asia/Kolkata')::date=receipt_day), false)
    then raise exception 'Tenant already assigned. Check the saved payments before recording another receipt.'; end if;
  else
    if bill.status<>'unpaid' or bill.amount is distinct from expected then
      raise exception 'Move-in charges changed. Review the amount before saving.';
    end if;
    receipt_at := case when receipt_day=today then now() else
      (receipt_day+time '00:00') at time zone 'Asia/Kolkata' end;
    perform public.checked_rent_payment(bill.id,expected,received,receipt_at,method,reference_text,
      received<expected,null,false);
    select * into strict bill from public.payment_records where id=bill.id;
  end if;

  return stay || (
    select jsonb_build_object('payment_status',o.payment_status,'payment_date',o.payment_date,
      'paid_bill_month',o.paid_bill_month,
      'amount_collected',case when bill.status='paid' then coalesce(bill.amount_collected,0) else 0 end + bill.partial_total,
      'move_in_receipt_saved',true)
    from public.occupancies o where o.id=bill.occupancy_id
  );
end;
$$;

revoke all on function public.admit_tenant_with_receipt(uuid,jsonb,jsonb,uuid) from public, anon;
grant execute on function public.admit_tenant_with_receipt(uuid,jsonb,jsonb,uuid) to authenticated;
