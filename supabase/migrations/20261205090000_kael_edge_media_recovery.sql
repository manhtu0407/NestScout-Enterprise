create or replace function nestscout_private.kael_edge_start_media_run(p_actor uuid, p_request_id uuid, p_conversation_id uuid,
  p_mode text, p_user_text text, p_media_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_result jsonb;
begin
  v_result := nestscout_private.kael_start_media_run(v_actor, p_request_id, p_conversation_id, p_mode, p_user_text, p_media_id, false, null, null);
  if v_result ->> 'status' = 'replay' and v_result ->> 'run_status' = 'running' then
    update public.kael_runs r set status = 'interrupted', finished_at = clock_timestamp(), error_code = 'stale'
      where r.id = (v_result ->> 'run_id')::uuid and r.owner_id = v_actor and r.status = 'running'
        and r.started_at < clock_timestamp() - interval '3 minutes'
        and not exists (select 1 from nestscout_private.kael_durable_runs d where d.run_id = r.id);
    if found then v_result := jsonb_set(v_result, '{run_status}', '"interrupted"'::jsonb); end if;
  end if;
  return v_result;
end;
$$;
