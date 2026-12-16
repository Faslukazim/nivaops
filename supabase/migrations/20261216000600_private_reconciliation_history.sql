create schema nivaops_review;
revoke all on schema nivaops_review from public, anon, authenticated, service_role;
create table nivaops_review.reconciliation (
  batch text not null, action text not null, source_id uuid not null,
  original jsonb not null, reason text not null,
  recorded_at timestamptz not null default now(), recorded_by text default current_user,
  primary key(batch,action,source_id)
);
alter table nivaops_review.reconciliation enable row level security;
revoke all on nivaops_review.reconciliation from public, anon, authenticated, service_role;
