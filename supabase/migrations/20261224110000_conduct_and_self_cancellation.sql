create table nestscout_private.conduct_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id),
  role text not null check (role in ('worker', 'customer')),
  kind text not null check (kind in ('late_withdrawal', 'no_show', 'late_cancel')),
  points smallint not null check (points between 0 and 2),
  job_id uuid not null,
  request_id uuid not null references public.service_requests (id) on delete cascade,
  occurred_at timestamptz not null default clock_timestamp(),
  appeal_note text check (char_length(btrim(appeal_note)) between 1 and 1000),
  appealed_at timestamptz,
  decision text check (decision in ('voided', 'kept')),
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  decision_note text check (char_length(btrim(decision_note)) between 1 and 500),
  unique (user_id, job_id, kind),
  check (num_nulls(appeal_note, appealed_at) in (0, 2)),
  check (num_nulls(decision, decided_by, decided_at, decision_note) in (0, 4)),
  check (role = 'worker' or points = 0)
);
create index conduct_events_user_time on nestscout_private.conduct_events (user_id, occurred_at desc);
alter table nestscout_private.conduct_events enable row level security;
revoke all on table nestscout_private.conduct_events from public, anon, authenticated, service_role;

alter table public.notifications
  drop constraint notifications_kind_check,
  add constraint notifications_kind_check check (kind in ('quote_received', 'job_assigned', 'job_progress', 'work_submitted', 'job_completed',
    'scope_proposed', 'job_offered', 'work_approved', 'revision_requested', 'work_disputed', 'scope_approved', 'scope_rejected', 'resume_agreed',
    'review_received', 'change_requested', 'change_decided', 'job_auto_accepted', 'dispatch_exhausted', 'job_released', 'job_withdrawn',
    'job_escalated', 'escalation_received', 'escalation_resolved', 'job_en_route', 'job_arrived', 'job_working', 'job_paused',
    'booking_hold_ended', 'refund_update', 'balance_due', 'case_resolved', 'payout_update', 'signature_requested', 'debt_notice', 'conduct_notice'));

create function nestscout_private.worker_conduct_points(p_worker uuid, p_at timestamptz)
returns integer
language sql stable set search_path = ''
as $$
  select coalesce(sum(e.points), 0)::integer from nestscout_private.conduct_events e
  where e.user_id = p_worker and e.role = 'worker' and e.decision is distinct from 'voided'
    and e.occurred_at > p_at - interval '30 days' and e.occurred_at <= p_at;
$$;
revoke all on function nestscout_private.worker_conduct_points(uuid, timestamptz) from public;

create function nestscout_private.worker_paused_until(p_worker uuid)
returns timestamptz
language sql stable set search_path = ''
as $$
  select max(e.occurred_at) + interval '7 days' from nestscout_private.conduct_events e
  where e.user_id = p_worker and e.role = 'worker' and e.points > 0 and e.decision is distinct from 'voided'
    and e.occurred_at > clock_timestamp() - interval '7 days'
    and nestscout_private.worker_conduct_points(p_worker, e.occurred_at) >= 3;
$$;
revoke all on function nestscout_private.worker_paused_until(uuid) from public;

create function nestscout_private.record_conduct(p_user uuid, p_role text, p_kind text, p_points integer, p_job uuid, p_request uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_paused timestamptz;
begin
  insert into nestscout_private.conduct_events (user_id, role, kind, points, job_id, request_id)
    values (p_user, p_role, p_kind, p_points, p_job, p_request) on conflict do nothing;
  if not found or p_points = 0 then
    return;
  end if;
  v_paused := nestscout_private.worker_paused_until(p_user);
  insert into public.notifications (recipient_id, kind, request_id, title, body)
    values (p_user, 'conduct_notice', p_request, 'Bạn bị ghi ' || p_points || ' điểm vi phạm',
      case p_kind when 'no_show' then 'Lý do: không tới làm việc đã nhận. ' else 'Lý do: rút khỏi việc sát giờ hẹn. ' end
        || 'Tổng trong 30 ngày: ' || nestscout_private.worker_conduct_points(p_user, clock_timestamp()) || ' điểm. '
        || case when v_paused is null then 'Hiện bạn vẫn nhận việc bình thường. Đủ 3 điểm trong 30 ngày thì sẽ bị tạm dừng 7 ngày. '
          else 'Bạn tạm dừng nhận việc mới đến ' || to_char(v_paused at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI DD/MM/YYYY') || '; việc đang làm không bị ảnh hưởng. ' end
        || 'Nếu thấy chưa đúng, bạn có thể khiếu nại trong App.');
end;
$$;
revoke all on function nestscout_private.record_conduct(uuid, text, text, integer, uuid, uuid) from public;

create function nestscout_private.record_release_conduct()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid;
  v_visit timestamptz;
  v_stage text := coalesce((select p.value ->> 'prior_stage' from jsonb_array_elements(new.pauses) p (value)
    where new.stage = 'paused' and p.value ->> 'resumed_at' is null limit 1), new.stage);
begin
  select r.owner_id, r.preferred_visit_at into v_owner, v_visit from public.service_requests r where r.id = new.request_id;
  if new.released_by_role = 'customer' and new.reason = 'no_show' then
    perform nestscout_private.record_conduct(new.worker_id, 'worker', 'no_show', 2, new.job_id, new.request_id);
  elsif new.released_by_role = 'worker' and new.reason not in ('agreed_cancellation', 'no_show') then
    if v_stage = 'assigned' and v_visit < clock_timestamp() then
      perform nestscout_private.record_conduct(new.worker_id, 'worker', 'no_show', 2, new.job_id, new.request_id);
    elsif v_stage = 'en_route' or v_visit < clock_timestamp() + interval '2 hours' then
      perform nestscout_private.record_conduct(new.worker_id, 'worker', 'late_withdrawal', 1, new.job_id, new.request_id);
    end if;
  elsif new.reason = 'customer_cancelled' and v_visit < clock_timestamp() + interval '2 hours'
    or new.reason = 'agreed_cancellation' and v_stage in ('en_route', 'arrived') and exists (
      select 1 from jsonb_array_elements(new.change_requests) c (value)
      where c.value ->> 'kind' = 'cancel' and c.value ->> 'status' = 'agreed' and c.value ->> 'requested_by' = v_owner::text) then
    perform nestscout_private.record_conduct(v_owner, 'customer', 'late_cancel', 0, new.job_id, new.request_id);
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.record_release_conduct() from public;
create trigger service_job_releases_record_conduct after insert on public.service_job_releases
  for each row execute function nestscout_private.record_release_conduct();

create function nestscout_private.record_absence_conduct()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform nestscout_private.record_conduct(r.owner_id, 'customer', 'no_show', 0, new.job_id, r.id)
    from public.service_jobs j join public.service_requests r on r.id = j.request_id where j.id = new.job_id;
  return new;
end;
$$;
revoke all on function nestscout_private.record_absence_conduct() from public;
create trigger service_job_reports_record_conduct after insert on public.service_job_reports
  for each row when (new.kind = 'customer_absent') execute function nestscout_private.record_absence_conduct();

create or replace function nestscout_private.fixture_worker_dispatchable(p_worker uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select nestscout_private.worker_operationally_eligible(p_worker)
    and nestscout_private.worker_paused_until(p_worker) is null
    and exists (select 1 from public.worker_public_profiles p
      where p.worker_id = p_worker and p.accepting_jobs
        and cardinality(array_remove(nestscout_private.worker_missing_items(p_worker),
          case when nestscout_private.worker_qualified(p_worker) then null else 'identity' end)) = 0);
$$;

create or replace function nestscout_private.assign_invitation(p_invitation_id uuid, p_worker_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_invite public.service_invitations%rowtype;
  v_job uuid;
  v_reason text;
begin
  select * into v_invite from public.service_invitations i where i.id = p_invitation_id and i.worker_id = p_worker_id;
  if not found then
    raise exception using errcode = '42501', message = 'invitation unavailable';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('worker_capacity:' || p_worker_id::text, 0));
  if nestscout_private.worker_paused_until(p_worker_id) is not null then
    raise exception using errcode = '22023', message = 'worker paused';
  end if;
  v_reason := nestscout_private.worker_unavailable_reason(p_worker_id, v_invite.request_id);
  if v_reason = 'capacity' then
    raise exception using errcode = '40001', message = 'worker at capacity';
  elsif v_reason = 'schedule_conflict' then
    raise exception using errcode = '40001', message = 'schedule conflict';
  end if;
  insert into public.service_jobs (request_id, quote_id, invitation_id, worker_id)
    values (v_invite.request_id, v_invite.quote_id, v_invite.id, p_worker_id) returning id into v_job;
  insert into public.service_job_events (job_id, actor_id, event, version)
    values (v_job, p_worker_id, 'assigned', 1);
  update public.service_invitations set state = 'accepted' where id = v_invite.id;
  return v_job;
end;
$$;

alter table public.service_job_releases
  drop constraint service_job_releases_reason_check,
  add constraint service_job_releases_reason_check check (reason in ('unavailable', 'schedule_conflict', 'cannot_reach', 'other', 'no_show',
    'operator_decision', 'agreed_cancellation', 'safety_termination', 'customer_cancelled'));

create or replace function nestscout_private.release_job(p_job_id uuid, p_actor uuid, p_role text, p_reason text, p_note text, p_key uuid, p_version integer, p_agreed boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_request public.service_requests%rowtype;
  v_job public.service_jobs%rowtype;
  v_request_id uuid;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_events jsonb;
  v_reports jsonb;
  v_pauses jsonb;
  v_changes jsonb;
  v_scopes jsonb;
  v_submissions jsonb;
  v_dispatch jsonb;
  v_label text;
  v_assigned boolean;
  v_action text;
  v_available timestamptz;
begin
  if p_key is null or p_actor is null or p_role is null or p_role not in ('worker', 'customer', 'operator')
    or p_reason is null or p_reason not in ('unavailable', 'schedule_conflict', 'cannot_reach', 'other', 'no_show', 'operator_decision', 'agreed_cancellation', 'safety_termination', 'customer_cancelled')
    or (p_role = 'operator') <> (p_reason in ('operator_decision', 'safety_termination'))
    or p_agreed is null or p_agreed <> (p_reason = 'agreed_cancellation') or (p_agreed and p_role = 'operator')
    or (p_reason = 'customer_cancelled' and p_role <> 'customer')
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
  elsif p_reason = 'customer_cancelled' then
    if v_job.stage <> 'assigned' then
      raise exception using errcode = '40001', message = 'already assigned';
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
  if (p_reason <> 'customer_cancelled' and exists (select 1 from public.job_change_requests c where c.job_id = v_job.id and c.status = 'pending'))
    or (p_reason <> 'safety_termination' and (exists (select 1 from public.service_scope_changes s where s.job_id = v_job.id)
      or exists (select 1 from public.service_submissions s where s.job_id = v_job.id)))
    or exists (select 1 from public.service_cases c where c.job_id = v_job.id)
    or exists (select 1 from public.worker_reviews w where w.job_id = v_job.id) then
    raise exception using errcode = '22023', message = 'job has open changes';
  end if;
  select coalesce(jsonb_agg(to_jsonb(e) order by e.version), '[]'::jsonb) into v_events from public.service_job_events e where e.job_id = v_job.id;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.reported_from_version, r.id), '[]'::jsonb) into v_reports from public.service_job_reports r where r.job_id = v_job.id;
  select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at, p.id), '[]'::jsonb) into v_pauses from public.service_job_pauses p where p.job_id = v_job.id;
  select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at, c.id), '[]'::jsonb) into v_changes from public.job_change_requests c where c.job_id = v_job.id;
  if p_reason = 'safety_termination' then
    select coalesce(jsonb_agg(to_jsonb(s) || jsonb_build_object('materials', coalesce((select jsonb_agg(to_jsonb(m) order by m.position)
      from public.service_scope_materials m where m.scope_change_id = s.id), '[]'::jsonb)) order by s.sequence, s.id), '[]'::jsonb)
      into v_scopes from public.service_scope_changes s where s.job_id = v_job.id;
    select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at, x.id), '[]'::jsonb) into v_submissions from public.service_submissions x where x.job_id = v_job.id;
    insert into nestscout_private.service_job_release_history (job_id, scope_changes, submissions) values (v_job.id, v_scopes, v_submissions);
    delete from public.service_scope_changes where job_id = v_job.id;
    delete from public.service_submissions where job_id = v_job.id;
  end if;
  delete from public.service_job_reports where job_id = v_job.id;
  delete from public.service_job_pauses where job_id = v_job.id;
  delete from public.job_change_requests where job_id = v_job.id;
  delete from public.service_job_events where job_id = v_job.id;
  insert into public.service_job_releases (job_id, request_id, quote_id, invitation_id, worker_id, stage, job_version, released_by, released_by_role,
    reason, note, events, reports, pauses, change_requests, operation_key)
    values (v_job.id, v_job.request_id, v_job.quote_id, v_job.invitation_id, v_job.worker_id, v_job.stage, v_job.version, p_actor, p_role,
      p_reason, v_note, v_events, v_reports, v_pauses, v_changes, p_key);
  delete from public.service_jobs where id = v_job.id;
  if p_agreed or p_reason = 'customer_cancelled' then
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
  elsif p_reason = 'customer_cancelled' then
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      values (v_job.worker_id, 'job_withdrawn', v_request.id, 'Khách đã hủy yêu cầu',
        'Khách đã hủy yêu cầu “' || coalesce(v_label, '') || '” trước khi bạn lên đường. Việc này không còn trong danh sách của bạn.');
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
$$;

create or replace function nestscout_private.cancel_service_request(p_request_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_request public.service_requests%rowtype;
  v_job uuid;
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  perform 1 from public.service_jobs j join public.service_requests r on r.id = j.request_id
    where j.request_id = p_request_id and r.owner_id = v_owner for update of j;
  select * into v_request from public.service_requests r where r.id = p_request_id and r.owner_id = v_owner for update;
  if not found then
    raise exception using errcode = '42501', message = 'request unavailable';
  end if;
  if v_request.cancelled_at is not null then
    return v_request.id;
  end if;
  select j.id into v_job from public.service_jobs j where j.request_id = v_request.id;
  if found then
    perform nestscout_private.release_job(v_job, v_owner, 'customer', 'customer_cancelled', null, gen_random_uuid(), null);
    return v_request.id;
  end if;
  update public.service_requests set cancelled_at = clock_timestamp(), cancelled_by = v_owner where id = v_request.id;
  update public.service_invitations set state = 'cancelled', closed_reason = 'request_cancelled' where request_id = v_request.id and state = 'open';
  return v_request.id;
end;
$$;

create or replace function nestscout_private.dispatch_state(p_owner uuid, p_request_ids uuid[])
returns table(request_id uuid, state text, open_invites integer, earliest_expiry timestamptz, rounds integer, can_retry boolean, can_cancel boolean, can_reclassify boolean, next_retry_at timestamptz, retries_left integer, last_outcome text, can_reassign boolean, reassign_at timestamptz, job_stage text, can_escalate boolean, escalate_at timestamptz, escalated_at timestamptz, escalation_status text, escalation_resolution text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_settings nestscout_private.auto_dispatch_settings%rowtype;
begin
  select * into v_settings from nestscout_private.auto_dispatch_settings;
  return query
  with f as (
    select r.id as rid, r.service_id as sid, r.cancelled_at is not null as cancelled,
      jj.id is not null as has_job,
      exists (select 1 from public.service_quotes q where q.request_id = r.id and q.accepted_at is not null) as has_accepted,
      (select count(*) from public.service_invitations i where i.request_id = r.id and i.state = 'open' and i.expires_at > clock_timestamp()) as live,
      (select min(i.expires_at) from public.service_invitations i where i.request_id = r.id and i.state = 'open' and i.expires_at > clock_timestamp()) as next_expiry,
      (select count(*) from public.service_invitations i where i.request_id = r.id and i.state = 'open' and i.expires_at <= clock_timestamp()) as lapsed,
      (select count(*) from public.service_invitations i where i.request_id = r.id) as total,
      jj.stage as job_stage,
      rec.action as rec_action, rec.available_at as rec_at, rec.escalated_at as rec_escalated,
      esc.status as esc_status, esc.resolution as esc_resolution,
      d.round_count, d.last_outcome as last_round_outcome, d.manual_used, d.last_invited, d.last_empty
    from public.service_requests r
    left join lateral (select j.id, j.stage from public.service_jobs j where j.request_id = r.id) jj on true
    left join lateral nestscout_private.job_recovery(jj.id) rec on jj.id is not null
    left join lateral (
      select case when x.status = 'reviewing' and nestscout_private.escalation_review_stale(x.reviewed_at, x.reviewed_by) then 'open' else x.status end as status,
        x.resolution
      from public.service_job_escalations x where x.job_id = jj.id
    ) esc on jj.id is not null
    left join lateral (
      select count(*) as round_count,
        (array_agg(x.outcome order by x.round desc))[1] as last_outcome,
        count(*) filter (where x.reason = 'manual_retry' and x.outcome = 'invited') as manual_used,
        max(x.created_at) filter (where x.outcome = 'invited') as last_invited,
        max(x.created_at) filter (where x.outcome = 'no_eligible_worker' and x.reason in ('manual_retry', 'recovery')) as last_empty
      from public.service_dispatch_rounds x where x.request_id = r.id
    ) d on true
    where r.id = any (p_request_ids) and r.owner_id = p_owner
  ), s as (
    select f.*,
      case
        when f.cancelled then 'cancelled'
        when f.has_job then 'assigned'
        when not f.has_accepted then 'awaiting_acceptance'
        when f.live > 0 then 'searching'
        when f.lapsed > 0 then 'recovering'
        when f.sid is null then 'needs_service'
        when f.total = 0 and f.round_count = 0 then 'not_dispatched'
        when f.total = 0 then 'no_match'
        else 'exhausted'
      end as st,
      greatest(f.last_invited + make_interval(mins => v_settings.retry_cooldown_minutes),
        f.last_empty + make_interval(secs => v_settings.empty_retry_cooldown_seconds)) as retry_at
    from f
  )
  select s.rid, s.st, s.live::integer, s.next_expiry, s.round_count::integer,
    s.st in ('not_dispatched', 'no_match', 'exhausted') and v_settings.enabled
      and (s.st = 'not_dispatched' or s.manual_used < v_settings.max_manual_retries)
      and (s.retry_at is null or s.retry_at <= clock_timestamp()),
    s.st not in ('cancelled', 'assigned') or (s.st = 'assigned' and s.job_stage = 'assigned'),
    s.st = 'needs_service',
    case when s.retry_at > clock_timestamp() then s.retry_at end,
    case when s.st in ('not_dispatched', 'no_match', 'exhausted') then greatest(v_settings.max_manual_retries - s.manual_used, 0)::integer end,
    s.last_round_outcome,
    s.st = 'assigned' and coalesce(s.rec_action = 'reassign' and s.rec_at <= clock_timestamp(), false),
    case when s.st = 'assigned' and s.rec_action = 'reassign' then s.rec_at end,
    s.job_stage,
    s.st = 'assigned' and coalesce(s.rec_action = 'escalate' and s.rec_escalated is null and s.rec_at <= clock_timestamp(), false),
    case when s.st = 'assigned' and s.rec_action = 'escalate' and s.rec_escalated is null then s.rec_at end,
    case when s.st = 'assigned' and s.rec_action = 'escalate' then s.rec_escalated end,
    case when s.st = 'assigned' then s.esc_status end,
    case when s.st = 'assigned' then s.esc_resolution end
  from s;
end;
$$;

create or replace function nestscout_private.kael_effect_target_valid_before_pricing_guard(p_actor uuid, p_tool text, p_args jsonb)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_quote public.service_quotes%rowtype;
  v_invite public.service_invitations%rowtype;
  v_job public.service_jobs%rowtype;
  v_submission public.service_submissions%rowtype;
  v_request public.service_requests%rowtype;
  v_state record;
  v_version integer;
  v_decision text := p_args ->> 'decision';
  v_reason text := p_args ->> 'reason';
begin
  if p_tool = 'service_quote_decision' then
    v_version := nestscout_private.kael_json_int(p_args -> 'quote_version');
    select q.* into v_quote from public.service_quotes q join public.service_requests r on r.id = q.request_id
      where q.id = nestscout_private.kael_json_uuid(p_args -> 'quote_id') and r.owner_id = p_actor and r.cancelled_at is null;
    return found and v_decision in ('accepted', 'rejected') and v_quote.version = v_version
      and v_quote.accepted_at is null and v_quote.rejected_at is null and v_quote.expires_at > clock_timestamp()
      and not exists (select 1 from public.service_quotes x where x.request_id = v_quote.request_id
        and (x.version > v_quote.version or x.accepted_at is not null));
  elsif p_tool = 'worker_offer_decision' then
    v_version := nestscout_private.kael_json_int(p_args -> 'quote_version');
    select * into v_invite from public.service_invitations i
      where i.id = nestscout_private.kael_json_uuid(p_args -> 'invitation_id') and i.worker_id = p_actor;
    return found and v_decision in ('accept', 'decline') and nestscout_private.kael_worker_dispatchable(p_actor)
      and v_invite.state = 'open' and v_invite.expires_at > clock_timestamp()
      and v_invite.quote_id = nestscout_private.kael_json_uuid(p_args -> 'quote_id')
      and exists (select 1 from public.service_quotes q where q.id = v_invite.quote_id and q.version = v_version and q.accepted_at is not null)
      and not exists (select 1 from public.service_requests r where r.id = v_invite.request_id and r.cancelled_at is not null)
      and not exists (select 1 from public.service_jobs j where j.request_id = v_invite.request_id);
  elsif p_tool = 'worker_job_advance' then
    v_version := nestscout_private.kael_json_int(p_args -> 'version');
    select * into v_job from public.service_jobs j
      where j.id = nestscout_private.kael_json_uuid(p_args -> 'job_id') and j.worker_id = p_actor;
    return found and nestscout_private.kael_worker_dispatchable(p_actor) and v_job.version = v_version
      and ((v_job.stage = 'assigned' and p_args ->> 'next' = 'en_route')
        or (v_job.stage = 'en_route' and p_args ->> 'next' = 'arrived')
        or (v_job.stage = 'arrived' and p_args ->> 'next' = 'working'));
  elsif p_tool = 'work_submission_decision' then
    v_version := nestscout_private.kael_json_int(p_args -> 'job_version');
    select s.* into v_submission from public.service_submissions s
      join public.service_jobs j on j.id = s.job_id
      join public.service_requests r on r.id = j.request_id
      where s.id = nestscout_private.kael_json_uuid(p_args -> 'submission_id') and r.owner_id = p_actor
        and j.version = v_version and j.stage = 'submitted';
    return found and v_submission.decision = 'pending'
      and ((v_decision = 'accepted' and coalesce(v_reason, '') = '')
        or (v_decision = 'revision_requested' and char_length(btrim(coalesce(v_reason, ''))) between 1 and 4000));
  elsif p_tool = 'service_request_redispatch' then
    select * into v_request from public.service_requests r
      where r.id = nestscout_private.kael_json_uuid(p_args -> 'request_id') and r.owner_id = p_actor;
    if not found then
      return false;
    end if;
    select * into v_state from nestscout_private.dispatch_state(p_actor, array[v_request.id]);
    return found and v_state.can_retry and v_state.rounds = nestscout_private.kael_json_int(p_args -> 'rounds');
  elsif p_tool = 'service_request_cancel' then
    return exists (select 1 from public.service_requests r
      where r.id = nestscout_private.kael_json_uuid(p_args -> 'request_id') and r.owner_id = p_actor and r.cancelled_at is null
        and not exists (select 1 from public.service_jobs j where j.request_id = r.id and j.stage <> 'assigned'));
  elsif p_tool = 'job_change_request' then
    return v_decision is null
      and p_args ->> 'kind' in ('cancel', 'reschedule')
      and ((p_args ->> 'kind' = 'cancel' and coalesce(p_args ->> 'proposed_for', '') = '')
        or (p_args ->> 'kind' = 'reschedule' and nestscout_private.kael_json_timestamptz(p_args -> 'proposed_for') > clock_timestamp()))
      and char_length(btrim(coalesce(v_reason, ''))) <= 500
      and exists (select 1 from public.service_jobs j
        where j.id = nestscout_private.kael_json_uuid(p_args -> 'job_id') and j.version = nestscout_private.kael_json_int(p_args -> 'job_version')
          and j.stage <> 'completed' and nestscout_private.job_change_participant(j.id, p_actor))
      and not exists (select 1 from public.job_change_requests c
        where c.job_id = nestscout_private.kael_json_uuid(p_args -> 'job_id') and c.status = 'pending')
      and not nestscout_private.job_has_active_safety_stop(nestscout_private.kael_json_uuid(p_args -> 'job_id'));
  elsif p_tool = 'job_change_decision' then
    return v_decision in ('agreed', 'declined', 'withdrawn')
      and exists (select 1 from public.job_change_requests c join public.service_jobs j on j.id = c.job_id
        where c.id = nestscout_private.kael_json_uuid(p_args -> 'change_id') and c.job_id = nestscout_private.kael_json_uuid(p_args -> 'job_id')
          and c.status = 'pending' and j.version = nestscout_private.kael_json_int(p_args -> 'job_version')
          and nestscout_private.job_change_participant(j.id, p_actor)
          and ((v_decision = 'withdrawn') = (c.requested_by = p_actor))
          and (v_decision <> 'agreed' or not nestscout_private.job_has_active_safety_stop(j.id)));
  elsif p_tool = 'scope_change_decision' then
    return v_decision in ('approved', 'rejected')
      and exists (select 1 from public.service_scope_changes s
        join public.service_jobs j on j.id = s.job_id join public.service_requests r on r.id = j.request_id
        where s.id = nestscout_private.kael_json_uuid(p_args -> 'proposal_id') and r.owner_id = p_actor and s.decision = 'pending'
          and s.job_id = nestscout_private.kael_json_uuid(p_args -> 'job_id')
          and s.sequence = nestscout_private.kael_json_int(p_args -> 'sequence') and j.version = nestscout_private.kael_json_int(p_args -> 'job_version')
          and j.stage = 'working'
          and s.old_amount_minor = nestscout_private.kael_json_bigint(p_args -> 'old_amount_minor')
          and s.new_amount_minor = nestscout_private.kael_json_bigint(p_args -> 'new_amount_minor')
          and s.currency = p_args ->> 'currency'
          and encode(sha256(convert_to(s.old_scope || E'\n' || s.new_scope || E'\n' || s.rationale, 'UTF8')), 'hex') = p_args ->> 'terms_digest');
  elsif p_tool = 'service_dispute_open' then
    return char_length(btrim(coalesce(v_reason, ''))) between 1 and 1000
      and exists (select 1 from public.service_submissions s
        join public.service_jobs j on j.id = s.job_id join public.service_requests r on r.id = j.request_id
        where s.id = nestscout_private.kael_json_uuid(p_args -> 'submission_id') and r.owner_id = p_actor and s.decision = 'pending'
          and j.version = nestscout_private.kael_json_int(p_args -> 'job_version') and j.stage = 'submitted');
  elsif p_tool = 'service_aftercare_open' then
    return char_length(btrim(coalesce(v_reason, ''))) between 1 and 1000
      and exists (select 1 from public.service_jobs j join public.service_requests r on r.id = j.request_id
        where j.id = nestscout_private.kael_json_uuid(p_args -> 'job_id') and r.owner_id = p_actor and j.stage = 'completed'
          and j.version = nestscout_private.kael_json_int(p_args -> 'job_version'))
      and not exists (select 1 from public.service_cases c
        where c.job_id = nestscout_private.kael_json_uuid(p_args -> 'job_id') and c.kind = 'aftercare' and c.opened_by = p_actor
          and not exists (select 1 from nestscout_private.service_case_resolutions rs where rs.case_id = c.id));
  end if;
  return false;
end;
$$;

create function nestscout_private.conduct_state(p_event nestscout_private.conduct_events)
returns text
language sql immutable set search_path = ''
as $$ select coalesce(p_event.decision, case when p_event.appealed_at is null then 'active' else 'appealed' end); $$;
revoke all on function nestscout_private.conduct_state(nestscout_private.conduct_events) from public;

create function nestscout_private.my_conduct()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_worker uuid := auth.uid();
begin
  if v_worker is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  return jsonb_build_object('points', nestscout_private.worker_conduct_points(v_worker, clock_timestamp()),
    'paused_until', nestscout_private.worker_paused_until(v_worker),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'points', e.points, 'occurred_at', e.occurred_at,
        'state', nestscout_private.conduct_state(e), 'decision_note', e.decision_note,
        'title', left(btrim(split_part(btrim(r.description), E'\n', 1)), 80)) order by e.occurred_at desc, e.id)
      from nestscout_private.conduct_events e join public.service_requests r on r.id = e.request_id
      where e.user_id = v_worker and e.role = 'worker' and e.occurred_at > clock_timestamp() - interval '90 days'), '[]'::jsonb));
end;
$$;
revoke all on function nestscout_private.my_conduct() from public;
grant execute on function nestscout_private.my_conduct() to authenticated;

create function nestscout_private.appeal_conduct_event(p_event uuid, p_note text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_event nestscout_private.conduct_events%rowtype;
  v_note text := btrim(coalesce(p_note, ''));
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if char_length(v_note) not between 1 and 1000 then
    raise exception using errcode = '22023', message = 'invalid reason';
  end if;
  select * into v_event from nestscout_private.conduct_events e where e.id = p_event and e.user_id = auth.uid() and e.points > 0 for update;
  if not found then
    raise exception using errcode = '42501', message = 'conduct event unavailable';
  end if;
  if v_event.appeal_note = v_note then
    return nestscout_private.conduct_state(v_event);
  end if;
  if v_event.appealed_at is not null or v_event.decision is not null then
    raise exception using errcode = '22023', message = 'appeal already used';
  end if;
  update nestscout_private.conduct_events set appeal_note = v_note, appealed_at = clock_timestamp() where id = p_event;
  return 'appealed';
end;
$$;
revoke all on function nestscout_private.appeal_conduct_event(uuid, text) from public;
grant execute on function nestscout_private.appeal_conduct_event(uuid, text) to authenticated;

create function nestscout_private.admin_decide_conduct_event(p_event uuid, p_decision text, p_note text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.require_admin_qualification();
  v_event nestscout_private.conduct_events%rowtype;
  v_note text := btrim(coalesce(p_note, ''));
begin
  if p_decision is null or p_decision not in ('voided', 'kept') or char_length(v_note) not between 1 and 500 then
    raise exception using errcode = '22023', message = 'invalid decision';
  end if;
  select * into v_event from nestscout_private.conduct_events e where e.id = p_event and e.points > 0 for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'not found';
  end if;
  if v_event.user_id = v_actor then
    raise exception using errcode = '42501', message = 'self review not allowed';
  end if;
  if v_event.decision = p_decision and v_event.decided_by = v_actor and v_event.decision_note = v_note then
    return v_event.decision;
  end if;
  if v_event.decision is not null or (p_decision = 'kept' and v_event.appealed_at is null) then
    raise exception using errcode = '22023', message = 'decision not allowed';
  end if;
  update nestscout_private.conduct_events set decision = p_decision, decided_by = v_actor, decided_at = clock_timestamp(), decision_note = v_note
    where id = p_event;
  insert into public.notifications (recipient_id, kind, request_id, title, body)
    values (v_event.user_id, 'conduct_notice', v_event.request_id,
      case p_decision when 'voided' then 'Điểm vi phạm đã được xóa' else 'Điểm vi phạm được giữ nguyên' end,
      case p_decision when 'voided' then 'NestScout đã xóa ' else 'NestScout giữ nguyên ' end || v_event.points || ' điểm vi phạm. Ghi chú: ' || left(v_note, 400));
  return p_decision;
end;
$$;
revoke all on function nestscout_private.admin_decide_conduct_event(uuid, text, text) from public;
grant execute on function nestscout_private.admin_decide_conduct_event(uuid, text, text) to authenticated;

create function public.my_conduct() returns jsonb language sql stable set search_path = ''
as $$ select nestscout_private.my_conduct(); $$;
create function public.appeal_conduct_event(p_event uuid, p_note text) returns text language sql set search_path = ''
as $$ select nestscout_private.appeal_conduct_event(p_event, p_note); $$;
create function public.admin_decide_conduct_event(p_event uuid, p_decision text, p_note text) returns text language sql set search_path = ''
as $$ select nestscout_private.admin_decide_conduct_event(p_event, p_decision, p_note); $$;
revoke all on function public.my_conduct() from public, anon, authenticated, service_role;
revoke all on function public.appeal_conduct_event(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_decide_conduct_event(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.my_conduct() to authenticated;
grant execute on function public.appeal_conduct_event(uuid, text) to authenticated;
grant execute on function public.admin_decide_conduct_event(uuid, text, text) to authenticated;
