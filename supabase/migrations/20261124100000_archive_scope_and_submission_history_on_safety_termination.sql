create table nestscout_private.service_job_release_history (
  job_id uuid primary key,
  scope_changes jsonb not null default '[]'::jsonb,
  submissions jsonb not null default '[]'::jsonb,
  archived_at timestamptz not null default clock_timestamp()
);
revoke all on table nestscout_private.service_job_release_history from public, anon, authenticated;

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
  v_scopes jsonb;
  v_submissions jsonb;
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
    select coalesce(jsonb_agg(to_jsonb(s) order by s.sequence, s.id), '[]'::jsonb) into v_scopes from public.service_scope_changes s where s.job_id = v_job.id;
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
