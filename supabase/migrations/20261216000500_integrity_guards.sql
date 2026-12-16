-- Existing full receipts may use NULL amount_collected to mean the full bill.
set local lock_timeout = '3s';

create unique index bookings_one_pending_per_bed
  on public.bookings (bed_id) where status = 'pending';

create unique index occupancies_one_active_per_tenant
  on public.occupancies (tenant_id) where status = 'active';

alter table public.payment_records
  add constraint rent_month_valid check (
    month is not null and month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
  ),
  add constraint rent_amount_valid check (
    amount is not null and amount >= 0 and amount < 'Infinity'::numeric
    and (amount_collected is null or amount_collected between 0 and amount)
  ),
  add constraint rent_receipt_consistent check (
    status is not null and (
      (status = 'paid' and paid_at is not null)
      or (status = 'unpaid' and paid_at is null and amount_collected is null)
    )
  );
