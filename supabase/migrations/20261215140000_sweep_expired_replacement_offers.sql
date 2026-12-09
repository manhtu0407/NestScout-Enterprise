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
  v_replacement boolean;
  v_offer_minutes integer;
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
  v_replacement := v_quote.basis = 'kael_evidence' and v_quote.accepted_at is not null and exists (
    select 1 from nestscout_private.service_quote_reviewer_handoffs h
    where h.quote_id = p_quote_id and h.to_worker_id = v_worker and h.state = 'pending' and h.expires_at > clock_timestamp())
    and not exists (select 1 from public.service_jobs j where j.request_id = v_quote.request_id);
  if v_quote.basis = 'kael_evidence' and not nestscout_private.kael_quote_attested(v_quote.id,v_worker,false) then
    return jsonb_build_object('status','stale');
  end if;
  if v_request.cancelled_at is not null or v_quote.rejected_at is not null
    or (not v_replacement and (v_quote.expires_at <= clock_timestamp() or v_quote.accepted_at is not null))
    or exists (select 1 from public.service_quotes newer where newer.request_id = v_quote.request_id and newer.version > v_quote.version) then
    return jsonb_build_object('status', 'stale');
  end if;
  if v_replacement and p_agreed and (not nestscout_private.fixture_worker_dispatchable(v_worker)
    or nestscout_private.worker_unavailable_reason(v_worker, v_quote.request_id) is not null) then
    return jsonb_build_object('status', 'unavailable');
  end if;
  update nestscout_private.service_quote_scope_reviews set decision = v_decision, decided_at = clock_timestamp()
    where quote_id = p_quote_id and worker_id = v_worker;
  if v_replacement then
    update nestscout_private.service_quote_reviewer_handoffs set state = v_decision, resolved_at = clock_timestamp()
      where quote_id = p_quote_id and to_worker_id = v_worker and state = 'pending';
    if p_agreed then
      select a.offer_minutes into v_offer_minutes from nestscout_private.auto_dispatch_settings a;
      insert into public.service_invitations (request_id, quote_id, worker_id, expires_at)
        values (v_quote.request_id, p_quote_id, v_worker, clock_timestamp() + make_interval(mins => v_offer_minutes));
    else
      perform nestscout_private.dispatch_request(v_quote.request_id, p_quote_id, 'declined');
    end if;
  end if;
  return jsonb_build_object('status', v_decision);
end;
$$;


create or replace function nestscout_private.sweep_expired_invitations(p_batch integer default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch integer := coalesce(p_batch, (select s.sweep_batch from nestscout_private.auto_dispatch_settings s));
  v_request uuid;
  v_quote uuid;
  v_expired integer;
  v_handoffs integer;
  v_handled integer := 0;
begin
  if v_batch is null or v_batch not between 1 and 500 then
    raise exception using errcode = '22023', message = 'invalid batch';
  end if;
  for v_request in
    select e.request_id from (
      select i.request_id, i.expires_at from public.service_invitations i
        where i.state = 'open' and i.expires_at <= clock_timestamp()
      union all
      select h.request_id, h.expires_at from nestscout_private.service_quote_reviewer_handoffs h
        where h.state = 'pending' and h.expires_at <= clock_timestamp()
    ) e
    group by e.request_id
    order by min(e.expires_at)
    limit v_batch
  loop
    perform 1 from public.service_requests r where r.id = v_request for update skip locked;
    if not found then
      continue;
    end if;
    update public.service_invitations set state = 'expired'
      where request_id = v_request and state = 'open' and expires_at <= clock_timestamp();
    get diagnostics v_expired = row_count;
    select count(*) into v_handoffs from nestscout_private.service_quote_reviewer_handoffs h
      where h.request_id = v_request and h.state = 'pending' and h.expires_at <= clock_timestamp();
    if v_expired = 0 and v_handoffs = 0 then
      continue;
    end if;
    v_handled := v_handled + 1;
    select q.id into v_quote from public.service_quotes q where q.request_id = v_request and q.accepted_at is not null;
    if v_quote is not null then
      perform nestscout_private.dispatch_request(v_request, v_quote, 'expired');
    end if;
  end loop;
  return v_handled;
end;
$$;

revoke all on function nestscout_private.sweep_expired_invitations(integer) from public, anon, authenticated;
