-- Notice preference only: existing rows unchanged; no receipt, cash movement or deposit settlement.
set local lock_timeout='4s';
alter table public.occupancies drop constraint occupancies_notice_deposit_action_check,
  add constraint occupancies_notice_deposit_action_check
  check (notice_deposit_action in ('returned','forfeited','later','adjusted'));
