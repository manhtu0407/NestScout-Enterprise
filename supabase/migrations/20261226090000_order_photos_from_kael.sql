alter table public.kael_media add column position smallint not null default 1 check (position between 1 and 3);
alter table public.kael_media drop constraint kael_media_message_id_key;
alter table public.kael_media add constraint kael_media_message_position_key unique (message_id, position);
grant select (position) on public.kael_media to authenticated;

alter table public.service_requests
  add column photo_note text not null default '' check (photo_note = btrim(photo_note) and char_length(photo_note) <= 280 and photo_note !~ '[[:cntrl:]]'),
  add column photos_locked boolean not null default false;

alter table public.request_photos
  add column bucket text not null default 'request-photos' check (bucket in ('request-photos', 'kael-media')),
  add column media_id uuid unique references public.kael_media(id) on delete cascade,
  add column position smallint not null default 1 check (position between 1 and 6),
  add constraint request_photos_source_check check ((bucket = 'kael-media') = (media_id is not null));

alter table nestscout_private.kael_approvals drop constraint kael_approvals_details_check;
alter table nestscout_private.kael_approvals add constraint kael_approvals_details_check
  check (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 16384);

create or replace function nestscout_private.kael_media_reserve(p_actor uuid, p_request_id uuid, p_conversation_id uuid, p_mode text,
  p_content_hash text, p_byte_size integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_media public.kael_media;
  v_id uuid := gen_random_uuid();
begin
  if p_request_id is null or p_mode not in ('client', 'worker') or p_mode is null
    or p_content_hash is null or p_content_hash !~ '^[a-f0-9]{64}$'
    or p_byte_size is null or p_byte_size not between 1 and 5242880 then
    return jsonb_build_object('status', 'invalid');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael:' || v_actor::text, 0));
  if not nestscout_private.has_consent(v_actor, 'ai_sharing') then
    return jsonb_build_object('status', 'consent_required');
  end if;
  if p_conversation_id is not null and not exists (select 1 from public.kael_conversations c
    where c.id = p_conversation_id and c.owner_id = v_actor and c.mode = p_mode and c.deleted_at is null) then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into v_media from public.kael_media m where m.owner_id = v_actor and m.request_id = p_request_id for update;
  if found then
    if v_media.state not in ('reserved', 'uploaded', 'attached')
      or (v_media.state <> 'attached' and v_media.created_at <= clock_timestamp() - interval '1 hour')
      or (v_media.state = 'attached' and (v_media.message_id is null or not exists (select 1 from public.kael_conversations c
        where c.id = v_media.conversation_id and c.owner_id = v_actor and c.deleted_at is null)))
      or v_media.requested_conversation_id is distinct from p_conversation_id or v_media.mode <> p_mode
      or v_media.content_hash <> p_content_hash or v_media.byte_size <> p_byte_size then
      return jsonb_build_object('status', 'invalid');
    end if;
    return jsonb_build_object('status', v_media.state, 'id', v_media.id, 'path', v_media.path);
  end if;
  if (select count(*) from public.kael_media m where m.owner_id = v_actor
    and not exists (select 1 from public.request_photos p where p.media_id = m.id)) >= 50 then
    return jsonb_build_object('status', 'quota');
  end if;
  insert into public.kael_media (id, owner_id, request_id, requested_conversation_id, conversation_id, mode, path, content_hash, byte_size)
  values (v_id, v_actor, p_request_id, p_conversation_id, p_conversation_id, p_mode, v_actor::text || '/' || v_id::text || '.png', p_content_hash, p_byte_size)
  returning * into v_media;
  return jsonb_build_object('status', v_media.state, 'id', v_media.id, 'path', v_media.path);
end;
$$;

create function nestscout_private.kael_photo_reserve(p_actor uuid, p_request_id uuid, p_conversation_id uuid, p_content_hash text, p_byte_size integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_reserved jsonb;
  v_path text;
begin
  if p_conversation_id is null then
    return jsonb_build_object('status', 'invalid');
  end if;
  v_reserved := nestscout_private.kael_media_reserve(v_actor, p_request_id, p_conversation_id, 'client', p_content_hash, p_byte_size);
  if v_reserved ->> 'id' is null then
    return v_reserved;
  end if;
  v_path := 'scene/' || (v_reserved ->> 'id') || '.png';
  if v_reserved ->> 'status' = 'reserved' then
    update public.kael_media set path = v_path where id = (v_reserved ->> 'id')::uuid and path <> v_path
      and not exists (select 1 from storage.objects o where o.bucket_id = 'kael-media' and o.name = kael_media.path);
  end if;
  if not exists (select 1 from public.kael_media m where m.id = (v_reserved ->> 'id')::uuid and m.path = v_path) then
    return jsonb_build_object('status', 'invalid');
  end if;
  return v_reserved || jsonb_build_object('path', v_path);
end;
$$;

create function public.kael_photo_reserve(p_actor uuid, p_request_id uuid, p_conversation_id uuid, p_content_hash text, p_byte_size integer)
returns jsonb language sql set search_path = ''
as $$ select nestscout_private.kael_photo_reserve(p_actor, p_request_id, p_conversation_id, p_content_hash, p_byte_size); $$;

create or replace function nestscout_private.kael_media_guard_storage_write()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.bucket_id = 'kael-media' then
    perform 1 from public.kael_media m where m.path = new.name and m.state = 'reserved'
      and m.created_at > clock_timestamp() - interval '1 hour'
      and m.path in (m.owner_id::text || '/' || m.id::text || '.png', 'scene/' || m.id::text || '.png') for update;
    if not found then
      raise exception using errcode = '42501', message = 'Kael media upload unavailable';
    end if;
  end if;
  return new;
end;
$$;

create or replace function nestscout_private.kael_media_claim_cleanup(p_limit integer)
returns table(id uuid, path text) language plpgsql security definer set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 1), 1), 50);
begin
  with candidates as (
    select m.id from public.kael_media m
    where m.state <> 'deleting' and (m.owner_id is null
      or (not exists (select 1 from public.request_photos p where p.media_id = m.id)
        and (exists (select 1 from public.kael_conversations c where c.id = m.conversation_id and c.deleted_at is not null)
          or (m.state in ('reserved', 'uploaded') and m.created_at <= clock_timestamp() - interval '1 hour')
          or (m.state = 'attached' and (m.message_id is null or m.conversation_id is null)))))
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

create function nestscout_private.kael_edge_start_photos_run(p_actor uuid, p_pilot uuid, p_request_id uuid, p_conversation_id uuid,
  p_user_text text, p_media_ids uuid[], p_holder text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_count integer := coalesce(cardinality(p_media_ids), 0);
  v_started jsonb;
  v_message uuid;
begin
  if p_request_id is null or p_conversation_id is null or v_count not between 1 and 3 or array_ndims(p_media_ids) <> 1
    or (select count(distinct x) from unnest(p_media_ids) x) <> v_count then
    return jsonb_build_object('status', 'invalid');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael:' || v_actor::text, 0));
  perform 1 from public.kael_media m where m.id = any(p_media_ids) and m.owner_id = v_actor order by m.id for update;
  if (select count(*) from public.kael_media m
    where m.id = any(p_media_ids) and m.owner_id = v_actor and m.mode = 'client'
      and m.requested_conversation_id = p_conversation_id and m.path = 'scene/' || m.id::text || '.png'
      and (m.state = 'attached' or (m.state = 'uploaded' and m.created_at > clock_timestamp() - interval '1 hour'))
      and exists (select 1 from storage.objects o where o.bucket_id = 'kael-media' and o.name = m.path)) <> v_count then
    return jsonb_build_object('status', 'invalid');
  end if;
  if p_pilot is null then
    v_started := nestscout_private.kael_edge_start_account_run(v_actor, p_request_id, p_conversation_id, 'client', p_user_text, p_holder);
  else
    v_started := nestscout_private.kael_edge_start_leased_run(v_actor, p_pilot, p_request_id, p_conversation_id, 'client', p_user_text, p_holder);
  end if;
  if v_started ->> 'status' = 'started' then
    select m.id into v_message from public.kael_messages m
      where m.run_id = (v_started ->> 'run_id')::uuid and m.owner_id = v_actor and m.role = 'user';
    if v_message is null then
      raise exception using errcode = '23514', message = 'message is not available';
    end if;
    update public.kael_media m set state = 'attached', conversation_id = p_conversation_id, message_id = v_message, position = x.position
      from unnest(p_media_ids) with ordinality x(id, position) where m.id = x.id and m.state = 'uploaded';
    get diagnostics v_count = row_count;
    if v_count <> cardinality(p_media_ids) then
      raise exception using errcode = '23514', message = 'media is not available';
    end if;
  elsif v_started ->> 'status' = 'replay' then
    if (select array_agg(a.id order by a.position) from public.kael_media a
      join public.kael_messages m on m.id = a.message_id and m.owner_id = a.owner_id and m.conversation_id = a.conversation_id
      where m.run_id = (v_started ->> 'run_id')::uuid and m.role = 'user' and m.content = btrim(p_user_text)
        and a.owner_id = v_actor and a.state = 'attached') is distinct from p_media_ids then
      return jsonb_build_object('status', 'invalid');
    end if;
  end if;
  return v_started;
end;
$$;

create function public.kael_edge_start_photos_run(p_actor uuid, p_pilot uuid, p_request_id uuid, p_conversation_id uuid,
  p_user_text text, p_media_ids uuid[], p_holder text)
returns jsonb language sql set search_path = ''
as $$ select nestscout_private.kael_edge_start_photos_run(p_actor, p_pilot, p_request_id, p_conversation_id, p_user_text, p_media_ids, p_holder); $$;

create or replace function nestscout_private.kael_snapshot_with_media(p_snapshot jsonb)
returns jsonb language sql stable set search_path = ''
as $$
  select jsonb_set(p_snapshot, '{messages}', coalesce((
    select jsonb_agg(x.item || coalesce(media.fields, '{}'::jsonb) order by x.position)
    from jsonb_array_elements(p_snapshot -> 'messages') with ordinality as x(item, position)
    left join lateral (
      select jsonb_build_object('media_id', (array_agg(m.id order by m.position))[1])
        || case when bool_or(m.path like 'scene/%') then jsonb_build_object('media_ids', jsonb_agg(m.id order by m.position)) else '{}'::jsonb end as fields
      from public.kael_media m where m.message_id = (x.item ->> 'id')::uuid
        and m.conversation_id = (p_snapshot ->> 'conversation_id')::uuid and m.state = 'attached'
      having count(*) > 0
    ) media on true
  ), '[]'::jsonb)) || coalesce((
    select jsonb_build_object('photo_request', t.artifact #> '{photos,view}')
    from public.kael_tasks t
    where t.conversation_id = (p_snapshot ->> 'conversation_id')::uuid and t.owner_id = (select auth.uid())
      and t.kind = 'service_request' and t.status in ('running', 'waiting_for_input')
      and t.artifact #>> '{photos,status}' = 'requested' and jsonb_typeof(t.artifact #> '{photos,view}') = 'object'
    order by t.updated_at desc limit 1
  ), '{}'::jsonb)
$$;

alter table nestscout_private.kael_vision_reservations add column media_ids uuid[] not null default '{}'
  check (cardinality(media_ids) <= 3);

create function nestscout_private.kael_vision_reserve(p_actor uuid, p_run_id uuid, p_media_ids uuid[], p_payload_hash text, p_leased boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_allowance nestscout_private.kael_vision_allowances;
  v_attempts integer;
  v_spend bigint;
  v_checked_at timestamptz;
begin
  if coalesce(cardinality(p_media_ids), 0) not between 1 and 3 then return null; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael:' || p_actor::text, 0));
  if not nestscout_private.has_consent(p_actor, 'ai_sharing')
    or exists (select 1 from unnest(p_media_ids) x where nestscout_private.kael_media_for_run(p_actor, p_run_id, x) is null)
    or p_leased is distinct from exists (select 1 from nestscout_private.kael_durable_runs where run_id = p_run_id)
    or exists (select 1 from nestscout_private.kael_vision_reservations
      where run_id = p_run_id and (p_payload_hash is null or payload_hash = p_payload_hash))
    or exists (select 1 from nestscout_private.kael_vision_reservations v join public.kael_runs r on r.id = v.run_id
      where v.owner_id = p_actor and v.run_id <> p_run_id and not v.outcome_resolved and (not p_leased or r.status = 'running')) then
    return null;
  end if;
  if (select count(*) from nestscout_private.kael_vision_reservations where run_id=p_run_id) >= 3 then return null; end if;
  if exists (select 1 from nestscout_private.kael_vision_allowances where owner_id=p_actor) then
    select a.* into v_allowance from nestscout_private.kael_vision_allowances a
    where a.owner_id = p_actor and a.valid_until > clock_timestamp()
      and a.price_checked_at <= clock_timestamp() and a.price_checked_at > clock_timestamp() - interval '24 hours'
    order by a.valid_until, a.id limit 1 for update;
    if not found then return null; end if;
    select count(*), coalesce(sum(r.reserved_micro_usd), 0) into v_attempts, v_spend
      from nestscout_private.kael_vision_reservations r where r.allowance_id = v_allowance.id;
    if v_attempts >= v_allowance.max_attempts or v_spend + 333333 > v_allowance.max_micro_usd then return null; end if;
    v_checked_at := v_allowance.price_checked_at;
  else
    select price_checked_at into v_checked_at from nestscout_private.kael_vision_policy
      where singleton and enabled and price_checked_at <= clock_timestamp()
        and price_checked_at > clock_timestamp() - interval '24 hours';
    if not found then return null; end if;
  end if;
  if p_payload_hash is not null then
    if p_payload_hash !~ '^[a-f0-9]{64}$' then return null; end if;
    insert into nestscout_private.kael_vision_reservations(run_id, allowance_id, owner_id, media_id, media_ids, payload_hash)
      values(p_run_id, v_allowance.id, p_actor, p_media_ids[1], case when p_leased then p_media_ids else '{}'::uuid[] end, p_payload_hash);
  end if;
  return jsonb_build_object('price_checked_at', floor(extract(epoch from v_checked_at))::bigint);
end;
$$;

create or replace function nestscout_private.kael_vision_authorize(p_actor uuid, p_run_id uuid, p_media_id uuid, p_payload_hash text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  return nestscout_private.kael_vision_reserve(nestscout_private.kael_server_actor(p_actor), p_run_id, array[p_media_id], p_payload_hash, false);
end;
$$;

create function nestscout_private.kael_vision_authorize_photos(p_actor uuid, p_run_id uuid, p_media_ids uuid[], p_payload_hash text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_run public.kael_runs := nestscout_private.kael_running_run(p_run_id, v_actor);
begin
  if v_run.id is null then return null; end if;
  return nestscout_private.kael_vision_reserve(v_actor, v_run.id, p_media_ids, p_payload_hash, true);
end;
$$;

create function public.kael_vision_authorize_photos(p_actor uuid, p_run_id uuid, p_media_ids uuid[], p_payload_hash text default null)
returns jsonb language sql set search_path = ''
as $$ select nestscout_private.kael_vision_authorize_photos(p_actor, p_run_id, p_media_ids, p_payload_hash); $$;

create function nestscout_private.kael_vision_close_photos(p_actor uuid, p_run_id uuid, p_payload_hash text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_run public.kael_runs := nestscout_private.kael_running_run(p_run_id, v_actor);
begin
  if v_run.id is null then return false; end if;
  update nestscout_private.kael_vision_reservations set outcome_resolved = true
    where run_id = v_run.id and owner_id = v_actor and payload_hash = p_payload_hash and cardinality(media_ids) > 0;
  return found;
end;
$$;

create function public.kael_vision_close_photos(p_actor uuid, p_run_id uuid, p_payload_hash text)
returns boolean language sql set search_path = ''
as $$ select nestscout_private.kael_vision_close_photos(p_actor, p_run_id, p_payload_hash); $$;

create or replace function nestscout_private.kael_vision_resolve_completed()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status <> 'running' then
    update nestscout_private.kael_vision_reservations set outcome_resolved = true
      where run_id = new.id and (new.status = 'completed' or cardinality(media_ids) > 0);
  end if;
  return new;
end;
$$;

create or replace function nestscout_private.kael_vision_guard_media_delete()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.bucket_id = 'kael-media' and (exists (
    select 1 from nestscout_private.kael_vision_reservations r join public.kael_media m on m.id = r.media_id or m.id = any(r.media_ids)
    where m.path = old.name and not r.outcome_resolved
  ) or exists (
    select 1 from public.kael_media m join public.kael_messages message on message.id=m.message_id
    join public.kael_runs r on r.id=message.run_id
    where m.path=old.name and r.status='running'
  )) then
    raise exception using errcode = '55000', message = 'Vision provider outcome requires reconciliation';
  end if;
  return old;
end;
$$;

create or replace function nestscout_private.kael_request_approval(p_actor uuid, p_run_id uuid, p_task_id uuid, p_expected_version integer, p_tool text,
  p_args jsonb, p_fingerprint text, p_summary text, p_details jsonb, p_ttl_seconds integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_run public.kael_runs := nestscout_private.kael_running_run(p_run_id, v_actor);
  v_task public.kael_tasks;
  v_photos jsonb;
  v_from text;
  v_approval uuid;
  v_expires timestamptz;
begin
  if v_run.id is null or p_tool is null
    or p_tool not in ('service_request_submit', 'service_quote_decision', 'worker_offer_decision', 'worker_job_advance', 'work_submission_decision', 'service_request_redispatch', 'service_request_cancel', 'job_change_request', 'job_change_decision', 'scope_change_decision', 'service_dispute_open', 'service_aftercare_open')
    or p_fingerprint !~ '^[0-9a-f]{64}$'
    or p_ttl_seconds not between 60 and 3600 or jsonb_typeof(p_args) <> 'object' or jsonb_typeof(p_details) is distinct from 'object'
    or char_length(btrim(coalesce(p_summary, ''))) = 0 then
    return jsonb_build_object('status', 'invalid');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael-effect:' || v_actor::text, 0));
  if nestscout_private.kael_effect_unresolved(v_actor, p_tool, null) then
    return jsonb_build_object('status', 'unresolved');
  end if;
  select * into v_task from public.kael_tasks t where t.id = p_task_id and t.owner_id = v_actor for update;
  if not found or v_task.status not in ('running', 'waiting_for_input') or p_args ->> 'task_id' is distinct from v_task.id::text then
    return jsonb_build_object('status', 'invalid');
  end if;
  if v_task.version <> p_expected_version then
    return jsonb_build_object('status', 'stale');
  end if;
  if p_tool = 'service_request_submit' then
    v_photos := v_task.artifact -> 'photos';
    if v_photos ->> 'status' = 'requested' and jsonb_typeof(v_photos -> 'previous') = 'object' then
      v_photos := v_photos -> 'previous';
    end if;
    if v_task.kind <> 'service_request'
      or coalesce(jsonb_array_length(v_task.artifact #> '{draft,missing}'), 1) <> 0
      or char_length(btrim(coalesce(v_task.artifact #>> '{draft,description}', ''))) = 0
      or p_args ->> 'description' is distinct from v_task.artifact #>> '{draft,description}'
      or p_args ->> 'location' is distinct from v_task.artifact #>> '{draft,location}'
      or p_args ->> 'preferred_time' is distinct from v_task.artifact #>> '{draft,preferred_time}'
      or coalesce(p_args ->> 'service_id', '') is distinct from coalesce(v_task.artifact #>> '{draft,service_id}', '')
      or coalesce(p_args -> 'photos', 'null'::jsonb) is distinct from coalesce(v_photos -> 'media_ids', 'null'::jsonb)
      or coalesce(p_args ->> 'photo_note', '') is distinct from coalesce(v_photos ->> 'note', '') then
      return jsonb_build_object('status', 'invalid');
    end if;
  elsif v_task.kind <> 'workflow_action' or not nestscout_private.kael_effect_target_valid(v_actor, p_tool, p_args) then
    return jsonb_build_object('status', 'invalid');
  end if;
  update nestscout_private.kael_approvals set status = 'superseded' where task_id = v_task.id and status = 'pending';
  v_from := v_task.status;
  update public.kael_tasks set status = 'waiting_for_approval', version = version + 1, updated_at = clock_timestamp(),
    summary = case when p_tool = 'service_request_submit' then 'Đang chờ bạn xác nhận gửi yêu cầu' else 'Đang chờ bạn xác nhận thao tác' end
    where id = v_task.id returning * into v_task;
  v_expires := clock_timestamp() + make_interval(secs => p_ttl_seconds);
  insert into nestscout_private.kael_approvals (owner_id, task_id, run_id, tool, args, fingerprint, summary, details, task_version, expires_at)
    values (v_actor, v_task.id, v_run.id, p_tool, p_args, p_fingerprint, left(p_summary, 200), p_details, v_task.version, v_expires)
    returning id into v_approval;
  insert into public.kael_task_events (task_id, owner_id, run_id, event, from_status, to_status, version)
    values (v_task.id, v_actor, v_run.id, 'approval_requested', v_from, v_task.status, v_task.version);
  return jsonb_build_object('status', 'ok', 'approval_id', v_approval, 'expires_at', v_expires, 'task', nestscout_private.kael_task_json(v_task));
end;
$$;

create function nestscout_private.kael_release_draft_photos(p_owner uuid)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid;
  v_task public.kael_tasks;
  v_from text;
  v_released integer := 0;
begin
  for v_owner in
    select distinct t.owner_id from public.kael_tasks t
    where (p_owner is null or t.owner_id = p_owner) and t.kind = 'service_request' and t.artifact ? 'photos'
      and t.status not in ('completed', 'failed', 'cancelled')
    order by t.owner_id
  loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael-effect:' || v_owner::text, 0));
    for v_task in
      select t.* from public.kael_tasks t
      where t.owner_id = v_owner and t.kind = 'service_request' and t.status not in ('completed', 'failed', 'cancelled')
        and exists (
          select 1 from jsonb_array_elements_text(coalesce(t.artifact #> '{photos,media_ids}', '[]'::jsonb)
            || coalesce(t.artifact #> '{photos,previous,media_ids}', '[]'::jsonb)) x(id)
          where not exists (select 1 from public.kael_media m
            where m.id::text = x.id and m.owner_id = v_owner and m.state = 'attached' and m.message_id is not null))
      order by t.id for update
    loop
      v_from := v_task.status;
      update nestscout_private.kael_approvals set status = 'superseded' where task_id = v_task.id and status = 'pending';
      update public.kael_tasks set artifact = artifact - 'photos', version = version + 1, updated_at = clock_timestamp(),
        status = case when v_from = 'waiting_for_approval' then 'running' else v_from end,
        summary = case when v_from = 'waiting_for_approval' then 'Ảnh đã được xóa cùng lịch sử trò chuyện; bản nháp vẫn được giữ' else summary end
        where id = v_task.id returning * into v_task;
      insert into public.kael_task_events (task_id, owner_id, run_id, event, from_status, to_status, version)
        values (v_task.id, v_owner, null, 'photos_released', v_from, v_task.status, v_task.version);
      v_released := v_released + 1;
    end loop;
  end loop;
  return v_released;
end;
$$;

create or replace function nestscout_private.clear_kael_history(p_mode text)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_deleted integer;
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if p_mode is null or p_mode not in ('client', 'worker') then
    raise exception using errcode = '22023', message = 'invalid mode';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael:' || v_owner::text, 0));
  if exists (select 1 from public.kael_runs r join public.kael_conversations c on c.id = r.conversation_id
    where c.owner_id = v_owner and c.mode = p_mode and r.status = 'running') then
    raise exception using errcode = '22023', message = 'run active';
  end if;
  delete from public.kael_messages m
  using public.kael_conversations c
  where m.conversation_id = c.id and c.owner_id = v_owner and c.mode = p_mode and m.owner_id = v_owner;
  get diagnostics v_deleted = row_count;
  perform nestscout_private.kael_release_draft_photos(v_owner);
  return v_deleted;
end;
$$;

create or replace function nestscout_private.purge_expired_data(p_kael_messages_older_than interval, p_read_notifications_older_than interval)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_messages integer;
  v_notifications integer;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'service role required';
  end if;
  if p_kael_messages_older_than is null or p_kael_messages_older_than < interval '1 day'
    or p_read_notifications_older_than is null or p_read_notifications_older_than < interval '1 day' then
    raise exception using errcode = '22023', message = 'invalid retention period';
  end if;
  delete from public.kael_messages m
  where m.created_at < clock_timestamp() - p_kael_messages_older_than
    and not exists (select 1 from public.kael_runs r where r.conversation_id = m.conversation_id and r.status = 'running');
  get diagnostics v_messages = row_count;
  if v_messages > 0 then
    perform nestscout_private.kael_release_draft_photos(null);
  end if;
  delete from public.notifications n
  where n.read_at is not null and n.read_at < clock_timestamp() - p_read_notifications_older_than;
  get diagnostics v_notifications = row_count;
  return jsonb_build_object('kael_messages', v_messages, 'notifications', v_notifications);
end;
$$;

create function nestscout_private.kael_order_photo_args(p_owner uuid, p_submission_key uuid, p_description text, p_location text, p_service_id text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select a.args from nestscout_private.kael_approvals a
  where a.id = p_submission_key and a.owner_id = p_owner and a.tool = 'service_request_submit' and a.status = 'consumed'
    and jsonb_typeof(a.args -> 'photos') = 'array' and coalesce(a.args ->> 'service_id', '') = coalesce(p_service_id, '')
    and btrim((a.args ->> 'description') || case when coalesce(a.args ->> 'preferred_time', '') = '' then ''
      else E'\nThời gian mong muốn: ' || (a.args ->> 'preferred_time') end) = p_description
    and btrim(a.args ->> 'location') = p_location
$$;

create function nestscout_private.lock_kael_order_photos()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_args jsonb := nestscout_private.kael_order_photo_args(new.owner_id, new.submission_key, new.description, new.location, new.service_id);
begin
  new.photo_note := case when v_args is null then '' else btrim(coalesce(v_args ->> 'photo_note', '')) end;
  new.photos_locked := v_args is not null;
  return new;
end;
$$;

create trigger service_requests_lock_kael_photos before insert on public.service_requests
  for each row execute function nestscout_private.lock_kael_order_photos();

create function nestscout_private.attach_kael_order_photos()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_args jsonb := nestscout_private.kael_order_photo_args(new.owner_id, new.submission_key, new.description, new.location, new.service_id);
  v_expected integer;
  v_attached integer;
begin
  if v_args is null or jsonb_array_length(v_args -> 'photos') = 0 then return new; end if;
  v_expected := jsonb_array_length(v_args -> 'photos');
  perform 1 from public.kael_media m where m.owner_id = new.owner_id and v_args -> 'photos' ? m.id::text order by m.id for update;
  insert into public.request_photos (owner_id, request_id, path, bucket, media_id, position)
  select new.owner_id, new.id, m.path, 'kael-media', m.id, x.position
  from jsonb_array_elements_text(v_args -> 'photos') with ordinality x(id, position)
  join public.kael_media m on m.id::text = x.id
  where m.owner_id = new.owner_id and m.state = 'attached' and m.message_id is not null and m.path = 'scene/' || m.id::text || '.png';
  get diagnostics v_attached = row_count;
  if v_attached <> v_expected then
    raise exception using errcode = '22023', message = 'photos unavailable';
  end if;
  return new;
end;
$$;

create trigger service_requests_attach_kael_photos after insert on public.service_requests
  for each row execute function nestscout_private.attach_kael_order_photos();

create or replace function nestscout_private.add_request_photo(p_request_id uuid, p_path text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_id uuid;
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if p_request_id is null or p_path is null or p_path !~ ('^' || v_owner::text || '/' || p_request_id::text || '/[A-Za-z0-9._-]{1,80}$') then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('request-photo-rows:' || v_owner::text || ':' || p_request_id::text, 0)
  );
  if not exists (select 1 from public.service_requests r where r.id = p_request_id and r.owner_id = v_owner) then
    raise exception using errcode = '42501', message = 'request unavailable';
  end if;
  if exists (select 1 from public.service_requests r where r.id = p_request_id and r.photos_locked) then
    raise exception using errcode = '22023', message = 'photos locked';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'request-photos' and o.name = p_path) then
    raise exception using errcode = '22023', message = 'photo not uploaded';
  end if;
  select id into v_id from public.request_photos where path = p_path;
  if v_id is not null then
    return v_id;
  end if;
  if (select count(*) from public.request_photos where request_id = p_request_id) >= 6 then
    raise exception using errcode = '22023', message = 'too many photos';
  end if;
  insert into public.request_photos (request_id, path) values (p_request_id, p_path) returning id into v_id;
  return v_id;
end;
$$;

create function nestscout_private.worker_visible_requests()
returns table(kind text, ref_id uuid, request_id uuid) language sql stable security definer set search_path = ''
as $$
  select 'offer'::text, i.id, i.request_id
  from public.service_invitations i
  join public.service_quotes q on q.id = i.quote_id and q.request_id = i.request_id
  where i.worker_id = auth.uid() and nestscout_private.current_worker_eligible()
    and i.state = 'open' and i.expires_at > clock_timestamp() and q.accepted_at is not null
    and not exists (select 1 from public.service_jobs j where j.request_id = i.request_id)
  union all
  select 'job'::text, j.id, j.request_id
  from public.service_jobs j
  where j.worker_id = auth.uid() and nestscout_private.current_worker_eligible();
$$;

drop function public.worker_job_cards();
drop function nestscout_private.worker_job_cards();

create function nestscout_private.worker_job_cards()
returns table(kind text, ref_id uuid, title text, description text, photo_count integer, location text, customer_label text,
  updated_at timestamptz, preferred_visit_at timestamptz, service_id text, photo_note text, photos text[])
language sql stable security definer set search_path = ''
as $$
  select v.kind, v.ref_id, left(btrim(split_part(r.description, E'\n', 1)), 80), r.description,
    (select count(*)::integer from public.request_photos p where p.request_id = r.id),
    case when v.kind = 'job' then r.location else '' end,
    case when v.kind = 'job' then coalesce(nullif(regexp_replace(btrim(c.display_name), '^.*[[:space:]]', ''), ''), 'Khách hàng') else '' end,
    case when v.kind = 'job' then (select max(e.created_at) from public.service_job_events e where e.job_id = v.ref_id) end,
    r.preferred_visit_at, r.service_id, r.photo_note,
    coalesce((select array_agg(p.path order by p.position) from public.request_photos p
      join public.kael_media m on m.id = p.media_id and m.state = 'attached' where p.request_id = r.id), '{}'::text[])
  from nestscout_private.worker_visible_requests() v
  join public.service_requests r on r.id = v.request_id
  left join public.customer_profiles c on c.user_id = r.owner_id;
$$;

create function public.worker_job_cards()
returns table(kind text, ref_id uuid, title text, description text, photo_count integer, location text, customer_label text,
  updated_at timestamptz, preferred_visit_at timestamptz, service_id text, photo_note text, photos text[])
language sql stable set search_path = ''
as $$ select * from nestscout_private.worker_job_cards(); $$;

create function nestscout_private.order_photo_readable(p_path text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'false' and exists (
    select 1 from public.request_photos p
    join public.kael_media m on m.id = p.media_id and m.path = p.path and m.state = 'attached'
    where p.bucket = 'kael-media' and p.path = p_path
      and (p.owner_id = auth.uid() or p.request_id in (select v.request_id from nestscout_private.worker_visible_requests() v))
  );
$$;

create policy kael_media_objects_select_order on storage.objects for select to authenticated
  using (bucket_id = 'kael-media' and nestscout_private.order_photo_readable(name));

revoke all on function nestscout_private.kael_photo_reserve(uuid, uuid, uuid, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.kael_photo_reserve(uuid, uuid, uuid, text, integer) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_edge_start_photos_run(uuid, uuid, uuid, uuid, text, uuid[], text) from public, anon, authenticated, service_role;
revoke all on function public.kael_edge_start_photos_run(uuid, uuid, uuid, uuid, text, uuid[], text) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_vision_reserve(uuid, uuid, uuid[], text, boolean) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_vision_authorize_photos(uuid, uuid, uuid[], text) from public, anon, authenticated, service_role;
revoke all on function public.kael_vision_authorize_photos(uuid, uuid, uuid[], text) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_vision_close_photos(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.kael_vision_close_photos(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_release_draft_photos(uuid) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_order_photo_args(uuid, uuid, text, text, text) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.lock_kael_order_photos() from public, anon, authenticated, service_role;
revoke all on function nestscout_private.attach_kael_order_photos() from public, anon, authenticated, service_role;
revoke all on function nestscout_private.worker_visible_requests() from public, anon, authenticated, service_role;
revoke all on function nestscout_private.worker_job_cards() from public, anon, authenticated, service_role;
revoke all on function public.worker_job_cards() from public, anon, authenticated;
revoke all on function nestscout_private.order_photo_readable(text) from public, anon, authenticated, service_role;

grant execute on function nestscout_private.kael_photo_reserve(uuid, uuid, uuid, text, integer) to service_role;
grant execute on function public.kael_photo_reserve(uuid, uuid, uuid, text, integer) to service_role;
grant execute on function nestscout_private.kael_edge_start_photos_run(uuid, uuid, uuid, uuid, text, uuid[], text) to service_role;
grant execute on function public.kael_edge_start_photos_run(uuid, uuid, uuid, uuid, text, uuid[], text) to service_role;
grant execute on function nestscout_private.kael_vision_authorize_photos(uuid, uuid, uuid[], text) to service_role;
grant execute on function public.kael_vision_authorize_photos(uuid, uuid, uuid[], text) to service_role;
grant execute on function nestscout_private.kael_vision_close_photos(uuid, uuid, text) to service_role;
grant execute on function public.kael_vision_close_photos(uuid, uuid, text) to service_role;
grant execute on function nestscout_private.worker_job_cards() to authenticated;
grant execute on function public.worker_job_cards() to authenticated;
grant execute on function nestscout_private.order_photo_readable(text) to authenticated;
