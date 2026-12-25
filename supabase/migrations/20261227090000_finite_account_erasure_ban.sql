CREATE OR REPLACE FUNCTION nestscout_private.erase_account_data(p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update public.service_requests r set cancelled_at = clock_timestamp(), cancelled_by = p_user
    where r.owner_id = p_user and r.cancelled_at is null and not exists (select 1 from public.service_jobs j where j.request_id = r.id);
  update public.service_invitations i set state = 'cancelled', closed_reason = 'request_cancelled'
    from public.service_requests r where r.id = i.request_id and r.owner_id = p_user and i.state = 'open';
  update public.kael_runs set status = 'interrupted', finished_at = clock_timestamp(), error_code = 'erased'
    where owner_id = p_user and status = 'running';
  update nestscout_private.kael_durable_runs set journal_state = 'purge_pending', holder = null, lease_expires_at = null, epoch = epoch + 1
    where owner_id = p_user and journal_state <> 'purged';
  delete from public.kael_messages where owner_id = p_user;
  delete from public.kael_memory_modes where owner_id = p_user;
  delete from public.push_tokens where user_id = p_user;
  delete from public.worker_documents where worker_id = p_user;
  delete from public.worker_payout_accounts where worker_id = p_user;
  update public.worker_public_profiles set listed = false, accepting_jobs = false where worker_id = p_user;
  delete from public.customer_saved_workers where customer_id = p_user;
  delete from public.customer_settings where user_id = p_user;
  delete from public.customer_profiles where user_id = p_user;
  delete from public.support_requests where owner_id = p_user;
  delete from public.notifications where recipient_id = p_user;
  delete from nestscout_private.conduct_events where user_id = p_user;
  delete from nestscout_private.job_signoffs where owner_id = p_user;
  delete from nestscout_private.request_coordinates c using public.service_requests r where r.id = c.request_id and r.owner_id = p_user;
  delete from nestscout_private.prepared_request_places where owner_id = p_user;
  delete from nestscout_private.worker_coordinates where worker_id = p_user;
  update auth.users set banned_until = '9999-12-31 23:59:59+00'::timestamptz where id = p_user;
end;
$function$;

do $$
begin
  perform pg_catalog.set_config('lock_timeout', '5s', true);
  lock table public.account_deletion_requests in exclusive mode;
  perform pg_catalog.set_config('lock_timeout', '0', true);
  update auth.users set banned_until = '9999-12-31 23:59:59+00'::timestamptz where banned_until = 'infinity'::timestamptz;
end;
$$;
