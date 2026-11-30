create function nestscout_private.erase_due_accounts(p_grace interval)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.account_deletion_requests;
  v_done integer := 0;
begin
  if p_grace is null or p_grace < interval '0 seconds' then
    raise exception using errcode = '22023', message = 'invalid grace period';
  end if;
  for v_request in
    select r.* from public.account_deletion_requests r
    where r.processed_at is null and r.requested_at <= clock_timestamp() - p_grace
      and (r.erasure_started_at is null or not exists (select 1 from public.kael_media m where m.owner_id = r.user_id))
    order by r.requested_at for update skip locked
  loop
    if v_request.erasure_started_at is null then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael:' || v_request.user_id::text, 0));
      perform nestscout_private.erase_account_data(v_request.user_id);
      update public.kael_media set state = 'deleting', deleting_at = clock_timestamp(), message_id = null
        where owner_id = v_request.user_id and state <> 'deleting';
      update public.account_deletion_requests set erasure_started_at = clock_timestamp() where user_id = v_request.user_id;
    end if;
    if not exists (select 1 from public.kael_media m where m.owner_id = v_request.user_id) then
      update public.account_deletion_requests set processed_at = clock_timestamp() where user_id = v_request.user_id;
      v_done := v_done + 1;
    end if;
  end loop;
  return v_done;
end;
$$;
revoke all on function nestscout_private.erase_due_accounts(interval) from public, anon, authenticated, service_role;

create or replace function nestscout_private.process_account_deletions(p_grace interval)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform nestscout_private.kael_require_service();
  return nestscout_private.erase_due_accounts(p_grace);
end;
$$;

create function nestscout_private.sweep_account_deletions()
returns integer
language sql
security definer
set search_path = ''
as $$ select nestscout_private.erase_due_accounts(interval '30 days'); $$;
revoke all on function nestscout_private.sweep_account_deletions() from public, anon, authenticated, service_role;

create function nestscout_private.schedule_account_deletion_sweeper()
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_extension e where e.extname = 'pg_cron') then
    return 'pg_cron not installed';
  end if;
  execute 'select cron.unschedule(j.jobid) from cron.job j where j.jobname = ''nestscout-account-deletion-sweeper''';
  execute 'select cron.schedule(''nestscout-account-deletion-sweeper'', ''23 * * * *'', ''select nestscout_private.sweep_account_deletions()'')';
  return 'scheduled';
end;
$$;
revoke all on function nestscout_private.schedule_account_deletion_sweeper() from public, anon, authenticated, service_role;

select nestscout_private.schedule_account_deletion_sweeper();
