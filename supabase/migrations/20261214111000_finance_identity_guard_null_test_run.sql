create or replace function nestscout_private.finance_identity_scope_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_old text := nullif(old.raw_app_meta_data->>'test_run', '');
  v_new text := nullif(new.raw_app_meta_data->>'test_run', '');
begin
  if v_old is distinct from v_new and (
    exists (select 1 from nestscout_private.finance_policy_versions p
      where (v_old is not null and p.test_run = v_old) or (v_new is not null and p.test_run = v_new))
    or exists (select 1 from nestscout_private.finance_worker_accounts w where w.worker_id = old.id)
    or exists (select 1 from nestscout_private.finance_orders o where o.customer_id = old.id)
    or exists (select 1 from nestscout_private.finance_referral_codes c where c.owner_id = old.id)
    or exists (select 1 from nestscout_private.finance_referral_attributions a where a.customer_id = old.id or a.inviter_id = old.id)
  ) then
    raise exception using errcode = '42501', message = 'finance identity scope is immutable';
  end if;
  return new;
end;
$$;
