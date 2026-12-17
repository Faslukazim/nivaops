-- Payments for supplier purchases incurred before tracking began.
-- No new bill or estimated remaining balance is created by a payment.
alter table public.expenses drop constraint expenses_category_check,
  add constraint expenses_category_check check (category in (
    'building_rent','food','kitchen','salary','electricity','internet','cleaning',
    'maintenance','water','marketing','office_software','misc','loan_emi',
    'deposit_refund','asset_purchase','owner_withdrawal','opening_supplier'
  ));
