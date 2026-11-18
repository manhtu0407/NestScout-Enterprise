alter table public.job_change_requests add column operation_key uuid;
create unique index job_change_requests_operation on public.job_change_requests (requested_by, operation_key) where operation_key is not null;

drop function public.request_job_change(uuid, text, timestamptz, text, integer);
drop function nestscout_private.request_job_change(uuid, text, timestamptz, text, integer);

create function nestscout_private.request_job_change(p_job_id uuid, p_kind text, p_proposed_for timestamptz, p_reason text, p_expected_version integer default null, p_operation_key uuid default null)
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
    or (p_kind = 'reschedule' and p_proposed_for <= clock_timestamp())
    or (v_reason is not null and char_length(v_reason) > 500)
    or (p_expected_version is not null and p_expected_version < 1) then
    raise exception using errcode = '22023', message = 'invalid change request';
  end if;
  select * into v_job from public.service_jobs j where j.id = p_job_id for update;
  if not found or not nestscout_private.job_change_participant(p_job_id, v_actor) then
    raise exception using errcode = '42501', message = 'job not available';
  end if;
  if p_operation_key is not null then
    select * into v_existing from public.job_change_requests c where c.requested_by = v_actor and c.operation_key = p_operation_key;
    if found then
      if v_existing.job_id <> p_job_id or v_existing.kind <> p_kind
        or v_existing.proposed_for is distinct from p_proposed_for or v_existing.reason is distinct from v_reason then
        raise exception using errcode = '22023', message = 'operation key conflict';
      end if;
      return v_existing.id;
    end if;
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
revoke all on function nestscout_private.request_job_change(uuid, text, timestamptz, text, integer, uuid) from public, anon, authenticated;
grant execute on function nestscout_private.request_job_change(uuid, text, timestamptz, text, integer, uuid) to authenticated;

create function public.request_job_change(p_job_id uuid, p_kind text, p_proposed_for timestamptz, p_reason text, p_expected_version integer default null, p_operation_key uuid default null)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return nestscout_private.request_job_change(p_job_id, p_kind, p_proposed_for, p_reason, p_expected_version, p_operation_key);
exception when serialization_failure then
  raise sqlstate 'PGRST' using message = nestscout_private.conflict_body(sqlerrm), detail = '{"status":409,"headers":{}}';
end;
$$;
revoke all on function public.request_job_change(uuid, text, timestamptz, text, integer, uuid) from public, anon, authenticated;
grant execute on function public.request_job_change(uuid, text, timestamptz, text, integer, uuid) to authenticated;

create function nestscout_private.job_change_outcome(p_change_id uuid default null, p_operation_key uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_change public.job_change_requests%rowtype;
  v_entry jsonb;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if (p_change_id is null) = (p_operation_key is null) then
    raise exception using errcode = '22023', message = 'exactly one selector required';
  end if;
  select c.* into v_change from public.job_change_requests c
    where (p_change_id is null or c.id = p_change_id)
      and (p_operation_key is null or (c.requested_by = v_actor and c.operation_key = p_operation_key))
      and nestscout_private.job_change_participant(c.job_id, v_actor);
  if found then
    return jsonb_build_object('id', v_change.id, 'status', v_change.status, 'released', false,
      'requested_by_me', v_change.requested_by = v_actor, 'decided_by_me', v_change.decided_by is not null and v_change.decided_by = v_actor);
  end if;
  select e.value into v_entry from public.service_job_releases r
    cross join lateral jsonb_array_elements(r.change_requests) e(value)
    where (r.worker_id = v_actor or exists (select 1 from public.service_requests q where q.id = r.request_id and q.owner_id = v_actor))
      and ((p_change_id is not null and e.value ->> 'id' = p_change_id::text)
        or (p_operation_key is not null and e.value ->> 'operation_key' = p_operation_key::text and e.value ->> 'requested_by' = v_actor::text))
    limit 1;
  if found then
    return jsonb_build_object('id', v_entry ->> 'id', 'status', v_entry ->> 'status', 'released', true,
      'requested_by_me', v_entry ->> 'requested_by' = v_actor::text, 'decided_by_me', coalesce(v_entry ->> 'decided_by' = v_actor::text, false));
  end if;
  return jsonb_build_object('status', 'none');
end;
$$;
revoke all on function nestscout_private.job_change_outcome(uuid, uuid) from public, anon, authenticated;
grant execute on function nestscout_private.job_change_outcome(uuid, uuid) to authenticated;

create function public.job_change_outcome(p_change_id uuid default null, p_operation_key uuid default null)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select nestscout_private.job_change_outcome(p_change_id, p_operation_key); $$;
revoke all on function public.job_change_outcome(uuid, uuid) from public, anon, authenticated;
grant execute on function public.job_change_outcome(uuid, uuid) to authenticated;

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
        and c.kind = v_args ->> 'kind' and c.operation_key = p_approval.id)
      or exists (select 1 from public.service_job_releases r
        cross join lateral jsonb_array_elements(r.change_requests) e(value)
        where r.job_id = nestscout_private.kael_json_uuid(v_args -> 'job_id')
          and (r.worker_id = p_actor or exists (select 1 from public.service_requests q where q.id = r.request_id and q.owner_id = p_actor))
          and e.value ->> 'id' = p_resource::text and e.value ->> 'requested_by' = p_actor::text
          and e.value ->> 'operation_key' = p_approval.id::text and e.value ->> 'kind' = v_args ->> 'kind')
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
