create function nestscout_private.job_change_possible(p_job_id uuid, p_kind text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.service_jobs j
    where j.id = p_job_id and case p_kind
      when 'cancel' then j.stage in ('assigned', 'en_route', 'arrived')
        or (j.stage = 'paused' and exists (select 1 from public.service_job_pauses p
          where p.job_id = j.id and p.resumed_at is null and p.prior_stage in ('assigned', 'en_route', 'arrived')))
      when 'reschedule' then j.stage in ('assigned', 'en_route')
        or (j.stage = 'arrived' and exists (select 1 from public.service_job_reports r
          where r.job_id = j.id and r.kind = 'customer_absent' and r.resolved_at is null))
      else false
    end
  );
$$;
revoke all on function nestscout_private.job_change_possible(uuid, text) from public, anon, authenticated;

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
  if not nestscout_private.job_change_possible(p_job_id, p_kind) then
    raise exception using errcode = '22023',
      message = case p_kind when 'cancel' then 'cancellation not allowed at this stage' else 'reschedule not allowed at this stage' end;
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

create or replace function nestscout_private.kael_effect_target_valid(p_actor uuid, p_tool text, p_args jsonb)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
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
