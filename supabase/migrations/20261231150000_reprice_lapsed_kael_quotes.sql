create or replace function nestscout_private.kael_pricing_recovery(p_actor uuid, p_run_id uuid, p_task_id uuid, p_action text, p_expected_version integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_run public.kael_runs := nestscout_private.kael_running_run(p_run_id, v_actor);
  v_task public.kael_tasks;
  v_source public.kael_tasks;
  v_request public.service_requests;
  v_attempt nestscout_private.kael_pricing_recovery_attempts;
  v_request_id uuid;
  v_version integer;
  v_offer jsonb;
  v_research uuid;
  v_evidence jsonb;
  v_result jsonb;
begin
  if v_run.id is null or p_action is null or p_action not in ('start', 'evidence', 'issue')
    or not nestscout_private.has_consent(v_actor, 'ai_sharing')
    or not exists (
      select 1 from nestscout_private.kael_durable_runs d
      where d.run_id = p_run_id and d.owner_id = v_actor and d.mode = 'client' and d.lease_expires_at > clock_timestamp()
    ) then return jsonb_build_object('status', 'unavailable'); end if;

  if not nestscout_private.kael_quote_account(v_actor) and not exists (
    select 1 from auth.users u
    where u.id = v_actor and u.raw_app_meta_data->>'test_role' = 'customer'
      and nestscout_private.kael_json_uuid(u.raw_app_meta_data->'test_run') is not null
      and not coalesce(u.is_anonymous, false)
  ) then return jsonb_build_object('status', 'access_denied'); end if;
  if not nestscout_private.kael_quote_account(v_actor) and not exists (
    select 1 from nestscout_private.kael_pilot_effective_budget b
    where b.stack_id = 'hosted-canary:enrnsldktcgccgsqewqv' and v_actor = any(b.actors)
      and b.enabled and not b.halted and b.expires_at > clock_timestamp()
  ) then return jsonb_build_object('status', 'dependency_unavailable'); end if;

  select * into v_task from public.kael_tasks t where t.id = p_task_id and t.owner_id = v_actor and t.kind = 'service_request'
    and (t.conversation_id = v_run.conversation_id or (p_action = 'start' and exists (
      select 1 from public.kael_conversations c
      where c.id = t.conversation_id and c.owner_id = v_actor and c.mode = 'client' and c.deleted_at is null)));
  if not found then return jsonb_build_object('status', 'unavailable'); end if;

  if p_action = 'start' then
    if v_task.version is distinct from p_expected_version then return jsonb_build_object('status', 'stale_draft'); end if;
    v_source := v_task;
    v_request_id := nestscout_private.kael_json_uuid(v_source.artifact #> '{effect_result,resource_id}');
  else
    select * into v_attempt from nestscout_private.kael_pricing_recovery_attempts a where a.task_id = v_task.id;
    if not found then return jsonb_build_object('status', 'unavailable'); end if;
    select * into v_source from public.kael_tasks t where t.id = v_attempt.source_task_id and t.owner_id = v_actor;
    v_request_id := v_attempt.request_id;
  end if;

  select * into v_request from public.service_requests r where r.id = v_request_id and r.owner_id = v_actor for update;
  if not found or v_request.cancelled_at is not null
    or exists (select 1 from public.service_jobs j where j.request_id = v_request.id)
    or v_source.status is distinct from 'completed'
    or v_source.artifact #>> '{effect_result,status}' is distinct from 'succeeded'
    or v_source.artifact #>> '{effect_result,resource_kind}' is distinct from 'service_request'
    or v_source.artifact #>> '{effect_result,resource_id}' is distinct from v_request.id::text
    or jsonb_typeof(v_source.artifact -> 'pricing_recovery') is not distinct from 'object'
    or v_source.artifact #>> '{draft,service_id}' is distinct from v_request.service_id
    or v_source.artifact #>> '{draft,location}' is distinct from v_request.location
    or (v_source.artifact #>> '{draft,description}' is distinct from v_request.description
      and (nullif(v_source.artifact #>> '{draft,preferred_time}', '') is null
        or (v_source.artifact #>> '{draft,description}') || E'\nThời gian mong muốn: '
          || (v_source.artifact #>> '{draft,preferred_time}') is distinct from v_request.description))
    or not exists (
      select 1 from nestscout_private.kael_approvals a where a.id = v_request.submission_key and a.task_id = v_source.id
      and a.owner_id = v_actor and a.tool = 'service_request_submit' and a.status = 'consumed' and a.outcome = 'succeeded'
      and a.result->>'resource_kind' = 'service_request' and a.result->>'resource_id' = v_request.id::text
    ) then return jsonb_build_object('status', 'unavailable'); end if;

  if p_action = 'issue' then
    select * into v_attempt from nestscout_private.kael_pricing_recovery_attempts a where a.task_id = p_task_id for update;
    if v_attempt.quote_id is not null then
      select jsonb_build_object('status', 'proposed', 'quote_id', q.id, 'version', q.version,
        'task', nestscout_private.kael_task_json(v_task)) into v_result
        from public.service_quotes q where q.id = v_attempt.quote_id and q.request_id = v_request.id
          and q.accepted_at is null and q.rejected_at is null and q.expires_at > clock_timestamp()
          and not exists (select 1 from public.service_quotes newer where newer.request_id = q.request_id and newer.version > q.version);
      return coalesce(v_result, jsonb_build_object('status', 'stale_proposal'));
    end if;
  end if;

  if not exists (select 1 from nestscout_private.kael_priced_jobs() j where j.service_id = v_request.service_id) then
    return jsonb_build_object('status', 'unsupported_scope');
  end if;
  if exists (
    select 1 from public.service_quotes q where q.request_id = v_request.id
      and (q.accepted_at is not null or (q.rejected_at is null and q.expires_at > clock_timestamp()))
  ) then return jsonb_build_object('status', 'quoted'); end if;

  if p_action = 'start' then
    select t.* into v_task from nestscout_private.kael_pricing_recovery_attempts a join public.kael_tasks t on t.id = a.task_id
      where a.request_id = v_request.id and t.owner_id = v_actor and t.conversation_id = v_run.conversation_id
      and t.status in ('running', 'waiting_for_input', 'paused')
      order by a.attempt_version desc limit 1;
    if found then return jsonb_build_object('status', 'ready', 'task', nestscout_private.kael_task_json(v_task)); end if;
    if exists (select 1 from nestscout_private.kael_pricing_recovery_attempts a where a.start_run_id = p_run_id)
      or (select count(*) from public.kael_tasks t where t.conversation_id = v_run.conversation_id) >= 50 then
      return jsonb_build_object('status', 'limit');
    end if;
    select coalesce(max(a.attempt_version), 0) + 1 into v_version
      from nestscout_private.kael_pricing_recovery_attempts a where a.request_id = v_request.id;
    insert into public.kael_tasks(conversation_id, owner_id, title, kind, status, summary, artifact)
      values(v_run.conversation_id, v_actor, 'Chuẩn bị báo giá cho yêu cầu đã gửi', 'service_request', 'running',
        'Cần chứng cứ giá mới cho yêu cầu hiện tại. Chưa có báo giá hoặc đặt lịch.',
        jsonb_build_object('effect_required', true, 'draft', jsonb_build_object('description', v_request.description,
          'location', v_request.location, 'service_id', v_request.service_id, 'preferred_time', '', 'missing', '[]'::jsonb),
          'pricing_recovery', jsonb_build_object('request_id', v_request.id, 'attempt_version', v_version))
          || jsonb_strip_nulls(jsonb_build_object('photo_danger', v_source.artifact -> 'photo_danger')))
      returning * into v_task;
    insert into nestscout_private.kael_pricing_recovery_attempts(task_id,source_task_id,request_id,attempt_version,start_run_id)
      values(v_task.id, v_source.id, v_request.id, v_version, v_run.id);
    insert into public.kael_task_events(task_id,owner_id,run_id,event,from_status,to_status,version)
      values(v_task.id,v_actor,v_run.id,'pricing_recovery_started',null,v_task.status,v_task.version);
    return jsonb_build_object('status', 'ready', 'task', nestscout_private.kael_task_json(v_task));
  end if;

  select * into v_task from public.kael_tasks t where t.id = p_task_id and t.owner_id = v_actor
    and t.conversation_id = v_run.conversation_id for update;
  if not found or v_task.status not in ('running', 'waiting_for_input')
    or v_task.version is distinct from p_expected_version
    or v_task.artifact #>> '{draft,description}' is distinct from v_request.description
    or v_task.artifact #>> '{draft,service_id}' is distinct from v_request.service_id
    or v_task.artifact #>> '{draft,location}' is distinct from v_request.location then
    return jsonb_build_object('status', 'stale_draft');
  end if;
  v_offer := v_task.artifact->'price_offer';
  if p_action = 'issue' and (jsonb_typeof(v_offer->'amount_minor') is distinct from 'number'
    or v_offer->>'amount_minor' !~ '^[0-9]{5,9}$') then
    return jsonb_build_object('status', 'proposal_unavailable');
  end if;
  v_research := nestscout_private.kael_json_uuid(case when p_action = 'evidence'
    then v_task.artifact #> '{diagnostic_readiness,research_run_id}' else v_offer->'research_run_id' end);
  select a.market_evidence into v_evidence
    from nestscout_private.kael_pilot_search_attempts a join public.kael_runs r on r.id = a.run_id
    left join nestscout_private.kael_pilot_budgets b on b.id = a.pilot_id
    join auth.users customer on customer.id = v_actor
    where ((a.pilot_id is null and nestscout_private.kael_quote_account(v_actor))
      or (b.stack_id = 'hosted-canary:enrnsldktcgccgsqewqv' and v_actor = any(b.actors)
        and customer.raw_app_meta_data->>'test_role' = 'customer'
        and nullif(customer.raw_app_meta_data->>'test_run','') is not null))
      and a.run_id = v_research and a.actor_id = v_actor and r.conversation_id = v_run.conversation_id
      and a.attempted_at between greatest(v_attempt.started_at, clock_timestamp() - interval '24 hours') and clock_timestamp()
      and a.outcome = 'ok';
  if v_evidence is null then return jsonb_build_object('status', 'fresh_evidence_required'); end if;
  if p_action = 'evidence' then
    return jsonb_build_object('status', 'ready', 'research_run_id', v_research, 'evidence', v_evidence);
  end if;
  begin
    update public.kael_tasks t set status = 'completed', version = t.version + 1, updated_at = clock_timestamp(),
      summary = 'Đã có đề xuất giá, chờ khách chấp nhận rồi mới tìm thợ. Chưa đặt lịch.',
      artifact = t.artifact || jsonb_build_object('effect_result', jsonb_build_object('status', 'succeeded',
        'resource_kind', 'service_request', 'resource_id', v_request.id))
      where t.id = v_task.id;
    v_result := nestscout_private.kael_issue_evidence_quote(v_actor, v_run.id, v_task.id, v_task.version + 1,
      v_request.id, v_research, (v_offer->>'amount_minor')::bigint, v_offer->>'scope', null);
    if v_result->>'status' is distinct from 'proposed' then raise sqlstate 'PRA01'; end if;
    update nestscout_private.kael_pricing_recovery_attempts set quote_id = (v_result->>'quote_id')::uuid
      where task_id = v_task.id;
    insert into public.kael_task_events(task_id,owner_id,run_id,event,from_status,to_status,version)
      values(v_task.id,v_actor,v_run.id,'pricing_recovery_proposed',v_task.status,'completed',v_task.version+1);
  exception when sqlstate 'PRA01' then
    return v_result;
  end;
  return v_result || jsonb_build_object('task', (
    select nestscout_private.kael_task_json(t) from public.kael_tasks t where t.id = v_task.id));
end;
$$;

create or replace function nestscout_private.kael_context_tasks(p_conversation_id uuid, p_mode text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with owned as (
    select t.* from public.kael_tasks t
    join public.kael_conversations c on c.id = t.conversation_id
    where t.owner_id = nestscout_private.kael_actor() and t.conversation_id = p_conversation_id
      and c.mode = p_mode and c.deleted_at is null
  ), current_tasks as (
    select t.* from owned t
    where t.status not in ('completed', 'failed', 'cancelled') or t.updated_at > clock_timestamp() - interval '1 day'
    order by t.updated_at desc, t.id limit 12
  ), recovery_sources as (
    select t.* from public.kael_tasks t
    join public.kael_conversations c on c.id = t.conversation_id and c.owner_id = t.owner_id and c.mode = 'client' and c.deleted_at is null
    join auth.users u on u.id = t.owner_id and (nestscout_private.kael_quote_account(u.id) or (u.raw_app_meta_data->>'test_role' = 'customer'
      and nestscout_private.kael_json_uuid(u.raw_app_meta_data->'test_run') is not null))
    join public.service_requests r on r.id = nestscout_private.kael_json_uuid(t.artifact #> '{effect_result,resource_id}')
      and r.owner_id = t.owner_id and r.cancelled_at is null and exists (select 1 from nestscout_private.kael_priced_jobs() j where j.service_id = r.service_id)
    join nestscout_private.kael_approvals a on a.id = r.submission_key and a.task_id = t.id and a.owner_id = t.owner_id
      and a.tool = 'service_request_submit' and a.status = 'consumed' and a.outcome = 'succeeded'
      and a.result->>'resource_kind' = 'service_request' and a.result->>'resource_id' = r.id::text
    where p_mode = 'client' and t.owner_id = nestscout_private.kael_actor() and t.kind = 'service_request' and t.status = 'completed'
      and exists (select 1 from public.kael_conversations here where here.id = p_conversation_id
        and here.owner_id = t.owner_id and here.mode = 'client' and here.deleted_at is null)
      and (t.conversation_id = p_conversation_id or r.created_at > clock_timestamp() - interval '30 days')
      and t.artifact #>> '{effect_result,status}' = 'succeeded'
      and t.artifact #>> '{effect_result,resource_kind}' = 'service_request'
      and jsonb_typeof(t.artifact -> 'pricing_recovery') is distinct from 'object'
      and not exists (select 1 from current_tasks c where c.id = t.id)
      and not exists (select 1 from public.service_quotes q where q.request_id = r.id
        and (q.accepted_at is not null or (q.rejected_at is null and q.expires_at > clock_timestamp())))
      and not exists (select 1 from public.service_jobs j where j.request_id = r.id)
    order by t.conversation_id = p_conversation_id desc, t.updated_at desc, t.id limit 4
  )
  select coalesce(jsonb_agg(nestscout_private.kael_task_json(t) order by t.updated_at desc, t.id), '[]'::jsonb)
  from (select * from current_tasks union all select * from recovery_sources) t;
$function$;
