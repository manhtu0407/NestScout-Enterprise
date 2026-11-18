alter table nestscout_private.kael_approvals drop constraint kael_approvals_outcome_check;
alter table nestscout_private.kael_approvals add constraint kael_approvals_outcome_check
  check (outcome in ('succeeded', 'failed', 'uncertain', 'not_applied'));

create table nestscout_private.kael_operation_fences (
  owner_id uuid not null references auth.users (id),
  operation_key uuid not null,
  tool text not null check (tool in ('job_change_request', 'service_aftercare_open')),
  approval_id uuid not null unique,
  basis text not null check (basis = 'no_committed_effect'),
  concluded_at timestamptz not null default clock_timestamp(),
  primary key (owner_id, operation_key),
  check (operation_key = approval_id)
);
alter table nestscout_private.kael_operation_fences enable row level security;
revoke all on table nestscout_private.kael_operation_fences from public, anon, authenticated;

create trigger kael_operation_fences_append_only
  before update or delete on nestscout_private.kael_operation_fences
  for each row execute function nestscout_private.forbid_evidence_change();
create trigger kael_operation_fences_no_truncate
  before truncate on nestscout_private.kael_operation_fences
  for each statement execute function nestscout_private.forbid_evidence_change();

create function nestscout_private.assert_operation_open(p_owner uuid, p_key uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael-operation:' || p_owner::text || ':' || p_key::text, 0));
  if exists (select 1 from nestscout_private.kael_operation_fences f where f.owner_id = p_owner and f.operation_key = p_key) then
    raise exception using errcode = '22023', message = 'operation concluded';
  end if;
end;
$$;
revoke all on function nestscout_private.assert_operation_open(uuid, uuid) from public, anon, authenticated;

create function nestscout_private.kael_effect_conclusion(p_actor uuid, p_approval nestscout_private.kael_approvals)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_args jsonb := p_approval.args;
  v_id uuid;
  v_decision text := v_args ->> 'decision';
  v_change public.job_change_requests%rowtype;
  v_entry jsonb;
  v_scope public.service_scope_changes%rowtype;
  v_submission public.service_submissions%rowtype;
begin
  if p_approval.tool = 'job_change_request' then
    select c.id into v_id from public.job_change_requests c where c.requested_by = p_actor and c.operation_key = p_approval.id;
    if v_id is null then
      select (e.value ->> 'id')::uuid into v_id from public.service_job_releases r
        cross join lateral jsonb_array_elements(r.change_requests) e(value)
        where e.value ->> 'operation_key' = p_approval.id::text and e.value ->> 'requested_by' = p_actor::text
          and (r.worker_id = p_actor or exists (select 1 from public.service_requests q where q.id = r.request_id and q.owner_id = p_actor))
        limit 1;
    end if;
    if v_id is not null then
      return jsonb_build_object('state', 'applied', 'resource_id', v_id);
    end if;
    return jsonb_build_object('state', 'absent');
  elsif p_approval.tool = 'service_aftercare_open' then
    select c.id into v_id from public.service_cases c
      where c.opened_by = p_actor and c.operation_key = p_approval.id and c.kind = 'aftercare';
    if v_id is not null then
      return jsonb_build_object('state', 'applied', 'resource_id', v_id);
    end if;
    return jsonb_build_object('state', 'absent');
  elsif p_approval.tool = 'job_change_decision' then
    v_id := nestscout_private.kael_json_uuid(v_args -> 'change_id');
    select * into v_change from public.job_change_requests c where c.id = v_id;
    if found then
      if not nestscout_private.job_change_participant(v_change.job_id, p_actor) then
        return jsonb_build_object('state', 'unknown');
      end if;
      if v_change.status = 'pending' then
        return jsonb_build_object('state', 'pending');
      end if;
      if (v_decision <> 'withdrawn' and v_change.status = v_decision and v_change.decided_by = p_actor)
        or (v_decision = 'withdrawn' and v_change.status = 'withdrawn' and v_change.requested_by = p_actor) then
        return jsonb_build_object('state', 'applied', 'resource_id', v_id);
      end if;
      return jsonb_build_object('state', 'not_applied');
    end if;
    select e.value into v_entry from public.service_job_releases r
      cross join lateral jsonb_array_elements(r.change_requests) e(value)
      where e.value ->> 'id' = v_id::text
        and (r.worker_id = p_actor or exists (select 1 from public.service_requests q where q.id = r.request_id and q.owner_id = p_actor))
      limit 1;
    if v_entry is null then
      return jsonb_build_object('state', 'unknown');
    end if;
    if (v_decision <> 'withdrawn' and v_entry ->> 'status' = v_decision and v_entry ->> 'decided_by' = p_actor::text)
      or (v_decision = 'withdrawn' and v_entry ->> 'status' = 'withdrawn' and v_entry ->> 'requested_by' = p_actor::text) then
      return jsonb_build_object('state', 'applied', 'resource_id', v_id);
    end if;
    return jsonb_build_object('state', 'not_applied');
  elsif p_approval.tool = 'scope_change_decision' then
    v_id := nestscout_private.kael_json_uuid(v_args -> 'proposal_id');
    select * into v_scope from public.service_scope_changes s where s.id = v_id;
    if not found then
      return jsonb_build_object('state', 'unknown');
    end if;
    if v_scope.decision = 'pending' then
      return jsonb_build_object('state', 'pending');
    end if;
    if v_scope.decision = v_decision and v_scope.decided_by = p_actor then
      return jsonb_build_object('state', 'applied', 'resource_id', v_id);
    end if;
    return jsonb_build_object('state', 'not_applied');
  elsif p_approval.tool = 'service_dispute_open' then
    select * into v_submission from public.service_submissions s where s.id = nestscout_private.kael_json_uuid(v_args -> 'submission_id');
    if not found then
      return jsonb_build_object('state', 'unknown');
    end if;
    if v_submission.decision = 'pending' then
      return jsonb_build_object('state', 'pending');
    end if;
    if v_submission.decision = 'disputed' and v_submission.decided_by = p_actor then
      select c.id into v_id from public.service_cases c
        where c.kind = 'dispute' and c.opened_by = p_actor and c.submission_id = v_submission.id;
      if v_id is null then
        return jsonb_build_object('state', 'unknown');
      end if;
      return jsonb_build_object('state', 'applied', 'resource_id', v_id);
    end if;
    return jsonb_build_object('state', 'not_applied');
  end if;
  return jsonb_build_object('state', 'unsupported');
end;
$$;
revoke all on function nestscout_private.kael_effect_conclusion(uuid, nestscout_private.kael_approvals) from public, anon, authenticated;

create function nestscout_private.kael_effect_not_applied(p_actor uuid, p_approval nestscout_private.kael_approvals)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_approval.tool in ('job_change_request', 'service_aftercare_open') then
    return exists (select 1 from nestscout_private.kael_operation_fences f
      where f.owner_id = p_actor and f.operation_key = p_approval.id and f.approval_id = p_approval.id)
      and nestscout_private.kael_effect_conclusion(p_actor, p_approval) ->> 'state' = 'absent';
  end if;
  return nestscout_private.kael_effect_conclusion(p_actor, p_approval) ->> 'state' = 'not_applied';
end;
$$;
revoke all on function nestscout_private.kael_effect_not_applied(uuid, nestscout_private.kael_approvals) from public, anon, authenticated;

create function nestscout_private.kael_conclude_effect(p_actor uuid, p_run_id uuid, p_approval_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_run public.kael_runs := nestscout_private.kael_running_run(p_run_id, v_actor);
  v_approval nestscout_private.kael_approvals;
  v_conclusion jsonb;
begin
  if v_run.id is null then
    return jsonb_build_object('status', 'invalid');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael-effect:' || v_actor::text, 0));
  select * into v_approval from nestscout_private.kael_approvals a
    where a.id = p_approval_id and a.owner_id = v_actor and a.status = 'consumed' for update;
  if not found or v_approval.effect_run_id is distinct from v_run.id then
    return jsonb_build_object('status', 'invalid');
  end if;
  if v_approval.outcome in ('succeeded', 'failed', 'not_applied') then
    return jsonb_build_object('status', 'final', 'outcome', v_approval.outcome);
  end if;
  if v_approval.tool in ('job_change_request', 'service_aftercare_open') then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael-operation:' || v_actor::text || ':' || v_approval.id::text, 0));
    v_conclusion := nestscout_private.kael_effect_conclusion(v_actor, v_approval);
    if v_conclusion ->> 'state' = 'applied' then
      return jsonb_build_object('status', 'applied', 'resource_id', v_conclusion -> 'resource_id');
    end if;
    insert into nestscout_private.kael_operation_fences (owner_id, operation_key, tool, approval_id, basis)
      values (v_actor, v_approval.id, v_approval.tool, v_approval.id, 'no_committed_effect')
      on conflict do nothing;
    return jsonb_build_object('status', 'not_applied', 'basis', 'no_committed_effect');
  end if;
  v_conclusion := nestscout_private.kael_effect_conclusion(v_actor, v_approval);
  return case v_conclusion ->> 'state'
    when 'applied' then jsonb_build_object('status', 'applied', 'resource_id', v_conclusion -> 'resource_id')
    when 'not_applied' then jsonb_build_object('status', 'not_applied', 'basis', 'target_resolved_otherwise')
    when 'pending' then jsonb_build_object('status', 'unresolved', 'reason', 'target_still_pending')
    when 'unsupported' then jsonb_build_object('status', 'unsupported')
    else jsonb_build_object('status', 'unresolved', 'reason', 'target_unreadable')
  end;
end;
$$;
revoke all on function nestscout_private.kael_conclude_effect(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function nestscout_private.kael_conclude_effect(uuid, uuid, uuid) to service_role;

create function public.kael_conclude_effect(p_actor uuid, p_run_id uuid, p_approval_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_conclude_effect(p_actor, p_run_id, p_approval_id); $$;
revoke all on function public.kael_conclude_effect(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.kael_conclude_effect(uuid, uuid, uuid) to service_role;


create or replace function nestscout_private.request_job_change(p_job_id uuid, p_kind text, p_proposed_for timestamptz, p_reason text, p_expected_version integer default null, p_operation_key uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_job public.service_jobs%rowtype;
  v_existing public.job_change_requests%rowtype;
  v_id uuid;
  v_reason text := nullif(btrim(p_reason), '');
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if p_job_id is null or p_kind is null or p_kind not in ('cancel', 'reschedule')
    or (p_kind = 'reschedule') <> (p_proposed_for is not null)
    or (v_reason is not null and char_length(v_reason) > 500)
    or (p_expected_version is not null and p_expected_version < 1) then
    raise exception using errcode = '22023', message = 'invalid change request';
  end if;
  select * into v_job from public.service_jobs j where j.id = p_job_id for update;
  if not found or not nestscout_private.job_change_participant(p_job_id, v_actor) then
    raise exception using errcode = '42501', message = 'job not available';
  end if;
  if p_operation_key is not null then
    perform nestscout_private.assert_operation_open(v_actor, p_operation_key);
    select * into v_existing from public.job_change_requests c where c.requested_by = v_actor and c.operation_key = p_operation_key;
    if found then
      if v_existing.job_id <> p_job_id or v_existing.kind <> p_kind
        or v_existing.proposed_for is distinct from p_proposed_for or v_existing.reason is distinct from v_reason then
        raise exception using errcode = '22023', message = 'operation key conflict';
      end if;
      return v_existing.id;
    end if;
  end if;
  if p_kind = 'reschedule' and p_proposed_for <= clock_timestamp() then
    raise exception using errcode = '22023', message = 'invalid change request';
  end if;
  if p_expected_version is not null and v_job.version <> p_expected_version then
    raise exception using errcode = '40001', message = 'stale job';
  end if;
  if v_job.stage = 'completed' then
    raise exception using errcode = '22023', message = 'job closed';
  end if;
  if nestscout_private.job_has_active_safety_stop(p_job_id) then
    raise exception using errcode = '22023', message = 'safety stop active';
  end if;
  if exists (select 1 from public.job_change_requests c where c.job_id = p_job_id and c.status = 'pending') then
    raise exception using errcode = '22023', message = 'change pending';
  end if;
  insert into public.job_change_requests (job_id, requested_by, kind, proposed_for, reason, operation_key)
  values (p_job_id, v_actor, p_kind, p_proposed_for, v_reason, p_operation_key) returning id into v_id;
  perform nestscout_private.notify_job_counterparty(p_job_id, v_actor, 'change_requested',
    case p_kind when 'cancel' then 'Có đề nghị huỷ việc' else 'Có đề nghị đổi lịch' end, 'có đề nghị thay đổi đang chờ bạn phản hồi.');
  return v_id;
end;
$$;

create or replace function nestscout_private.open_service_aftercare(p_job_id uuid, p_key uuid, p_reason text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_job public.service_jobs%rowtype;
  v_case public.service_cases%rowtype;
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'job unavailable';
  end if;
  if p_key is null or p_reason is null or char_length(btrim(p_reason)) not between 1 and 4000 then
    raise exception using errcode = '22023', message = 'invalid reason';
  end if;
  select j.* into v_job from public.service_jobs j join public.service_requests r on r.id = j.request_id
    where j.id = p_job_id and r.owner_id = v_owner for update of j;
  if not found then raise exception using errcode = '42501', message = 'job unavailable'; end if;
  perform nestscout_private.assert_operation_open(v_owner, p_key);
  select * into v_case from public.service_cases c where c.opened_by = v_owner and c.operation_key = p_key;
  if found then
    if v_case.job_id <> p_job_id or v_case.kind <> 'aftercare' or v_case.reason <> btrim(p_reason) then
      raise exception using errcode = '22023', message = 'case key conflict';
    end if;
    return v_case.id;
  end if;
  if v_job.stage <> 'completed' then raise exception using errcode = '22023', message = 'job not completed'; end if;
  if exists (select 1 from public.service_cases c
    where c.job_id = p_job_id and c.kind = 'aftercare' and c.opened_by = v_owner
      and not exists (select 1 from nestscout_private.service_case_resolutions rs where rs.case_id = c.id)) then
    raise exception using errcode = '22023', message = 'aftercare case open';
  end if;
  insert into public.service_cases (job_id, kind, opened_by, operation_key, reason)
    values (p_job_id, 'aftercare', v_owner, p_key, btrim(p_reason)) returning * into v_case;
  return v_case.id;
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
