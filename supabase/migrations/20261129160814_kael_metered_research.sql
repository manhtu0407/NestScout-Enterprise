alter table nestscout_private.kael_pilot_budgets
  add column search_max_attempts integer not null default 0 check (search_max_attempts between 0 and 40),
  add column search_attempts_used integer not null default 0 check (search_attempts_used between 0 and 40);

create table nestscout_private.kael_pilot_search_attempts (
  run_id uuid primary key references public.kael_runs(id) on delete cascade,
  pilot_id uuid not null references nestscout_private.kael_pilot_budgets(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  attempted_at timestamptz not null default clock_timestamp(),
  reserved_micro_usd integer not null default 5000 check (reserved_micro_usd = 5000),
  outcome text check (outcome in ('ok', 'auth', 'rate_limit', 'server', 'network', 'invalid_response', 'sensitive_query')),
  provider_request_id text check (provider_request_id ~ '^[a-zA-Z0-9_-]{1,80}$'),
  market_evidence jsonb check (jsonb_typeof(market_evidence) = 'object' and pg_column_size(market_evidence) <= 12000),
  check ((provider_request_id is not null) = coalesce(outcome = 'ok', false)),
  check (market_evidence is null or outcome = 'ok')
);

create index kael_pilot_search_attempts_budget on nestscout_private.kael_pilot_search_attempts(pilot_id);
alter table nestscout_private.kael_pilot_search_attempts enable row level security;
revoke all on nestscout_private.kael_pilot_search_attempts from public, anon, authenticated, service_role;

create function nestscout_private.kael_pilot_search(p_actor uuid, p_pilot uuid, p_run_id uuid, p_action text,
  p_outcome text default null, p_provider_request_id text default null, p_evidence jsonb default null)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_budget nestscout_private.kael_pilot_budgets;
  v_evidence_scope text;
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

  if p_action = 'reserve' then
    if not v_budget.enabled or v_budget.halted or v_budget.expires_at <= clock_timestamp()
      or v_budget.rates_checked_at not between clock_timestamp() - interval '24 hours' and clock_timestamp()
      or not nestscout_private.has_consent(v_actor, 'ai_sharing')
      or v_budget.search_attempts_used >= v_budget.search_max_attempts then
      return false;
    end if;
    insert into nestscout_private.kael_pilot_search_attempts(run_id, pilot_id, actor_id)
      values(p_run_id, p_pilot, v_actor) on conflict (run_id) do nothing;
    if not found then return false; end if;
    update nestscout_private.kael_pilot_budgets set search_attempts_used = search_attempts_used + 1 where id = p_pilot;
    return true;
  elsif p_action = 'complete' then
    if p_outcome is null or p_outcome not in ('ok', 'auth', 'rate_limit', 'server', 'network', 'invalid_response', 'sensitive_query')
      or (p_outcome = 'ok' and coalesce(p_provider_request_id, '') !~ '^[a-zA-Z0-9_-]{1,80}$')
      or (p_outcome <> 'ok' and p_provider_request_id is not null) then
      return false;
    end if;
    update nestscout_private.kael_pilot_search_attempts
      set outcome = p_outcome, provider_request_id = p_provider_request_id
      where run_id = p_run_id and actor_id = v_actor and pilot_id = p_pilot and outcome is null;
    return found;
  elsif p_action = 'record' then
    if p_evidence is null or p_evidence->'binding' is distinct from 'false'::jsonb
      or p_evidence->'production_price_verified' is distinct from 'false'::jsonb
      or p_evidence->'quote_created' is distinct from 'false'::jsonb
      or coalesce(p_evidence->>'kind', '') not in ('market_estimate', 'insufficient') then
      return false;
    end if;
    v_evidence_scope := p_evidence->>'case_id';
    if not exists (
      select 1 from public.kael_knowledge_sources k
      where k.source_id = v_evidence_scope and k.source_kind = 'synthetic_case'
        and k.is_current and k.publication = 'published' and k.effective_at <= clock_timestamp()
        and (k.expires_at is null or k.expires_at > clock_timestamp())
        and p_evidence->>'knowledge_ref' = 'kael:' || k.source_id || '@' || k.revision::text || '#' || k.content_hash
    ) then
      return false;
    end if;
    update nestscout_private.kael_pilot_search_attempts
      set market_evidence = p_evidence
      where run_id = p_run_id and actor_id = v_actor and pilot_id = p_pilot and outcome = 'ok'
        and provider_request_id = p_evidence->>'perplexity_id' and (market_evidence is null or market_evidence = p_evidence);
    return found;
  end if;
  return false;
end;
$$;

create function public.kael_pilot_search(p_actor uuid, p_pilot uuid, p_run_id uuid, p_action text,
  p_outcome text default null, p_provider_request_id text default null, p_evidence jsonb default null)
returns boolean
language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_pilot_search(p_actor, p_pilot, p_run_id, p_action, p_outcome, p_provider_request_id, p_evidence); $$;

revoke all on function nestscout_private.kael_pilot_search(uuid, uuid, uuid, text, text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.kael_pilot_search(uuid, uuid, uuid, text, text, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.kael_pilot_search(uuid, uuid, uuid, text, text, text, jsonb) to service_role;
grant execute on function public.kael_pilot_search(uuid, uuid, uuid, text, text, text, jsonb) to service_role;
