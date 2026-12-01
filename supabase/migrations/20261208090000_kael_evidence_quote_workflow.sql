alter table public.service_quotes drop constraint service_quotes_basis_check,
  add constraint service_quotes_basis_check check (
    (basis = 'local_fixture' and price_provenance is null)
    or (basis in ('market_research', 'kael_evidence') and price_provenance is not null
      and jsonb_typeof(price_provenance) = 'object' and pg_column_size(price_provenance) <= 12000)
  );

alter table nestscout_private.service_quote_scope_reviews
  add column attested_terms jsonb check (jsonb_typeof(attested_terms) = 'object'),
  add column counter_amount_minor bigint,
  add column counter_reason text,
  drop constraint service_quote_scope_reviews_decision_check,
  add constraint service_quote_scope_reviews_decision_check check (decision in ('agreed', 'declined', 'countered')),
  add constraint service_quote_scope_counter_exact check (
    (decision is distinct from 'countered' and counter_amount_minor is null and counter_reason is null)
    or (decision = 'countered' and counter_amount_minor is not null and counter_amount_minor between 10000 and 100000000
      and counter_reason is not null and char_length(btrim(counter_reason)) between 12 and 500)
  );

create function nestscout_private.kael_quote_terms(p_quote public.service_quotes)
returns jsonb language sql immutable set search_path = ''
as $$
  select jsonb_build_object('request_id', p_quote.request_id, 'version', p_quote.version, 'scope', p_quote.scope,
    'amount_minor', p_quote.amount_minor, 'currency', p_quote.currency, 'expires_at', p_quote.expires_at,
    'provenance', p_quote.price_provenance);
$$;

create function nestscout_private.kael_quote_attested(p_quote uuid, p_worker uuid, p_agreement boolean)
returns boolean language sql security definer set search_path = ''
as $$
  select exists (
    select 1 from public.service_quotes q
    join nestscout_private.service_quote_scope_reviews s on s.quote_id = q.id
    join public.service_requests r on r.id = q.request_id
    where q.id = p_quote and q.basis = 'kael_evidence' and s.attested_terms = nestscout_private.kael_quote_terms(q)
      and (p_worker is null or s.worker_id = p_worker)
      and (not p_agreement or s.decision = 'agreed')
      and q.rejected_at is null and r.cancelled_at is null
      and (q.accepted_at is not null or q.expires_at > clock_timestamp())
      and nestscout_private.has_consent(r.owner_id, 'ai_sharing')
      and not exists (select 1 from public.service_quotes newer where newer.request_id = q.request_id and newer.version > q.version)
  );
$$;

revoke all on function nestscout_private.kael_quote_terms(public.service_quotes) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_quote_attested(uuid, uuid, boolean) from public, anon, authenticated, service_role;

create function nestscout_private.kael_evidence_quote_ready(p_quote_id uuid, p_version integer)
returns boolean language sql security definer set search_path = ''
as $$
  select auth.uid() is not null and coalesce(auth.jwt()->>'is_anonymous', 'false') = 'false'
    and exists (
      select 1 from public.service_quotes q
      join public.service_requests r on r.id=q.request_id
      where q.id=p_quote_id and q.version=p_version and
        (r.owner_id=auth.uid() or exists (
          select 1 from public.service_invitations i
          where i.quote_id=q.id and i.worker_id=auth.uid() and i.state='open'
            and i.expires_at > clock_timestamp() and q.accepted_at is not null
        ))
    ) and nestscout_private.kael_quote_attested(p_quote_id, null, true);
$$;

create function public.kael_evidence_quote_ready(p_quote_id uuid, p_version integer)
returns boolean language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_evidence_quote_ready(p_quote_id,p_version); $$;
revoke all on function nestscout_private.kael_evidence_quote_ready(uuid,integer) from public, anon, authenticated, service_role;
revoke all on function public.kael_evidence_quote_ready(uuid,integer) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.kael_evidence_quote_ready(uuid,integer) to authenticated;
grant execute on function public.kael_evidence_quote_ready(uuid,integer) to authenticated;

create function nestscout_private.kael_issue_evidence_quote(p_actor uuid, p_run_id uuid, p_task_id uuid, p_task_version integer,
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
    or v_task.artifact #>> '{draft,description}' is distinct from v_request.description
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

create function public.kael_issue_evidence_quote(p_actor uuid, p_run_id uuid, p_task_id uuid, p_task_version integer,
  p_request_id uuid, p_research_run_id uuid, p_amount_minor bigint, p_scope text, p_counter_offer jsonb default null)
returns jsonb
language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_issue_evidence_quote(p_actor, p_run_id, p_task_id, p_task_version, p_request_id, p_research_run_id, p_amount_minor, p_scope, p_counter_offer); $$;

revoke all on function nestscout_private.kael_issue_evidence_quote(uuid, uuid, uuid, integer, uuid, uuid, bigint, text, jsonb) from public, anon, authenticated;
revoke all on function public.kael_issue_evidence_quote(uuid, uuid, uuid, integer, uuid, uuid, bigint, text, jsonb) from public, anon, authenticated;
grant execute on function nestscout_private.kael_issue_evidence_quote(uuid, uuid, uuid, integer, uuid, uuid, bigint, text, jsonb) to service_role;
grant execute on function public.kael_issue_evidence_quote(uuid, uuid, uuid, integer, uuid, uuid, bigint, text, jsonb) to service_role;

create function nestscout_private.kael_read_quote_counter(p_actor uuid,p_run_id uuid,p_task_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_run public.kael_runs := nestscout_private.kael_running_run(p_run_id,v_actor);
  v_counter jsonb;
begin
  if v_run.id is null or not nestscout_private.has_consent(v_actor,'ai_sharing')
    or not exists (select 1 from nestscout_private.kael_durable_runs d
      where d.run_id=p_run_id and d.owner_id=v_actor and d.mode='client' and d.lease_expires_at > clock_timestamp()) then
    return null;
  end if;
  select jsonb_build_object('quote_id',q.id,'version',q.version,'amount_minor',s.counter_amount_minor,
    'reason',s.counter_reason,'evidence',q.price_provenance) into v_counter
  from public.kael_tasks t
  join public.service_requests r on r.id=nestscout_private.kael_json_uuid(t.artifact #> '{effect_result,resource_id}') and r.owner_id=v_actor
  join public.service_quotes q on q.request_id=r.id
  join nestscout_private.service_quote_scope_reviews s on s.quote_id=q.id
  where t.id=p_task_id and t.owner_id=v_actor and t.kind='service_request' and t.status='completed'
    and t.conversation_id=v_run.conversation_id and s.decision='countered' and q.accepted_at is null
    and nestscout_private.kael_quote_attested(q.id,s.worker_id,false);
  return v_counter;
end;
$$;

create function public.kael_read_quote_counter(p_actor uuid,p_run_id uuid,p_task_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_read_quote_counter(p_actor,p_run_id,p_task_id); $$;
revoke all on function nestscout_private.kael_read_quote_counter(uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.kael_read_quote_counter(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function nestscout_private.kael_read_quote_counter(uuid,uuid,uuid) to service_role;
grant execute on function public.kael_read_quote_counter(uuid,uuid,uuid) to service_role;



create or replace function nestscout_private.worker_scope_proposals()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('quote_id', q.id, 'version', q.version, 'scope', q.scope,
    'amount_minor', q.amount_minor, 'currency', q.currency, 'expires_at', q.expires_at, 'basis', q.basis,
    'units', q.price_provenance->'units', 'exclusions', q.price_provenance->'exclusions') order by q.expires_at), '[]'::jsonb)
  from nestscout_private.service_quote_scope_reviews s
  join public.service_quotes q on q.id = s.quote_id
  join public.service_requests r on r.id = q.request_id
  where s.worker_id = auth.uid() and nestscout_private.current_worker_eligible()
    and (q.basis = 'market_research' or nestscout_private.kael_quote_attested(q.id, s.worker_id, false)) and s.decision is null and q.expires_at > clock_timestamp()
    and q.accepted_at is null and q.rejected_at is null and r.cancelled_at is null
    and not exists (select 1 from public.service_quotes newer where newer.request_id = q.request_id and newer.version > q.version);
$$;

create or replace function nestscout_private.worker_decide_quote_scope(p_quote_id uuid, p_version integer, p_agreed boolean)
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
  if not found or v_quote.basis not in ('market_research','kael_evidence') then return jsonb_build_object('status', 'unavailable'); end if;
  if v_quote.version is distinct from p_version then return jsonb_build_object('status', 'stale'); end if;
  if v_review.decision is not null then
    return jsonb_build_object('status', case when v_review.decision = v_decision then v_decision else 'stale' end);
  end if;
  if v_quote.basis = 'kael_evidence' and not nestscout_private.kael_quote_attested(v_quote.id,v_worker,false) then
    return jsonb_build_object('status','stale');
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

create function nestscout_private.worker_counter_quote_scope(p_quote_id uuid, p_version integer, p_amount_minor bigint, p_reason text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_worker uuid := nestscout_private.lock_current_worker();
  v_request uuid;
  v_review nestscout_private.service_quote_scope_reviews;
  v_quote public.service_quotes;
  v_reason text := btrim(p_reason);
begin
  if p_amount_minor is null or p_amount_minor not between 10000 and 100000000
    or v_reason is null or char_length(v_reason) not between 12 and 500 then
    return jsonb_build_object('status','invalid');
  end if;
  select r.id into v_request from public.service_requests r join public.service_quotes q on q.request_id=r.id
    join nestscout_private.service_quote_scope_reviews s on s.quote_id=q.id
    where q.id=p_quote_id and q.basis='kael_evidence' and s.worker_id=v_worker for update of r;
  if not found then return jsonb_build_object('status','unavailable'); end if;
  select * into v_quote from public.service_quotes q where q.id=p_quote_id for update;
  select * into v_review from nestscout_private.service_quote_scope_reviews s where s.quote_id=p_quote_id for update;
  if v_quote.version is distinct from p_version then return jsonb_build_object('status','stale'); end if;
  if v_review.decision='countered' and v_review.counter_amount_minor=p_amount_minor and v_review.counter_reason=v_reason then
    return jsonb_build_object('status','countered');
  end if;
  if v_review.decision is not null or v_quote.accepted_at is not null or v_quote.amount_minor=p_amount_minor
    or not nestscout_private.kael_quote_attested(p_quote_id,v_worker,false) then
    return jsonb_build_object('status','stale');
  end if;
  update nestscout_private.service_quote_scope_reviews
    set decision='countered', decided_at=clock_timestamp(), counter_amount_minor=p_amount_minor, counter_reason=v_reason
    where quote_id=p_quote_id;
  return jsonb_build_object('status','countered');
end;
$$;

create function public.worker_counter_quote_scope(p_quote_id uuid, p_version integer, p_amount_minor bigint, p_reason text)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.worker_counter_quote_scope(p_quote_id,p_version,p_amount_minor,p_reason); $$;
revoke all on function nestscout_private.worker_counter_quote_scope(uuid,integer,bigint,text) from public, anon, authenticated, service_role;
revoke all on function public.worker_counter_quote_scope(uuid,integer,bigint,text) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.worker_counter_quote_scope(uuid,integer,bigint,text) to authenticated;
grant execute on function public.worker_counter_quote_scope(uuid,integer,bigint,text) to authenticated;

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
    select s.worker_id into v_signer from nestscout_private.service_quote_scope_reviews s
      where s.quote_id=p_quote_id and nestscout_private.kael_quote_attested(s.quote_id,s.worker_id,true);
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
    where (v_signer is null or p.worker_id=v_signer)
      and v_request.service_id = any (p.service_ids)
      and p.worker_id <> v_request.owner_id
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
    limit v_settings.max_invites
  loop
    exit when exists (select 1 from public.service_jobs j where j.request_id = p_request_id);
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

create or replace function nestscout_private.worker_offers()
returns table (invitation_id uuid, quote_id uuid, quote_version integer, scope text, amount_minor bigint, currency text, expires_at timestamptz, basis text)
language sql stable security definer set search_path = ''
as $$
select i.id, q.id, q.version, q.scope, q.amount_minor, q.currency,
 coalesce(own_hold.expires_at, i.expires_at),
 case when own_hold.id is not null then 'booking_hold'::text else q.basis end
from public.service_invitations i
join public.service_quotes q on q.id = i.quote_id and q.request_id = i.request_id
left join public.service_booking_holds own_hold on own_hold.invitation_id = i.id
  and own_hold.worker_id = auth.uid() and own_hold.state = 'held'
  and own_hold.expires_at > clock_timestamp()
where i.worker_id = auth.uid() and nestscout_private.current_worker_eligible()
 and i.state = 'open' and i.expires_at > clock_timestamp() and q.accepted_at is not null
 and (q.basis <> 'kael_evidence' or nestscout_private.kael_quote_attested(q.id,i.worker_id,true))
 and not exists (select 1 from public.service_jobs j where j.request_id = i.request_id)
 and (own_hold.id is not null or not exists (
   select 1 from public.service_booking_holds h where h.request_id = i.request_id
     and (h.state = 'confirmed' or (h.state = 'held' and h.expires_at > clock_timestamp()))));
$$;

create function nestscout_private.kael_evidence_effect_valid(p_actor uuid,p_tool text,p_args jsonb)
returns boolean language sql security definer set search_path = ''
as $$
  select coalesce(p_args->>'pricing_basis'='kael_evidence' and p_args->'kael_evidence_ready'='true'::jsonb
    and exists (select 1 from nestscout_private.booking_v3_settings where singleton and not enabled)
    and nestscout_private.kael_quote_attested(nestscout_private.kael_json_uuid(p_args->'quote_id'),
      case when p_tool='worker_offer_decision' then p_actor end,true)
    and nestscout_private.kael_effect_target_valid_before_pricing_guard(p_actor,p_tool,p_args),false);
$$;
revoke all on function nestscout_private.kael_evidence_effect_valid(uuid,text,jsonb) from public, anon, authenticated, service_role;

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
  return nestscout_private.kael_effect_target_valid_before_pricing_guard(p_actor,p_tool,p_args);
end;
$$;

create or replace function nestscout_private.block_unverified_commercial_execution()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_gate_approval boolean := false;
begin
  if session_user = current_user then
    if tg_table_name = 'service_quotes' and to_jsonb(new)->>'basis' = 'kael_evidence' then
      null;
    elsif tg_table_name = 'service_invitations' and exists (
      select 1 from public.service_quotes q where q.id=(to_jsonb(new)->>'quote_id')::uuid and q.basis='kael_evidence'
    ) then
      null;
    else
      return new;
    end if;
  end if;
  if tg_table_name = 'service_quotes' then
    if (tg_op = 'INSERT' and new.accepted_at is not null)
      or (tg_op = 'UPDATE' and old.accepted_at is null and new.accepted_at is not null) then
      if tg_op = 'UPDATE' and old.basis = 'kael_evidence' and new.basis = old.basis and auth.uid()=new.accepted_by
        and nestscout_private.kael_quote_terms(old)=nestscout_private.kael_quote_terms(new)
        and exists (select 1 from nestscout_private.booking_v3_settings where singleton and not enabled)
        and exists (select 1 from public.service_requests r where r.id=new.request_id and r.owner_id=auth.uid())
        and nestscout_private.kael_quote_attested(old.id,null,true) then
        return new;
      end if;
      raise exception using errcode = '22023', message = 'production pricing unavailable';
    end if;
  elsif tg_table_name = 'service_invitations' then
    if (tg_op = 'INSERT' and new.state = 'accepted')
      or (tg_op = 'UPDATE' and new.state = 'accepted' and old.state is distinct from new.state) then
      if tg_op = 'UPDATE' and old.state='open' and old.worker_id=auth.uid()
        and old.expires_at > clock_timestamp()
        and exists (select 1 from nestscout_private.booking_v3_settings where singleton and not enabled)
        and exists (select 1 from public.service_quotes q join public.service_jobs j on j.request_id=q.request_id
          where q.id=old.quote_id and q.request_id=old.request_id and q.basis='kael_evidence'
            and q.accepted_at is not null and j.worker_id=old.worker_id and j.quote_id=q.id and j.invitation_id=old.id)
        and nestscout_private.kael_quote_attested(old.quote_id,old.worker_id,true) then
        return new;
      end if;
      raise exception using errcode = '22023', message = 'production pricing unavailable';
    end if;
  elsif tg_table_name = 'service_scope_changes' then
    if (tg_op = 'INSERT' and new.decision in ('pending', 'approved'))
      or (tg_op = 'UPDATE' and new.decision = 'approved' and old.decision is distinct from new.decision) then
      raise exception using errcode = '22023', message = 'production pricing unavailable';
    end if;
  elsif tg_table_name = 'service_booking_holds' then
    if tg_op = 'INSERT' and new.state in ('held', 'confirmed') then
      raise exception using errcode = '22023', message = 'production pricing unavailable';
    elsif tg_op = 'UPDATE' and new.state = 'confirmed' and old.state is distinct from new.state then
      raise exception using errcode = '22023', message = 'production pricing unavailable';
    end if;
  elsif tg_table_name = 'kael_approvals' then
    if tg_op = 'INSERT' then
      v_gate_approval := new.status = 'pending';
    elsif tg_op = 'UPDATE' then
      v_gate_approval := old.status = 'pending' and new.status = 'consumed';
    end if;
    if v_gate_approval
      and ((new.tool = 'service_quote_decision' and new.args ->> 'decision' = 'accepted')
        or (new.tool = 'worker_offer_decision' and new.args ->> 'decision' = 'accept')
        or (new.tool = 'scope_change_decision' and new.args ->> 'decision' = 'approved')) then
      if new.tool in ('service_quote_decision','worker_offer_decision')
        and nestscout_private.kael_evidence_effect_valid(new.owner_id,new.tool,new.args) then return new; end if;
      raise exception using errcode = '22023', message = 'production pricing unavailable';
    end if;
    if new.tool = 'scope_change_decision' and v_gate_approval
      and not exists (
        select 1 from public.service_scope_changes s
        where s.id = nestscout_private.kael_json_uuid(new.args -> 'proposal_id')
          and s.basis is not distinct from new.args ->> 'pricing_basis'
      ) then
      raise exception using errcode = '22023', message = 'scope pricing basis changed';
    end if;
  end if;
  return new;
end;
$$;
