alter table public.service_invitations add column closed_reason text
  check (closed_reason is null or closed_reason in ('superseded', 'customer_released', 'request_cancelled'));
alter table public.service_job_reports add column resolved_at timestamptz;
alter table public.service_job_events drop constraint service_job_events_event_check;
alter table public.service_job_events add constraint service_job_events_event_check check (event in
  ('assigned', 'en_route', 'arrived', 'working', 'paused', 'submitted', 'accepted', 'revision_requested', 'disputed', 'scope_proposed',
   'scope_approved', 'scope_rejected', 'delay_reported', 'absence_reported', 'safety_escalated', 'resume_requested', 'resumed', 'rescheduled', 'safety_cleared'));
alter table public.service_job_releases drop constraint service_job_releases_reason_check;
alter table public.service_job_releases add constraint service_job_releases_reason_check check (reason in
  ('unavailable', 'schedule_conflict', 'cannot_reach', 'other', 'no_show', 'operator_decision', 'agreed_cancellation', 'safety_termination'));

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
  if not v_settings.enabled then
    return jsonb_build_object('outcome', 'dispatch_disabled');
  end if;
  select * into v_request from public.service_requests r where r.id = p_request_id for update;
  if not found or not exists (select 1 from public.service_quotes q
    where q.id = p_quote_id and q.request_id = p_request_id and q.accepted_at is not null) then
    return jsonb_build_object('outcome', 'invalid_request');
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
    where v_request.service_id = any (p.service_ids)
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
    perform nestscout_private.auto_accept_invitation(v_invitation);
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

CREATE OR REPLACE FUNCTION nestscout_private.confirm_booking_for_intent(p_intent_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_intent public.service_deposit_intents%rowtype;
  v_hold public.service_booking_holds%rowtype;
  v_invite public.service_invitations%rowtype;
  v_job uuid;
begin
  select * into v_intent from public.service_deposit_intents i where i.id = p_intent_id for update;
  if not found or v_intent.status <> 'paid'
    or nestscout_private.intent_collected_minor(v_intent.id) < v_intent.amount_minor then
    raise exception using errcode = '22023', message = 'deposit not verified';
  end if;
  select * into v_hold from public.service_booking_holds h where h.id = v_intent.hold_id for update;
  if v_hold.state <> 'held' or v_hold.expires_at <= clock_timestamp() then
    raise exception using errcode = '40001', message = 'hold unavailable';
  end if;
  select * into v_invite from public.service_invitations i where i.id = v_hold.invitation_id for update;
  if v_invite.state <> 'open' or v_invite.quote_id is distinct from v_hold.quote_id then
    raise exception using errcode = '40001', message = 'invitation unavailable';
  end if;
  if exists (select 1 from public.service_jobs j where j.request_id = v_hold.request_id)
    or exists (select 1 from public.service_requests r where r.id = v_hold.request_id and r.cancelled_at is not null) then
    raise exception using errcode = '40001', message = 'already assigned';
  end if;
  update public.service_booking_holds set state = 'confirmed', resolved_at = clock_timestamp() where id = v_hold.id;
  v_job := nestscout_private.assign_invitation(v_hold.invitation_id, v_hold.worker_id);
  update public.service_deposit_intents set confirmed_at = clock_timestamp(), confirmation_error = null where id = v_intent.id;
  update public.service_invitations set state = 'cancelled', closed_reason = 'superseded'
    where request_id = v_hold.request_id and id <> v_hold.invitation_id and state = 'open';
  return v_job;
end;
$function$;

CREATE OR REPLACE FUNCTION nestscout_private.release_booking_hold(p_hold_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_hold public.service_booking_holds%rowtype;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' or p_hold_id is null then
    raise exception using errcode = '42501', message = 'hold unavailable';
  end if;
  select * into v_hold from public.service_booking_holds h where h.id = p_hold_id;
  if not found or v_actor not in (v_hold.owner_id, v_hold.worker_id) then
    raise exception using errcode = '42501', message = 'hold unavailable';
  end if;
  perform 1 from public.service_requests r where r.id = v_hold.request_id for update;
  select * into v_hold from public.service_booking_holds h where h.id = p_hold_id for update;
  if v_hold.state = 'confirmed' then
    raise exception using errcode = '22023', message = 'confirmed hold cannot be released';
  end if;
  if v_hold.state <> 'held' then return false; end if;
  update public.service_booking_holds set state = 'released', resolved_at = clock_timestamp() where id = v_hold.id;
  update public.service_invitations set state = case when v_actor = v_hold.worker_id then 'declined' else 'cancelled' end,
      closed_reason = case when v_actor = v_hold.worker_id then null else 'customer_released' end
    where id = v_hold.invitation_id and state = 'open';
  return true;
end;
$function$;

CREATE OR REPLACE FUNCTION nestscout_private.cancel_service_request(p_request_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_owner uuid := auth.uid();
  v_request public.service_requests%rowtype;
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  select * into v_request from public.service_requests r where r.id = p_request_id and r.owner_id = v_owner for update;
  if not found then
    raise exception using errcode = '42501', message = 'request unavailable';
  end if;
  if v_request.cancelled_at is not null then
    return v_request.id;
  end if;
  if exists (select 1 from public.service_jobs j where j.request_id = v_request.id) then
    raise exception using errcode = '40001', message = 'already assigned';
  end if;
  update public.service_requests set cancelled_at = clock_timestamp(), cancelled_by = v_owner where id = v_request.id;
  update public.service_invitations set state = 'cancelled', closed_reason = 'request_cancelled' where request_id = v_request.id and state = 'open';
  return v_request.id;
end;
$function$;

CREATE OR REPLACE FUNCTION nestscout_private.block_start_after_absence_report()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if old.stage = 'arrived' and new.stage = 'working'
    and exists (select 1 from public.service_job_reports r where r.job_id = new.id and r.kind = 'customer_absent' and r.resolved_at is null) then
    raise exception using errcode = '22023', message = 'absence recovery policy required';
  end if;
  return new;
end;
$function$;

drop function nestscout_private.release_job(uuid, uuid, text, text, text, uuid, integer);

CREATE OR REPLACE FUNCTION nestscout_private.release_job(p_job_id uuid, p_actor uuid, p_role text, p_reason text, p_note text, p_key uuid, p_version integer, p_agreed boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_request public.service_requests%rowtype;
  v_job public.service_jobs%rowtype;
  v_request_id uuid;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_events jsonb;
  v_reports jsonb;
  v_pauses jsonb;
  v_changes jsonb;
  v_dispatch jsonb;
  v_label text;
  v_assigned boolean;
  v_action text;
  v_available timestamptz;
begin
  if p_key is null or p_actor is null or p_role is null or p_role not in ('worker', 'customer', 'operator')
    or p_reason is null or p_reason not in ('unavailable', 'schedule_conflict', 'cannot_reach', 'other', 'no_show', 'operator_decision', 'agreed_cancellation', 'safety_termination')
    or (p_role = 'operator') <> (p_reason in ('operator_decision', 'safety_termination'))
    or p_agreed is null or p_agreed <> (p_reason = 'agreed_cancellation') or (p_agreed and p_role = 'operator')
    or (v_note is not null and char_length(v_note) > 500) then
    raise exception using errcode = '22023', message = 'invalid release';
  end if;
  if exists (select 1 from public.service_job_releases x where x.released_by = p_actor and x.operation_key = p_key) then
    return jsonb_build_object('outcome', 'already_released');
  end if;
  select j.request_id into v_request_id from public.service_jobs j
    where j.id = p_job_id
      and (p_role = 'operator'
        or (p_role = 'worker' and j.worker_id = p_actor)
        or (p_role = 'customer' and exists (select 1 from public.service_requests r where r.id = j.request_id and r.owner_id = p_actor)));
  if v_request_id is null then
    raise exception using errcode = '42501', message = 'job unavailable';
  end if;
  select * into v_job from public.service_jobs j where j.id = p_job_id for update;
  if not found then
    raise exception using errcode = '40001', message = 'job changed';
  end if;
  select * into v_request from public.service_requests r where r.id = v_request_id for update;
  if not p_agreed and p_role = 'worker' and p_version is distinct from v_job.version then
    raise exception using errcode = '40001', message = 'stale job';
  end if;
  if p_agreed then
    if not (v_job.stage in ('assigned', 'en_route', 'arrived') or (v_job.stage = 'paused' and exists (
      select 1 from public.service_job_pauses p where p.job_id = v_job.id and p.resumed_at is null and p.prior_stage in ('assigned', 'en_route', 'arrived')))) then
      raise exception using errcode = '22023', message = 'cancellation not allowed at this stage';
    end if;
  elsif p_reason = 'safety_termination' then
    if v_job.stage <> 'paused' or not exists (
      select 1 from public.service_job_pauses p where p.job_id = v_job.id and p.resumed_at is null and p.category = 'safety_concern') then
      raise exception using errcode = '22023', message = 'no safety stop';
    end if;
  else
    select r.action, r.available_at into v_action, v_available from nestscout_private.job_recovery(v_job.id) r;
    if v_action is distinct from (case when p_role = 'operator' then 'escalate' else 'reassign' end) then
      raise exception using errcode = '22023', message = 'release not allowed at this stage';
    end if;
    if p_role = 'customer' and v_available > clock_timestamp() then
      raise exception using errcode = '22023', message = 'worker still has time';
    end if;
  end if;
  if exists (select 1 from public.job_change_requests c where c.job_id = v_job.id and c.status = 'pending')
    or exists (select 1 from public.service_scope_changes s where s.job_id = v_job.id)
    or exists (select 1 from public.service_submissions s where s.job_id = v_job.id)
    or exists (select 1 from public.service_cases c where c.job_id = v_job.id)
    or exists (select 1 from public.worker_reviews w where w.job_id = v_job.id) then
    raise exception using errcode = '22023', message = 'job has open changes';
  end if;
  select coalesce(jsonb_agg(to_jsonb(e) order by e.version), '[]'::jsonb) into v_events from public.service_job_events e where e.job_id = v_job.id;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.reported_from_version, r.id), '[]'::jsonb) into v_reports from public.service_job_reports r where r.job_id = v_job.id;
  select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at, p.id), '[]'::jsonb) into v_pauses from public.service_job_pauses p where p.job_id = v_job.id;
  select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at, c.id), '[]'::jsonb) into v_changes from public.job_change_requests c where c.job_id = v_job.id;
  delete from public.service_job_reports where job_id = v_job.id;
  delete from public.service_job_pauses where job_id = v_job.id;
  delete from public.job_change_requests where job_id = v_job.id;
  delete from public.service_job_events where job_id = v_job.id;
  insert into public.service_job_releases (job_id, request_id, quote_id, invitation_id, worker_id, stage, job_version, released_by, released_by_role,
    reason, note, events, reports, pauses, change_requests, operation_key)
    values (v_job.id, v_job.request_id, v_job.quote_id, v_job.invitation_id, v_job.worker_id, v_job.stage, v_job.version, p_actor, p_role,
      p_reason, v_note, v_events, v_reports, v_pauses, v_changes, p_key);
  delete from public.service_jobs where id = v_job.id;
  if p_agreed then
    update public.service_requests set cancelled_at = clock_timestamp(), cancelled_by = v_request.owner_id where id = v_request.id;
    update public.service_invitations set state = 'cancelled', closed_reason = 'request_cancelled' where request_id = v_request.id and state = 'open';
    v_dispatch := jsonb_build_object('outcome', 'cancelled');
  elsif p_reason = 'safety_termination' then
    v_dispatch := jsonb_build_object('outcome', 'operator_review');
  else
    v_dispatch := nestscout_private.dispatch_request(v_request.id, v_job.quote_id, 'worker_released');
  end if;
  v_label := left(btrim(split_part(btrim(v_request.description), E'\n', 1)), 48);
  v_assigned := exists (select 1 from public.service_jobs j where j.request_id = v_request.id);
  if p_agreed then
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      select case when p_role = 'worker' then v_request.owner_id else v_job.worker_id end, 'change_decided', v_request.id, 'Việc đã được huỷ theo thỏa thuận',
        'Việc “' || coalesce(v_label, '') || '” đã được huỷ theo thỏa thuận của hai bên. Khoản cọc đã xác minh (nếu có) được đưa vào quy trình hoàn tiền; đây chưa phải xác nhận đã hoàn tiền.';
  elsif p_reason = 'safety_termination' then
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      select u.id, 'job_withdrawn', v_request.id, 'Việc đã dừng vì an toàn',
        'Việc “' || coalesce(v_label, '') || '” đã được dừng sau khi bộ phận hỗ trợ xem xét báo cáo an toàn. Khoản cọc đã xác minh (nếu có) được đưa vào quy trình hoàn tiền; đây chưa phải xác nhận đã hoàn tiền.'
      from (select v_request.owner_id as id union select v_job.worker_id) u;
  elsif p_role = 'worker' then
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      values (v_request.owner_id, 'job_released', v_request.id, 'Thợ đã rút khỏi việc',
        case
          when v_assigned then 'Thợ trước đã rút khỏi yêu cầu “' || coalesce(v_label, '') || '”. Một thợ khác đã nhận việc thay.'
          when v_dispatch ->> 'outcome' = 'invited' then 'Thợ trước đã rút khỏi yêu cầu “' || coalesce(v_label, '') || '”. Hệ thống đã mời thợ khác; bạn sẽ được báo khi có thợ nhận.'
          else 'Thợ trước đã rút khỏi yêu cầu “' || coalesce(v_label, '') || '” và chưa có thợ khác phù hợp. Bạn có thể mời lại hoặc hủy trong Yêu cầu của tôi.'
        end);
  elsif p_role = 'customer' then
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      values (v_job.worker_id, 'job_withdrawn', v_request.id, 'Khách đã mời thợ khác',
        'Khách đã mời thợ khác cho việc “' || coalesce(v_label, '') || '” vì chưa thấy bạn đến. Việc này không còn trong danh sách của bạn.');
  else
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      values (v_job.worker_id, 'job_withdrawn', v_request.id, 'Việc đã được giao cho thợ khác',
        'Sau khi xem xét báo cáo sự cố, việc “' || coalesce(v_label, '') || '” đã được giao cho thợ khác và không còn trong danh sách của bạn.');
  end if;
  return jsonb_build_object('outcome', 'released', 'dispatch', v_dispatch);
end;
$function$;

revoke all on function nestscout_private.release_job(uuid, uuid, text, text, text, uuid, integer, boolean) from public, anon, authenticated;

create function nestscout_private.apply_agreed_reschedule(p_job_id uuid, p_proposed_for timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.service_jobs%rowtype;
  v_window integer;
  v_absent boolean;
begin
  select * into v_job from public.service_jobs j where j.id = p_job_id for update;
  if not found then
    raise exception using errcode = '42501', message = 'job unavailable';
  end if;
  v_absent := exists (select 1 from public.service_job_reports r where r.job_id = v_job.id and r.kind = 'customer_absent' and r.resolved_at is null);
  if not (v_job.stage in ('assigned', 'en_route') or (v_job.stage = 'arrived' and v_absent)) then
    raise exception using errcode = '22023', message = 'reschedule not allowed at this stage';
  end if;
  select s.visit_conflict_minutes into v_window from nestscout_private.auto_dispatch_settings s;
  if exists (
    select 1 from public.service_jobs j2 join public.service_requests r2 on r2.id = j2.request_id
    where j2.worker_id = v_job.worker_id and j2.id <> v_job.id and j2.stage not in ('submitted', 'completed')
      and r2.preferred_visit_at is not null
      and abs(extract(epoch from (r2.preferred_visit_at - p_proposed_for))) < v_window * 60
  ) or exists (
    select 1 from public.service_booking_holds h join public.service_requests r3 on r3.id = h.request_id
    where h.worker_id = v_job.worker_id and h.state = 'held' and h.expires_at > clock_timestamp() and h.request_id <> v_job.request_id
      and r3.preferred_visit_at is not null
      and abs(extract(epoch from (r3.preferred_visit_at - p_proposed_for))) < v_window * 60
  ) then
    raise exception using errcode = '40001', message = 'schedule conflict';
  end if;
  update public.service_requests set preferred_visit_at = p_proposed_for where id = v_job.request_id;
  if v_absent then
    update public.service_job_reports set resolved_at = clock_timestamp()
      where job_id = v_job.id and kind = 'customer_absent' and resolved_at is null;
    update public.service_jobs set stage = 'assigned', version = version + 1 where id = v_job.id returning * into v_job;
  else
    update public.service_jobs set version = version + 1 where id = v_job.id returning * into v_job;
  end if;
  insert into public.service_job_events (job_id, actor_id, event, version) values (v_job.id, v_job.worker_id, 'rescheduled', v_job.version);
end;
$$;
revoke all on function nestscout_private.apply_agreed_reschedule(uuid, timestamptz) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION nestscout_private.decide_job_change(p_change_id uuid, p_decision text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_change public.job_change_requests;
  v_role text;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if p_change_id is null or p_decision is null or p_decision not in ('agreed', 'declined', 'withdrawn') then
    raise exception using errcode = '22023', message = 'invalid decision';
  end if;
  select * into v_change from public.job_change_requests c where c.id = p_change_id for update;
  if not found or not nestscout_private.job_change_participant(v_change.job_id, v_actor) then
    raise exception using errcode = '42501', message = 'change not available';
  end if;
  if v_change.status <> 'pending' then
    raise exception using errcode = '22023', message = 'change closed';
  end if;
  if (p_decision = 'withdrawn') <> (v_change.requested_by = v_actor) then
    raise exception using errcode = '42501', message = 'wrong party';
  end if;
  update public.job_change_requests set status = p_decision, decided_at = clock_timestamp(),
    decided_by = case when p_decision = 'withdrawn' then null else v_actor end
  where id = p_change_id;
  if p_decision = 'agreed' then
    if v_change.kind = 'cancel' then
      v_role := case when exists (select 1 from public.service_jobs j join public.service_requests r on r.id = j.request_id
        where j.id = v_change.job_id and r.owner_id = v_actor) then 'customer' else 'worker' end;
      perform nestscout_private.release_job(v_change.job_id, v_actor, v_role, 'agreed_cancellation', v_change.reason, gen_random_uuid(), null, true);
    else
      perform nestscout_private.apply_agreed_reschedule(v_change.job_id, v_change.proposed_for);
    end if;
  end if;
  if p_decision <> 'withdrawn' and not (p_decision = 'agreed' and v_change.kind = 'cancel') then
    perform nestscout_private.notify_job_counterparty(v_change.job_id, v_actor, 'change_decided',
      case p_decision when 'agreed' then 'Đề nghị thay đổi được đồng ý' else 'Đề nghị thay đổi bị từ chối' end,
      case p_decision when 'agreed' then 'đã được bên kia đồng ý đề nghị thay đổi.' else 'đã bị bên kia từ chối đề nghị thay đổi.' end);
  end if;
  return p_decision;
end;
$function$;

CREATE OR REPLACE FUNCTION nestscout_private.submit_service_work(p_job_id uuid, p_version integer, p_key uuid, p_evidence text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_worker uuid;
  v_job public.service_jobs%rowtype;
  v_previous public.service_submissions%rowtype;
  v_submission uuid;
begin
  v_worker := nestscout_private.lock_current_worker();
  if p_key is null or p_evidence is null or char_length(btrim(p_evidence)) not between 1 and 4000 then
    raise exception using errcode = '22023', message = 'invalid evidence';
  end if;
  select * into v_job from public.service_jobs j where j.id = p_job_id and j.worker_id = v_worker for update;
  if not found then raise exception using errcode = '42501', message = 'job unavailable'; end if;
  select * into v_previous from public.service_submissions s where s.submitted_by = v_worker and s.submission_key = p_key;
  if found then
    if v_previous.job_id <> p_job_id or v_previous.evidence <> btrim(p_evidence)
      or v_previous.submitted_from_version is distinct from p_version then
      raise exception using errcode = '22023', message = 'submission key conflict';
    end if;
    return v_previous.id;
  end if;
  if v_job.version is distinct from p_version then raise exception using errcode = '40001', message = 'stale job'; end if;
  if v_job.stage <> 'working' then raise exception using errcode = '22023', message = 'invalid transition'; end if;
  if exists (select 1 from public.service_scope_changes s where s.job_id = p_job_id and s.decision = 'pending') then
    raise exception using errcode = '22023', message = 'scope decision pending';
  end if;
  insert into public.service_submissions (job_id, submitted_by, submission_key, submitted_from_version, evidence)
    values (p_job_id, v_worker, p_key, p_version, btrim(p_evidence)) returning id into v_submission;
  update public.service_jobs set stage = 'submitted', version = version + 1 where id = p_job_id;
  insert into public.service_job_events (job_id, actor_id, event, version) values (p_job_id, v_worker, 'submitted', v_job.version + 1);
  return v_submission;
end;
$function$;

alter table public.service_job_pauses add column cleared_by uuid references auth.users (id);
alter table public.service_job_pauses add column cleared_at timestamptz;
alter table public.service_job_pauses add column clearance_note text check (clearance_note is null or char_length(btrim(clearance_note)) between 1 and 500);
alter table public.service_job_pauses add column clearance_key uuid unique;
alter table public.service_job_pauses add constraint service_job_pauses_clearance_complete
  check ((cleared_at is null) = (cleared_by is null) and (cleared_at is null) = (clearance_key is null));
alter table public.service_job_pauses drop constraint service_job_pauses_check4;
alter table public.service_job_pauses add constraint service_job_pauses_resume_after_clearance
  check (category = 'ordinary_interruption' or resumed_at is null or cleared_at is not null);

CREATE OR REPLACE FUNCTION nestscout_private.request_service_resume(p_job_id uuid, p_version integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_worker uuid;
  v_job public.service_jobs%rowtype;
  v_pause public.service_job_pauses%rowtype;
  v_open boolean;
begin
  v_worker := nestscout_private.lock_current_worker();
  select * into v_job from public.service_jobs j where j.id = p_job_id and j.worker_id = v_worker for update;
  if not found then raise exception using errcode = '42501', message = 'job unavailable'; end if;
  select * into v_pause from public.service_job_pauses p where p.job_id = p_job_id and p.resumed_at is null;
  v_open := found;
  if v_open and p_version is not null and v_pause.resume_requested_by = v_worker and v_pause.resume_requested_from_version = p_version
    and exists (select 1 from public.service_job_events e where e.job_id = p_job_id and e.version = p_version + 1
      and e.actor_id = v_worker and e.event = 'resume_requested') then
    return p_version + 1;
  end if;
  if v_job.version is distinct from p_version then raise exception using errcode = '40001', message = 'stale job'; end if;
  if v_job.stage <> 'paused' or not v_open or (v_pause.category <> 'ordinary_interruption' and (v_pause.category <> 'safety_concern' or v_pause.cleared_at is null)) or v_pause.resume_requested_at is not null then
    raise exception using errcode = '22023', message = 'invalid transition';
  end if;
  if exists (select 1 from public.service_scope_changes s where s.job_id = p_job_id and s.decision = 'pending') then
    raise exception using errcode = '22023', message = 'scope decision pending';
  end if;
  if nestscout_private.job_has_dispute(p_job_id) then
    raise exception using errcode = '22023', message = 'dispute hold';
  end if;
  update public.service_job_pauses set resume_requested_by = v_worker, resume_requested_from_version = p_version,
    resume_requested_at = clock_timestamp() where id = v_pause.id;
  update public.service_jobs set version = version + 1 where id = p_job_id;
  insert into public.service_job_events (job_id, actor_id, event, version) values (p_job_id, v_worker, 'resume_requested', v_job.version + 1);
  return v_job.version + 1;
end;
$function$;

CREATE OR REPLACE FUNCTION nestscout_private.consent_service_resume(p_job_id uuid, p_version integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_owner uuid := auth.uid();
  v_job public.service_jobs%rowtype;
  v_pause public.service_job_pauses%rowtype;
  v_open boolean;
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'job unavailable';
  end if;
  select j.* into v_job from public.service_jobs j join public.service_requests r on r.id = j.request_id
    where j.id = p_job_id and r.owner_id = v_owner for update of j;
  if not found then raise exception using errcode = '42501', message = 'job unavailable'; end if;
  if p_version is not null and exists (select 1 from public.service_job_events e where e.job_id = p_job_id
    and e.version = p_version + 1 and e.actor_id = v_owner and e.event = 'resumed') then
    return p_version + 1;
  end if;
  if v_job.version is distinct from p_version then raise exception using errcode = '40001', message = 'stale job'; end if;
  select * into v_pause from public.service_job_pauses p where p.job_id = p_job_id and p.resumed_at is null for update;
  v_open := found;
  if v_job.stage <> 'paused' or not v_open or (v_pause.category <> 'ordinary_interruption' and (v_pause.category <> 'safety_concern' or v_pause.cleared_at is null))
    or v_pause.resume_requested_at is null or v_pause.resume_requested_from_version + 1 <> v_job.version then
    raise exception using errcode = '22023', message = 'invalid transition';
  end if;
  if nestscout_private.job_has_dispute(p_job_id) then
    raise exception using errcode = '22023', message = 'dispute hold';
  end if;
  if not exists (select 1 from public.worker_access_grants g
      join nestscout_private.worker_dispatch_eligibility e on e.user_id = g.user_id
      where g.user_id = v_job.worker_id and g.status = 'active' and e.active and e.basis = 'local_fixture') then
    raise exception using errcode = '42501', message = 'worker unavailable';
  end if;
  update public.service_job_pauses set resumed_by = v_owner, resumed_from_version = p_version,
    resumed_at = clock_timestamp() where id = v_pause.id;
  update public.service_jobs set stage = v_pause.prior_stage, version = version + 1 where id = p_job_id;
  insert into public.service_job_events (job_id, actor_id, event, version) values (p_job_id, v_owner, 'resumed', v_job.version + 1);
  return v_job.version + 1;
end;
$function$;

create function nestscout_private.operator_clear_safety_stop(p_job_id uuid, p_note text, p_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_operator uuid;
  v_note text := btrim(coalesce(p_note, ''));
  v_job public.service_jobs%rowtype;
  v_pause public.service_job_pauses%rowtype;
  v_owner uuid;
begin
  v_operator := nestscout_private.lock_escalation_operator();
  if p_job_id is null or p_key is null or v_note = '' or char_length(v_note) > 500 then
    raise exception using errcode = '22023', message = 'invalid clearance';
  end if;
  select * into v_pause from public.service_job_pauses p where p.clearance_key = p_key;
  if found then
    if v_pause.job_id = p_job_id and v_pause.cleared_by = v_operator then
      return jsonb_build_object('job_id', p_job_id, 'cleared', true, 'duplicate', true);
    end if;
    raise exception using errcode = '22023', message = 'clearance key conflict';
  end if;
  select * into v_job from public.service_jobs j where j.id = p_job_id for update;
  if not found then
    raise exception using errcode = '42501', message = 'job unavailable';
  end if;
  select r.owner_id into v_owner from public.service_requests r where r.id = v_job.request_id;
  if v_operator in (v_owner, v_job.worker_id) then
    raise exception using errcode = '42501', message = 'operator unavailable';
  end if;
  select * into v_pause from public.service_job_pauses p where p.job_id = p_job_id and p.resumed_at is null for update;
  if not found or v_job.stage <> 'paused' or v_pause.category <> 'safety_concern' then
    raise exception using errcode = '22023', message = 'no safety stop';
  end if;
  if v_pause.cleared_at is not null then
    raise exception using errcode = '40001', message = 'safety stop already cleared';
  end if;
  update public.service_job_pauses set cleared_by = v_operator, cleared_at = clock_timestamp(), clearance_note = v_note, clearance_key = p_key
    where id = v_pause.id;
  update public.service_jobs set version = version + 1 where id = p_job_id returning * into v_job;
  insert into public.service_job_events (job_id, actor_id, event, version) values (p_job_id, v_operator, 'safety_cleared', v_job.version);
  insert into public.notifications (recipient_id, kind, request_id, title, body)
    select u.id, 'escalation_resolved', v_job.request_id, 'Báo cáo an toàn đã được xem xét',
      'Bộ phận hỗ trợ đã xem xét báo cáo an toàn. Việc chỉ tiếp tục khi thợ yêu cầu và khách hàng đồng ý. Ghi chú: ' || left(v_note, 300)
    from (select v_owner as id union select v_job.worker_id) u;
  return jsonb_build_object('job_id', p_job_id, 'cleared', true, 'duplicate', false);
end;
$$;
revoke all on function nestscout_private.operator_clear_safety_stop(uuid, text, uuid) from public, anon, authenticated;
grant execute on function nestscout_private.operator_clear_safety_stop(uuid, text, uuid) to authenticated;
create function public.operator_clear_safety_stop(p_job_id uuid, p_note text, p_key uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.operator_clear_safety_stop(p_job_id, p_note, p_key); $$;
revoke all on function public.operator_clear_safety_stop(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.operator_clear_safety_stop(uuid, text, uuid) to authenticated;

create function nestscout_private.operator_terminate_safety_stop(p_job_id uuid, p_note text, p_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_operator uuid;
  v_note text := btrim(coalesce(p_note, ''));
  v_owner uuid;
  v_worker uuid;
  v_result jsonb;
begin
  v_operator := nestscout_private.lock_escalation_operator();
  if p_job_id is null or p_key is null or v_note = '' or char_length(v_note) > 500 then
    raise exception using errcode = '22023', message = 'invalid termination';
  end if;
  select r.owner_id, j.worker_id into v_owner, v_worker from public.service_jobs j join public.service_requests r on r.id = j.request_id where j.id = p_job_id;
  if not found then
    if exists (select 1 from public.service_job_releases x where x.released_by = v_operator and x.operation_key = p_key and x.job_id = p_job_id) then
      return jsonb_build_object('job_id', p_job_id, 'terminated', true, 'duplicate', true);
    end if;
    raise exception using errcode = '42501', message = 'job unavailable';
  end if;
  if v_operator in (v_owner, v_worker) then
    raise exception using errcode = '42501', message = 'operator unavailable';
  end if;
  v_result := nestscout_private.release_job(p_job_id, v_operator, 'operator', 'safety_termination', v_note, p_key, null, false);
  return jsonb_build_object('job_id', p_job_id, 'terminated', true, 'duplicate', v_result ->> 'outcome' = 'already_released');
end;
$$;
revoke all on function nestscout_private.operator_terminate_safety_stop(uuid, text, uuid) from public, anon, authenticated;
grant execute on function nestscout_private.operator_terminate_safety_stop(uuid, text, uuid) to authenticated;
create function public.operator_terminate_safety_stop(p_job_id uuid, p_note text, p_key uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.operator_terminate_safety_stop(p_job_id, p_note, p_key); $$;
revoke all on function public.operator_terminate_safety_stop(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.operator_terminate_safety_stop(uuid, text, uuid) to authenticated;
