create function nestscout_private.service_warranty(p_service text)
returns interval
language sql immutable set search_path = ''
as $$
  select case when p_service = 'paint' then interval '90 days'
    when p_service in ('house-cleaning', 'sofa') then interval '48 hours'
    else interval '30 days' end;
$$;
revoke all on function nestscout_private.service_warranty(text) from public;

alter table public.service_jobs add column warranty_until timestamptz;
update public.service_jobs j set warranty_until = clock_timestamp() + nestscout_private.service_warranty(r.service_id)
  from public.service_requests r where r.id = j.request_id and j.stage = 'completed';

create function nestscout_private.start_service_warranty()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.warranty_until := clock_timestamp() + nestscout_private.service_warranty(
    (select r.service_id from public.service_requests r where r.id = new.request_id));
  return new;
end;
$$;
revoke all on function nestscout_private.start_service_warranty() from public;
create trigger service_jobs_start_warranty before update of stage on public.service_jobs
  for each row when (new.stage = 'completed' and old.stage is distinct from 'completed')
  execute function nestscout_private.start_service_warranty();

create or replace function nestscout_private.open_service_aftercare(p_job_id uuid, p_key uuid, p_reason text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_job public.service_jobs%rowtype;
  v_case public.service_cases%rowtype;
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'job unavailable';
  end if;
  if p_key is null or p_reason is null or char_length(btrim(p_reason)) not between 1 and 4000 then
    raise exception using errcode = '22023', message = 'invalid reason';
  end if;
  select j.* into v_job from public.service_jobs j join public.service_requests r on r.id = j.request_id
    where j.id = p_job_id and r.owner_id = v_owner for update of j;
  if not found then raise exception using errcode = '42501', message = 'job unavailable'; end if;
  perform nestscout_private.assert_operation_open(v_owner, p_key);
  select * into v_case from public.service_cases c where c.opened_by = v_owner and c.operation_key = p_key;
  if found then
    if v_case.job_id <> p_job_id or v_case.kind <> 'aftercare' or v_case.reason <> btrim(p_reason) then
      raise exception using errcode = '22023', message = 'case key conflict';
    end if;
    return v_case.id;
  end if;
  if v_job.stage <> 'completed' then raise exception using errcode = '22023', message = 'job not completed'; end if;
  if v_job.warranty_until <= clock_timestamp() then
    raise exception using errcode = '22023', message = 'warranty expired';
  end if;
  if exists (select 1 from public.service_cases c
    where c.job_id = p_job_id and c.kind = 'aftercare' and c.opened_by = v_owner
      and not exists (select 1 from nestscout_private.service_case_resolutions rs where rs.case_id = c.id)) then
    raise exception using errcode = '22023', message = 'aftercare case open';
  end if;
  insert into public.service_cases (job_id, kind, opened_by, operation_key, reason)
    values (p_job_id, 'aftercare', v_owner, p_key, btrim(p_reason)) returning * into v_case;
  return v_case.id;
end;
$$;

alter table nestscout_private.service_case_resolutions
  add column worker_fault boolean not null default false,
  add constraint service_case_resolutions_worker_fault check (not worker_fault or outcome = 'resolved');

drop function public.operator_resolve_service_case(uuid, text, text, uuid, bigint, bigint);
drop function nestscout_private.operator_resolve_service_case(uuid, text, text, uuid, bigint, bigint);

create function nestscout_private.operator_resolve_service_case(p_case_id uuid, p_outcome text, p_note text, p_key uuid, p_refund_minor bigint default 0, p_adjustment_minor bigint default 0,
  p_worker_fault boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_note text := btrim(coalesce(p_note, ''));
  v_case public.service_cases%rowtype;
  v_job public.service_jobs%rowtype;
  v_owner uuid;
  v_existing nestscout_private.service_case_resolutions%rowtype;
  v_claim nestscout_private.service_case_claims%rowtype;
  v_policy nestscout_private.operator_finance_policy%rowtype;
  v_intent public.service_deposit_intents%rowtype;
  v_agreed bigint;
  v_refund uuid;
  v_title text;
  v_body text;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.is_escalation_operator(v_actor) then
    raise exception using errcode = '42501', message = 'operator required';
  end if;
  if p_case_id is null or p_key is null or v_note = '' or char_length(v_note) > 2000
    or p_outcome is null or p_outcome not in ('accepted', 'revision_requested', 'resolved', 'declined')
    or p_refund_minor is null or p_refund_minor < 0 or p_adjustment_minor is null or p_adjustment_minor < 0 or p_worker_fault is null then
    raise exception using errcode = '22023', message = 'invalid resolution';
  end if;
  select * into v_case from public.service_cases c where c.id = p_case_id for update;
  if not found then
    raise exception using errcode = '22023', message = 'case unavailable';
  end if;
  select * into v_job from public.service_jobs j where j.id = v_case.job_id for update;
  select r.owner_id into v_owner from public.service_requests r where r.id = v_job.request_id;
  if v_actor in (v_owner, v_job.worker_id, v_case.opened_by) then
    raise exception using errcode = '42501', message = 'operator unavailable';
  end if;
  select * into v_existing from nestscout_private.service_case_resolutions r where r.case_id = p_case_id;
  if found then
    if v_existing.resolution_key = p_key and v_existing.outcome = p_outcome
      and v_existing.refund_minor = p_refund_minor and v_existing.adjustment_minor = p_adjustment_minor
      and v_existing.worker_fault = p_worker_fault then
      return jsonb_build_object('case_id', p_case_id, 'outcome', v_existing.outcome, 'job_stage', v_job.stage, 'duplicate', true,
        'refund_id', v_existing.refund_id, 'adjustment_minor', v_existing.adjustment_minor);
    end if;
    raise exception using errcode = '40001', message = 'case already resolved';
  end if;
  if exists (select 1 from nestscout_private.service_case_resolutions r where r.resolution_key = p_key) then
    raise exception using errcode = '22023', message = 'resolution key conflict';
  end if;
  if (v_case.kind = 'dispute' and p_outcome not in ('accepted', 'revision_requested'))
    or (v_case.kind = 'aftercare' and p_outcome not in ('resolved', 'declined'))
    or (p_refund_minor > 0 and v_case.kind <> 'aftercare')
    or (p_adjustment_minor > 0 and not (v_case.kind = 'dispute' and p_outcome = 'accepted'))
    or ((p_refund_minor > 0 or p_worker_fault) and p_outcome <> 'resolved') then
    raise exception using errcode = '22023', message = 'invalid resolution';
  end if;
  if v_case.escalated_at is not null and not nestscout_private.is_senior_operator(v_actor) then
    raise exception using errcode = '42501', message = 'senior operator required';
  end if;
  select * into v_claim from nestscout_private.service_case_claims k where k.case_id = p_case_id for update;
  if found and v_claim.operator_id <> v_actor and v_claim.lease_expires_at > clock_timestamp() then
    raise exception using errcode = '40001', message = 'case claimed';
  end if;
  if p_refund_minor > 0 or p_adjustment_minor > 0 then
    select * into v_policy from nestscout_private.operator_finance_policy;
    if not v_policy.enabled then
      raise exception using errcode = '42501', message = 'finance authority not enabled';
    end if;
    if p_refund_minor > 0 and v_policy.max_case_refund_minor is not null and p_refund_minor > v_policy.max_case_refund_minor then
      raise exception using errcode = '22023', message = 'refund above authority';
    end if;
  end if;
  if v_case.kind = 'dispute' then
    if v_job.stage <> 'submitted' then
      raise exception using errcode = '22023', message = 'invalid transition';
    end if;
    if p_adjustment_minor > 0 then
      v_agreed := coalesce(
        (select c.new_amount_minor from public.service_scope_changes c where c.job_id = v_job.id and c.decision = 'approved' order by c.sequence desc limit 1),
        (select q.amount_minor from public.service_quotes q where q.id = v_job.quote_id and q.request_id = v_job.request_id));
      if p_adjustment_minor >= v_agreed then
        raise exception using errcode = '22023', message = 'adjustment exceeds agreed price';
      end if;
    end if;
    if p_adjustment_minor > 0 then
      insert into nestscout_private.service_job_adjustments (job_id, case_id, reduction_minor) values (v_job.id, p_case_id, p_adjustment_minor);
    end if;
    update public.service_jobs set stage = case p_outcome when 'accepted' then 'completed' else 'working' end, version = version + 1
      where id = v_job.id returning * into v_job;
    insert into public.service_job_events (job_id, actor_id, event, version) values (v_job.id, v_actor, p_outcome, v_job.version);
  end if;
  if p_refund_minor > 0 then
    select * into v_intent from public.service_deposit_intents i
      where i.request_id = v_job.request_id and i.confirmed_at is not null and i.status = 'paid' order by i.confirmed_at desc limit 1;
    if not found then
      raise exception using errcode = '22023', message = 'no verified funds';
    end if;
    if p_refund_minor > nestscout_private.intent_total_collected_minor(v_intent.id) - nestscout_private.intent_committed_refund_minor(v_intent.id) then
      raise exception using errcode = '22023', message = 'refund exceeds collected funds';
    end if;
    v_refund := nestscout_private.request_booking_refund(v_intent.id, null, p_refund_minor, 'case_resolution', 'case:' || p_case_id::text);
    update nestscout_private.service_refunds set requested_by = v_actor, note = left(v_note, 500) where id = v_refund;
    insert into nestscout_private.service_case_events (case_id, actor_id, event, detail)
      values (p_case_id, v_actor, 'refund_requested', jsonb_build_object('refund_id', v_refund, 'amount_minor', p_refund_minor));
  end if;
  insert into nestscout_private.service_case_resolutions (case_id, resolved_by, outcome, note, resolution_key, refund_minor, adjustment_minor, refund_id, worker_fault)
    values (p_case_id, v_actor, p_outcome, v_note, p_key, p_refund_minor, p_adjustment_minor, v_refund, p_worker_fault);
  if p_adjustment_minor > 0 then
    insert into nestscout_private.service_case_events (case_id, actor_id, event, detail)
      values (p_case_id, v_actor, 'adjustment_recorded', jsonb_build_object('reduction_minor', p_adjustment_minor));
  end if;
  insert into nestscout_private.service_case_events (case_id, actor_id, event, detail)
    values (p_case_id, v_actor, 'resolved', jsonb_build_object('outcome', p_outcome, 'refund_minor', p_refund_minor, 'adjustment_minor', p_adjustment_minor,
      'worker_fault', p_worker_fault));
  delete from nestscout_private.service_case_claims where case_id = p_case_id;
  v_title := 'Yêu cầu của bạn đã được xem xét';
  v_body := case p_outcome
    when 'accepted' then 'Bộ phận hỗ trợ đã xem xét khiếu nại và ghi nhận công việc đã hoàn thành.'
    when 'revision_requested' then 'Bộ phận hỗ trợ đã xem xét khiếu nại và yêu cầu thợ chỉnh sửa lại công việc.'
    when 'resolved' then case when p_worker_fault
      then 'Yêu cầu bảo hành được chấp nhận. Thợ của đơn này được yêu cầu quay lại sửa miễn phí phần tay nghề.'
      else 'Yêu cầu bảo hành đã được ghi nhận là đã xử lý.' end
    else 'Yêu cầu bảo hành chưa được chấp nhận. Ghi chú xử lý đã được lưu lại.' end;
  if p_adjustment_minor > 0 then
    v_body := v_body || ' Giá thanh toán đã được điều chỉnh giảm; số tiền còn lại chỉ được ghi nhận khi có xác nhận từ nhà cung cấp thanh toán.';
  end if;
  if p_refund_minor > 0 then
    v_body := v_body || ' Một yêu cầu hoàn tiền đã được ghi nhận; đây chưa phải xác nhận đã hoàn tiền.';
  end if;
  insert into public.notifications (recipient_id, kind, request_id, title, body)
    select v_case.opened_by, 'case_resolved', v_job.request_id, v_title, v_body;
  if v_case.kind = 'dispute' then
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      select v_job.worker_id, 'case_resolved', v_job.request_id, 'Khiếu nại về công việc đã được xem xét', v_body;
  end if;
  if p_worker_fault then
    perform nestscout_private.notify_job_worker(v_job.id, 'case_resolved', 'Bạn cần quay lại bảo hành',
      'có lỗi tay nghề theo kết luận bảo hành. Bạn cần quay lại sửa miễn phí cho khách.');
  end if;
  return jsonb_build_object('case_id', p_case_id, 'outcome', p_outcome, 'job_stage', v_job.stage, 'duplicate', false,
    'refund_id', v_refund, 'adjustment_minor', p_adjustment_minor);
end;
$$;

revoke all on function nestscout_private.operator_resolve_service_case(uuid, text, text, uuid, bigint, bigint, boolean) from public;
grant execute on function nestscout_private.operator_resolve_service_case(uuid, text, text, uuid, bigint, bigint, boolean) to authenticated;

create function public.operator_resolve_service_case(p_case_id uuid, p_outcome text, p_note text, p_key uuid,
  p_refund_minor bigint default 0, p_adjustment_minor bigint default 0, p_worker_fault boolean default false)
returns jsonb
language plpgsql set search_path = ''
as $$
begin
  return nestscout_private.operator_resolve_service_case(p_case_id, p_outcome, p_note, p_key, p_refund_minor, p_adjustment_minor, p_worker_fault);
exception when serialization_failure then
  raise sqlstate 'PGRST' using message = nestscout_private.conflict_body(sqlerrm), detail = '{"status":409,"headers":{}}';
end;
$$;
revoke all on function public.operator_resolve_service_case(uuid, text, text, uuid, bigint, bigint, boolean) from public, anon, authenticated, service_role;
grant execute on function public.operator_resolve_service_case(uuid, text, text, uuid, bigint, bigint, boolean) to authenticated;

create or replace function nestscout_private.finance_rewardable_orders(p_worker uuid, p_cycle date)
returns table(job_id uuid)
language sql stable set search_path = ''
as $$
  select x.job_id from (
    select r.job_id, p.policy_revision, row_number() over (
      partition by p.policy_revision, o.customer_id order by r.posted_at, r.job_id
    ) as position
    from nestscout_private.finance_reward_points r
    join nestscout_private.finance_policy_versions p on p.version = r.policy_version and p.policy_revision >= 2
    join nestscout_private.finance_orders o on o.job_id = r.job_id
    where r.worker_id = p_worker and r.kind = 'order' and nestscout_private.finance_business_month(r.posted_at) = p_cycle
      and not exists (select 1 from nestscout_private.finance_refund_evidence e where e.job_id = r.job_id)
      and case when p.policy_revision = 2 then not exists (
        select 1 from public.service_cases c where c.job_id = r.job_id and not exists (
          select 1 from nestscout_private.service_case_resolutions s where s.case_id = c.id and s.outcome = 'accepted'
        )
      ) else o.gross_minor - o.materials_minor >= 150000 and not exists (
        select 1 from public.service_cases c join nestscout_private.service_case_resolutions s on s.case_id = c.id
        where c.job_id = r.job_id and s.worker_fault
      ) end
  ) x where x.policy_revision = 2 or x.position <= 2;
$$;

create function nestscout_private.service_job_terms(p_jobs uuid[])
returns table (job_id uuid, review_due_at timestamptz, auto_accepted boolean, revision_used boolean, warranty_until timestamptz)
language sql stable security definer set search_path = ''
as $$
  select j.id,
    (select s.review_due_at from public.service_submissions s where s.job_id = j.id and s.decision = 'pending'),
    nestscout_private.job_auto_accepted(j.id),
    exists (select 1 from public.service_submissions s where s.job_id = j.id and s.decision = 'revision_requested'),
    case when j.stage = 'completed' then j.warranty_until end
  from public.service_jobs j
  join public.service_requests r on r.id = j.request_id
  where j.id = any (p_jobs) and cardinality(p_jobs) <= 1000
    and coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'false'
    and (r.owner_id = auth.uid() or (j.worker_id = auth.uid() and nestscout_private.current_worker_eligible()));
$$;
revoke all on function nestscout_private.service_job_terms(uuid[]) from public;
grant execute on function nestscout_private.service_job_terms(uuid[]) to authenticated;

create function public.service_job_terms(p_jobs uuid[])
returns table (job_id uuid, review_due_at timestamptz, auto_accepted boolean, revision_used boolean, warranty_until timestamptz)
language sql stable set search_path = ''
as $$ select * from nestscout_private.service_job_terms(p_jobs); $$;
revoke all on function public.service_job_terms(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.service_job_terms(uuid[]) to authenticated;
