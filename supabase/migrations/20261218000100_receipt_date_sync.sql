-- No backfill. Existing stays fall back to their original payment_date.
alter table public.occupancies add column paid_bill_month text
  check (paid_bill_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

-- Keep existing grants, finance checks and receipt validation intact.
do $$
declare f record; revised text;
begin
 for f in select proname,pg_get_functiondef(oid) as body from pg_proc
   where pronamespace='public'::regnamespace and proname in ('collect_rent_payment','reverse_rent_receipt','audit_money')
 loop
   revised:=case f.proname
    when 'collect_rent_payment' then replace(f.body,'payment_date=today','payment_date=receipt_day,paid_bill_month=r.month')
    when 'reverse_rent_receipt' then replace(f.body,'payment_date=null','payment_date=null,paid_bill_month=null')
    when 'audit_money' then replace(f.body,'''payment_status'',''payment_date'',''updated_at''','''payment_status'',''payment_date'',''paid_bill_month'',''updated_at''')
   end;
   if revised=f.body then raise exception 'Unexpected function version %',f.proname; end if;
   execute revised;
 end loop;
end $$;
notify pgrst,'reload schema';
