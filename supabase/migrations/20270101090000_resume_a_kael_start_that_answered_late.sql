create or replace function nestscout_private.kael_edge_begin_run(p_actor uuid, p_request_id uuid, p_conversation_id uuid,
  p_mode text, p_user_text text, p_holder text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_started jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael:' || p_actor::text, 0));
  update public.kael_runs r set status='interrupted',finished_at=clock_timestamp(),error_code='stale'
    from nestscout_private.kael_durable_runs d
    where d.run_id=r.id and r.owner_id=p_actor and r.status='running'
      and d.holder ~ '^edge-[a-f0-9-]{36}$' and d.journal_state='purged' and d.lease_expires_at<=clock_timestamp();
  v_started := nestscout_private.kael_durable_start_run(p_actor,p_request_id,p_conversation_id,p_mode,p_user_text,p_holder,120);
  if v_started->>'status'='started' then
    update nestscout_private.kael_durable_runs set journal_state='purged',journal_purged_at=clock_timestamp()
      where run_id=(v_started->>'run_id')::uuid;
    return v_started || jsonb_build_object('runtime','edge_wasm');
  end if;
  if v_started->>'status'='replay' and v_started->>'run_status'='running' then
    update nestscout_private.kael_durable_runs set lease_expires_at=clock_timestamp()+interval '120 seconds',heartbeat_at=clock_timestamp()
      where run_id=(v_started->>'run_id')::uuid and holder=p_holder and epoch=1 and lease_expires_at>clock_timestamp();
    if found then
      return jsonb_build_object('status','started','run_id',v_started->'run_id','conversation_id',v_started->'conversation_id','epoch',1,'runtime','edge_wasm');
    end if;
  end if;
  return v_started;
end;
$$;

create or replace function nestscout_private.kael_edge_start_photos_run(p_actor uuid, p_pilot uuid, p_request_id uuid, p_conversation_id uuid,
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
      from unnest(p_media_ids) with ordinality x(id, position) where m.id = x.id
        and (m.state = 'uploaded' or (m.state = 'attached' and m.message_id = v_message and m.position = x.position));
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
