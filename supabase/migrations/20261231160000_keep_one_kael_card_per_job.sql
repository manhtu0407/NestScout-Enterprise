create function nestscout_private.kael_card_target(p_args jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_args ->> 'change_id', p_args ->> 'proposal_id', p_args ->> 'submission_id', p_args ->> 'invitation_id', p_args ->> 'quote_id',
    p_args ->> 'job_id', p_args ->> 'request_id');
$$;
revoke all on function nestscout_private.kael_card_target(jsonb) from public, anon, authenticated, service_role;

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
  v_older public.kael_tasks;
  v_closed jsonb := '[]'::jsonb;
begin
  if v_run.id is null or p_tool is null
    or p_tool not in ('service_request_submit', 'service_quote_decision', 'worker_offer_decision', 'worker_job_advance', 'worker_job_release', 'work_submission_decision', 'service_request_redispatch', 'service_request_cancel', 'job_change_request', 'job_change_decision', 'scope_change_decision', 'service_dispute_open', 'service_aftercare_open')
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
  for v_older in
    select t.* from public.kael_tasks t
    where t.owner_id = v_actor and t.id <> v_task.id and t.status = 'waiting_for_approval'
      and exists (select 1 from nestscout_private.kael_approvals a where a.task_id = t.id and a.status = 'pending' and a.tool = p_tool
        and nestscout_private.kael_card_target(a.args) = nestscout_private.kael_card_target(p_args))
    order by t.id for update of t
  loop
    update nestscout_private.kael_approvals set status = 'superseded' where task_id = v_older.id and status = 'pending';
    update public.kael_tasks set status = 'cancelled', version = version + 1, summary = 'Đã thay bằng thẻ mới hơn cho cùng việc này.'
      where id = v_older.id returning * into v_older;
    insert into public.kael_task_events (task_id, owner_id, run_id, event, from_status, to_status, version)
      values (v_older.id, v_actor, v_run.id, 'card_replaced', 'waiting_for_approval', v_older.status, v_older.version);
    v_closed := v_closed || nestscout_private.kael_task_json(v_older);
  end loop;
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
  return jsonb_build_object('status', 'ok', 'approval_id', v_approval, 'expires_at', v_expires, 'task', nestscout_private.kael_task_json(v_task), 'closed', v_closed);
end;
$$;
