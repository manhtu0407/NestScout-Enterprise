create function nestscout_private.job_has_active_safety_stop(p_job_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.service_job_pauses p
    where p.job_id = p_job_id and p.category = 'safety_concern' and p.resumed_at is null and p.cleared_at is null
  );
$$;
revoke all on function nestscout_private.job_has_active_safety_stop(uuid) from public, anon, authenticated;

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
      and not nestscout_private.job_has_active_safety_stop(nestscout_private.kael_json_uuid(p_args -> 'job_id'));
  elsif p_tool = 'job_change_decision' then
    return v_decision in ('agreed', 'declined', 'withdrawn')
      and exists (select 1 from public.job_change_requests c join public.service_jobs j on j.id = c.job_id
        where c.id = nestscout_private.kael_json_uuid(p_args -> 'change_id') and c.job_id = nestscout_private.kael_json_uuid(p_args -> 'job_id')
          and c.status = 'pending' and j.version = nestscout_private.kael_json_int(p_args -> 'job_version')
          and nestscout_private.job_change_participant(j.id, p_actor)
          and ((v_decision = 'withdrawn') = (c.requested_by = p_actor))
          and (v_decision <> 'agreed' or not nestscout_private.job_has_active_safety_stop(j.id)));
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

drop function public.request_job_change(uuid, text, timestamptz, text);
drop function public.decide_job_change(uuid, text);
drop function nestscout_private.request_job_change(uuid, text, timestamptz, text);
drop function nestscout_private.decide_job_change(uuid, text);

create function nestscout_private.request_job_change(p_job_id uuid, p_kind text, p_proposed_for timestamptz, p_reason text, p_expected_version integer default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_job public.service_jobs%rowtype;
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
  insert into public.job_change_requests (job_id, requested_by, kind, proposed_for, reason)
  values (p_job_id, v_actor, p_kind, p_proposed_for, v_reason) returning id into v_id;
  perform nestscout_private.notify_job_counterparty(p_job_id, v_actor, 'change_requested',
    case p_kind when 'cancel' then 'Có đề nghị huỷ việc' else 'Có đề nghị đổi lịch' end, 'có đề nghị thay đổi đang chờ bạn phản hồi.');
  return v_id;
end;
$$;
revoke all on function nestscout_private.request_job_change(uuid, text, timestamptz, text, integer) from public, anon, authenticated;
grant execute on function nestscout_private.request_job_change(uuid, text, timestamptz, text, integer) to authenticated;

create function nestscout_private.decide_job_change(p_change_id uuid, p_decision text, p_expected_version integer default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_job_id uuid;
  v_job public.service_jobs%rowtype;
  v_change public.job_change_requests;
  v_role text;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if p_change_id is null or p_decision is null or p_decision not in ('agreed', 'declined', 'withdrawn')
    or (p_expected_version is not null and p_expected_version < 1) then
    raise exception using errcode = '22023', message = 'invalid decision';
  end if;
  select c.job_id into v_job_id from public.job_change_requests c where c.id = p_change_id;
  if v_job_id is null then
    raise exception using errcode = '42501', message = 'change not available';
  end if;
  select * into v_job from public.service_jobs j where j.id = v_job_id for update;
  if not found or not nestscout_private.job_change_participant(v_job_id, v_actor) then
    raise exception using errcode = '42501', message = 'change not available';
  end if;
  select * into v_change from public.job_change_requests c where c.id = p_change_id for update;
  if not found then
    raise exception using errcode = '42501', message = 'change not available';
  end if;
  if v_change.status <> 'pending' then
    raise exception using errcode = '22023', message = 'change closed';
  end if;
  if (p_decision = 'withdrawn') <> (v_change.requested_by = v_actor) then
    raise exception using errcode = '42501', message = 'wrong party';
  end if;
  if p_expected_version is not null and v_job.version <> p_expected_version then
    raise exception using errcode = '40001', message = 'stale job';
  end if;
  if p_decision = 'agreed' and nestscout_private.job_has_active_safety_stop(v_job_id) then
    raise exception using errcode = '22023', message = 'safety stop active';
  end if;
  update public.job_change_requests set status = p_decision, decided_at = clock_timestamp(),
    decided_by = case when p_decision = 'withdrawn' then null else v_actor end
  where id = p_change_id;
  if p_decision = 'agreed' then
    if v_change.kind = 'cancel' then
      v_role := case when exists (select 1 from public.service_jobs j join public.service_requests r on r.id = j.request_id
        where j.id = v_change.job_id and r.owner_id = v_actor) then 'customer' else 'worker' end;
      perform nestscout_private.release_job(v_change.job_id, v_actor, v_role, 'agreed_cancellation', v_change.reason, gen_random_uuid(), null, true);
    else
      perform nestscout_private.apply_agreed_reschedule(v_change.job_id, v_change.proposed_for);
    end if;
  end if;
  if p_decision <> 'withdrawn' and not (p_decision = 'agreed' and v_change.kind = 'cancel') then
    perform nestscout_private.notify_job_counterparty(v_change.job_id, v_actor, 'change_decided',
      case p_decision when 'agreed' then 'Đề nghị thay đổi được đồng ý' else 'Đề nghị thay đổi bị từ chối' end,
      case p_decision when 'agreed' then 'đã được bên kia đồng ý đề nghị thay đổi.' else 'đã bị bên kia từ chối đề nghị thay đổi.' end);
  end if;
  return p_decision;
end;
$$;
revoke all on function nestscout_private.decide_job_change(uuid, text, integer) from public, anon, authenticated;
grant execute on function nestscout_private.decide_job_change(uuid, text, integer) to authenticated;

create function public.request_job_change(p_job_id uuid, p_kind text, p_proposed_for timestamptz, p_reason text, p_expected_version integer default null)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return nestscout_private.request_job_change(p_job_id, p_kind, p_proposed_for, p_reason, p_expected_version);
exception when serialization_failure then
  raise sqlstate 'PGRST' using message = nestscout_private.conflict_body(sqlerrm), detail = '{"status":409,"headers":{}}';
end;
$$;
revoke all on function public.request_job_change(uuid, text, timestamptz, text, integer) from public, anon, authenticated;
grant execute on function public.request_job_change(uuid, text, timestamptz, text, integer) to authenticated;

create function public.decide_job_change(p_change_id uuid, p_decision text, p_expected_version integer default null)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return nestscout_private.decide_job_change(p_change_id, p_decision, p_expected_version);
exception when serialization_failure then
  raise sqlstate 'PGRST' using message = nestscout_private.conflict_body(sqlerrm), detail = '{"status":409,"headers":{}}';
end;
$$;
revoke all on function public.decide_job_change(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.decide_job_change(uuid, text, integer) to authenticated;
