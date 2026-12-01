create table nestscout_private.kael_intelligence_policy (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  monthly_token_limit integer not null check (monthly_token_limit between 1 and 5000000),
  conversation_search_limit integer not null check (conversation_search_limit between 0 and 10)
);
insert into nestscout_private.kael_intelligence_policy (id, enabled, monthly_token_limit, conversation_search_limit)
  values (true, false, 500000, 3);
alter table nestscout_private.kael_intelligence_policy enable row level security;
revoke all on nestscout_private.kael_intelligence_policy from public, anon, authenticated, service_role;

create table nestscout_private.kael_account_token_usage (
  actor_id uuid not null references auth.users(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  charged_tokens bigint not null default 0 check (charged_tokens >= 0),
  primary key (actor_id, month)
);
alter table nestscout_private.kael_account_token_usage enable row level security;
revoke all on nestscout_private.kael_account_token_usage from public, anon, authenticated, service_role;

create table nestscout_private.kael_account_model_attempts (
  id uuid primary key,
  actor_id uuid not null references auth.users(id) on delete cascade,
  run_id uuid references public.kael_runs(id) on delete set null,
  month date not null,
  purpose text not null check (purpose in ('generation','review','fallback')),
  model text not null check (model = 'deepseek-flash'),
  max_output integer not null check (max_output between 1 and 4096),
  reserved_tokens integer not null check (reserved_tokens between 2 and 64096),
  actual_tokens integer check (actual_tokens between 1 and 2097152),
  attempted_at timestamptz not null default clock_timestamp(),
  usage_accounted_at timestamptz,
  check ((usage_accounted_at is null) = (actual_tokens is null))
);
create index kael_account_model_attempts_actor_month on nestscout_private.kael_account_model_attempts(actor_id, month);
alter table nestscout_private.kael_account_model_attempts enable row level security;
revoke all on nestscout_private.kael_account_model_attempts from public, anon, authenticated, service_role;

alter table nestscout_private.kael_pilot_search_attempts alter column pilot_id drop not null;

create function nestscout_private.kael_quota_month(p_at timestamptz)
returns date language sql stable set search_path = ''
as $$ select (pg_catalog.date_trunc('month', p_at at time zone 'Asia/Ho_Chi_Minh'))::date; $$;
revoke all on function nestscout_private.kael_quota_month(timestamptz) from public, anon, authenticated, service_role;

create function nestscout_private.kael_edge_begin_run(p_actor uuid, p_request_id uuid, p_conversation_id uuid,
  p_mode text, p_user_text text, p_holder text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_started jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael:' || p_actor::text, 0));
  update public.kael_runs r set status='interrupted',finished_at=clock_timestamp(),error_code='stale'
    from nestscout_private.kael_durable_runs d
    where d.run_id=r.id and r.owner_id=p_actor and r.status='running'
      and d.holder ~ '^edge-[a-f0-9-]{36}$' and d.journal_state='purged' and d.lease_expires_at<=clock_timestamp();
  v_started := nestscout_private.kael_durable_start_run(p_actor,p_request_id,p_conversation_id,p_mode,p_user_text,p_holder,120);
  if v_started->>'status'='started' then
    update nestscout_private.kael_durable_runs set journal_state='purged',journal_purged_at=clock_timestamp()
      where run_id=(v_started->>'run_id')::uuid;
    return v_started || jsonb_build_object('runtime','edge_wasm');
  end if;
  return v_started;
end;
$$;
revoke all on function nestscout_private.kael_edge_begin_run(uuid,uuid,uuid,text,text,text) from public, anon, authenticated, service_role;

create or replace function nestscout_private.kael_edge_start_leased_run(p_actor uuid, p_pilot uuid, p_request_id uuid,
  p_conversation_id uuid, p_mode text, p_user_text text, p_holder text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
begin
  if p_holder is null or p_holder !~ '^edge-[a-f0-9-]{36}$' then
    return jsonb_build_object('status','invalid');
  end if;
  if not exists (select 1 from nestscout_private.kael_pilot_budgets b where b.id=p_pilot
    and b.stack_id='hosted-canary:enrnsldktcgccgsqewqv' and b.enabled and not b.halted
    and b.native_model_limit>0 and b.expires_at>clock_timestamp() and v_actor=any(b.actors)) then
    return jsonb_build_object('status','unavailable');
  end if;
  if not nestscout_private.has_consent(v_actor,'ai_sharing') then
    return jsonb_build_object('status','consent_required');
  end if;
  return nestscout_private.kael_edge_begin_run(v_actor,p_request_id,p_conversation_id,p_mode,p_user_text,p_holder);
end;
$$;

create function nestscout_private.kael_edge_start_account_run(p_actor uuid, p_request_id uuid,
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
    return v_started || jsonb_build_object('quota_exhausted', coalesce(v_charged,0) >= v_policy.monthly_token_limit);
  end if;
  return v_started;
end;
$$;

create function nestscout_private.kael_account_model_attempt(p_actor uuid, p_run_id uuid, p_attempt uuid, p_action text,
  p_model text default null, p_purpose text default null, p_input_bound integer default null, p_max_output integer default null,
  p_served_model text default null, p_input integer default null, p_output integer default null)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_policy nestscout_private.kael_intelligence_policy;
  v_attempt nestscout_private.kael_account_model_attempts;
  v_month date := nestscout_private.kael_quota_month(clock_timestamp());
  v_usage nestscout_private.kael_account_token_usage;
  v_reserved integer;
begin
  if not nestscout_private.kael_lease_ok(p_run_id)
    or not exists (select 1 from public.kael_runs r join nestscout_private.kael_durable_runs d on d.run_id=r.id
      where r.id=p_run_id and r.owner_id=v_actor and d.owner_id=v_actor and r.status='running' and d.lease_expires_at>clock_timestamp()) then
    return 'denied';
  end if;
  select * into v_policy from nestscout_private.kael_intelligence_policy where id;
  if not found or not v_policy.enabled then return 'denied'; end if;

  if p_action='reserve' then
    if p_attempt is null or p_model is distinct from 'deepseek-flash'
      or p_purpose is null or p_purpose not in ('generation','review','fallback')
      or p_max_output is null or p_max_output not between 1 and 4096
      or p_input_bound is null or p_input_bound not between 1 and 60000
      or not nestscout_private.has_consent(v_actor,'ai_sharing') then
      return 'denied';
    end if;
    v_reserved := p_input_bound + p_max_output;
    insert into nestscout_private.kael_account_token_usage (actor_id, month) values (v_actor, v_month)
      on conflict (actor_id, month) do nothing;
    select * into v_usage from nestscout_private.kael_account_token_usage
      where actor_id=v_actor and month=v_month for update;
    if v_usage.charged_tokens + v_reserved > v_policy.monthly_token_limit then
      return 'quota_exhausted';
    end if;
    insert into nestscout_private.kael_account_model_attempts (id,actor_id,run_id,month,purpose,model,max_output,reserved_tokens)
      values (p_attempt,v_actor,p_run_id,v_month,p_purpose,p_model,p_max_output,v_reserved)
      on conflict (id) do nothing;
    if not found then return 'denied'; end if;
    update nestscout_private.kael_account_token_usage set charged_tokens=charged_tokens+v_reserved
      where actor_id=v_actor and month=v_month;
    return 'reserved';
  end if;

  if p_action is distinct from 'settle' then return 'denied'; end if;
  select * into v_attempt from nestscout_private.kael_account_model_attempts a
    where a.id=p_attempt and a.actor_id=v_actor and a.run_id=p_run_id for update;
  if not found or v_attempt.usage_accounted_at is not null
    or p_input is null or p_input not between 1 and 1048576
    or p_output is null or p_output not between 0 and v_attempt.max_output
    or p_served_model is null or p_served_model not in ('deepseek-flash','DeepSeek-V4.1-Flash-1017') then
    return 'denied';
  end if;
  perform 1 from nestscout_private.kael_account_token_usage
    where actor_id=v_actor and month=v_attempt.month for update;
  update nestscout_private.kael_account_model_attempts set usage_accounted_at=clock_timestamp(),actual_tokens=p_input+p_output
    where id=p_attempt;
  update nestscout_private.kael_account_token_usage
    set charged_tokens=charged_tokens-v_attempt.reserved_tokens+p_input+p_output
    where actor_id=v_actor and month=v_attempt.month;
  return 'settled';
end;
$$;

create function nestscout_private.kael_search_attempt_finish(p_actor uuid, p_pilot uuid, p_run_id uuid, p_action text,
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
      set outcome = p_outcome, provider_request_id = p_provider_request_id
      where run_id = p_run_id and actor_id = p_actor and pilot_id is not distinct from p_pilot and outcome is null;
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
        and provider_request_id = p_evidence->>'perplexity_id' and (market_evidence is null or market_evidence = p_evidence);
    return found;
  end if;
  return false;
end;
$$;
revoke all on function nestscout_private.kael_search_attempt_finish(uuid,uuid,uuid,text,text,text,jsonb) from public, anon, authenticated, service_role;

create or replace function nestscout_private.kael_pilot_search(p_actor uuid, p_pilot uuid, p_run_id uuid, p_action text,
  p_outcome text default null, p_provider_request_id text default null, p_evidence jsonb default null)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_budget nestscout_private.kael_pilot_budgets;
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
  end if;
  return nestscout_private.kael_search_attempt_finish(v_actor, p_pilot, p_run_id, p_action, p_outcome, p_provider_request_id, p_evidence);
end;
$$;

create function nestscout_private.kael_account_search(p_actor uuid, p_run_id uuid, p_action text,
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

  if p_action = 'reserve' then
    if not nestscout_private.has_consent(v_actor, 'ai_sharing') then return false; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael-search:' || v_conversation::text, 0));
    if (select count(*) from nestscout_private.kael_pilot_search_attempts s
        join public.kael_runs r on r.id = s.run_id
        where r.conversation_id = v_conversation) >= v_policy.conversation_search_limit then
      return false;
    end if;
    insert into nestscout_private.kael_pilot_search_attempts(run_id, pilot_id, actor_id)
      values(p_run_id, null, v_actor) on conflict (run_id) do nothing;
    return found;
  end if;
  return nestscout_private.kael_search_attempt_finish(v_actor, null, p_run_id, p_action, p_outcome, p_provider_request_id, p_evidence);
end;
$$;

create function public.kael_edge_start_account_run(p_actor uuid, p_request_id uuid,
  p_conversation_id uuid, p_mode text, p_user_text text, p_holder text)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_edge_start_account_run(p_actor,p_request_id,p_conversation_id,p_mode,p_user_text,p_holder); $$;

create function public.kael_account_model_attempt(p_actor uuid, p_run_id uuid, p_attempt uuid, p_action text,
  p_model text default null, p_purpose text default null, p_input_bound integer default null, p_max_output integer default null,
  p_served_model text default null, p_input integer default null, p_output integer default null)
returns text language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_account_model_attempt(p_actor,p_run_id,p_attempt,p_action,p_model,p_purpose,
  p_input_bound,p_max_output,p_served_model,p_input,p_output); $$;

create function public.kael_account_search(p_actor uuid, p_run_id uuid, p_action text,
  p_outcome text default null, p_provider_request_id text default null, p_evidence jsonb default null)
returns boolean language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_account_search(p_actor,p_run_id,p_action,p_outcome,p_provider_request_id,p_evidence); $$;

revoke all on function nestscout_private.kael_edge_start_account_run(uuid,uuid,uuid,text,text,text) from public, anon, authenticated, service_role;
revoke all on function public.kael_edge_start_account_run(uuid,uuid,uuid,text,text,text) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_account_model_attempt(uuid,uuid,uuid,text,text,text,integer,integer,text,integer,integer) from public, anon, authenticated, service_role;
revoke all on function public.kael_account_model_attempt(uuid,uuid,uuid,text,text,text,integer,integer,text,integer,integer) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_account_search(uuid,uuid,text,text,text,jsonb) from public, anon, authenticated, service_role;
revoke all on function public.kael_account_search(uuid,uuid,text,text,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.kael_edge_start_account_run(uuid,uuid,uuid,text,text,text) to service_role;
grant execute on function public.kael_edge_start_account_run(uuid,uuid,uuid,text,text,text) to service_role;
grant execute on function nestscout_private.kael_account_model_attempt(uuid,uuid,uuid,text,text,text,integer,integer,text,integer,integer) to service_role;
grant execute on function public.kael_account_model_attempt(uuid,uuid,uuid,text,text,text,integer,integer,text,integer,integer) to service_role;
grant execute on function nestscout_private.kael_account_search(uuid,uuid,text,text,text,jsonb) to service_role;
grant execute on function public.kael_account_search(uuid,uuid,text,text,text,jsonb) to service_role;
