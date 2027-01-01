alter table public.service_quotes drop constraint service_quotes_basis_check;
alter table public.service_quotes add constraint service_quotes_basis_check check (
  (basis = 'local_fixture' and price_provenance is null)
  or (basis = 'staff_quote' and price_provenance is null and issued_by is not null and issue_key is not null)
  or (basis in ('market_research', 'kael_evidence') and price_provenance is not null
    and jsonb_typeof(price_provenance) = 'object' and pg_column_size(price_provenance) <= 12000));

drop trigger service_quotes_freeze_kael_terms on public.service_quotes;
create trigger service_quotes_freeze_kael_terms before update on public.service_quotes
  for each row when (old.basis in ('kael_evidence', 'staff_quote')) execute function nestscout_private.freeze_kael_quote_terms();

create or replace function nestscout_private.kael_quote_current(p_quote uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.service_quotes q
    join public.service_requests r on r.id = q.request_id
    where q.id = p_quote and q.basis in ('kael_evidence', 'staff_quote')
      and q.rejected_at is null and r.cancelled_at is null
      and (q.accepted_at is not null or q.expires_at > clock_timestamp())
      and (q.basis = 'staff_quote' or nestscout_private.has_consent(r.owner_id, 'ai_sharing'))
      and not exists (select 1 from public.service_quotes newer where newer.request_id = q.request_id and newer.version > q.version)
  );
$$;

create or replace function nestscout_private.require_accepted_kael_quote()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.service_quotes q where q.id = new.quote_id and q.basis in ('kael_evidence', 'staff_quote'))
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

create or replace function nestscout_private.block_unverified_commercial_execution()
returns trigger language plpgsql set search_path = ''
as $$
declare
  v_gate_approval boolean := false;
begin
  if session_user = current_user then
    if tg_table_name = 'service_quotes' and to_jsonb(new)->>'basis' in ('kael_evidence', 'staff_quote') then
      null;
    elsif tg_table_name = 'service_invitations' and exists (
      select 1 from public.service_quotes q where q.id=(to_jsonb(new)->>'quote_id')::uuid and q.basis in ('kael_evidence', 'staff_quote')
    ) then
      null;
    else
      return new;
    end if;
  end if;
  if tg_table_name = 'service_quotes' then
    if (tg_op = 'INSERT' and new.accepted_at is not null)
      or (tg_op = 'UPDATE' and old.accepted_at is null and new.accepted_at is not null) then
      if tg_op = 'UPDATE' and old.basis in ('kael_evidence', 'staff_quote') and new.basis = old.basis and auth.uid()=new.accepted_by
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
          where q.id=old.quote_id and q.request_id=old.request_id and q.basis in ('kael_evidence', 'staff_quote')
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
        and new.args->>'pricing_basis' in ('kael_evidence', 'staff_quote') then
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
  select coalesce(p_args->>'pricing_basis' in ('kael_evidence', 'staff_quote')
    and exists (select 1 from public.service_quotes q
      where q.id = nestscout_private.kael_json_uuid(p_args->'quote_id') and q.basis = p_args->>'pricing_basis')
    and p_args->'kael_evidence_ready'='true'::jsonb
    and exists (select 1 from nestscout_private.booking_v3_settings where singleton and not enabled)
    and nestscout_private.kael_quote_current(nestscout_private.kael_json_uuid(p_args->'quote_id'))
    and nestscout_private.kael_effect_target_valid_before_pricing_guard(p_actor,p_tool,p_args),false);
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
 and (q.basis not in ('kael_evidence', 'staff_quote') or nestscout_private.kael_quote_current(q.id))
 and not exists (select 1 from public.service_jobs j where j.request_id = i.request_id)
 and (own_hold.id is not null or not exists (
   select 1 from public.service_booking_holds h where h.request_id = i.request_id
     and (h.state = 'confirmed' or (h.state = 'held' and h.expires_at > clock_timestamp()))));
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
  if v_basis in ('kael_evidence', 'staff_quote') then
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
  if v_basis in ('kael_evidence', 'staff_quote') and not nestscout_private.kael_quote_current(p_quote_id) then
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
    where (v_basis not in ('kael_evidence', 'staff_quote') or nestscout_private.kael_quote_pair(v_request.owner_id, p.worker_id))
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
    if v_basis not in ('kael_evidence', 'staff_quote') then perform nestscout_private.auto_accept_invitation(v_invitation); end if;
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

create or replace function nestscout_private.route_device_push() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  recipient uuid;
  destination text;
  event text := tg_table_name||':'||coalesce(to_jsonb(new)->>'id',to_jsonb(new)->>'quote_id',to_jsonb(new)->>'reference',to_jsonb(new)->>'worker_id');
begin
  case tg_table_name
  when 'notifications' then
    if new.kind='quote_received' then return new; end if;
    recipient:=new.recipient_id;
    destination:=case when new.kind='job_offered' then 'worker-offers'
      when new.kind in ('debt_notice','payout_update') then 'worker-earnings'
      when exists(select from public.service_requests where id=new.request_id and owner_id=recipient) then 'requests'
      when new.request_id is not null then 'worker-notifications'
      else 'notifications' end;
  when 'service_quotes' then
    if new.basis not in ('kael_evidence','staff_quote','market_research') then return new; end if;
    select owner_id into recipient from public.service_requests where id=new.request_id;
    destination:='quotes';
  when 'service_quote_scope_reviews' then
    if new.decision is null then recipient:=new.worker_id; destination:='worker-offers';
    else
      if new.decision not in ('countered','agreed') then return new; end if;
      select r.owner_id into recipient from public.service_quotes q join public.service_requests r on r.id=q.request_id where q.id=new.quote_id;
      destination:='quotes';
      event:=event||':'||new.decision;
    end if;
  when 'community_posts' then
    if new.status not in ('published','held','rejected','removed') then return new; end if;
    recipient:=new.author_id; destination:='community'; event:=event||':'||new.status;
  when 'community_comments' then
    if new.status<>'published' then return new; end if;
    if new.parent_id is null then select author_id into recipient from public.community_posts where id=new.post_id;
    else select author_id into recipient from public.community_comments where id=new.parent_id; end if;
    if recipient=new.author_id then return new; end if;
    destination:='community';
  when 'service_cases' then
    select case when j.worker_id=new.opened_by then r.owner_id else j.worker_id end,
      case when j.worker_id=new.opened_by then 'requests' else 'worker-notifications' end into recipient,destination
    from public.service_jobs j join public.service_requests r on r.id=j.request_id where j.id=new.job_id;
  when 'service_requests' then
    perform nestscout_private.queue_device_push(j.worker_id,'worker-notifications',event||':'||txid_current())
      from public.service_jobs j where j.request_id=new.id;
    return new;
  when 'finance_reward_awards' then
    recipient:=new.worker_id; destination:='worker-earnings'; event:=event||':'||new.tier||':'||new.awarded_at;
  when 'finance_orders' then
    recipient:=new.worker_id; destination:='worker-earnings'; event:=event||':'||new.status;
  end case;
  if recipient is not null and event is not null then
    perform nestscout_private.queue_device_push(recipient,destination,event);
  end if;
  return new;
end;
$$;

create function nestscout_private.admin_quote_queue()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform nestscout_private.require_admin_qualification();
  return (
    with waiting as (
      select r.id as request_id, r.service_id, a.label as area, r.description, r.photo_note, r.preferred_visit_at, r.created_at,
        (select count(*) from public.request_photos p where p.request_id = r.id) as photo_count,
        q.amount_minor as last_amount_minor, case when q.rejected_at is not null then 'rejected' when q.id is not null then 'expired' end as last_outcome
      from public.service_requests r
      left join public.service_areas a on a.code = r.area_code
      left join lateral (
        select * from public.service_quotes s where s.request_id = r.id order by s.version desc limit 1
      ) q on true
      where r.cancelled_at is null and r.created_at > statement_timestamp() - interval '30 days'
        and not exists (select 1 from public.service_jobs j where j.request_id = r.id)
        and (q.id is null or (q.basis = 'staff_quote' and q.accepted_at is null
          and (q.rejected_at is not null or q.expires_at <= statement_timestamp())))
    )
    select jsonb_build_object('total', (select count(*) from waiting), 'items', coalesce((
      select jsonb_agg(to_jsonb(w) order by w.created_at, w.request_id)
      from (select * from waiting order by created_at, request_id limit 50) w), '[]'::jsonb))
  );
end;
$$;

create function nestscout_private.admin_issue_quote(p_request uuid, p_key uuid, p_amount_minor bigint, p_scope text, p_valid_hours integer)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_staff uuid := nestscout_private.require_admin_qualification();
  v_scope text := btrim(coalesce(p_scope, ''));
  v_request public.service_requests%rowtype;
  v_latest public.service_quotes%rowtype;
  v_issued public.service_quotes%rowtype;
begin
  if p_request is null or p_key is null or char_length(v_scope) not between 10 and 1000
    or p_amount_minor is null or p_amount_minor not between 10000 and 100000000 or p_amount_minor % 1000 <> 0
    or p_valid_hours is null or p_valid_hours not between 1 and 168 then
    raise exception using errcode = '22023', message = 'invalid quote';
  end if;
  select * into v_request from public.service_requests r where r.id = p_request for update;
  if not found or v_request.cancelled_at is not null then
    raise exception using errcode = '22023', message = 'request unavailable';
  end if;
  if v_request.owner_id = v_staff then
    raise exception using errcode = '42501', message = 'self quote not allowed';
  end if;
  select * into v_issued from public.service_quotes q where q.request_id = p_request and q.issue_key = p_key;
  if found then
    if v_issued.basis <> 'staff_quote' or v_issued.issued_by is distinct from v_staff
      or v_issued.scope <> v_scope or v_issued.amount_minor <> p_amount_minor then
      raise exception using errcode = '22023', message = 'issue key conflict';
    end if;
    return v_issued.id;
  end if;
  select * into v_latest from public.service_quotes q where q.request_id = p_request order by q.version desc limit 1;
  if (v_latest.id is not null and v_latest.rejected_at is null and v_latest.expires_at > clock_timestamp())
    or exists (select 1 from public.service_quotes q where q.request_id = p_request and q.accepted_at is not null)
    or exists (select 1 from public.service_jobs j where j.request_id = p_request) then
    raise exception using errcode = '22023', message = 'quote already open';
  end if;
  insert into public.service_quotes (request_id, version, scope, amount_minor, currency, expires_at, basis, issued_by, issue_key)
    values (p_request, coalesce(v_latest.version, 0) + 1, v_scope, p_amount_minor, 'VND',
      clock_timestamp() + make_interval(hours => p_valid_hours), 'staff_quote', v_staff, p_key)
    returning * into v_issued;
  return v_issued.id;
end;
$$;

revoke all on function nestscout_private.admin_quote_queue() from public, anon, authenticated, service_role;
revoke all on function nestscout_private.admin_issue_quote(uuid, uuid, bigint, text, integer) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.admin_quote_queue() to authenticated;
grant execute on function nestscout_private.admin_issue_quote(uuid, uuid, bigint, text, integer) to authenticated;

create function public.admin_quote_queue()
returns jsonb language sql stable security invoker set search_path = ''
as $$ select nestscout_private.admin_quote_queue(); $$;
create function public.admin_issue_quote(p_request uuid, p_key uuid, p_amount_minor bigint, p_scope text, p_valid_hours integer)
returns uuid language sql security invoker set search_path = ''
as $$ select nestscout_private.admin_issue_quote(p_request, p_key, p_amount_minor, p_scope, p_valid_hours); $$;
revoke all on function public.admin_quote_queue() from public, anon, authenticated, service_role;
revoke all on function public.admin_issue_quote(uuid, uuid, bigint, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.admin_quote_queue() to authenticated;
grant execute on function public.admin_issue_quote(uuid, uuid, bigint, text, integer) to authenticated;
