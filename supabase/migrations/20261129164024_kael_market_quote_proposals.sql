alter table public.service_quotes
  drop constraint service_quotes_basis_check,
  add column price_provenance jsonb,
  add constraint service_quotes_basis_check check (
    (basis = 'local_fixture' and price_provenance is null)
    or (basis = 'market_research' and price_provenance is not null
      and jsonb_typeof(price_provenance) = 'object' and pg_column_size(price_provenance) <= 12000)
  );

create table nestscout_private.service_quote_scope_reviews (
  quote_id uuid primary key references public.service_quotes(id) on delete cascade,
  worker_id uuid not null references auth.users(id),
  decision text check (decision in ('agreed', 'declined')),
  decided_at timestamptz,
  check ((decision is null) = (decided_at is null))
);
create index service_quote_scope_reviews_worker on nestscout_private.service_quote_scope_reviews(worker_id);
alter table nestscout_private.service_quote_scope_reviews enable row level security;
revoke all on nestscout_private.service_quote_scope_reviews from public, anon, authenticated, service_role;

create function nestscout_private.kael_write_market_quote(p_actor uuid, p_run_id uuid, p_task_id uuid, p_task_version integer,
  p_request_id uuid, p_research_run_id uuid, p_amount_minor bigint, p_scope text)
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
    or v_task.artifact #>> '{draft,description}' is distinct from v_request.description
    or v_task.artifact #>> '{draft,location}' is distinct from v_request.location then
    return jsonb_build_object('status', 'stale_draft');
  end if;
  v_ready := v_task.artifact->'diagnostic_readiness';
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
    or v_research.market_evidence->'min_vnd' is distinct from to_jsonb(p_amount_minor)
    or p_amount_minor is null or p_amount_minor not between 10000 and 100000000
    or v_research.market_evidence->>'formula' is distinct from v_ready->>'price_rule'
    or v_research.market_evidence->>'knowledge_ref' is distinct from v_ready->>'knowledge_ref'
    or v_research.provider_request_id is distinct from v_ready->>'provider_request_id'
    or v_research.market_evidence->>'case_id' is distinct from v_ready->>'case_id' then
    return jsonb_build_object('status', 'evidence_unavailable');
  end if;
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

  select * into v_quote from public.service_quotes q where q.request_id = p_request_id and q.issue_key = p_research_run_id;
  if found then
    if v_quote.basis <> 'market_research' or v_quote.amount_minor <> p_amount_minor or v_quote.scope <> p_scope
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

  select p.worker_id into v_worker from public.worker_public_profiles p
    join auth.users w on w.id = p.worker_id and w.raw_app_meta_data->>'test_role' = 'worker'
    join auth.users c on c.id = v_actor and c.raw_app_meta_data->>'test_role' = 'customer'
      and c.raw_app_meta_data->>'test_run' = w.raw_app_meta_data->>'test_run'
    where p.worker_id <> v_actor and v_service = any(p.service_ids) and nestscout_private.fixture_worker_dispatchable(p.worker_id)
      and not exists (
        select 1 from nestscout_private.service_quote_scope_reviews s
        join public.service_quotes q on q.id = s.quote_id and q.request_id = p_request_id
        where s.worker_id = p.worker_id and s.decision = 'declined'
      )
    order by p.worker_id limit 1;
  if not found then return jsonb_build_object('status', 'no_eligible_reviewer'); end if;

  select coalesce(max(q.version),0)+1 into v_version from public.service_quotes q where q.request_id = p_request_id;
  insert into public.service_quotes(request_id, version, scope, amount_minor, currency, expires_at, basis, issue_key, price_provenance)
    values(p_request_id, v_version, p_scope, p_amount_minor, 'VND',
      least(clock_timestamp()+interval '12 hours', v_research.attempted_at+interval '24 hours'),
      'market_research', p_research_run_id, v_research.market_evidence)
    returning * into v_quote;
  insert into nestscout_private.service_quote_scope_reviews(quote_id, worker_id) values(v_quote.id, v_worker);
  return jsonb_build_object('status', 'proposed', 'quote_id', v_quote.id, 'version', v_quote.version);
end;
$$;

create function public.kael_write_market_quote(p_actor uuid, p_run_id uuid, p_task_id uuid, p_task_version integer,
  p_request_id uuid, p_research_run_id uuid, p_amount_minor bigint, p_scope text)
returns jsonb
language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_write_market_quote(p_actor, p_run_id, p_task_id, p_task_version, p_request_id, p_research_run_id, p_amount_minor, p_scope); $$;

revoke all on function nestscout_private.kael_write_market_quote(uuid, uuid, uuid, integer, uuid, uuid, bigint, text) from public, anon, authenticated;
revoke all on function public.kael_write_market_quote(uuid, uuid, uuid, integer, uuid, uuid, bigint, text) from public, anon, authenticated;
grant execute on function nestscout_private.kael_write_market_quote(uuid, uuid, uuid, integer, uuid, uuid, bigint, text) to service_role;
grant execute on function public.kael_write_market_quote(uuid, uuid, uuid, integer, uuid, uuid, bigint, text) to service_role;

create function nestscout_private.worker_scope_proposals()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('quote_id', q.id, 'version', q.version, 'scope', q.scope,
    'amount_minor', q.amount_minor, 'currency', q.currency, 'expires_at', q.expires_at,
    'units', q.price_provenance->'units', 'exclusions', q.price_provenance->'exclusions') order by q.expires_at), '[]'::jsonb)
  from nestscout_private.service_quote_scope_reviews s
  join public.service_quotes q on q.id = s.quote_id
  join public.service_requests r on r.id = q.request_id
  where s.worker_id = auth.uid() and nestscout_private.current_worker_eligible()
    and q.basis = 'market_research' and s.decision is null and q.expires_at > clock_timestamp()
    and q.accepted_at is null and q.rejected_at is null and r.cancelled_at is null
    and not exists (select 1 from public.service_quotes newer where newer.request_id = q.request_id and newer.version > q.version);
$$;

create function public.worker_scope_proposals()
returns jsonb language sql stable security invoker set search_path = ''
as $$ select nestscout_private.worker_scope_proposals(); $$;

create function nestscout_private.worker_decide_quote_scope(p_quote_id uuid, p_version integer, p_agreed boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_worker uuid := nestscout_private.lock_current_worker();
  v_request public.service_requests;
  v_quote public.service_quotes;
  v_review nestscout_private.service_quote_scope_reviews;
  v_decision text := case when p_agreed then 'agreed' else 'declined' end;
begin
  if p_agreed is null then return jsonb_build_object('status', 'invalid'); end if;
  select r.* into v_request from public.service_requests r
    join public.service_quotes q on q.request_id = r.id and q.id = p_quote_id
    join nestscout_private.service_quote_scope_reviews s on s.quote_id = q.id and s.worker_id = v_worker
    for update of r;
  if not found then return jsonb_build_object('status', 'unavailable'); end if;
  select * into v_quote from public.service_quotes where id = p_quote_id for update;
  select * into v_review from nestscout_private.service_quote_scope_reviews where quote_id = p_quote_id and worker_id = v_worker for update;
  if not found or v_quote.basis <> 'market_research' then return jsonb_build_object('status', 'unavailable'); end if;
  if v_quote.version is distinct from p_version then return jsonb_build_object('status', 'stale'); end if;
  if v_review.decision is not null then
    return jsonb_build_object('status', case when v_review.decision = v_decision then v_decision else 'stale' end);
  end if;
  if v_request.cancelled_at is not null or v_quote.expires_at <= clock_timestamp()
    or v_quote.accepted_at is not null or v_quote.rejected_at is not null
    or exists (select 1 from public.service_quotes newer where newer.request_id = v_quote.request_id and newer.version > v_quote.version) then
    return jsonb_build_object('status', 'stale');
  end if;
  update nestscout_private.service_quote_scope_reviews set decision = v_decision, decided_at = clock_timestamp()
    where quote_id = p_quote_id and worker_id = v_worker;
  return jsonb_build_object('status', v_decision);
end;
$$;

create function public.worker_decide_quote_scope(p_quote_id uuid, p_version integer, p_agreed boolean)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.worker_decide_quote_scope(p_quote_id, p_version, p_agreed); $$;

revoke all on function nestscout_private.worker_scope_proposals() from public, anon, authenticated;
revoke all on function public.worker_scope_proposals() from public, anon, authenticated;
grant execute on function nestscout_private.worker_scope_proposals() to authenticated;
grant execute on function public.worker_scope_proposals() to authenticated;
revoke all on function nestscout_private.worker_decide_quote_scope(uuid, integer, boolean) from public, anon, authenticated;
revoke all on function public.worker_decide_quote_scope(uuid, integer, boolean) from public, anon, authenticated;
grant execute on function nestscout_private.worker_decide_quote_scope(uuid, integer, boolean) to authenticated;
grant execute on function public.worker_decide_quote_scope(uuid, integer, boolean) to authenticated;
