alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('quote_received', 'job_assigned', 'job_progress', 'work_submitted', 'job_completed', 'scope_proposed', 'job_offered', 'work_approved',
    'revision_requested', 'work_disputed', 'scope_approved', 'scope_rejected', 'resume_agreed', 'review_received', 'change_requested', 'change_decided',
    'job_auto_accepted', 'dispatch_exhausted', 'job_released', 'job_withdrawn', 'job_escalated', 'escalation_received', 'escalation_resolved',
    'job_en_route', 'job_arrived', 'job_working', 'job_paused', 'booking_hold_ended', 'refund_update', 'balance_due', 'case_resolved'));

create table nestscout_private.service_case_resolutions (
  case_id uuid primary key references public.service_cases (id),
  resolved_by uuid not null references auth.users (id),
  outcome text not null check (outcome in ('accepted', 'revision_requested', 'resolved', 'declined')),
  note text not null check (char_length(btrim(note)) between 1 and 2000),
  resolution_key uuid not null unique,
  created_at timestamptz not null default clock_timestamp()
);
revoke all on table nestscout_private.service_case_resolutions from public, anon, authenticated;

create function nestscout_private.operator_resolve_service_case(p_case_id uuid, p_outcome text, p_note text, p_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_note text := btrim(coalesce(p_note, ''));
  v_case public.service_cases%rowtype;
  v_job public.service_jobs%rowtype;
  v_existing nestscout_private.service_case_resolutions%rowtype;
  v_title text;
  v_body text;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.is_escalation_operator(v_actor) then
    raise exception using errcode = '42501', message = 'operator required';
  end if;
  if p_case_id is null or p_key is null or v_note = '' or char_length(v_note) > 2000
    or p_outcome is null or p_outcome not in ('accepted', 'revision_requested', 'resolved', 'declined') then
    raise exception using errcode = '22023', message = 'invalid resolution';
  end if;
  select * into v_case from public.service_cases c where c.id = p_case_id;
  if not found then
    raise exception using errcode = '22023', message = 'case unavailable';
  end if;
  select * into v_job from public.service_jobs j where j.id = v_case.job_id for update;
  select * into v_existing from nestscout_private.service_case_resolutions r where r.case_id = p_case_id;
  if found then
    if v_existing.resolution_key = p_key and v_existing.outcome = p_outcome then
      return jsonb_build_object('case_id', p_case_id, 'outcome', v_existing.outcome, 'job_stage', v_job.stage, 'duplicate', true);
    end if;
    raise exception using errcode = '40001', message = 'case already resolved';
  end if;
  if exists (select 1 from nestscout_private.service_case_resolutions r where r.resolution_key = p_key) then
    raise exception using errcode = '22023', message = 'resolution key conflict';
  end if;
  if (v_case.kind = 'dispute' and p_outcome not in ('accepted', 'revision_requested'))
    or (v_case.kind = 'aftercare' and p_outcome not in ('resolved', 'declined')) then
    raise exception using errcode = '22023', message = 'invalid resolution';
  end if;
  if v_case.kind = 'dispute' then
    if v_job.stage <> 'submitted' then
      raise exception using errcode = '22023', message = 'invalid transition';
    end if;
    update public.service_jobs set stage = case p_outcome when 'accepted' then 'completed' else 'working' end, version = version + 1
      where id = v_job.id returning * into v_job;
    insert into public.service_job_events (job_id, actor_id, event, version) values (v_job.id, v_actor, p_outcome, v_job.version);
  end if;
  insert into nestscout_private.service_case_resolutions (case_id, resolved_by, outcome, note, resolution_key)
    values (p_case_id, v_actor, p_outcome, v_note, p_key);
  v_title := 'Yêu cầu của bạn đã được xem xét';
  v_body := case p_outcome
    when 'accepted' then 'Bộ phận hỗ trợ đã xem xét khiếu nại và ghi nhận công việc đã hoàn thành.'
    when 'revision_requested' then 'Bộ phận hỗ trợ đã xem xét khiếu nại và yêu cầu thợ chỉnh sửa lại công việc.'
    when 'resolved' then 'Yêu cầu bảo hành đã được ghi nhận là đã xử lý.'
    else 'Yêu cầu bảo hành chưa được chấp nhận. Ghi chú xử lý đã được lưu lại.' end;
  insert into public.notifications (recipient_id, kind, request_id, title, body)
    select v_case.opened_by, 'case_resolved', v_job.request_id, v_title, v_body;
  if v_case.kind = 'dispute' then
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      select v_job.worker_id, 'case_resolved', v_job.request_id, 'Khiếu nại về công việc đã được xem xét', v_body;
  end if;
  return jsonb_build_object('case_id', p_case_id, 'outcome', p_outcome, 'job_stage', v_job.stage, 'duplicate', false);
end;
$$;
revoke all on function nestscout_private.operator_resolve_service_case(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function nestscout_private.operator_resolve_service_case(uuid, text, text, uuid) to authenticated;
create function public.operator_resolve_service_case(p_case_id uuid, p_outcome text, p_note text, p_key uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.operator_resolve_service_case(p_case_id, p_outcome, p_note, p_key); $$;
revoke all on function public.operator_resolve_service_case(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.operator_resolve_service_case(uuid, text, text, uuid) to authenticated;

create function nestscout_private.my_service_cases()
returns table (case_id uuid, job_id uuid, request_id uuid, kind text, status text, outcome text, reason text,
  opened_at timestamptz, resolved_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.job_id, j.request_id, c.kind, case when r.case_id is null then 'open' else 'resolved' end, r.outcome,
    case when c.opened_by = auth.uid() then c.reason end, c.created_at, r.created_at
  from public.service_cases c
  join public.service_jobs j on j.id = c.job_id
  left join nestscout_private.service_case_resolutions r on r.case_id = c.id
  where auth.uid() is not null and coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'false'
    and (c.opened_by = auth.uid()
      or (j.worker_id = auth.uid() and c.kind = 'dispute' and nestscout_private.current_worker_eligible()))
  order by c.created_at desc, c.id
  limit 100;
$$;
revoke all on function nestscout_private.my_service_cases() from public, anon, authenticated;
grant execute on function nestscout_private.my_service_cases() to authenticated;
create function public.my_service_cases()
returns table (case_id uuid, job_id uuid, request_id uuid, kind text, status text, outcome text, reason text,
  opened_at timestamptz, resolved_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from nestscout_private.my_service_cases(); $$;
revoke all on function public.my_service_cases() from public, anon, authenticated;
grant execute on function public.my_service_cases() to authenticated;

create function nestscout_private.operator_open_service_cases()
returns table (case_id uuid, job_id uuid, kind text, reason text, job_stage text, opened_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.is_escalation_operator(auth.uid()) then
    raise exception using errcode = '42501', message = 'operator required';
  end if;
  return query
    select c.id, c.job_id, c.kind, c.reason, j.stage, c.created_at
    from public.service_cases c
    join public.service_jobs j on j.id = c.job_id
    where not exists (select 1 from nestscout_private.service_case_resolutions r where r.case_id = c.id)
    order by c.created_at, c.id
    limit 200;
end;
$$;
revoke all on function nestscout_private.operator_open_service_cases() from public, anon, authenticated;
grant execute on function nestscout_private.operator_open_service_cases() to authenticated;
create function public.operator_open_service_cases()
returns table (case_id uuid, job_id uuid, kind text, reason text, job_stage text, opened_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from nestscout_private.operator_open_service_cases(); $$;
revoke all on function public.operator_open_service_cases() from public, anon, authenticated;
grant execute on function public.operator_open_service_cases() to authenticated;
