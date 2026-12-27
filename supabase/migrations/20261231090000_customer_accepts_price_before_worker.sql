create function nestscout_private.kael_quote_current(p_quote uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.service_quotes q
    join public.service_requests r on r.id = q.request_id
    where q.id = p_quote and q.basis = 'kael_evidence'
      and q.rejected_at is null and r.cancelled_at is null
      and (q.accepted_at is not null or q.expires_at > clock_timestamp())
      and nestscout_private.has_consent(r.owner_id, 'ai_sharing')
      and not exists (select 1 from public.service_quotes newer where newer.request_id = q.request_id and newer.version > q.version)
  );
$$;
revoke all on function nestscout_private.kael_quote_current(uuid) from public, anon, authenticated, service_role;

create function nestscout_private.freeze_kael_quote_terms()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.basis is distinct from old.basis
    or nestscout_private.kael_quote_terms(new) is distinct from nestscout_private.kael_quote_terms(old) then
    raise exception using errcode = '23514', message = 'issued quote terms cannot change';
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.freeze_kael_quote_terms() from public, anon, authenticated, service_role;
create trigger service_quotes_freeze_kael_terms before update on public.service_quotes
  for each row when (old.basis = 'kael_evidence') execute function nestscout_private.freeze_kael_quote_terms();

create function nestscout_private.require_accepted_kael_quote()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.service_quotes q where q.id = new.quote_id and q.basis = 'kael_evidence')
    and not exists (
      select 1 from public.service_quotes q join public.service_requests r on r.id = q.request_id
      where q.id = new.quote_id and q.request_id = new.request_id and q.accepted_at is not null
        and nestscout_private.kael_quote_current(q.id)
        and nestscout_private.kael_quote_pair(r.owner_id, new.worker_id)
    ) then
    raise exception using errcode = '42501', message = 'invitation does not match an accepted quote';
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.require_accepted_kael_quote() from public, anon, authenticated, service_role;
create trigger service_invitations_require_accepted_kael_quote before insert or update of worker_id, request_id, quote_id on public.service_invitations
  for each row execute function nestscout_private.require_accepted_kael_quote();
drop trigger service_invitations_bind_kael_reviewer on public.service_invitations;
drop function nestscout_private.bind_kael_invitation_reviewer();

create or replace function nestscout_private.block_unverified_commercial_execution()
returns trigger language plpgsql set search_path = ''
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
        and exists (select 1 from nestscout_private.booking_v3_settings where singleton and not enabled)
        and exists (select 1 from public.service_requests r where r.id=new.request_id and r.owner_id=auth.uid())
        and nestscout_private.kael_quote_current(old.id) then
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
        and nestscout_private.kael_quote_current(old.quote_id) then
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
        and new.args->>'pricing_basis'='kael_evidence' then
        if nestscout_private.kael_evidence_effect_valid(new.owner_id,new.tool,new.args) then return new; end if;
      end if;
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

create or replace function nestscout_private.kael_evidence_effect_valid(p_actor uuid, p_tool text, p_args jsonb)
returns boolean language sql security definer set search_path = ''
as $$
  select coalesce(p_args->>'pricing_basis'='kael_evidence' and p_args->'kael_evidence_ready'='true'::jsonb
    and exists (select 1 from nestscout_private.booking_v3_settings where singleton and not enabled)
    and nestscout_private.kael_quote_current(nestscout_private.kael_json_uuid(p_args->'quote_id'))
    and nestscout_private.kael_effect_target_valid_before_pricing_guard(p_actor,p_tool,p_args),false);
$$;

create or replace function nestscout_private.kael_evidence_quote_ready(p_quote_id uuid, p_version integer)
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
    ) and nestscout_private.kael_quote_current(p_quote_id);
$$;

create or replace function nestscout_private.worker_offers()
returns table(invitation_id uuid, quote_id uuid, quote_version integer, scope text, amount_minor bigint, currency text, expires_at timestamp with time zone, basis text)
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
 and (q.basis <> 'kael_evidence' or nestscout_private.kael_quote_current(q.id))
 and not exists (select 1 from public.service_jobs j where j.request_id = i.request_id)
 and (own_hold.id is not null or not exists (
   select 1 from public.service_booking_holds h where h.request_id = i.request_id
     and (h.state = 'confirmed' or (h.state = 'held' and h.expires_at > clock_timestamp()))));
$$;

create or replace function nestscout_private.worker_scope_proposals()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('quote_id', q.id, 'version', q.version, 'scope', q.scope,
    'amount_minor', q.amount_minor, 'currency', q.currency, 'expires_at', q.expires_at, 'basis', q.basis,
    'units', q.price_provenance->'units', 'exclusions', q.price_provenance->'exclusions') order by q.expires_at), '[]'::jsonb)
  from nestscout_private.service_quote_scope_reviews s
  join public.service_quotes q on q.id = s.quote_id
  join public.service_requests r on r.id = q.request_id
  where s.worker_id = auth.uid() and nestscout_private.current_worker_eligible()
    and q.basis = 'market_research' and s.decision is null
    and q.rejected_at is null and r.cancelled_at is null
    and q.accepted_at is null and q.expires_at > clock_timestamp()
    and not exists (select 1 from public.service_quotes newer where newer.request_id = q.request_id and newer.version > q.version);
$$;

create or replace function nestscout_private.worker_decide_quote_scope(p_quote_id uuid, p_version integer, p_agreed boolean)
returns jsonb language plpgsql security definer set search_path = ''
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
  if v_request.cancelled_at is not null or v_quote.rejected_at is not null
    or v_quote.expires_at <= clock_timestamp() or v_quote.accepted_at is not null
    or exists (select 1 from public.service_quotes newer where newer.request_id = v_quote.request_id and newer.version > v_quote.version) then
    return jsonb_build_object('status', 'stale');
  end if;
  update nestscout_private.service_quote_scope_reviews set decision = v_decision, decided_at = clock_timestamp()
    where quote_id = p_quote_id and worker_id = v_worker;
  return jsonb_build_object('status', v_decision);
end;
$$;

create or replace function nestscout_private.dispatch_request(p_request_id uuid, p_quote_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_settings nestscout_private.auto_dispatch_settings%rowtype;
  v_request public.service_requests%rowtype;
  v_round integer;
  v_worker uuid;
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
  elsif not v_settings.enabled then
    return jsonb_build_object('outcome', 'dispatch_disabled');
  end if;
  if v_request.cancelled_at is not null then
    return jsonb_build_object('outcome', 'cancelled');
  end if;
  if exists (select 1 from public.service_jobs j where j.request_id = p_request_id) then
    return jsonb_build_object('outcome', 'already_assigned');
  end if;
  if v_basis = 'kael_evidence' and not nestscout_private.kael_quote_current(p_quote_id) then
    return jsonb_build_object('outcome', 'invalid_request');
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
    where (v_basis <> 'kael_evidence' or nestscout_private.kael_quote_pair(v_request.owner_id, p.worker_id))
      and v_request.service_id = any (p.service_ids)
      and p.worker_id <> v_request.owner_id
      and nestscout_private.worker_covers_request(p.worker_id, p_request_id)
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
    if v_basis <> 'kael_evidence' then perform nestscout_private.auto_accept_invitation(v_invitation); end if;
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
$$;

create or replace function nestscout_private.sweep_expired_invitations(p_batch integer default null)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_batch integer := coalesce(p_batch, (select s.sweep_batch from nestscout_private.auto_dispatch_settings s));
  v_request uuid;
  v_quote uuid;
  v_expired integer;
  v_handled integer := 0;
begin
  if v_batch is null or v_batch not between 1 and 500 then
    raise exception using errcode = '22023', message = 'invalid batch';
  end if;
  for v_request in
    select i.request_id from public.service_invitations i
      where i.state = 'open' and i.expires_at <= clock_timestamp()
      group by i.request_id
      order by min(i.expires_at)
      limit v_batch
  loop
    perform 1 from public.service_requests r where r.id = v_request for update skip locked;
    if not found then
      continue;
    end if;
    update public.service_invitations set state = 'expired'
      where request_id = v_request and state = 'open' and expires_at <= clock_timestamp();
    get diagnostics v_expired = row_count;
    if v_expired = 0 then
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

create or replace function nestscout_private.kael_issue_evidence_quote(p_actor uuid, p_run_id uuid, p_task_id uuid, p_task_version integer, p_request_id uuid, p_research_run_id uuid, p_amount_minor bigint, p_scope text, p_counter_offer jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_run public.kael_runs := nestscout_private.kael_running_run(p_run_id, v_actor);
  v_request public.service_requests;
  v_task public.kael_tasks;
  v_research nestscout_private.kael_pilot_search_attempts;
  v_ready jsonb;
  v_offer jsonb;
  v_units integer;
  v_terms text;
  v_case text;
  v_job record;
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
  if p_counter_offer is not null then return jsonb_build_object('status', 'stale_counter'); end if;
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
  v_offer := v_task.artifact->'price_offer';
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

  select * into v_quote from public.service_quotes q where q.request_id = p_request_id and q.issue_key = p_research_run_id;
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

  select coalesce(max(q.version),0)+1 into v_version from public.service_quotes q where q.request_id = p_request_id;
  insert into public.service_quotes(request_id, version, scope, amount_minor, currency, expires_at, basis, issue_key, price_provenance)
    values(p_request_id, v_version, v_terms, p_amount_minor, 'VND',
      least(clock_timestamp()+interval '12 hours', v_research.attempted_at+interval '24 hours'),
      'kael_evidence', p_research_run_id, v_research.market_evidence || jsonb_build_object('proposal', v_offer))
    returning * into v_quote;
  return jsonb_build_object('status', 'proposed', 'quote_id', v_quote.id, 'version', v_quote.version);
end;
$$;

create or replace function nestscout_private.kael_pricing_recovery(p_actor uuid, p_run_id uuid, p_task_id uuid, p_action text, p_expected_version integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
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
      summary = 'Đã có đề xuất giá, chờ khách chấp nhận rồi mới tìm thợ. Chưa đặt lịch.',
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
$$;

do $$
declare
  v_handoff record;
begin
  for v_handoff in select h.id, h.request_id, h.quote_id from nestscout_private.service_quote_reviewer_handoffs h
    where h.state = 'pending' order by h.created_at
  loop
    update nestscout_private.service_quote_reviewer_handoffs set state = 'expired', resolved_at = clock_timestamp() where id = v_handoff.id;
    perform nestscout_private.dispatch_request(v_handoff.request_id, v_handoff.quote_id, 'expired');
  end loop;
end;
$$;

drop function public.worker_counter_quote_scope(uuid, integer, bigint, text);
drop function nestscout_private.worker_counter_quote_scope(uuid, integer, bigint, text);
drop function public.kael_read_quote_counter(uuid, uuid, uuid);
drop function nestscout_private.kael_read_quote_counter(uuid, uuid, uuid);
drop function nestscout_private.kael_evidence_reviewer(uuid, text, uuid, uuid, uuid);
drop function nestscout_private.kael_quote_attested(uuid, uuid, boolean);
