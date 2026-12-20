alter table nestscout_private.kael_pilot_search_attempts
  add column followups smallint not null default 0 check (followups between 0 and 2),
  add column followup_open boolean not null default false;

create or replace function nestscout_private.kael_pilot_search(p_actor uuid, p_pilot uuid, p_run_id uuid, p_action text,
  p_outcome text default null, p_provider_request_id text default null, p_evidence jsonb default null)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_budget nestscout_private.kael_pilot_budgets;
  v_cap bigint;
  v_text_spend bigint;
begin
  if not nestscout_private.kael_lease_ok(p_run_id)
    or not exists (
      select 1 from public.kael_runs r join nestscout_private.kael_durable_runs d on d.run_id = r.id
      where r.id = p_run_id and r.owner_id = v_actor and r.status = 'running' and d.lease_expires_at > clock_timestamp()
    ) then
    return false;
  end if;

  select * into v_budget from nestscout_private.kael_pilot_budgets where id = p_pilot for update;
  if not found or v_budget.stack_id <> 'hosted-canary:enrnsldktcgccgsqewqv' or not v_actor = any(v_budget.actors) then
    return false;
  end if;

  if p_action in ('reserve', 'follow') then
    if not v_budget.enabled or v_budget.halted or v_budget.expires_at <= clock_timestamp()
      or v_budget.rates_checked_at not between clock_timestamp() - interval '24 hours' and clock_timestamp()
      or not nestscout_private.has_consent(v_actor, 'ai_sharing')
      or v_budget.search_attempts_used >= v_budget.search_max_attempts then
      return false;
    end if;
    if p_action = 'reserve' then
      insert into nestscout_private.kael_pilot_search_attempts(run_id, pilot_id, actor_id)
        values(p_run_id, p_pilot, v_actor) on conflict (run_id) do nothing;
      if not found then return false; end if;
      update nestscout_private.kael_pilot_budgets set search_attempts_used = search_attempts_used + 1 where id = p_pilot;
      return true;
    end if;
    select b.cap_micro_usd into v_cap from nestscout_private.kael_pilot_effective_budget b where b.id = p_pilot;
    select coalesce(sum(coalesce(c.estimated_micro_usd, c.reserved_micro_usd)), 0)
      into v_text_spend from nestscout_private.kael_pilot_calls c where c.pilot_id = p_pilot;
    if v_cap is null or v_budget.native_charged_micro_usd + v_text_spend + 5000::bigint * (v_budget.search_attempts_used + 1) > v_cap then
      return false;
    end if;
    update nestscout_private.kael_pilot_search_attempts
      set followups = followups + 1, followup_open = true
      where run_id = p_run_id and actor_id = v_actor and pilot_id = p_pilot and outcome = 'ok' and market_evidence is null
        and not followup_open and followups < 2;
    if not found then return false; end if;
    update nestscout_private.kael_pilot_budgets set search_attempts_used = search_attempts_used + 1 where id = p_pilot;
    return true;
  end if;
  return nestscout_private.kael_search_attempt_finish(v_actor, p_pilot, p_run_id, p_action, p_outcome, p_provider_request_id, p_evidence);
end;
$$;

create or replace function nestscout_private.kael_search_attempt_finish(p_actor uuid, p_pilot uuid, p_run_id uuid, p_action text,
  p_outcome text, p_provider_request_id text, p_evidence jsonb)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if p_action = 'complete' then
    if p_outcome is null or p_outcome not in ('ok', 'auth', 'rate_limit', 'server', 'network', 'invalid_response', 'sensitive_query')
      or (p_outcome = 'ok' and coalesce(p_provider_request_id, '') !~ '^[a-zA-Z0-9_-]{1,80}$')
      or (p_outcome <> 'ok' and p_provider_request_id is not null) then
      return false;
    end if;
    update nestscout_private.kael_pilot_search_attempts
      set followup_open = false,
        outcome = case when followup_open and p_outcome <> 'ok' then outcome else p_outcome end,
        provider_request_id = case when followup_open and p_outcome <> 'ok' then provider_request_id else p_provider_request_id end
      where run_id = p_run_id and actor_id = p_actor and pilot_id is not distinct from p_pilot and (outcome is null or followup_open);
    return found;
  elsif p_action = 'record' then
    if p_evidence is null or p_evidence->'binding' is distinct from 'false'::jsonb
      or p_evidence->'production_price_verified' is distinct from 'false'::jsonb
      or p_evidence->'quote_created' is distinct from 'false'::jsonb
      or coalesce(p_evidence->>'kind', '') not in ('market_estimate', 'insufficient') then
      return false;
    end if;
    if not exists (
      select 1 from public.kael_knowledge_sources k
      where k.source_id = p_evidence->>'case_id' and k.source_kind = 'synthetic_case'
        and k.is_current and k.publication = 'published' and k.effective_at <= clock_timestamp()
        and (k.expires_at is null or k.expires_at > clock_timestamp())
        and p_evidence->>'knowledge_ref' = 'kael:' || k.source_id || '@' || k.revision::text || '#' || k.content_hash
    ) then
      return false;
    end if;
    update nestscout_private.kael_pilot_search_attempts
      set market_evidence = p_evidence
      where run_id = p_run_id and actor_id = p_actor and pilot_id is not distinct from p_pilot and outcome = 'ok'
        and not followup_open
        and provider_request_id = p_evidence->>'perplexity_id' and (market_evidence is null or market_evidence = p_evidence);
    return found;
  end if;
  return false;
end;
$$;

create or replace function nestscout_private.kael_account_search(p_actor uuid, p_run_id uuid, p_action text,
  p_outcome text default null, p_provider_request_id text default null, p_evidence jsonb default null)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_policy nestscout_private.kael_intelligence_policy;
  v_conversation uuid;
begin
  select r.conversation_id into v_conversation from public.kael_runs r
    join nestscout_private.kael_durable_runs d on d.run_id = r.id
    where r.id = p_run_id and r.owner_id = v_actor and r.status = 'running' and d.lease_expires_at > clock_timestamp();
  if v_conversation is null or not nestscout_private.kael_lease_ok(p_run_id) then
    return false;
  end if;
  select * into v_policy from nestscout_private.kael_intelligence_policy where id;
  if not found or not v_policy.enabled then return false; end if;

  if p_action in ('reserve', 'follow') then
    if not nestscout_private.has_consent(v_actor, 'ai_sharing') then return false; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael-search:' || v_conversation::text, 0));
    if (select coalesce(sum(1 + s.followups), 0) from nestscout_private.kael_pilot_search_attempts s
        join public.kael_runs r on r.id = s.run_id
        where r.conversation_id = v_conversation) >= v_policy.conversation_search_limit then
      return false;
    end if;
    if p_action = 'reserve' then
      insert into nestscout_private.kael_pilot_search_attempts(run_id, pilot_id, actor_id)
        values(p_run_id, null, v_actor) on conflict (run_id) do nothing;
      return found;
    end if;
    update nestscout_private.kael_pilot_search_attempts
      set followups = followups + 1, followup_open = true
      where run_id = p_run_id and actor_id = v_actor and pilot_id is null and outcome = 'ok' and market_evidence is null
        and not followup_open and followups < 2;
    return found;
  end if;
  return nestscout_private.kael_search_attempt_finish(v_actor, null, p_run_id, p_action, p_outcome, p_provider_request_id, p_evidence);
end;
$$;
