alter table public.kael_knowledge_sources drop constraint kael_knowledge_sources_source_kind_check;
alter table public.kael_knowledge_sources add constraint kael_knowledge_sources_source_kind_check
  check (source_kind in ('synthetic_case', 'product_fact', 'policy_placeholder', 'government_rule', 'vietnamese_article'));
alter table public.kael_knowledge_sources drop constraint kael_knowledge_sources_provenance_check;
alter table public.kael_knowledge_sources add constraint kael_knowledge_sources_provenance_check
  check (provenance in ('synthetic_seed', 'repository_contract', 'agent_draft', 'public_source'));
alter table public.kael_knowledge_sources drop constraint kael_knowledge_sources_review_state_check;
alter table public.kael_knowledge_sources add constraint kael_knowledge_sources_review_state_check
  check (review_state in ('repository_verified', 'agent_validated_provisional', 'unapproved', 'owner_approved'));
alter table public.kael_knowledge_sources add constraint kael_knowledge_sources_public_source_check
  check (((source_kind in ('government_rule', 'vietnamese_article')) = (provenance = 'public_source')
    and (provenance = 'public_source' or review_state <> 'owner_approved')
    and (provenance <> 'public_source' or (visibility = 'public' and expires_at is not null
      and (source ->> 'reviewed_at')::timestamptz >= effective_at and expires_at <= (source ->> 'reviewed_at')::timestamptz + interval '2 years' and jsonb_typeof(source -> 'case_data') = 'null'
      and source ->> 'source_uri' ~ '^https://[a-z0-9.-]+[.][a-z]{2,}(/[^[:space:]]*)?$'
      and review_state in ('owner_approved', 'unapproved')
      and (source_kind <> 'government_rule' or source ->> 'source_uri' ~ '^https://([a-z0-9-]+[.])*(gov[.]vn|chinhphu[.]vn)(/|$)')))) is true);

create or replace function public.kael_knowledge_search(p_query text, p_limit integer default 5, p_source_id text default null, p_strategy text default 'lexical')
returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_normalized text;
  v_terms text[];
  v_tsquery tsquery;
  v_items jsonb;
begin
  if not nestscout_private.knowledge_actor_valid() then
    raise exception using errcode = '42501', message = 'knowledge actor required';
  end if;
  if p_query is null or char_length(p_query) > 300 or p_limit is null or p_limit not between 1 and 10
    or p_strategy is null or p_strategy not in ('exact_alias', 'lexical')
    or (p_source_id is not null and (char_length(p_source_id) > 120 or p_source_id !~ '^[a-z_]+\.[a-z0-9.-]+$')) then
    raise exception using errcode = '22023', message = 'invalid knowledge query';
  end if;
  v_normalized := trim(regexp_replace(lower(translate(regexp_replace(normalize(p_query, NFD), U&'[\0300-\036f]', '', 'g'), 'đĐ', 'dd')), '[^a-z0-9]+', ' ', 'g'));
  select coalesce(array_agg(distinct term), array[]::text[]) into v_terms
    from unnest(string_to_array(v_normalized, ' ')) term where char_length(term) > 1
    and term <> all(string_to_array('toi minh ban nha bi la va cua cho co khong mot cac can giup voi nay thi khi nhu da dang hay ve o muon xin lam sao the nao duoc bao nhieu gia tien', ' '));
  if cardinality(v_terms) = 0 and p_source_id is null then
    return jsonb_build_object('status', 'no_reliable_match', 'items', '[]'::jsonb, 'method', p_strategy);
  end if;
  v_tsquery := case when cardinality(v_terms) > 0 then to_tsquery('simple', array_to_string(v_terms, ' | ')) else null end;
  with eligible as materialized (
    select s.source_id, s.revision, s.source_kind, s.locale, s.provenance, s.public_source as source, s.content_hash, s.corpus_version, s.effective_at, s.search_vector, (select count(*)::real from unnest(v_terms) t where s.search_vector @@ plainto_tsquery('simple', t)) / greatest(cardinality(v_terms), 1) as coverage,
      exists (select 1 from unnest(s.normalized_aliases) a where v_normalized = a or (' ' || v_normalized || ' ') like ('% ' || a || ' %')) as alias_match
    from public.kael_knowledge_sources s
    where s.is_current and s.publication = 'published' and s.locale = 'vi-VN' and s.region = 'Ho Chi Minh City'
      and (p_source_id is null or s.source_id = p_source_id)
      and (p_source_id is not null or s.search_vector @@ v_tsquery)
  ), scored as (
    select *, coverage + case when alias_match then 1 else 0 end + coalesce(ts_rank_cd(search_vector, v_tsquery), 0) * 0.05 as score
    from eligible
    where p_source_id is not null or alias_match or (p_strategy = 'lexical' and cardinality(v_terms) >= 2 and coverage >= 0.45)
  ), tiered as (
    select *, case when provenance <> 'public_source' then 1 when row_number() over (partition by provenance order by score desc, source_id) <= 2 then 0 else 2 end as tier
    from scored
  ), ranked as (
    select * from tiered order by tier, score desc, source_id limit p_limit
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'source_id', source_id, 'source_revision', revision, 'source_kind', source_kind,
    'title', source ->> 'title', 'excerpt', left(source ->> 'content', 1600),
    'locale', locale, 'trust_tier', case provenance when 'repository_contract' then 'repository_verified' when 'public_source' then 'owner_approved' else 'provisional' end,
    'provenance', provenance, 'source_uri', source -> 'source_uri', 'content_hash', content_hash, 'corpus_version', corpus_version,
    'citation_ref', 'kael:' || source_id || '@' || revision || '#' || content_hash,
    'retrieval_method', p_strategy, 'relevance_score', score, 'valid_as_of', effective_at,
    'case_data', source -> 'case_data') order by tier, score desc, source_id), '[]'::jsonb) into v_items from ranked;
  return jsonb_build_object('status', case when jsonb_array_length(v_items) > 0 then 'matched' else 'no_reliable_match' end, 'items', v_items, 'method', p_strategy);
end;
$$;
revoke all on function public.kael_knowledge_search(text, integer, text, text) from public, anon, authenticated, service_role;
grant execute on function public.kael_knowledge_search(text, integer, text, text) to authenticated;

alter table nestscout_private.kael_intelligence_policy
  add column conversation_technical_limit integer not null default 6 check (conversation_technical_limit between 0 and 20);

create table nestscout_private.kael_technical_searches (
  run_id uuid not null references public.kael_runs (id) on delete cascade,
  round smallint not null check (round in (1, 2)),
  actor_id uuid not null references auth.users (id) on delete cascade,
  pilot_id uuid references nestscout_private.kael_pilot_budgets (id) on delete cascade,
  outcome text check (outcome in ('ok', 'auth', 'rate_limit', 'server', 'network', 'invalid_response', 'sensitive_query')),
  provider_request_id text check (provider_request_id ~ '^[a-zA-Z0-9_-]{1,80}$'),
  started_at timestamptz not null default clock_timestamp(),
  primary key (run_id, round),
  check (provider_request_id is null or outcome = 'ok')
);
create index kael_technical_searches_actor on nestscout_private.kael_technical_searches (actor_id);
create index kael_technical_searches_pilot on nestscout_private.kael_technical_searches (pilot_id);
alter table nestscout_private.kael_technical_searches enable row level security;
revoke all on nestscout_private.kael_technical_searches from public, anon, authenticated, service_role;

create function nestscout_private.kael_technical_search(p_actor uuid, p_run_id uuid, p_action text, p_round integer,
  p_pilot uuid, p_outcome text, p_provider_request_id text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_conversation uuid;
  v_policy nestscout_private.kael_intelligence_policy;
  v_budget nestscout_private.kael_pilot_budgets;
  v_cap bigint;
  v_text_spend bigint;
begin
  select r.conversation_id into v_conversation from public.kael_runs r
    join nestscout_private.kael_durable_runs d on d.run_id = r.id
    where r.id = p_run_id and r.owner_id = v_actor and r.status = 'running' and d.lease_expires_at > clock_timestamp();
  if v_conversation is null or not nestscout_private.kael_lease_ok(p_run_id) or p_round is null or p_round not in (1, 2) then
    return false;
  end if;

  if p_action = 'complete' then
    update nestscout_private.kael_technical_searches set outcome = p_outcome, provider_request_id = p_provider_request_id
      where run_id = p_run_id and round = p_round and actor_id = v_actor and pilot_id is not distinct from p_pilot
        and outcome is null and p_outcome is not null;
    return found;
  end if;
  if p_action is distinct from 'reserve' or not nestscout_private.has_consent(v_actor, 'ai_sharing')
    or (p_round = 2 and not exists (select 1 from nestscout_private.kael_technical_searches s
      where s.run_id = p_run_id and s.round = 1 and s.actor_id = v_actor and s.pilot_id is not distinct from p_pilot and s.outcome is not null)) then
    return false;
  end if;

  if p_pilot is null then
    select * into v_policy from nestscout_private.kael_intelligence_policy where id;
    if not found or not v_policy.enabled then return false; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael-technical-search:' || v_conversation::text, 0));
    if (select count(*) from nestscout_private.kael_technical_searches s join public.kael_runs r on r.id = s.run_id
        where r.conversation_id = v_conversation) >= v_policy.conversation_technical_limit then
      return false;
    end if;
  else
    select * into v_budget from nestscout_private.kael_pilot_budgets where id = p_pilot for update;
    select b.cap_micro_usd into v_cap from nestscout_private.kael_pilot_effective_budget b where b.id = p_pilot;
    select coalesce(sum(coalesce(c.estimated_micro_usd, c.reserved_micro_usd)), 0)
      into v_text_spend from nestscout_private.kael_pilot_calls c where c.pilot_id = p_pilot;
    if v_budget.id is null or v_budget.stack_id <> 'hosted-canary:enrnsldktcgccgsqewqv' or not v_actor = any(v_budget.actors)
      or not v_budget.enabled or v_budget.halted or v_budget.expires_at <= clock_timestamp()
      or v_budget.rates_checked_at not between clock_timestamp() - interval '24 hours' and clock_timestamp()
      or v_budget.search_attempts_used >= v_budget.search_max_attempts
      or v_cap is null or v_budget.native_charged_micro_usd + v_text_spend + 5000::bigint * (v_budget.search_attempts_used + 1) > v_cap then
      return false;
    end if;
  end if;

  insert into nestscout_private.kael_technical_searches (run_id, round, actor_id, pilot_id)
    values (p_run_id, p_round, v_actor, p_pilot) on conflict (run_id, round) do nothing;
  if not found then return false; end if;
  if p_pilot is not null then
    update nestscout_private.kael_pilot_budgets set search_attempts_used = search_attempts_used + 1 where id = p_pilot;
  end if;
  return true;
end;
$$;

create function public.kael_technical_search(p_actor uuid, p_run_id uuid, p_action text, p_round integer,
  p_pilot uuid default null, p_outcome text default null, p_provider_request_id text default null)
returns boolean language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_technical_search(p_actor, p_run_id, p_action, p_round, p_pilot, p_outcome, p_provider_request_id); $$;

revoke all on function nestscout_private.kael_technical_search(uuid, uuid, text, integer, uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.kael_technical_search(uuid, uuid, text, integer, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.kael_technical_search(uuid, uuid, text, integer, uuid, text, text) to service_role;
grant execute on function public.kael_technical_search(uuid, uuid, text, integer, uuid, text, text) to service_role;
