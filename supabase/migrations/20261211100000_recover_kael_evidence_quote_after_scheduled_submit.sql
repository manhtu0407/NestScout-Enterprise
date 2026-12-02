create or replace function nestscout_private.kael_issue_evidence_quote(p_actor uuid, p_run_id uuid, p_task_id uuid, p_task_version integer,
  p_request_id uuid, p_research_run_id uuid, p_amount_minor bigint, p_scope text, p_counter_offer jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_run public.kael_runs := nestscout_private.kael_running_run(p_run_id, v_actor);
  v_request public.service_requests;
  v_task public.kael_tasks;
  v_research nestscout_private.kael_pilot_search_attempts;
  v_ready jsonb;
  v_offer jsonb;
  v_counter uuid;
  v_issue uuid;
  v_units integer;
  v_terms text;
  v_case text;
  v_service text;
  v_worker uuid;
  v_quote public.service_quotes;
  v_version integer;
begin
  if v_run.id is null or not nestscout_private.has_consent(v_actor, 'ai_sharing')
    or not exists (
      select 1 from nestscout_private.kael_durable_runs d
      where d.run_id = p_run_id and d.owner_id = v_actor and d.mode = 'client' and d.lease_expires_at > clock_timestamp()
    ) then
    return jsonb_build_object('status', 'unavailable');
  end if;
  select * into v_request from public.service_requests r where r.id = p_request_id and r.owner_id = v_actor for update;
  if not found or v_request.cancelled_at is not null then return jsonb_build_object('status', 'unavailable'); end if;

  select * into v_task from public.kael_tasks t
    where t.id = p_task_id and t.owner_id = v_actor and t.kind = 'service_request' and t.status = 'completed'
      and t.conversation_id = v_run.conversation_id and t.version = p_task_version
    for share;
  if not found or v_task.artifact #>> '{effect_result,status}' is distinct from 'succeeded'
    or v_task.artifact #>> '{effect_result,resource_kind}' is distinct from 'service_request'
    or v_task.artifact #>> '{effect_result,resource_id}' is distinct from p_request_id::text
    or (v_task.artifact #>> '{draft,description}' is distinct from v_request.description and (
      nullif(v_task.artifact #>> '{draft,preferred_time}', '') is null
      or (v_task.artifact #>> '{draft,description}') || E'\nThời gian mong muốn: '
        || (v_task.artifact #>> '{draft,preferred_time}') is distinct from v_request.description
      or not exists (
        select 1 from nestscout_private.kael_approvals a
        where a.id = v_request.submission_key and a.owner_id = v_actor and a.task_id = v_task.id
          and a.tool = 'service_request_submit' and a.status = 'consumed' and a.outcome = 'succeeded'
          and a.result->>'resource_kind' = 'service_request' and a.result->>'resource_id' = p_request_id::text
          and a.args->>'description' = v_task.artifact #>> '{draft,description}'
          and a.args->>'preferred_time' = v_task.artifact #>> '{draft,preferred_time}'
          and a.args->>'location' = v_request.location
      )
    ))
    or v_task.artifact #>> '{draft,location}' is distinct from v_request.location then
    return jsonb_build_object('status', 'stale_draft');
  end if;
  v_ready := v_task.artifact->'diagnostic_readiness';
  v_offer := coalesce(p_counter_offer, v_task.artifact->'price_offer');
  v_counter := nestscout_private.kael_json_uuid(v_offer->'counter_quote_id');
  if p_counter_offer is not null and v_counter is null then
    return jsonb_build_object('status','stale_counter');
  end if;
  v_issue := coalesce(v_counter, p_research_run_id);
  if v_offer->>'kind' is distinct from 'kael_price_proposal'
    or v_offer->'algorithm' is distinct from '"comparable-labor-v1"'::jsonb
    or v_offer->'binding' is distinct from 'false'::jsonb
    or v_offer->'amount_minor' is distinct from to_jsonb(p_amount_minor)
    or v_offer->>'scope' is distinct from p_scope
    or v_offer->>'research_run_id' is distinct from p_research_run_id::text
    or v_offer->>'draft_fingerprint' is distinct from v_ready->>'draft_fingerprint'
    or nullif(v_ready->>'draft_fingerprint','') is null
    or coalesce(char_length(btrim(v_offer->>'rationale')),0) not between 35 and 500 then
    return jsonb_build_object('status','proposal_unavailable');
  end if;
  if v_ready->>'research_run_id' is distinct from p_research_run_id::text
    or v_ready->'market_evidence_persisted' is distinct from 'true'::jsonb
    or v_ready->'comparable_market_evidence' is distinct from 'true'::jsonb then
    return jsonb_build_object('status', 'evidence_unavailable');
  end if;

  select a.* into v_research from nestscout_private.kael_pilot_search_attempts a
    join public.kael_runs r on r.id = a.run_id and r.owner_id = a.actor_id and r.conversation_id = v_run.conversation_id
    join nestscout_private.kael_pilot_budgets b on b.id = a.pilot_id and b.stack_id = 'hosted-canary:enrnsldktcgccgsqewqv'
    where a.run_id = p_research_run_id and a.actor_id = v_actor and a.outcome = 'ok'
      and a.attempted_at between clock_timestamp() - interval '24 hours' and clock_timestamp();
  if not found or v_research.market_evidence->>'kind' is distinct from 'market_estimate'
    or v_research.market_evidence->'binding' is distinct from 'false'::jsonb
    or v_research.market_evidence->>'currency' is distinct from 'VND'
    or v_research.market_evidence->>'scope' is distinct from p_scope
    or v_ready->>'scope' is distinct from p_scope
    or v_research.market_evidence->'units' is distinct from v_ready->'units'
    or jsonb_typeof(v_research.market_evidence->'exclusions') is distinct from 'string'
    or v_research.market_evidence->'min_vnd' is distinct from v_ready->'min_vnd'
    or v_research.market_evidence->'max_vnd' is distinct from v_ready->'max_vnd'
    or v_research.market_evidence->>'perplexity_id' is distinct from v_research.provider_request_id
    or nullif(v_research.provider_request_id,'') is null
    or p_amount_minor is null or p_amount_minor not between 10000 and 100000000
    or v_research.market_evidence->>'formula' is distinct from v_ready->>'price_rule'
    or v_research.market_evidence->>'knowledge_ref' is distinct from v_ready->>'knowledge_ref'
    or v_research.provider_request_id is distinct from v_ready->>'provider_request_id'
    or v_research.market_evidence->>'case_id' is distinct from v_ready->>'case_id' then
    return jsonb_build_object('status', 'evidence_unavailable');
  end if;
  if coalesce(v_ready->>'units','') !~ '^([1-9]|10)$'
    or jsonb_typeof(v_research.market_evidence->'selected') is distinct from 'array'
    or jsonb_typeof(v_offer->'comparable_urls') is distinct from 'array' then
    return jsonb_build_object('status','insufficient_comparables');
  end if;
  v_units := (v_ready->>'units')::integer;
  if (select count(distinct lower(split_part(s->>'url','/',3))) from jsonb_array_elements(v_research.market_evidence->'selected') s
      where v_offer->'comparable_urls' ? (s->>'url') and coalesce(s->>'url','') like 'https://%'
        and case when coalesce(s->>'min_vnd','') ~ '^[0-9]{5,8}$' and coalesce(s->>'max_vnd','') ~ '^[0-9]{5,8}$'
          then p_amount_minor between (s->>'min_vnd')::bigint*v_units and (s->>'max_vnd')::bigint*v_units else false end) < 2 then
    return jsonb_build_object('status','insufficient_comparables');
  end if;
  v_terms := format('%s · %s hạng mục. %s',p_scope,v_units,v_research.market_evidence->>'exclusions');
  v_case := v_ready->>'case_id';
  v_service := case split_part(v_case, '.', 1) when 'air_conditioning' then 'aircon' when 'plumbing' then 'water' end;
  if v_service is null or v_request.service_id is distinct from v_service
    or not exists (
      select 1 from public.kael_knowledge_sources k
      where k.source_id = v_case and k.source_kind = 'synthetic_case' and k.is_current and k.publication = 'published'
        and k.effective_at <= clock_timestamp() and (k.expires_at is null or k.expires_at > clock_timestamp())
        and v_ready->>'knowledge_ref' = 'kael:' || k.source_id || '@' || k.revision::text || '#' || k.content_hash
    ) then
    return jsonb_build_object('status', 'stale_evidence');
  end if;

  select * into v_quote from public.service_quotes q where q.request_id = p_request_id and q.issue_key = v_issue;
  if found then
    if v_quote.basis <> 'kael_evidence' or v_quote.amount_minor <> p_amount_minor or v_quote.scope <> v_terms
      or v_quote.rejected_at is not null or v_quote.expires_at <= clock_timestamp()
      or exists (select 1 from public.service_quotes q where q.request_id = p_request_id and q.version > v_quote.version) then
      return jsonb_build_object('status', 'stale_proposal');
    end if;
    return jsonb_build_object('status', 'proposed', 'quote_id', v_quote.id, 'version', v_quote.version);
  end if;
  if exists (select 1 from public.service_quotes q where q.request_id = p_request_id and q.accepted_at is not null)
    or exists (select 1 from public.service_jobs j where j.request_id = p_request_id) then
    return jsonb_build_object('status', 'unavailable');
  end if;

  if v_counter is not null and not exists (
    select 1 from public.service_quotes q join nestscout_private.service_quote_scope_reviews s on s.quote_id=q.id
    where q.id=v_counter and q.request_id=p_request_id and q.basis='kael_evidence' and q.scope=v_terms
      and q.accepted_at is null and q.rejected_at is null and s.decision='countered' and s.counter_amount_minor=p_amount_minor
      and q.expires_at > clock_timestamp() and s.attested_terms=nestscout_private.kael_quote_terms(q)
      and not exists (select 1 from public.service_quotes newer where newer.request_id=q.request_id and newer.version>q.version)
  ) then return jsonb_build_object('status','stale_counter'); end if;

  select p.worker_id into v_worker from public.worker_public_profiles p
    join auth.users w on w.id = p.worker_id and w.raw_app_meta_data->>'test_role' = 'worker'
    join auth.users c on c.id = v_actor and c.raw_app_meta_data->>'test_role' = 'customer'
      and c.raw_app_meta_data->>'test_run' = w.raw_app_meta_data->>'test_run'
    where p.worker_id <> v_actor and v_service = any(p.service_ids) and nestscout_private.fixture_worker_dispatchable(p.worker_id)
      and (v_counter is null or exists (select 1 from nestscout_private.service_quote_scope_reviews s where s.quote_id=v_counter and s.worker_id=p.worker_id))
      and not exists (
        select 1 from nestscout_private.service_quote_scope_reviews s
        join public.service_quotes q on q.id = s.quote_id and q.request_id = p_request_id
        where s.worker_id = p.worker_id and s.decision = 'declined'
      )
    order by p.worker_id limit 1;
  if not found then return jsonb_build_object('status', 'no_eligible_reviewer'); end if;

  select coalesce(max(q.version),0)+1 into v_version from public.service_quotes q where q.request_id = p_request_id;
  insert into public.service_quotes(request_id, version, scope, amount_minor, currency, expires_at, basis, issue_key, price_provenance)
    values(p_request_id, v_version, v_terms, p_amount_minor, 'VND',
      least(clock_timestamp()+interval '12 hours', v_research.attempted_at+interval '24 hours'),
      'kael_evidence', v_issue, v_research.market_evidence || jsonb_build_object('proposal', v_offer))
    returning * into v_quote;
  insert into nestscout_private.service_quote_scope_reviews(quote_id, worker_id, attested_terms)
    values(v_quote.id, v_worker, nestscout_private.kael_quote_terms(v_quote));
  return jsonb_build_object('status', 'proposed', 'quote_id', v_quote.id, 'version', v_quote.version);
end;
$$;

create or replace function nestscout_private.kael_conversation_snapshot(p_mode text, p_conversation_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_actor();
  v_conversation uuid;
  v_busy boolean;
  v_approvals jsonb;
begin
  if p_mode is null or p_mode not in ('client', 'worker') then
    raise exception using errcode = '22023', message = 'invalid mode';
  end if;
  if p_conversation_id is null then
    select c.id into v_conversation from public.kael_conversations c
      where c.owner_id = v_actor and c.mode = p_mode and c.deleted_at is null and c.archived_at is null
      order by c.updated_at desc limit 1;
  else
    select c.id into v_conversation from public.kael_conversations c
      where c.id = p_conversation_id and c.owner_id = v_actor and c.mode = p_mode and c.deleted_at is null;
    if v_conversation is null then
      raise exception using errcode = '22023', message = 'conversation unavailable';
    end if;
  end if;
  select coalesce(jsonb_agg(x.item order by x.created_at), '[]'::jsonb) into v_approvals from (
    select a.created_at, jsonb_build_object('id', a.id, 'task_id', a.task_id, 'tool', a.tool, 'summary', case when a.status = 'consumed' and a.outcome = 'succeeded' then 'đề xuất báo giá' else a.summary end, 'details', a.details,
      'fingerprint', a.fingerprint, 'kind', case when a.status = 'pending' then 'confirm' else 'reconcile' end,
      'expires_at', case when a.status = 'pending' then a.expires_at end) as item
    from nestscout_private.kael_approvals a
    join public.kael_tasks t on t.id = a.task_id and t.owner_id = v_actor
    join public.kael_conversations c on c.id = t.conversation_id and c.owner_id = v_actor
    where a.owner_id = v_actor and c.mode = p_mode
      and ((a.status = 'pending' and t.conversation_id = v_conversation and a.expires_at > clock_timestamp()
          and t.status = 'waiting_for_approval' and t.version = a.task_version)
        or (a.status = 'consumed' and (a.outcome is null or a.outcome = 'uncertain')
          and not nestscout_private.kael_effect_in_flight(a.effect_run_id, null)
          and t.status in ('running', 'paused', 'waiting_for_input', 'cancelled', 'failed'))
        or (p_mode = 'client' and a.tool = 'service_request_submit' and a.status = 'consumed' and a.outcome = 'succeeded'
          and t.conversation_id = v_conversation and t.status = 'completed'
          and t.artifact #>> '{price_offer,kind}' = 'kael_price_proposal'
          and t.artifact #>> '{effect_result,status}' = 'succeeded'
          and t.artifact #>> '{effect_result,resource_kind}' = 'service_request'
          and a.result->>'resource_kind' = 'service_request'
          and a.result->>'resource_id' = t.artifact #>> '{effect_result,resource_id}'
          and exists (
            select 1 from public.service_requests r
            join nestscout_private.kael_pilot_search_attempts p on p.run_id =
              nestscout_private.kael_json_uuid(t.artifact #> '{price_offer,research_run_id}') and p.actor_id = v_actor
            where r.id = nestscout_private.kael_json_uuid(a.result->'resource_id') and r.owner_id = v_actor
              and r.submission_key = a.id and r.cancelled_at is null
              and p.outcome = 'ok' and p.attempted_at between clock_timestamp() - interval '24 hours' and clock_timestamp()
              and not exists (select 1 from public.service_quotes q where q.request_id = r.id)
          )))
    order by (a.status = 'consumed') desc, a.created_at
    limit 12
  ) x;
  if v_conversation is null then
    return jsonb_build_object('conversation_id', null, 'busy', false, 'messages', '[]'::jsonb, 'tasks', '[]'::jsonb, 'approvals', v_approvals);
  end if;
  v_busy := exists (select 1 from public.kael_runs r where r.conversation_id = v_conversation and r.status = 'running'
    and r.started_at > clock_timestamp() - interval '3 minutes');
  return jsonb_build_object(
    'conversation_id', v_conversation,
    'busy', v_busy,
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'role', m.role, 'content', m.content, 'status', m.status, 'created_at', m.created_at) order by m.seq), '[]'::jsonb)
      from (select * from public.kael_messages x where x.conversation_id = v_conversation and x.owner_id = v_actor order by x.seq desc limit 60) m),
    'tasks', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'kind', t.kind, 'status', t.status, 'version', t.version, 'summary', t.summary)
      order by t.updated_at), '[]'::jsonb)
      from (select * from public.kael_tasks x where x.conversation_id = v_conversation and x.owner_id = v_actor order by x.updated_at desc limit 12) t),
    'approvals', v_approvals
  );
end;
$$;
