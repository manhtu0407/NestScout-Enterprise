alter table nestscout_private.kael_approvals drop constraint kael_approvals_tool_check;
alter table nestscout_private.kael_approvals add constraint kael_approvals_tool_check check (tool in ('service_request_submit', 'service_quote_decision', 'worker_offer_decision', 'worker_job_advance', 'worker_job_release', 'work_submission_decision', 'service_request_redispatch', 'service_request_cancel', 'job_change_request', 'job_change_decision', 'scope_change_decision', 'service_dispute_open', 'service_aftercare_open'));

create function nestscout_private.kael_job_release_valid(p_actor uuid, p_args jsonb)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_args ->> 'reason' in ('unavailable', 'schedule_conflict', 'cannot_reach', 'other'), false)
    and nestscout_private.kael_worker_dispatchable(p_actor)
    and exists (
      select 1 from public.service_jobs j
      cross join lateral nestscout_private.job_recovery(j.id) r
      where j.id = nestscout_private.kael_json_uuid(p_args -> 'job_id') and j.worker_id = p_actor
        and j.version = nestscout_private.kael_json_int(p_args -> 'version') and r.action = 'reassign'
        and not exists (select 1 from public.job_change_requests c where c.job_id = j.id and c.status = 'pending')
        and not exists (select 1 from public.service_scope_changes s where s.job_id = j.id)
        and not exists (select 1 from public.service_submissions s where s.job_id = j.id)
        and not exists (select 1 from public.service_cases c where c.job_id = j.id)
        and not exists (select 1 from public.worker_reviews w where w.job_id = j.id)
    );
$$;
revoke all on function nestscout_private.kael_job_release_valid(uuid, jsonb) from public, anon, authenticated, service_role;

create or replace function nestscout_private.kael_effect_target_valid(p_actor uuid, p_tool text, p_args jsonb)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if p_tool='worker_job_release' then return nestscout_private.kael_job_release_valid(p_actor,p_args); end if;
  if (p_tool='service_quote_decision' and p_args->>'decision'='accepted')
    or (p_tool='worker_offer_decision' and p_args->>'decision'='accept') then
    return nestscout_private.kael_evidence_effect_valid(p_actor,p_tool,p_args);
  end if;
  if p_tool='scope_change_decision' and (p_args->>'decision'='approved' or not exists (
    select 1 from public.service_scope_changes s where s.id=nestscout_private.kael_json_uuid(p_args->'proposal_id')
      and s.basis is not distinct from p_args->>'pricing_basis'
  )) then return false; end if;
  if p_tool='job_change_request'
    and not nestscout_private.job_change_possible(nestscout_private.kael_json_uuid(p_args->'job_id'),p_args->>'kind') then return false; end if;
  if p_tool='job_change_decision' and p_args->>'decision'='agreed' and not exists (
    select 1 from public.job_change_requests c where c.id=nestscout_private.kael_json_uuid(p_args->'change_id')
      and nestscout_private.job_change_possible(c.job_id,c.kind)
  ) then return false; end if;
  return nestscout_private.kael_effect_target_valid_before_pricing_guard(p_actor,p_tool,p_args);
end;
$$;

create or replace function nestscout_private.kael_effect_observed(p_actor uuid, p_approval nestscout_private.kael_approvals, p_resource uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_args jsonb := p_approval.args;
begin
  if p_resource is null then
    return null;
  end if;
  if p_approval.tool = 'service_request_submit' then
    return case when exists (select 1 from public.service_requests r
      where r.id = p_resource and r.owner_id = p_actor and r.submission_key = p_approval.id) then 'service_request' end;
  elsif p_approval.tool = 'service_quote_decision' then
    return case when exists (select 1 from public.service_quotes q
      where q.id = p_resource and q.id = nestscout_private.kael_json_uuid(v_args -> 'quote_id')
        and ((v_args ->> 'decision' = 'accepted' and q.accepted_by = p_actor) or (v_args ->> 'decision' = 'rejected' and q.rejected_by = p_actor)))
      then 'service_quote' end;
  elsif p_approval.tool = 'worker_offer_decision' then
    if v_args ->> 'decision' = 'accept' then
      return case when p_resource = nestscout_private.kael_json_uuid(v_args -> 'invitation_id')
        and (exists (select 1 from public.service_jobs j
            where j.invitation_id = p_resource and j.worker_id = p_actor)
          or exists (select 1 from public.service_booking_holds h
            where h.invitation_id = p_resource and h.worker_id = p_actor
              and h.hold_key = p_approval.id and h.state = 'held' and h.expires_at > clock_timestamp()))
        then 'service_invitation' end;
    end if;
    return case when exists (select 1 from public.service_invitations i
      where i.id = p_resource and i.id = nestscout_private.kael_json_uuid(v_args -> 'invitation_id') and i.worker_id = p_actor and i.state = 'declined')
      then 'service_invitation' end;
  elsif p_approval.tool = 'worker_job_advance' then
    return case when exists (select 1 from public.service_job_events e
      where e.job_id = p_resource and e.job_id = nestscout_private.kael_json_uuid(v_args -> 'job_id') and e.actor_id = p_actor
        and e.version = nestscout_private.kael_json_int(v_args -> 'version') + 1 and e.event = v_args ->> 'next')
      then 'service_job' end;
  elsif p_approval.tool = 'worker_job_release' then
    return case when exists (select 1 from public.service_job_releases r
      where r.job_id = p_resource and r.job_id = nestscout_private.kael_json_uuid(v_args -> 'job_id')
        and r.released_by = p_actor and r.operation_key = p_approval.id)
      then 'service_job' end;
  elsif p_approval.tool = 'work_submission_decision' then
    return case when exists (select 1 from public.service_submissions s
      where s.id = p_resource and s.id = nestscout_private.kael_json_uuid(v_args -> 'submission_id')
        and s.decided_by = p_actor and s.decision = v_args ->> 'decision')
      then 'service_submission' end;
  elsif p_approval.tool = 'service_request_redispatch' then
    return case when exists (select 1 from public.service_dispatch_rounds d
      join public.service_requests r on r.id = d.request_id
      where r.id = p_resource and r.owner_id = p_actor and r.id = nestscout_private.kael_json_uuid(v_args -> 'request_id')
        and d.round = nestscout_private.kael_json_int(v_args -> 'rounds') + 1 and d.outcome = 'invited')
      then 'dispatch_round' end;
  elsif p_approval.tool = 'service_request_cancel' then
    return case when exists (select 1 from public.service_requests r
      where r.id = p_resource and r.id = nestscout_private.kael_json_uuid(v_args -> 'request_id')
        and r.owner_id = p_actor and r.cancelled_by = p_actor)
      then 'service_request' end;
  elsif p_approval.tool = 'job_change_request' then
    return case when exists (select 1 from public.job_change_requests c
      where c.id = p_resource and c.job_id = nestscout_private.kael_json_uuid(v_args -> 'job_id') and c.requested_by = p_actor
        and c.kind = v_args ->> 'kind' and c.created_at >= p_approval.decided_at)
      or exists (select 1 from public.service_job_releases r
        cross join lateral jsonb_array_elements(r.change_requests) e(value)
        where r.job_id = nestscout_private.kael_json_uuid(v_args -> 'job_id') and e.value ->> 'id' = p_resource::text
          and e.value ->> 'operation_key' = p_approval.id::text and e.value ->> 'requested_by' = p_actor::text)
      then 'job_change_request' end;
  elsif p_approval.tool = 'job_change_decision' then
    return case when exists (select 1 from public.job_change_requests c
      where c.id = p_resource and c.id = nestscout_private.kael_json_uuid(v_args -> 'change_id')
        and ((v_args ->> 'decision' <> 'withdrawn' and c.status = v_args ->> 'decision' and c.decided_by = p_actor)
          or (v_args ->> 'decision' = 'withdrawn' and c.status = 'withdrawn' and c.requested_by = p_actor)))
        or (v_args ->> 'decision' = 'agreed' and p_resource = nestscout_private.kael_json_uuid(v_args -> 'change_id') and exists (select 1 from public.service_job_releases r
          where r.reason = 'agreed_cancellation' and r.change_requests @> jsonb_build_array(jsonb_build_object('id', p_resource::text, 'status', 'agreed', 'decided_by', p_actor::text))))
      then 'job_change_request' end;
  elsif p_approval.tool = 'scope_change_decision' then
    return case when exists (select 1 from public.service_scope_changes s
      where s.id = p_resource and s.id = nestscout_private.kael_json_uuid(v_args -> 'proposal_id')
        and s.decided_by = p_actor and s.decision = v_args ->> 'decision')
      then 'service_scope_change' end;
  elsif p_approval.tool = 'service_dispute_open' then
    return case when exists (select 1 from public.service_cases c
      where c.id = p_resource and c.kind = 'dispute' and c.opened_by = p_actor
        and c.submission_id = nestscout_private.kael_json_uuid(v_args -> 'submission_id'))
      then 'service_case' end;
  elsif p_approval.tool = 'service_aftercare_open' then
    return case when exists (select 1 from public.service_cases c
      where c.id = p_resource and c.kind = 'aftercare' and c.opened_by = p_actor and c.operation_key = p_approval.id
        and c.job_id = nestscout_private.kael_json_uuid(v_args -> 'job_id'))
      then 'service_case' end;
  end if;
  return null;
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

create or replace function nestscout_private.kael_complete_approval(p_actor uuid, p_run_id uuid, p_approval_id uuid, p_outcome text, p_result jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_run public.kael_runs := nestscout_private.kael_running_run(p_run_id, v_actor);
  v_approval nestscout_private.kael_approvals;
  v_task public.kael_tasks;
  v_outcome text := p_outcome;
  v_resource uuid;
  v_kind text;
  v_result jsonb;
  v_from text;
  v_status text;
  v_summary text;
  v_artifact jsonb;
begin
  if p_outcome not in ('succeeded', 'failed', 'uncertain', 'not_applied') then
    raise exception using errcode = '22023', message = 'invalid outcome';
  end if;
  select * into v_approval from nestscout_private.kael_approvals a
    where a.id = p_approval_id and a.owner_id = v_actor and a.status = 'consumed' for update;
  if not found or v_run.id is null or v_approval.effect_run_id is distinct from v_run.id then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into v_task from public.kael_tasks t where t.id = v_approval.task_id and t.owner_id = v_actor for update;
  if v_approval.outcome in ('succeeded', 'failed', 'not_applied') then
    return jsonb_build_object('status', 'final', 'outcome', v_approval.outcome, 'result', v_approval.result, 'task', nestscout_private.kael_task_json(v_task));
  end if;
  if v_outcome = 'succeeded' then
    begin
      v_resource := (p_result ->> 'resource_id')::uuid;
    exception when invalid_text_representation then
      v_resource := null;
    end;
    v_kind := nestscout_private.kael_effect_observed(v_actor, v_approval, v_resource);
    if v_kind is null then
      v_outcome := 'uncertain';
    end if;
  end if;
  if v_outcome = 'not_applied' and not nestscout_private.kael_effect_not_applied(v_actor, v_approval) then
    v_outcome := 'uncertain';
  end if;
  v_from := v_task.status;
  v_artifact := v_task.artifact;
  if v_outcome = 'succeeded' then
    v_status := 'completed';
    v_summary := case v_approval.tool
      when 'service_request_submit' then 'Đã gửi yêu cầu dịch vụ; chưa có thợ hay lịch hẹn được xác nhận'
      when 'service_quote_decision' then case when v_approval.args ->> 'decision' = 'accepted'
        then 'Đã chấp nhận báo giá; chưa có thợ nhận việc' else 'Đã từ chối báo giá' end
      when 'worker_offer_decision' then case when v_approval.args ->> 'decision' = 'accept'
        then 'Đã đồng ý nhận việc; cần kiểm tra giữ chỗ hoặc trạng thái giao việc trước khi di chuyển'
        else 'Đã từ chối lời mời' end
      when 'worker_job_advance' then 'Đã cập nhật tiến độ công việc'
      when 'worker_job_release' then 'Đã rút khỏi việc; NestScout tìm thợ khác cho khách'
      when 'service_request_redispatch' then 'Đã mời thêm thợ; chưa có thợ nhận việc'
      when 'service_request_cancel' then 'Đã hủy yêu cầu'
      when 'job_change_request' then 'Đã gửi đề nghị thay đổi; chờ bên kia phản hồi, chưa có thay đổi nào có hiệu lực'
      when 'job_change_decision' then case v_approval.args ->> 'decision'
        when 'agreed' then 'Đã đồng ý đề nghị thay đổi' when 'declined' then 'Đã từ chối đề nghị thay đổi' else 'Đã rút đề nghị thay đổi' end
      when 'scope_change_decision' then case when v_approval.args ->> 'decision' = 'approved'
        then 'Đã đồng ý thay đổi phạm vi và giá; thanh toán chưa được xác nhận' else 'Đã từ chối thay đổi phạm vi và giá' end
      when 'service_dispute_open' then 'Đã gửi khiếu nại; kết quả do bộ phận hỗ trợ quyết định'
      when 'service_aftercare_open' then 'Đã gửi yêu cầu bảo hành; chưa có quyết định về bảo hành hay hoàn tiền'
      else case when v_approval.args ->> 'decision' = 'accepted'
        then 'Đã nghiệm thu công việc; thanh toán chưa được xác nhận' else 'Đã yêu cầu thợ sửa lại' end
    end;
    v_result := jsonb_build_object('resource_kind', v_kind, 'resource_id', v_resource);
    v_artifact := v_artifact || jsonb_build_object('effect_result', jsonb_build_object('status', 'succeeded', 'resource_kind', v_kind, 'resource_id', v_resource));
  elsif v_outcome = 'not_applied' then
    v_status := 'waiting_for_input';
    v_summary := 'Hệ thống xác nhận thao tác chưa được thực hiện; chưa có gì thay đổi';
    v_result := jsonb_build_object('reason', 'not_applied');
  elsif v_outcome = 'failed' then
    v_status := 'waiting_for_input';
    v_summary := case when v_approval.tool = 'service_request_submit' then 'Hệ thống chưa nhận yêu cầu; bản nháp vẫn được giữ'
      else 'Hệ thống chưa thực hiện thao tác; chưa có gì thay đổi' end;
    v_result := jsonb_build_object('reason', left(coalesce(p_result ->> 'reason', 'backend_refused'), 80));
  else
    v_status := 'paused';
    v_summary := case when v_approval.tool = 'service_request_submit' then 'Chưa xác định được kết quả gửi; có thể xác nhận lại an toàn'
      else 'Chưa xác định được kết quả thao tác; có thể kiểm tra lại an toàn' end;
    v_result := jsonb_build_object('reason', case when p_outcome in ('succeeded', 'not_applied') then 'unverified_result'
      else left(coalesce(p_result ->> 'reason', 'unverified_result'), 80) end);
  end if;
  if v_task.version <> v_approval.effect_task_version or v_from not in ('running', 'cancelled', 'failed')
    or (v_from = 'running' and not nestscout_private.kael_task_transition_allowed(v_from, v_status)) then
    v_result := jsonb_build_object('reason', 'task_changed');
    update nestscout_private.kael_approvals set outcome = 'uncertain', result = v_result where id = v_approval.id;
    return jsonb_build_object('status', 'conflict', 'outcome', 'uncertain', 'result', v_result, 'task', nestscout_private.kael_task_json(v_task));
  end if;
  if v_from <> 'running' then
    update nestscout_private.kael_approvals set outcome = v_outcome, result = v_result where id = v_approval.id;
    if v_outcome = 'succeeded' then
      update public.kael_tasks set artifact = v_artifact, version = version + 1, updated_at = clock_timestamp()
        where id = v_task.id returning * into v_task;
      insert into public.kael_task_events (task_id, owner_id, run_id, event, from_status, to_status, version)
        values (v_task.id, v_actor, v_run.id, 'effect_succeeded', v_from, v_task.status, v_task.version);
    end if;
    return jsonb_build_object('status', 'ok', 'outcome', v_outcome, 'result', v_result, 'task', nestscout_private.kael_task_json(v_task));
  end if;
  update nestscout_private.kael_approvals set outcome = v_outcome, result = v_result where id = v_approval.id;
  update public.kael_tasks set status = v_status, summary = v_summary, artifact = v_artifact, version = version + 1, updated_at = clock_timestamp()
    where id = v_task.id returning * into v_task;
  insert into public.kael_task_events (task_id, owner_id, run_id, event, from_status, to_status, version)
    values (v_task.id, v_actor, v_run.id, 'effect_' || v_outcome, v_from, v_task.status, v_task.version);
  return jsonb_build_object('status', 'ok', 'outcome', v_outcome, 'result', v_result, 'task', nestscout_private.kael_task_json(v_task));
end;
$$;
