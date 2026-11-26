create schema nestscout_maintenance;
revoke all on schema nestscout_maintenance from public, anon, authenticated, service_role;
create extension http with schema nestscout_maintenance;

alter table public.account_deletion_requests add column erasure_started_at timestamptz;
alter table public.kael_media
  add column cleanup_attempts integer not null default 0,
  add column cleanup_retry_at timestamptz;

update public.account_deletion_requests r
set erasure_started_at = r.processed_at, processed_at = null
where r.processed_at is not null and exists (select 1 from public.kael_media m where m.owner_id = r.user_id);

update public.kael_media m
set state = 'deleting', deleting_at = coalesce(m.deleting_at, clock_timestamp()), message_id = null
where exists (select 1 from public.account_deletion_requests r where r.user_id = m.owner_id
  and r.erasure_started_at is not null and r.processed_at is null);

create or replace function nestscout_private.cancel_account_deletion()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  delete from public.account_deletion_requests where user_id = v_owner and processed_at is null and erasure_started_at is null;
  return found;
end;
$$;

create or replace function nestscout_private.process_account_deletions(p_grace interval)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.account_deletion_requests;
  v_done integer := 0;
begin
  perform nestscout_private.kael_require_service();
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

create function nestscout_private.kael_media_guard_reservation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.account_deletion_requests r where r.user_id = new.owner_id and r.erasure_started_at is not null) then
    raise exception using errcode = '42501', message = 'Kael media reservation unavailable';
  end if;
  return new;
end;
$$;

revoke all on function nestscout_private.kael_media_guard_reservation() from public, anon, authenticated, service_role;
create trigger kael_media_guard_reservation before insert on public.kael_media
  for each row execute function nestscout_private.kael_media_guard_reservation();

create function nestscout_private.kael_media_guard_storage_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.bucket_id = 'kael-media' then
    perform 1 from public.kael_media m where m.path = new.name and m.state = 'reserved'
      and m.created_at > clock_timestamp() - interval '1 hour'
      and m.path = m.owner_id::text || '/' || m.id::text || '.png' for update;
    if not found then
      raise exception using errcode = '42501', message = 'Kael media upload unavailable';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function nestscout_private.kael_media_guard_storage_write() from public, anon, authenticated, service_role;
create trigger kael_media_guard_storage_write before insert or update on storage.objects
  for each row when (new.bucket_id = 'kael-media') execute function nestscout_private.kael_media_guard_storage_write();

create function nestscout_private.kael_media_claim_cleanup(p_limit integer)
returns table (id uuid, path text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 1), 1), 50);
begin
  with candidates as (
    select m.id from public.kael_media m
    where m.state <> 'deleting' and (m.owner_id is null
      or exists (select 1 from public.kael_conversations c where c.id = m.conversation_id and c.deleted_at is not null)
      or (m.state in ('reserved', 'uploaded') and m.created_at <= clock_timestamp() - interval '1 hour')
      or (m.state = 'attached' and (m.message_id is null or m.conversation_id is null)))
    order by m.created_at limit v_limit for update skip locked
  )
  update public.kael_media m set state = 'deleting', message_id = null, deleting_at = clock_timestamp()
    from candidates where m.id = candidates.id;

  return query
  with ready as (
    select m.id from public.kael_media m
    where m.state = 'deleting' and m.deleting_at <= clock_timestamp() - interval '2 minutes'
      and (m.cleanup_retry_at is null or m.cleanup_retry_at <= clock_timestamp())
    order by coalesce(m.cleanup_retry_at, m.deleting_at), m.id limit v_limit for update skip locked
  )
  update public.kael_media m set cleanup_attempts = least(m.cleanup_attempts + 1, 11),
    cleanup_retry_at = clock_timestamp() + make_interval(secs => least(3600, 120 * (1 << least(m.cleanup_attempts, 5))))
    from ready where m.id = ready.id
    returning m.id, m.path;
end;
$$;

create function nestscout_private.kael_media_finalize_cleanup(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  select m.owner_id into v_owner from public.kael_media m where m.id = p_id;
  perform 1 from public.account_deletion_requests r where r.user_id = v_owner for update;
  delete from public.kael_media m where m.id = p_id and m.state = 'deleting' and m.cleanup_retry_at is not null
    and not exists (select 1 from storage.objects o where o.bucket_id = 'kael-media' and o.name = m.path);
  if not found then
    return false;
  end if;
  update public.account_deletion_requests r set processed_at = clock_timestamp()
  where r.user_id = v_owner and r.erasure_started_at is not null and r.processed_at is null
    and not exists (select 1 from public.kael_media m where m.owner_id = v_owner);
  return true;
end;
$$;

revoke all on function nestscout_private.kael_media_claim_cleanup(integer) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_media_finalize_cleanup(uuid) from public, anon, authenticated, service_role;

create or replace function nestscout_private.kael_media_cleanup_queue(p_limit integer)
returns table (id uuid, path text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform nestscout_private.kael_require_service();
  return query select * from nestscout_private.kael_media_claim_cleanup(p_limit);
end;
$$;

create or replace function nestscout_private.kael_media_cleanup_done(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform nestscout_private.kael_require_service();
  return nestscout_private.kael_media_finalize_cleanup(p_id);
end;
$$;

create function nestscout_private.kael_media_dispatch_cleanup(p_origin text, p_gateway_jwt text, p_signing_key text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_timestamp text := floor(extract(epoch from clock_timestamp()))::bigint::text;
  v_signature text;
  v_status integer;
begin
  if p_origin is null or p_origin !~ '^(https://[a-z0-9]{20}\.supabase\.co|http://host\.docker\.internal:[0-9]{4,5})$'
    or p_gateway_jwt is null or p_signing_key is null or p_signing_key !~ '^[a-f0-9]{64}$' then
    raise exception using errcode = '22023', message = 'Kael media cleanup scheduler is not configured';
  end if;
  v_signature := encode(extensions.hmac(convert_to('kael-media-cleanup:background:' || v_timestamp, 'UTF8'),
    decode(p_signing_key, 'hex'), 'sha256'), 'hex');
  begin
    perform nestscout_maintenance.http_set_curlopt('CURLOPT_TIMEOUT_MS', '8000');
    perform nestscout_maintenance.http_set_curlopt('CURLOPT_CONNECTTIMEOUT_MS', '3000');
    select status into v_status from nestscout_maintenance.http(row(
      'POST', p_origin || '/functions/v1/kael-media-cleanup',
      array[nestscout_maintenance.http_header('Authorization', 'Bearer ' || p_gateway_jwt),
        nestscout_maintenance.http_header('X-Kael-Cleanup-Time', v_timestamp),
        nestscout_maintenance.http_header('X-Kael-Cleanup-Signature', v_signature),
        nestscout_maintenance.http_header('X-Kael-Cleanup-Mode', 'background')],
      'application/json', '{}')::nestscout_maintenance.http_request);
    perform nestscout_maintenance.http_reset_curlopt();
  exception when others then
    raise exception using errcode = '58000', message = 'Kael media cleanup scheduler transport failed';
  end;
  if v_status is distinct from 202 then
    raise exception using errcode = '58000', message = format('Kael media cleanup scheduler rejected (HTTP %s)', v_status);
  end if;
end;
$$;

revoke all on function nestscout_private.kael_media_dispatch_cleanup(text, text, text) from public, anon, authenticated, service_role;

create function nestscout_private.kael_media_storage_scheduled()
returns void
language sql
set search_path = ''
as $$
  select nestscout_private.kael_media_dispatch_cleanup(
    (select decrypted_secret from vault.decrypted_secrets where name = 'kael_media_cleanup_project_origin'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'kael_media_cleanup_gateway_anon_jwt'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'kael_media_cleanup_signing_key'));
$$;

revoke all on function nestscout_private.kael_media_storage_scheduled() from public, anon, authenticated, service_role;
