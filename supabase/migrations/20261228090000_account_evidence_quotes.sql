alter table nestscout_private.kael_intelligence_policy
  add column account_quotes_enabled boolean not null default false;

create function nestscout_private.kael_ordinary_account(p_actor uuid)
returns boolean language sql stable set search_path = ''
as $$
  select exists (
    select 1 from auth.users u
    where u.id = p_actor and not coalesce(u.is_anonymous,false) and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= statement_timestamp())
      and not (coalesce(u.raw_app_meta_data,'{}'::jsonb) ?| array['test_run','test_role'])
  );
$$;
revoke all on function nestscout_private.kael_ordinary_account(uuid) from public, anon, authenticated, service_role;

create function nestscout_private.kael_quote_account(p_actor uuid)
returns boolean language sql stable set search_path = ''
as $$
  select nestscout_private.kael_ordinary_account(p_actor) and exists (
    select 1 from nestscout_private.kael_intelligence_policy where id and enabled and account_quotes_enabled
  );
$$;
revoke all on function nestscout_private.kael_quote_account(uuid) from public, anon, authenticated, service_role;

create or replace function nestscout_private.kael_edge_start_account_run(p_actor uuid, p_request_id uuid,
  p_conversation_id uuid, p_mode text, p_user_text text, p_holder text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_policy nestscout_private.kael_intelligence_policy;
  v_started jsonb;
  v_charged bigint;
begin
  if p_holder is null or p_holder !~ '^edge-[a-f0-9-]{36}$' then
    return jsonb_build_object('status','invalid');
  end if;
  select * into v_policy from nestscout_private.kael_intelligence_policy where id;
  if not found or not v_policy.enabled then
    return jsonb_build_object('status','unavailable');
  end if;
  if not nestscout_private.has_consent(v_actor,'ai_sharing') then
    return jsonb_build_object('status','consent_required');
  end if;
  v_started := nestscout_private.kael_edge_begin_run(v_actor,p_request_id,p_conversation_id,p_mode,p_user_text,p_holder);
  if v_started->>'status'='started' then
    select u.charged_tokens into v_charged from nestscout_private.kael_account_token_usage u
      where u.actor_id=v_actor and u.month=nestscout_private.kael_quota_month(clock_timestamp());
    return v_started || jsonb_build_object('account_quotes_enabled',nestscout_private.kael_quote_account(v_actor),
      'quota_exhausted', coalesce(v_charged,0) >= v_policy.monthly_token_limit);
  end if;
  return v_started;
end;
$$;

create function nestscout_private.kael_quote_pair(p_customer uuid, p_worker uuid)
returns boolean language sql stable set search_path = ''
as $$
  select (nestscout_private.kael_ordinary_account(p_customer) and nestscout_private.kael_ordinary_account(p_worker))
    or exists (
      select 1 from auth.users c join auth.users w on w.id = p_worker
      where c.id = p_customer and c.raw_app_meta_data->>'test_role' = 'customer'
        and w.raw_app_meta_data->>'test_role' = 'worker'
        and nullif(c.raw_app_meta_data->>'test_run','') = w.raw_app_meta_data->>'test_run'
    );
$$;
revoke all on function nestscout_private.kael_quote_pair(uuid,uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION nestscout_private.kael_evidence_reviewer(p_actor uuid, p_service text, p_request_id uuid, p_counter uuid, p_exclude uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.worker_id from public.worker_public_profiles p
  where nestscout_private.kael_quote_pair(p_actor,p.worker_id)
      and p.worker_id <> p_actor and p.worker_id is distinct from p_exclude and p_service = any(p.service_ids)
      and nestscout_private.fixture_worker_dispatchable(p.worker_id)
      and (p_counter is not null or nestscout_private.worker_covers_request(p.worker_id, p_request_id))
      and (p_counter is null or exists (select 1 from nestscout_private.service_quote_scope_reviews s where s.quote_id = p_counter and s.worker_id = p.worker_id))
      and not exists (
        select 1 from nestscout_private.service_quote_scope_reviews s
        join public.service_quotes q on q.id = s.quote_id and q.request_id = p_request_id
        where s.worker_id = p.worker_id and s.decision = 'declined'
      )
    order by p.worker_id limit 1;
$function$;

CREATE OR REPLACE FUNCTION nestscout_private.dispatch_request(p_request_id uuid, p_quote_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_settings nestscout_private.auto_dispatch_settings%rowtype;
  v_request public.service_requests%rowtype;
  v_round integer;
  v_worker uuid;
  v_signer uuid;
  v_handoff boolean := p_reason <> 'quote_accepted';
  v_basis text;
  v_invitation uuid;
  v_invited integer := 0;
  v_automatic_used integer;
  v_manual_used integer;
  v_retry_at timestamptz;
  v_outcome text;
  v_customer_started boolean := p_reason in ('manual_retry', 'recovery');
  v_label text;
begin
  if p_reason is null or p_reason not in ('quote_accepted', 'declined', 'expired', 'manual_retry', 'recovery', 'worker_released') then
    raise exception using errcode = '22023', message = 'invalid dispatch reason';
  end if;
  select * into v_settings from nestscout_private.auto_dispatch_settings;
  select * into v_request from public.service_requests r where r.id = p_request_id for update;
  if not found or not exists (select 1 from public.service_quotes q
    where q.id = p_quote_id and q.request_id = p_request_id and q.accepted_at is not null) then
    return jsonb_build_object('outcome', 'invalid_request');
  end if;
  select q.basis into v_basis from public.service_quotes q where q.id=p_quote_id;
  if v_basis = 'kael_evidence' then
    if not exists (select 1 from nestscout_private.booking_v3_settings where singleton and not enabled) then
      return jsonb_build_object('outcome','dispatch_disabled');
    end if;
    update nestscout_private.service_quote_reviewer_handoffs set state = 'expired', resolved_at = clock_timestamp()
      where quote_id = p_quote_id and state = 'pending' and expires_at <= clock_timestamp();
    select s.worker_id into v_signer from nestscout_private.service_quote_scope_reviews s
      where s.quote_id=p_quote_id and nestscout_private.kael_quote_attested(s.quote_id,s.worker_id,true);
    if v_signer is null then
      select s.worker_id into v_signer from nestscout_private.service_quote_scope_reviews s
        where s.quote_id=p_quote_id and nestscout_private.kael_quote_attested(s.quote_id,s.worker_id,false)
          and exists (select 1 from nestscout_private.service_quote_reviewer_handoffs h where h.quote_id=s.quote_id);
    end if;
    if v_signer is null then return jsonb_build_object('outcome','invalid_request'); end if;
  elsif not v_settings.enabled then
    return jsonb_build_object('outcome', 'dispatch_disabled');
  end if;
  if v_request.cancelled_at is not null then
    return jsonb_build_object('outcome', 'cancelled');
  end if;
  if exists (select 1 from public.service_jobs j where j.request_id = p_request_id) then
    return jsonb_build_object('outcome', 'already_assigned');
  end if;
  if v_request.service_id is null then
    return jsonb_build_object('outcome', 'needs_service');
  end if;
  if exists (select 1 from nestscout_private.service_quote_reviewer_handoffs h
    where h.quote_id = p_quote_id and h.state = 'pending') then
    return jsonb_build_object('outcome', 'already_searching');
  end if;
  update public.service_invitations set state = 'expired'
    where request_id = p_request_id and state = 'open' and expires_at <= clock_timestamp();
  if exists (select 1 from public.service_invitations i
    where i.request_id = p_request_id and i.state = 'open' and i.expires_at > clock_timestamp()) then
    return jsonb_build_object('outcome', 'already_searching');
  end if;
  select coalesce(max(d.round), 0) + 1,
    count(*) filter (where d.reason not in ('manual_retry', 'worker_released') and d.outcome <> 'limit_reached'),
    count(*) filter (where d.reason = 'manual_retry' and d.outcome = 'invited'),
    greatest(max(d.created_at) filter (where d.outcome = 'invited') + make_interval(mins => v_settings.retry_cooldown_minutes),
      max(d.created_at) filter (where d.outcome = 'no_eligible_worker' and d.reason in ('manual_retry', 'recovery'))
        + make_interval(secs => v_settings.empty_retry_cooldown_seconds))
    into v_round, v_automatic_used, v_manual_used, v_retry_at
    from public.service_dispatch_rounds d where d.request_id = p_request_id;
  if v_customer_started then
    if p_reason = 'manual_retry' and v_manual_used >= v_settings.max_manual_retries then
      return jsonb_build_object('outcome', 'limit_reached');
    end if;
    if v_retry_at is not null and v_retry_at > clock_timestamp() then
      return jsonb_build_object('outcome', 'cooldown', 'next_retry_at', v_retry_at);
    end if;
  end if;
  v_label := left(btrim(split_part(btrim(v_request.description), E'\n', 1)), 48);
  if not v_customer_started and p_reason <> 'worker_released' and v_automatic_used >= v_settings.max_rounds then
    insert into public.service_dispatch_rounds (request_id, quote_id, round, invited_count, reason, outcome)
      values (p_request_id, p_quote_id, v_round, 0, p_reason, 'limit_reached');
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      values (v_request.owner_id, 'dispatch_exhausted', p_request_id, 'Đã hết lượt tìm thợ tự động',
        'Yêu cầu “' || coalesce(v_label, '') || '” đã hết lượt tìm thợ tự động. Bạn có thể mời lại hoặc hủy trong Yêu cầu của tôi.');
    return jsonb_build_object('outcome', 'limit_reached', 'round', v_round, 'invited', 0);
  end if;
  for v_worker in
    select p.worker_id from public.worker_public_profiles p
    where (v_signer is null
      or (p.worker_id=v_signer and nestscout_private.kael_quote_attested(p_quote_id,p.worker_id,true))
      or (v_handoff and nestscout_private.kael_quote_pair(v_request.owner_id,p.worker_id)))
      and not exists (select 1 from nestscout_private.service_quote_reviewer_handoffs h
        where h.quote_id = p_quote_id and p.worker_id in (h.from_worker_id, h.to_worker_id))
      and v_request.service_id = any (p.service_ids)
      and p.worker_id <> v_request.owner_id
      and (p.worker_id is not distinct from v_signer or nestscout_private.worker_covers_request(p.worker_id, p_request_id))
      and nestscout_private.fixture_worker_dispatchable(p.worker_id)
      and nestscout_private.worker_unavailable_reason(p.worker_id, p_request_id) is null
      and not exists (select 1 from public.service_invitations i
        where i.request_id = p_request_id and i.worker_id = p.worker_id
          and (i.state in ('open', 'accepted')
            or (i.state = 'cancelled' and i.closed_reason is distinct from 'superseded')
            or (i.state = 'declined' and coalesce(i.resolved_at, i.created_at) > clock_timestamp() - make_interval(mins => v_settings.reinvite_declined_after_minutes))
            or (i.state = 'expired' and i.expires_at > clock_timestamp() - make_interval(mins => v_settings.reinvite_expired_after_minutes))))
      and (select count(*) from public.service_invitations i where i.request_id = p_request_id and i.worker_id = p.worker_id) < v_settings.max_invites_per_worker
    order by (select count(*) from public.service_invitations i where i.request_id = p_request_id and i.worker_id = p.worker_id),
      (select count(*) from public.service_jobs j where j.worker_id = p.worker_id and j.stage not in ('submitted', 'completed')),
      p.worker_id
    limit case when v_signer is null then v_settings.max_invites else 1 end
  loop
    exit when exists (select 1 from public.service_jobs j where j.request_id = p_request_id);
    if v_signer is not null and v_worker is distinct from v_signer then
      insert into nestscout_private.service_quote_reviewer_handoffs
        (quote_id, request_id, from_worker_id, to_worker_id, reason, from_decision, from_decided_at, from_attested_terms, state, expires_at)
        select s.quote_id, p_request_id, s.worker_id, v_worker, p_reason, s.decision, s.decided_at, s.attested_terms, 'pending',
          clock_timestamp() + make_interval(mins => v_settings.offer_minutes)
        from nestscout_private.service_quote_scope_reviews s where s.quote_id = p_quote_id;
      update nestscout_private.service_quote_scope_reviews
        set worker_id = v_worker, decision = null, decided_at = null, counter_amount_minor = null, counter_reason = null
        where quote_id = p_quote_id;
      v_signer := v_worker;
      v_invited := v_invited + 1;
      continue;
    end if;
    insert into public.service_invitations (request_id, quote_id, worker_id, expires_at)
      values (p_request_id, p_quote_id, v_worker, clock_timestamp() + make_interval(mins => v_settings.offer_minutes))
      returning id into v_invitation;
    v_invited := v_invited + 1;
    if v_signer is null then perform nestscout_private.auto_accept_invitation(v_invitation); end if;
  end loop;
  v_outcome := case when v_invited > 0 then 'invited' else 'no_eligible_worker' end;
  insert into public.service_dispatch_rounds (request_id, quote_id, round, invited_count, reason, outcome)
    values (p_request_id, p_quote_id, v_round, v_invited, p_reason, v_outcome);
  if v_invited = 0 and not v_customer_started and p_reason <> 'worker_released' then
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      values (v_request.owner_id, 'dispatch_exhausted', p_request_id, 'Chưa có thợ nhận việc',
        'Yêu cầu “' || coalesce(v_label, '') || '” chưa có thợ nhận. Bạn có thể mời lại hoặc hủy trong Yêu cầu của tôi.');
  end if;
  return jsonb_build_object('outcome', v_outcome, 'round', v_round, 'invited', v_invited);
end;
$function$;

CREATE OR REPLACE FUNCTION nestscout_private.kael_issue_evidence_quote(p_actor uuid, p_run_id uuid, p_task_id uuid, p_task_version integer, p_request_id uuid, p_research_run_id uuid, p_amount_minor bigint, p_scope text, p_counter_offer jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_job record;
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
    left join nestscout_private.kael_pilot_budgets b on b.id = a.pilot_id
    join auth.users customer on customer.id = v_actor
    where ((a.pilot_id is null and nestscout_private.kael_quote_account(v_actor))
      or (b.stack_id = 'hosted-canary:enrnsldktcgccgsqewqv' and v_actor = any(b.actors)
        and customer.raw_app_meta_data->>'test_role' = 'customer'
        and nullif(customer.raw_app_meta_data->>'test_run','') is not null))
      and a.run_id = p_research_run_id and a.actor_id = v_actor and a.outcome = 'ok'
      and a.attempted_at between clock_timestamp() - interval '24 hours' and clock_timestamp();
  if not found or v_research.market_evidence->>'kind' is distinct from 'market_estimate'
    or v_research.market_evidence->'binding' is distinct from 'false'::jsonb
    or v_research.market_evidence->>'currency' is distinct from 'VND'
    or v_research.market_evidence->>'scope' is distinct from p_scope
    or v_ready->>'scope' is distinct from p_scope
    or v_research.market_evidence->'units' is distinct from v_ready->'units'
    or v_research.market_evidence->>'variant' is distinct from v_ready->>'variant'
    or char_length(coalesce(v_research.market_evidence->>'variant','')) > 40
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
  v_case := v_ready->>'case_id';
  select * into v_job from nestscout_private.kael_priced_jobs() j where j.case_id = v_case;
  if v_job.case_id is null or v_request.service_id is distinct from v_job.service_id then
    return jsonb_build_object('status', 'stale_evidence');
  end if;
  if not (case when coalesce(v_ready->>'units','') ~ '^[1-9][0-9]{0,2}$'
      then (v_ready->>'units')::integer between v_job.min_units and v_job.max_units else false end)
    or jsonb_typeof(v_research.market_evidence->'selected') is distinct from 'array'
    or jsonb_typeof(v_offer->'comparable_urls') is distinct from 'array' then
    return jsonb_build_object('status','insufficient_comparables');
  end if;
  v_units := (v_ready->>'units')::integer;
  if (select count(distinct lower(split_part(s->>'url','/',3))) from jsonb_array_elements(v_research.market_evidence->'selected') s
      where v_offer->'comparable_urls' ? (s->>'url') and coalesce(s->>'url','') like 'https://%'
        and case when coalesce(s->>'min_vnd','') ~ '^[0-9]{4,8}$' and coalesce(s->>'max_vnd','') ~ '^[0-9]{4,8}$'
          then (s->>'min_vnd')::bigint >= v_job.min_unit_vnd and (s->>'max_vnd')::bigint <= v_job.max_unit_vnd
            and p_amount_minor between (s->>'min_vnd')::bigint*v_units and (s->>'max_vnd')::bigint*v_units else false end) < 2 then
    return jsonb_build_object('status','insufficient_comparables');
  end if;
  v_terms := format('%s%s · %s %s. %s',p_scope,' (' || (v_research.market_evidence->>'variant') || ')',v_units,v_job.unit_name,
    v_research.market_evidence->>'exclusions');
  if not exists (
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

  v_worker := nestscout_private.kael_evidence_reviewer(v_actor, v_job.service_id, p_request_id, v_counter, null);
  if v_worker is null then return jsonb_build_object('status', 'no_eligible_reviewer'); end if;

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
$function$;

CREATE OR REPLACE FUNCTION nestscout_private.kael_pricing_recovery(p_actor uuid, p_run_id uuid, p_task_id uuid, p_action text, p_expected_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  select * into v_task from public.kael_tasks t where t.id = p_task_id and t.owner_id = v_actor
    and t.conversation_id = v_run.conversation_id and t.kind = 'service_request';
  if not found then return jsonb_build_object('status', 'unavailable'); end if;

  if p_action = 'start' then
    if v_task.version is distinct from p_expected_version then return jsonb_build_object('status', 'stale_draft'); end if;
    v_source := v_task;
    v_request_id := nestscout_private.kael_json_uuid(v_source.artifact #> '{effect_result,resource_id}');
  else
    select * into v_attempt from nestscout_private.kael_pricing_recovery_attempts a where a.task_id = v_task.id;
    if not found then return jsonb_build_object('status', 'unavailable'); end if;
    select * into v_source from public.kael_tasks t where t.id = v_attempt.source_task_id and t.owner_id = v_actor
      and t.conversation_id = v_run.conversation_id;
    v_request_id := v_attempt.request_id;
  end if;

  select * into v_request from public.service_requests r where r.id = v_request_id and r.owner_id = v_actor for update;
  if not found or v_request.cancelled_at is not null
    or exists (select 1 from public.service_jobs j where j.request_id = v_request.id)
    or v_source.status is distinct from 'completed'
    or v_source.artifact #>> '{effect_result,status}' is distinct from 'succeeded'
    or v_source.artifact #>> '{effect_result,resource_kind}' is distinct from 'service_request'
    or v_source.artifact #>> '{effect_result,resource_id}' is distinct from v_request.id::text
    or v_source.artifact #> '{price_offer,kind}' is not null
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
      if exists (select 1 from nestscout_private.service_quote_scope_reviews r
        where r.quote_id = v_attempt.quote_id and r.decision = 'declined') then
        return jsonb_build_object('status', 'worker_declined');
      end if;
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
  if exists (select 1 from public.service_quotes q where q.request_id = v_request.id) then
    return jsonb_build_object('status', 'unavailable');
  end if;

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
      summary = 'Đề xuất giá chờ thợ xem xét. Chưa đặt lịch.',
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
$function$;

CREATE OR REPLACE FUNCTION nestscout_private.kael_conversation_snapshot(p_mode text, p_conversation_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
            join public.kael_runs research on research.id = p.run_id and research.owner_id = v_actor
              and research.conversation_id = t.conversation_id
            left join nestscout_private.kael_pilot_budgets b on b.id = p.pilot_id
    join auth.users customer on customer.id = v_actor
    where ((p.pilot_id is null and nestscout_private.kael_quote_account(v_actor))
      or (b.stack_id = 'hosted-canary:enrnsldktcgccgsqewqv' and v_actor = any(b.actors)
        and customer.raw_app_meta_data->>'test_role' = 'customer'
        and nullif(customer.raw_app_meta_data->>'test_run','') is not null))
      and r.id = nestscout_private.kael_json_uuid(a.result->'resource_id') and r.owner_id = v_actor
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
$function$;

CREATE OR REPLACE FUNCTION nestscout_private.kael_context_tasks(p_conversation_id uuid, p_mode text)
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
    select t.* from owned t
    join auth.users u on u.id = t.owner_id and (nestscout_private.kael_quote_account(t.owner_id) or (u.raw_app_meta_data->>'test_role' = 'customer'
      and nestscout_private.kael_json_uuid(u.raw_app_meta_data->'test_run') is not null))
    join public.service_requests r on r.id = nestscout_private.kael_json_uuid(t.artifact #> '{effect_result,resource_id}')
      and r.owner_id = t.owner_id and r.cancelled_at is null and exists (select 1 from nestscout_private.kael_priced_jobs() j where j.service_id = r.service_id)
    join nestscout_private.kael_approvals a on a.id = r.submission_key and a.task_id = t.id and a.owner_id = t.owner_id
      and a.tool = 'service_request_submit' and a.status = 'consumed' and a.outcome = 'succeeded'
      and a.result->>'resource_kind' = 'service_request' and a.result->>'resource_id' = r.id::text
    where p_mode = 'client' and t.kind = 'service_request' and t.status = 'completed'
      and t.artifact #>> '{effect_result,status}' = 'succeeded'
      and t.artifact #>> '{effect_result,resource_kind}' = 'service_request'
      and t.artifact #> '{price_offer,kind}' is null
      and not exists (select 1 from current_tasks c where c.id = t.id)
      and not exists (select 1 from public.service_quotes q where q.request_id = r.id)
      and not exists (select 1 from public.service_jobs j where j.request_id = r.id)
    order by t.updated_at desc, t.id limit 4
  )
  select coalesce(jsonb_agg(nestscout_private.kael_task_json(t) order by t.updated_at desc, t.id), '[]'::jsonb)
  from (select * from current_tasks union all select * from recovery_sources) t;
$function$;
