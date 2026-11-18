alter table nestscout_private.kael_approvals drop constraint kael_approvals_tool_check;
alter table nestscout_private.kael_approvals add constraint kael_approvals_tool_check check (tool in ('service_request_submit', 'service_quote_decision', 'worker_offer_decision', 'worker_job_advance', 'work_submission_decision', 'service_request_redispatch', 'service_request_cancel', 'job_change_request', 'job_change_decision', 'scope_change_decision', 'service_dispute_open', 'service_aftercare_open'));

create function nestscout_private.kael_json_timestamptz(p_value jsonb)
returns timestamptz
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(p_value) <> 'string' then
    return null;
  end if;
  return (p_value #>> '{}')::timestamptz;
exception when others then
  return null;
end;
$$;
revoke all on function nestscout_private.kael_json_timestamptz(jsonb) from public, anon, authenticated;

create function nestscout_private.kael_json_bigint(p_value jsonb)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select case when jsonb_typeof(p_value) = 'number' and (p_value #>> '{}') ~ '^[0-9]{1,15}$' then (p_value #>> '{}')::bigint end;
$$;
revoke all on function nestscout_private.kael_json_bigint(jsonb) from public, anon, authenticated;


create or replace function nestscout_private.kael_effect_target_valid(p_actor uuid, p_tool text, p_args jsonb)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_quote public.service_quotes%rowtype;
  v_invite public.service_invitations%rowtype;
  v_job public.service_jobs%rowtype;
  v_submission public.service_submissions%rowtype;
  v_request public.service_requests%rowtype;
  v_state record;
  v_version integer;
  v_decision text := p_args ->> 'decision';
  v_reason text := p_args ->> 'reason';
begin
  if p_tool = 'service_quote_decision' then
    v_version := nestscout_private.kael_json_int(p_args -> 'quote_version');
    select q.* into v_quote from public.service_quotes q join public.service_requests r on r.id = q.request_id
      where q.id = nestscout_private.kael_json_uuid(p_args -> 'quote_id') and r.owner_id = p_actor and r.cancelled_at is null;
    return found and v_decision in ('accepted', 'rejected') and v_quote.version = v_version
      and v_quote.accepted_at is null and v_quote.rejected_at is null and v_quote.expires_at > clock_timestamp()
      and not exists (select 1 from public.service_quotes x where x.request_id = v_quote.request_id
        and (x.version > v_quote.version or x.accepted_at is not null));
  elsif p_tool = 'worker_offer_decision' then
    v_version := nestscout_private.kael_json_int(p_args -> 'quote_version');
    select * into v_invite from public.service_invitations i
      where i.id = nestscout_private.kael_json_uuid(p_args -> 'invitation_id') and i.worker_id = p_actor;
    return found and v_decision in ('accept', 'decline') and nestscout_private.kael_worker_dispatchable(p_actor)
      and v_invite.state = 'open' and v_invite.expires_at > clock_timestamp()
      and v_invite.quote_id = nestscout_private.kael_json_uuid(p_args -> 'quote_id')
      and exists (select 1 from public.service_quotes q where q.id = v_invite.quote_id and q.version = v_version and q.accepted_at is not null)
      and not exists (select 1 from public.service_requests r where r.id = v_invite.request_id and r.cancelled_at is not null)
      and not exists (select 1 from public.service_jobs j where j.request_id = v_invite.request_id);
  elsif p_tool = 'worker_job_advance' then
    v_version := nestscout_private.kael_json_int(p_args -> 'version');
    select * into v_job from public.service_jobs j
      where j.id = nestscout_private.kael_json_uuid(p_args -> 'job_id') and j.worker_id = p_actor;
    return found and nestscout_private.kael_worker_dispatchable(p_actor) and v_job.version = v_version
      and ((v_job.stage = 'assigned' and p_args ->> 'next' = 'en_route')
        or (v_job.stage = 'en_route' and p_args ->> 'next' = 'arrived')
        or (v_job.stage = 'arrived' and p_args ->> 'next' = 'working'));
  elsif p_tool = 'work_submission_decision' then
    v_version := nestscout_private.kael_json_int(p_args -> 'job_version');
    select s.* into v_submission from public.service_submissions s
      join public.service_jobs j on j.id = s.job_id
      join public.service_requests r on r.id = j.request_id
      where s.id = nestscout_private.kael_json_uuid(p_args -> 'submission_id') and r.owner_id = p_actor
        and j.version = v_version and j.stage = 'submitted';
    return found and v_submission.decision = 'pending'
      and ((v_decision = 'accepted' and coalesce(v_reason, '') = '')
        or (v_decision = 'revision_requested' and char_length(btrim(coalesce(v_reason, ''))) between 1 and 4000));
  elsif p_tool = 'service_request_redispatch' then
    select * into v_request from public.service_requests r
      where r.id = nestscout_private.kael_json_uuid(p_args -> 'request_id') and r.owner_id = p_actor;
    if not found then
      return false;
    end if;
    select * into v_state from nestscout_private.dispatch_state(p_actor, array[v_request.id]);
    return found and v_state.can_retry and v_state.rounds = nestscout_private.kael_json_int(p_args -> 'rounds');
  elsif p_tool = 'service_request_cancel' then
    return exists (select 1 from public.service_requests r
      where r.id = nestscout_private.kael_json_uuid(p_args -> 'request_id') and r.owner_id = p_actor and r.cancelled_at is null
        and not exists (select 1 from public.service_jobs j where j.request_id = r.id));
  elsif p_tool = 'job_change_request' then
    return v_decision is null
      and p_args ->> 'kind' in ('cancel', 'reschedule')
      and ((p_args ->> 'kind' = 'cancel' and coalesce(p_args ->> 'proposed_for', '') = '')
        or (p_args ->> 'kind' = 'reschedule' and nestscout_private.kael_json_timestamptz(p_args -> 'proposed_for') > clock_timestamp()))
      and char_length(btrim(coalesce(v_reason, ''))) <= 500
      and exists (select 1 from public.service_jobs j
        where j.id = nestscout_private.kael_json_uuid(p_args -> 'job_id') and j.version = nestscout_private.kael_json_int(p_args -> 'job_version')
          and j.stage <> 'completed' and nestscout_private.job_change_participant(j.id, p_actor))
      and not exists (select 1 from public.job_change_requests c
        where c.job_id = nestscout_private.kael_json_uuid(p_args -> 'job_id') and c.status = 'pending')
      and not exists (select 1 from public.service_job_pauses ps
        where ps.job_id = nestscout_private.kael_json_uuid(p_args -> 'job_id') and ps.category = 'safety_concern' and ps.resumed_at is null);
  elsif p_tool = 'job_change_decision' then
    return v_decision in ('agreed', 'declined', 'withdrawn')
      and exists (select 1 from public.job_change_requests c join public.service_jobs j on j.id = c.job_id
        where c.id = nestscout_private.kael_json_uuid(p_args -> 'change_id') and c.job_id = nestscout_private.kael_json_uuid(p_args -> 'job_id')
          and c.status = 'pending' and j.version = nestscout_private.kael_json_int(p_args -> 'job_version')
          and nestscout_private.job_change_participant(j.id, p_actor)
          and ((v_decision = 'withdrawn') = (c.requested_by = p_actor)));
  elsif p_tool = 'scope_change_decision' then
    return v_decision in ('approved', 'rejected')
      and exists (select 1 from public.service_scope_changes s
        join public.service_jobs j on j.id = s.job_id join public.service_requests r on r.id = j.request_id
        where s.id = nestscout_private.kael_json_uuid(p_args -> 'proposal_id') and r.owner_id = p_actor and s.decision = 'pending'
          and s.job_id = nestscout_private.kael_json_uuid(p_args -> 'job_id')
          and s.sequence = nestscout_private.kael_json_int(p_args -> 'sequence') and j.version = nestscout_private.kael_json_int(p_args -> 'job_version')
          and j.stage = 'working'
          and s.old_amount_minor = nestscout_private.kael_json_bigint(p_args -> 'old_amount_minor')
          and s.new_amount_minor = nestscout_private.kael_json_bigint(p_args -> 'new_amount_minor')
          and s.currency = p_args ->> 'currency'
          and encode(sha256(convert_to(s.old_scope || E'\n' || s.new_scope || E'\n' || s.rationale, 'UTF8')), 'hex') = p_args ->> 'terms_digest');
  elsif p_tool = 'service_dispute_open' then
    return char_length(btrim(coalesce(v_reason, ''))) between 1 and 1000
      and exists (select 1 from public.service_submissions s
        join public.service_jobs j on j.id = s.job_id join public.service_requests r on r.id = j.request_id
        where s.id = nestscout_private.kael_json_uuid(p_args -> 'submission_id') and r.owner_id = p_actor and s.decision = 'pending'
          and j.version = nestscout_private.kael_json_int(p_args -> 'job_version') and j.stage = 'submitted');
  elsif p_tool = 'service_aftercare_open' then
    return char_length(btrim(coalesce(v_reason, ''))) between 1 and 1000
      and exists (select 1 from public.service_jobs j join public.service_requests r on r.id = j.request_id
        where j.id = nestscout_private.kael_json_uuid(p_args -> 'job_id') and r.owner_id = p_actor and j.stage = 'completed'
          and j.version = nestscout_private.kael_json_int(p_args -> 'job_version'))
      and not exists (select 1 from public.service_cases c
        where c.job_id = nestscout_private.kael_json_uuid(p_args -> 'job_id') and c.kind = 'aftercare' and c.opened_by = p_actor
          and not exists (select 1 from nestscout_private.service_case_resolutions rs where rs.case_id = c.id));
  end if;
  return false;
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

CREATE OR REPLACE FUNCTION nestscout_private.kael_request_approval(p_actor uuid, p_run_id uuid, p_task_id uuid, p_expected_version integer, p_tool text, p_args jsonb, p_fingerprint text, p_summary text, p_details jsonb, p_ttl_seconds integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_run public.kael_runs := nestscout_private.kael_running_run(p_run_id, v_actor);
  v_task public.kael_tasks;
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
    if v_task.kind <> 'service_request'
      or coalesce(jsonb_array_length(v_task.artifact #> '{draft,missing}'), 1) <> 0
      or char_length(btrim(coalesce(v_task.artifact #>> '{draft,description}', ''))) = 0
      or p_args ->> 'description' is distinct from v_task.artifact #>> '{draft,description}'
      or p_args ->> 'location' is distinct from v_task.artifact #>> '{draft,location}'
      or p_args ->> 'preferred_time' is distinct from v_task.artifact #>> '{draft,preferred_time}'
      or coalesce(p_args ->> 'service_id', '') is distinct from coalesce(v_task.artifact #>> '{draft,service_id}', '') then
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
  if p_outcome not in ('succeeded', 'failed', 'uncertain') then
    raise exception using errcode = '22023', message = 'invalid outcome';
  end if;
  select * into v_approval from nestscout_private.kael_approvals a
    where a.id = p_approval_id and a.owner_id = v_actor and a.status = 'consumed' for update;
  if not found or v_run.id is null or v_approval.effect_run_id is distinct from v_run.id then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into v_task from public.kael_tasks t where t.id = v_approval.task_id and t.owner_id = v_actor for update;
  if v_approval.outcome in ('succeeded', 'failed') then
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
  elsif v_outcome = 'failed' then
    v_status := 'waiting_for_input';
    v_summary := case when v_approval.tool = 'service_request_submit' then 'Hệ thống chưa nhận yêu cầu; bản nháp vẫn được giữ'
      else 'Hệ thống chưa thực hiện thao tác; chưa có gì thay đổi' end;
    v_result := jsonb_build_object('reason', left(coalesce(p_result ->> 'reason', 'backend_refused'), 80));
  else
    v_status := 'paused';
    v_summary := case when v_approval.tool = 'service_request_submit' then 'Chưa xác định được kết quả gửi; có thể xác nhận lại an toàn'
      else 'Chưa xác định được kết quả thao tác; có thể kiểm tra lại an toàn' end;
    v_result := jsonb_build_object('reason', case when p_outcome = 'succeeded' then 'unverified_result'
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

create or replace function nestscout_private.kael_consume_approval(p_actor uuid, p_run_id uuid, p_approval_id uuid, p_fingerprint text, p_allowed_tools text[],
  p_intent text default 'approve')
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
  v_from text;
begin
  if v_run.id is null or p_intent is null or p_intent not in ('approve', 'reconcile') then
    return jsonb_build_object('status', 'invalid');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael-effect:' || v_actor::text, 0));
  select * into v_approval from nestscout_private.kael_approvals a where a.id = p_approval_id and a.owner_id = v_actor for update;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into v_task from public.kael_tasks t where t.id = v_approval.task_id and t.owner_id = v_actor for update;
  if (p_intent = 'approve' and v_task.conversation_id <> v_run.conversation_id)
    or (select c.mode from public.kael_conversations c where c.id = v_task.conversation_id)
      is distinct from (select c.mode from public.kael_conversations c where c.id = v_run.conversation_id) then
    return jsonb_build_object('status', 'invalid');
  end if;
  if v_approval.fingerprint <> coalesce(p_fingerprint, '') then
    return jsonb_build_object('status', 'mismatch');
  end if;
  if p_intent = 'reconcile' and v_approval.status <> 'consumed' then
    return jsonb_build_object('status', 'unconfirmed');
  end if;
  if not (v_approval.tool = any (coalesce(p_allowed_tools, '{}'::text[]))) then
    return jsonb_build_object('status', 'unavailable');
  end if;
  if v_approval.status = 'consumed' then
    if v_approval.outcome is null or v_approval.outcome = 'uncertain' then
      if nestscout_private.kael_effect_in_flight(v_approval.effect_run_id, v_run.id) then
        return jsonb_build_object('status', 'busy');
      end if;
      if v_task.status not in ('running', 'paused', 'waiting_for_input', 'cancelled', 'failed') then
        return jsonb_build_object('status', 'stale');
      end if;
      if v_task.status in ('paused', 'waiting_for_input') then
        v_from := v_task.status;
        update public.kael_tasks set status = 'running', version = version + 1, updated_at = clock_timestamp(),
          summary = 'Đang kiểm tra lại yêu cầu đã được xác nhận'
          where id = v_task.id returning * into v_task;
        insert into public.kael_task_events (task_id, owner_id, run_id, event, from_status, to_status, version)
          values (v_task.id, v_actor, v_run.id, 'effect_reconciling', v_from, v_task.status, v_task.version);
      end if;
      update nestscout_private.kael_approvals set effect_run_id = v_run.id, effect_task_version = v_task.version where id = v_approval.id;
      return jsonb_build_object('status', 'reconcile', 'tool', v_approval.tool, 'args', v_approval.args, 'task_id', v_approval.task_id,
        'summary', v_approval.summary, 'details', v_approval.details);
    end if;
    return jsonb_build_object('status', 'consumed', 'outcome', coalesce(v_approval.outcome, 'pending'), 'result', v_approval.result, 'task_id', v_approval.task_id);
  end if;
  if v_approval.status = 'rejected' then
    return jsonb_build_object('status', 'rejected');
  end if;
  if v_approval.status <> 'pending' then
    return jsonb_build_object('status', case when v_approval.status = 'expired' then 'expired' else 'stale' end);
  end if;
  if v_approval.expires_at <= clock_timestamp() then
    update nestscout_private.kael_approvals set status = 'expired' where id = v_approval.id;
    return jsonb_build_object('status', 'expired');
  end if;
  if v_task.version <> v_approval.task_version or v_task.status <> 'waiting_for_approval' then
    update nestscout_private.kael_approvals set status = 'superseded' where id = v_approval.id;
    return jsonb_build_object('status', 'stale');
  end if;
  if nestscout_private.kael_effect_unresolved(v_actor, v_approval.tool, v_approval.id) then
    return jsonb_build_object('status', 'unresolved');
  end if;
  if v_approval.tool in ('job_change_request', 'job_change_decision', 'scope_change_decision', 'service_dispute_open', 'service_aftercare_open') and not nestscout_private.kael_effect_target_valid(v_actor, v_approval.tool, v_approval.args) then
    update nestscout_private.kael_approvals set status = 'superseded' where id = v_approval.id;
    return jsonb_build_object('status', 'stale');
  end if;
  update public.kael_tasks set status = 'running', version = version + 1, updated_at = clock_timestamp(), summary = 'Đang gửi yêu cầu đã được xác nhận'
    where id = v_task.id returning * into v_task;
  update nestscout_private.kael_approvals set status = 'consumed', decided_at = clock_timestamp(), effect_run_id = v_run.id, effect_task_version = v_task.version
    where id = v_approval.id;
  insert into public.kael_task_events (task_id, owner_id, run_id, event, from_status, to_status, version)
    values (v_task.id, v_actor, null, 'approval_consumed', 'waiting_for_approval', v_task.status, v_task.version);
  return jsonb_build_object('status', 'ok', 'tool', v_approval.tool, 'args', v_approval.args, 'task_id', v_approval.task_id,
    'summary', v_approval.summary, 'details', v_approval.details);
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

