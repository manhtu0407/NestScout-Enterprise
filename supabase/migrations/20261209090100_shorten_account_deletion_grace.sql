create or replace function nestscout_private.sweep_account_deletions()
returns integer
language sql
security definer
set search_path = ''
as $$ select nestscout_private.erase_due_accounts(interval '15 days'); $$;
revoke all on function nestscout_private.sweep_account_deletions() from public, anon, authenticated, service_role;
