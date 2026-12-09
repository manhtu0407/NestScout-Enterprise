alter table nestscout_private.service_quote_reviewer_handoffs
  add column if not exists from_decision text,
  add column if not exists from_decided_at timestamptz,
  add column if not exists from_attested_terms jsonb,
  add column if not exists state text not null default 'pending' check (state in ('pending', 'agreed', 'declined', 'expired')),
  add column if not exists expires_at timestamptz not null default clock_timestamp(),
  add column if not exists resolved_at timestamptz;

alter table nestscout_private.service_quote_reviewer_handoffs enable row level security;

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
      or (v_handoff and exists (
        select 1 from auth.users w join auth.users c on c.id = v_request.owner_id
        where w.id = p.worker_id and w.raw_app_meta_data->>'test_role' = 'worker' and c.raw_app_meta_data->>'test_role' = 'customer'
          and c.raw_app_meta_data->>'test_run' = w.raw_app_meta_data->>'test_run')))
      and not exists (select 1 from nestscout_private.service_quote_reviewer_handoffs h
        where h.quote_id = p_quote_id and p.worker_id in (h.from_worker_id, h.to_worker_id))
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

revoke all on function nestscout_private.dispatch_request(uuid, uuid, text) from public, anon, authenticated, service_role;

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
    and (q.basis = 'market_research' or nestscout_private.kael_quote_attested(q.id, s.worker_id, false)) and s.decision is null
    and q.rejected_at is null and r.cancelled_at is null
    and (
      (q.accepted_at is null and q.expires_at > clock_timestamp())
      or (q.basis = 'kael_evidence' and q.accepted_at is not null and exists (
        select 1 from nestscout_private.service_quote_reviewer_handoffs h
        where h.quote_id = q.id and h.to_worker_id = s.worker_id and h.state = 'pending' and h.expires_at > clock_timestamp()))
    )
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

create or replace function public.worker_decide_quote_scope(p_quote_id uuid, p_version integer, p_agreed boolean)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return nestscout_private.worker_decide_quote_scope(p_quote_id, p_version, p_agreed);
exception when serialization_failure then
  raise sqlstate 'PGRST' using message = nestscout_private.conflict_body(sqlerrm), detail = '{"status":409,"headers":{}}';
end;
$$;

revoke all on function public.worker_decide_quote_scope(uuid, integer, boolean) from public, anon, authenticated, service_role;
grant execute on function public.worker_decide_quote_scope(uuid, integer, boolean) to authenticated;
