insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kael-media', 'kael-media', false, 5242880, array['image/png']);

create table public.kael_media (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users (id) on delete set null,
  request_id uuid not null,
  requested_conversation_id uuid,
  conversation_id uuid references public.kael_conversations (id) on delete set null,
  message_id uuid references public.kael_messages (id) on delete set null,
  mode text not null check (mode in ('client', 'worker')),
  path text not null unique,
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  byte_size integer not null check (byte_size between 1 and 5242880),
  state text not null default 'reserved' check (state in ('reserved', 'uploaded', 'attached', 'deleting')),
  created_at timestamptz not null default clock_timestamp(),
  deleting_at timestamptz,
  unique (owner_id, request_id),
  unique (message_id),
  check (state = 'attached' or message_id is null),
  check ((state = 'deleting') = (deleting_at is not null)),
  check (char_length(path) <= 100)
);

alter table public.kael_media enable row level security;
revoke all on public.kael_media from public, anon, authenticated;
grant select (id, owner_id, path, conversation_id, message_id, state, created_at) on public.kael_media to authenticated;

create policy kael_media_select_owner on public.kael_media
  for select to authenticated
  using (owner_id = (select auth.uid()) and state in ('uploaded', 'attached')
    and (state <> 'attached' or (message_id is not null and conversation_id is not null))
    and coalesce((select auth.jwt()) ->> 'is_anonymous', 'false') = 'false'
    and (conversation_id is null or exists (select 1 from public.kael_conversations c
      where c.id = conversation_id and c.owner_id = (select auth.uid()) and c.deleted_at is null))
    and (state = 'attached' or created_at > clock_timestamp() - interval '1 hour'));

create policy kael_media_objects_select_owner on storage.objects
  for select to authenticated
  using (bucket_id = 'kael-media' and exists (select 1 from public.kael_media m
    where m.path = name and m.owner_id = (select auth.uid()) and m.state in ('uploaded', 'attached')
      and (m.state <> 'attached' or (m.message_id is not null and m.conversation_id is not null))
      and (m.conversation_id is null or exists (select 1 from public.kael_conversations c
        where c.id = m.conversation_id and c.owner_id = (select auth.uid()) and c.deleted_at is null))
      and (m.state = 'attached' or m.created_at > clock_timestamp() - interval '1 hour'))
    and coalesce((select auth.jwt()) ->> 'is_anonymous', 'false') = 'false');

create function nestscout_private.kael_media_reserve(p_actor uuid, p_request_id uuid, p_conversation_id uuid, p_mode text,
  p_content_hash text, p_byte_size integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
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
  if (select count(*) from public.kael_media m where m.owner_id = v_actor) >= 50 then
    return jsonb_build_object('status', 'quota');
  end if;
  insert into public.kael_media (id, owner_id, request_id, requested_conversation_id, conversation_id, mode, path, content_hash, byte_size)
  values (v_id, v_actor, p_request_id, p_conversation_id, p_conversation_id, p_mode, v_actor::text || '/' || v_id::text || '.png', p_content_hash, p_byte_size)
  returning * into v_media;
  return jsonb_build_object('status', v_media.state, 'id', v_media.id, 'path', v_media.path);
end;
$$;

create function public.kael_media_reserve(p_actor uuid, p_request_id uuid, p_conversation_id uuid, p_mode text,
  p_content_hash text, p_byte_size integer)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_media_reserve(p_actor, p_request_id, p_conversation_id, p_mode, p_content_hash, p_byte_size); $$;

revoke all on function nestscout_private.kael_media_reserve(uuid, uuid, uuid, text, text, integer) from public, anon, authenticated;
revoke all on function public.kael_media_reserve(uuid, uuid, uuid, text, text, integer) from public, anon, authenticated;
grant execute on function nestscout_private.kael_media_reserve(uuid, uuid, uuid, text, text, integer) to service_role;
grant execute on function public.kael_media_reserve(uuid, uuid, uuid, text, text, integer) to service_role;

create function nestscout_private.kael_media_uploaded(p_actor uuid, p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_media public.kael_media;
begin
  select * into v_media from public.kael_media m where m.id = p_id and m.owner_id = v_actor for update;
  if not found or v_media.state not in ('reserved', 'uploaded') or v_media.created_at <= clock_timestamp() - interval '1 hour'
    or (v_media.conversation_id is not null and not exists (select 1 from public.kael_conversations c
      where c.id = v_media.conversation_id and c.owner_id = v_actor and c.mode = v_media.mode and c.deleted_at is null))
    or not exists (select 1 from storage.objects o where o.bucket_id = 'kael-media' and o.name = v_media.path
      and o.metadata ->> 'mimetype' = 'image/png' and o.metadata ->> 'size' = v_media.byte_size::text) then
    return false;
  end if;
  update public.kael_media set state = 'uploaded' where id = v_media.id;
  return true;
end;
$$;

create function public.kael_media_uploaded(p_actor uuid, p_id uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_media_uploaded(p_actor, p_id); $$;

create function nestscout_private.kael_media_discard(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_actor();
begin
  update public.kael_media set state = 'deleting', deleting_at = clock_timestamp()
    where id = p_id and owner_id = v_actor and state in ('reserved', 'uploaded');
  return found;
end;
$$;

create function public.kael_media_discard(p_id uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_media_discard(p_id); $$;

create function nestscout_private.kael_media_cleanup_queue(p_limit integer)
returns table (id uuid, path text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform nestscout_private.kael_require_service();
  with candidates as (
    select m.id from public.kael_media m
    where m.state <> 'deleting' and (m.owner_id is null
      or (m.conversation_id is not null and exists (select 1 from public.kael_conversations c where c.id = m.conversation_id and c.deleted_at is not null))
      or (m.state in ('reserved', 'uploaded') and m.created_at <= clock_timestamp() - interval '1 hour')
      or (m.state = 'attached' and (m.message_id is null or m.conversation_id is null)))
    order by m.created_at limit least(greatest(coalesce(p_limit, 1), 1), 50) for update skip locked
  )
  update public.kael_media m set state = 'deleting', message_id = null, deleting_at = clock_timestamp()
    from candidates where m.id = candidates.id;
  return query select m.id, m.path from public.kael_media m
    where m.state = 'deleting' and m.deleting_at <= clock_timestamp() - interval '2 minutes'
    order by m.deleting_at limit least(greatest(coalesce(p_limit, 1), 1), 50);
end;
$$;

create function public.kael_media_cleanup_queue(p_limit integer)
returns table (id uuid, path text) language sql security invoker set search_path = ''
as $$ select * from nestscout_private.kael_media_cleanup_queue(p_limit); $$;

create function nestscout_private.kael_media_cleanup_done(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform nestscout_private.kael_require_service();
  delete from public.kael_media m where m.id = p_id and m.state = 'deleting'
    and not exists (select 1 from storage.objects o where o.bucket_id = 'kael-media' and o.name = m.path);
  return found;
end;
$$;

create function public.kael_media_cleanup_done(p_id uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_media_cleanup_done(p_id); $$;

revoke all on function nestscout_private.kael_media_uploaded(uuid, uuid) from public, anon, authenticated;
revoke all on function public.kael_media_uploaded(uuid, uuid) from public, anon, authenticated;
grant execute on function nestscout_private.kael_media_uploaded(uuid, uuid) to service_role;
grant execute on function public.kael_media_uploaded(uuid, uuid) to service_role;
revoke all on function nestscout_private.kael_media_discard(uuid) from public, anon, authenticated;
revoke all on function public.kael_media_discard(uuid) from public, anon, authenticated;
grant execute on function nestscout_private.kael_media_discard(uuid) to authenticated;
grant execute on function public.kael_media_discard(uuid) to authenticated;
revoke all on function nestscout_private.kael_media_cleanup_queue(integer) from public, anon, authenticated;
revoke all on function public.kael_media_cleanup_queue(integer) from public, anon, authenticated;
revoke all on function nestscout_private.kael_media_cleanup_done(uuid) from public, anon, authenticated;
revoke all on function public.kael_media_cleanup_done(uuid) from public, anon, authenticated;
grant execute on function nestscout_private.kael_media_cleanup_queue(integer) to service_role;
grant execute on function public.kael_media_cleanup_queue(integer) to service_role;
grant execute on function nestscout_private.kael_media_cleanup_done(uuid) to service_role;
grant execute on function public.kael_media_cleanup_done(uuid) to service_role;

alter table public.kael_messages drop constraint kael_messages_content_check;
alter table public.kael_messages add constraint kael_messages_content_check
  check (char_length(content) <= 32000 and (role = 'user' or char_length(content) >= 1));

create function nestscout_private.kael_check_empty_media_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message uuid;
begin
  if tg_table_name = 'kael_messages' then
    v_message := new.id;
  else
    v_message := old.message_id;
  end if;
  if v_message is not null and exists (select 1 from public.kael_messages m
    where m.id = v_message and m.role = 'user' and m.content = ''
      and not exists (select 1 from public.kael_media a where a.message_id = m.id
        and a.conversation_id = m.conversation_id and a.owner_id = m.owner_id and a.state = 'attached')) then
    raise exception using errcode = '23514', message = 'empty message requires attached media';
  end if;
  return null;
end;
$$;
revoke all on function nestscout_private.kael_check_empty_media_message() from public, anon, authenticated, service_role;
create constraint trigger kael_empty_message_requires_media
  after insert or update on public.kael_messages deferrable initially deferred
  for each row execute function nestscout_private.kael_check_empty_media_message();
create constraint trigger kael_media_preserves_empty_message
  after update or delete on public.kael_media deferrable initially deferred
  for each row execute function nestscout_private.kael_check_empty_media_message();

create function nestscout_private.kael_durable_start_media_run(p_actor uuid, p_request_id uuid, p_conversation_id uuid,
  p_mode text, p_user_text text, p_media_id uuid, p_holder text, p_lease_seconds integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_media public.kael_media;
  v_started jsonb;
  v_message public.kael_messages;
  v_text text := btrim(coalesce(p_user_text, ''));
begin
  if p_media_id is null or p_request_id is null or p_mode <> 'client' or char_length(v_text) > 4000 then
    return jsonb_build_object('status', 'invalid');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael:' || v_actor::text, 0));
  select * into v_media from public.kael_media m where m.id = p_media_id and m.owner_id = v_actor for update;
  if not found or v_media.request_id <> p_request_id or v_media.mode <> p_mode
    or v_media.requested_conversation_id is distinct from p_conversation_id
    or v_media.state not in ('uploaded', 'attached')
    or (v_media.state = 'uploaded' and v_media.created_at <= clock_timestamp() - interval '1 hour')
    or not exists (select 1 from storage.objects o where o.bucket_id = 'kael-media' and o.name = v_media.path) then
    return jsonb_build_object('status', 'invalid');
  end if;
  v_started := nestscout_private.kael_durable_start_run(v_actor, p_request_id, p_conversation_id, p_mode,
    case when v_text = '' then chr(65532) else v_text end, p_holder, p_lease_seconds);
  if v_started ->> 'status' = 'started' then
    if v_media.state <> 'uploaded' then
      raise exception using errcode = '23514', message = 'media is not available';
    end if;
    update public.kael_messages m set content = v_text
      where m.run_id = (v_started ->> 'run_id')::uuid and m.owner_id = v_actor and m.role = 'user'
      returning * into v_message;
    if not found then
      raise exception using errcode = '23514', message = 'message is not available';
    end if;
    update public.kael_media set state = 'attached', conversation_id = v_message.conversation_id, message_id = v_message.id
      where id = v_media.id;
  elsif v_started ->> 'status' = 'replay' then
    if v_media.state <> 'attached' or not exists (select 1 from public.kael_messages m
      where m.id = v_media.message_id and m.run_id = (v_started ->> 'run_id')::uuid
        and m.owner_id = v_actor and m.conversation_id = v_media.conversation_id and m.role = 'user' and m.content = v_text) then
      return jsonb_build_object('status', 'invalid');
    end if;
  end if;
  return v_started;
end;
$$;

create function public.kael_durable_start_media_run(p_actor uuid, p_request_id uuid, p_conversation_id uuid,
  p_mode text, p_user_text text, p_media_id uuid, p_holder text, p_lease_seconds integer)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_durable_start_media_run(p_actor, p_request_id, p_conversation_id, p_mode, p_user_text, p_media_id, p_holder, p_lease_seconds); $$;

revoke all on function nestscout_private.kael_durable_start_media_run(uuid, uuid, uuid, text, text, uuid, text, integer) from public, anon, authenticated;
revoke all on function public.kael_durable_start_media_run(uuid, uuid, uuid, text, text, uuid, text, integer) from public, anon, authenticated;
grant execute on function nestscout_private.kael_durable_start_media_run(uuid, uuid, uuid, text, text, uuid, text, integer) to service_role;
grant execute on function public.kael_durable_start_media_run(uuid, uuid, uuid, text, text, uuid, text, integer) to service_role;

create function nestscout_private.kael_media_for_run(p_actor uuid, p_run_id uuid, p_media_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_media public.kael_media;
begin
  select a.* into v_media from public.kael_media a
  join public.kael_messages m on m.id = a.message_id and m.conversation_id = a.conversation_id and m.owner_id = a.owner_id and m.role = 'user'
  join public.kael_runs r on r.conversation_id = a.conversation_id and r.owner_id = a.owner_id
  join public.kael_messages current_message on current_message.run_id = r.id and current_message.role = 'user'
    and current_message.owner_id = r.owner_id and current_message.conversation_id = r.conversation_id and m.seq <= current_message.seq
  join public.kael_conversations c on c.id = a.conversation_id and c.owner_id = a.owner_id and c.deleted_at is null
  where a.id = p_media_id and a.owner_id = v_actor and a.state = 'attached' and r.id = p_run_id and r.status = 'running';
  if not found then return null; end if;
  return jsonb_build_object('id', v_media.id, 'path', v_media.path, 'content_hash', v_media.content_hash, 'byte_size', v_media.byte_size);
end;
$$;

create function public.kael_media_for_run(p_actor uuid, p_run_id uuid, p_media_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_media_for_run(p_actor, p_run_id, p_media_id); $$;

revoke all on function nestscout_private.kael_media_for_run(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.kael_media_for_run(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function nestscout_private.kael_media_for_run(uuid, uuid, uuid) to service_role;
grant execute on function public.kael_media_for_run(uuid, uuid, uuid) to service_role;

create function nestscout_private.kael_media_for_history(p_actor uuid, p_run_id uuid, p_message_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_result jsonb;
begin
  if p_message_ids is null or coalesce(array_length(p_message_ids, 1), 0) > 16 then return null; end if;
  if not exists (select 1 from public.kael_runs r join public.kael_conversations c on c.id = r.conversation_id
    where r.id = p_run_id and r.owner_id = v_actor and r.status = 'running' and c.owner_id = v_actor and c.deleted_at is null) then
    return null;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'message_id', m.id) order by m.seq), '[]'::jsonb) into v_result
  from public.kael_media a
  join public.kael_messages m on m.id = a.message_id and m.owner_id = a.owner_id and m.conversation_id = a.conversation_id and m.role = 'user'
  join public.kael_runs r on r.id = p_run_id and r.owner_id = v_actor and r.conversation_id = m.conversation_id and r.status = 'running'
  join public.kael_messages current_message on current_message.run_id = r.id and current_message.role = 'user'
    and current_message.owner_id = r.owner_id and current_message.conversation_id = r.conversation_id and m.seq <= current_message.seq
  where a.owner_id = v_actor and a.state = 'attached' and m.id = any(p_message_ids);
  return v_result;
end;
$$;

create function public.kael_media_for_history(p_actor uuid, p_run_id uuid, p_message_ids uuid[])
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_media_for_history(p_actor, p_run_id, p_message_ids); $$;

revoke all on function nestscout_private.kael_media_for_history(uuid, uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.kael_media_for_history(uuid, uuid, uuid[]) from public, anon, authenticated;
grant execute on function nestscout_private.kael_media_for_history(uuid, uuid, uuid[]) to service_role;
grant execute on function public.kael_media_for_history(uuid, uuid, uuid[]) to service_role;

create function nestscout_private.kael_snapshot_with_media(p_snapshot jsonb)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_set(p_snapshot, '{messages}', coalesce((
    select jsonb_agg(x.item || case when m.id is null then '{}'::jsonb else jsonb_build_object('media_id', m.id) end order by x.position)
    from jsonb_array_elements(p_snapshot -> 'messages') with ordinality as x(item, position)
    left join public.kael_media m on m.message_id = (x.item ->> 'id')::uuid
      and m.conversation_id = (p_snapshot ->> 'conversation_id')::uuid and m.state = 'attached'
  ), '[]'::jsonb))
$$;

revoke all on function nestscout_private.kael_snapshot_with_media(jsonb) from public, anon;
grant execute on function nestscout_private.kael_snapshot_with_media(jsonb) to authenticated;

create or replace function public.kael_conversation_state(p_mode text)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select nestscout_private.kael_snapshot_with_media(nestscout_private.kael_conversation_snapshot(p_mode, null)); $$;

create or replace function public.kael_open_conversation(p_conversation_id uuid, p_mode text)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select nestscout_private.kael_snapshot_with_media(nestscout_private.kael_conversation_snapshot(p_mode, p_conversation_id)); $$;
