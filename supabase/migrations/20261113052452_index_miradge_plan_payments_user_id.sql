-- Supports user-scoped payment history lookups and the user_id foreign key.
create index if not exists miradge_plan_payments_user_id_idx
  on public.miradge_plan_payments (user_id);
