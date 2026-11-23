create function nestscout_private.kael_start_media_run(p_actor uuid, p_request_id uuid, p_conversation_id uuid,
  p_mode text, p_user_text text, p_media_id uuid, p_durable boolean, p_holder text, p_lease_seconds integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_media public.kael_media;
  v_started jsonb;
  v_message public.kael_messages;
  v_text text := btrim(coalesce(p_user_text, ''));
begin
  if p_media_id is null or p_request_id is null or p_mode <> 'client' or p_durable is null or char_length(v_text) > 4000 then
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
  if p_durable then
    v_started := nestscout_private.kael_durable_start_run(v_actor, p_request_id, p_conversation_id, p_mode,
      case when v_text = '' then chr(65532) else v_text end, p_holder, p_lease_seconds);
  else
    v_started := nestscout_private.kael_start_run(v_actor, p_request_id, p_conversation_id, p_mode,
      case when v_text = '' then chr(65532) else v_text end);
  end if;
  if v_started ->> 'status' = 'started' then
    if v_media.state <> 'uploaded' then raise exception using errcode = '23514', message = 'media is not available'; end if;
    update public.kael_messages m set content = v_text
      where m.run_id = (v_started ->> 'run_id')::uuid and m.owner_id = v_actor and m.role = 'user'
      returning * into v_message;
    if not found then raise exception using errcode = '23514', message = 'message is not available'; end if;
    update public.kael_media set state = 'attached', conversation_id = v_message.conversation_id, message_id = v_message.id
      where id = v_media.id;
  elsif v_started ->> 'status' = 'replay' then
    if v_media.state <> 'attached' or not exists (select 1 from public.kael_messages m
      where m.id = v_media.message_id and m.run_id = (v_started ->> 'run_id')::uuid
        and m.owner_id = v_actor and m.conversation_id = v_media.conversation_id and m.role = 'user' and m.content = v_text)
      or (not p_durable and exists (select 1 from nestscout_private.kael_durable_runs d where d.run_id = (v_started ->> 'run_id')::uuid)) then
      return jsonb_build_object('status', 'invalid');
    end if;
  end if;
  return v_started;
end;
$$;
revoke all on function nestscout_private.kael_start_media_run(uuid, uuid, uuid, text, text, uuid, boolean, text, integer) from public, anon, authenticated, service_role;

create or replace function nestscout_private.kael_durable_start_media_run(p_actor uuid, p_request_id uuid, p_conversation_id uuid,
  p_mode text, p_user_text text, p_media_id uuid, p_holder text, p_lease_seconds integer)
returns jsonb language sql security definer set search_path = ''
as $$ select nestscout_private.kael_start_media_run(p_actor, p_request_id, p_conversation_id, p_mode, p_user_text, p_media_id, true, p_holder, p_lease_seconds); $$;

create function nestscout_private.kael_edge_start_media_run(p_actor uuid, p_request_id uuid, p_conversation_id uuid,
  p_mode text, p_user_text text, p_media_id uuid)
returns jsonb language sql security definer set search_path = ''
as $$ select nestscout_private.kael_start_media_run(p_actor, p_request_id, p_conversation_id, p_mode, p_user_text, p_media_id, false, null, null); $$;

create function public.kael_edge_start_media_run(p_actor uuid, p_request_id uuid, p_conversation_id uuid,
  p_mode text, p_user_text text, p_media_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_edge_start_media_run(p_actor, p_request_id, p_conversation_id, p_mode, p_user_text, p_media_id); $$;

revoke all on function nestscout_private.kael_edge_start_media_run(uuid, uuid, uuid, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.kael_edge_start_media_run(uuid, uuid, uuid, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.kael_edge_start_media_run(uuid, uuid, uuid, text, text, uuid) to service_role;
grant execute on function public.kael_edge_start_media_run(uuid, uuid, uuid, text, text, uuid) to service_role;
