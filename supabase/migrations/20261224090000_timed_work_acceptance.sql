alter table public.service_submissions
  add column review_due_at timestamptz not null default clock_timestamp() + interval '48 hours',
  add column auto_accepted boolean not null default false,
  add constraint service_submissions_auto_acceptance check (not auto_accepted or decision = 'accepted');
create index service_submissions_review_due on public.service_submissions (review_due_at) where decision = 'pending';

alter table public.service_job_events
  drop constraint service_job_events_event_check,
  add constraint service_job_events_event_check check (event in ('assigned', 'en_route', 'arrived', 'working', 'paused', 'submitted',
    'accepted', 'auto_accepted', 'revision_requested', 'disputed', 'scope_proposed', 'scope_approved', 'scope_rejected', 'delay_reported',
    'absence_reported', 'safety_escalated', 'resume_requested', 'resumed', 'rescheduled', 'safety_cleared'));

create table nestscout_private.submission_reminders (
  submission_id uuid not null references public.service_submissions (id) on delete cascade,
  hours integer not null check (hours in (2, 24, 42)),
  sent_at timestamptz not null default clock_timestamp(),
  primary key (submission_id, hours)
);
alter table nestscout_private.submission_reminders enable row level security;
revoke all on table nestscout_private.submission_reminders from public, anon, authenticated, service_role;

create function nestscout_private.job_auto_accepted(p_job uuid)
returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.service_submissions s where s.job_id = p_job and s.auto_accepted);
$$;
revoke all on function nestscout_private.job_auto_accepted(uuid) from public;

create or replace function nestscout_private.decide_service_submission(p_submission_id uuid, p_version integer, p_decision text, p_reason text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_submission public.service_submissions%rowtype;
  v_job public.service_jobs%rowtype;
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'submission unavailable';
  end if;
  if p_decision not in ('accepted', 'revision_requested', 'disputed') or p_decision is null
    or (p_decision <> 'accepted' and (p_reason is null or char_length(btrim(p_reason)) not between 1 and 4000))
    or (p_decision = 'accepted' and p_reason is not null) then
    raise exception using errcode = '22023', message = 'invalid decision';
  end if;
  select s.* into v_submission from public.service_submissions s
    join public.service_jobs j on j.id = s.job_id
    join public.service_requests r on r.id = j.request_id
    where s.id = p_submission_id and r.owner_id = v_owner;
  if not found then raise exception using errcode = '42501', message = 'submission unavailable'; end if;
  select * into v_job from public.service_jobs j where j.id = v_submission.job_id for update;
  if not found or not exists (select 1 from public.service_requests r where r.id = v_job.request_id and r.owner_id = v_owner) then
    raise exception using errcode = '42501', message = 'submission unavailable';
  end if;
  select * into v_submission from public.service_submissions s where s.id = p_submission_id and s.job_id = v_job.id for update;
  if not found then raise exception using errcode = '42501', message = 'submission unavailable'; end if;
  if v_submission.decision = p_decision and v_submission.decided_by = v_owner
    and v_submission.decided_from_version = p_version
    and v_submission.decision_reason is not distinct from nullif(btrim(p_reason), '') then
    return v_submission.id;
  end if;
  if v_job.version is distinct from p_version then raise exception using errcode = '40001', message = 'stale job'; end if;
  if v_job.stage <> 'submitted' or v_submission.decision <> 'pending' then
    raise exception using errcode = '22023', message = 'invalid transition';
  end if;
  if p_decision <> 'accepted' and v_submission.review_due_at <= clock_timestamp() then
    raise exception using errcode = '22023', message = 'review window closed';
  end if;
  if p_decision = 'revision_requested' and exists (
    select 1 from public.service_submissions s where s.job_id = v_job.id and s.decision = 'revision_requested'
  ) then
    raise exception using errcode = '22023', message = 'free revision used';
  end if;
  update public.service_submissions set decision = p_decision, decided_by = v_owner,
    decided_at = clock_timestamp(), decided_from_version = p_version,
    decision_reason = nullif(btrim(p_reason), ''),
    correction_note = case p_decision when 'revision_requested' then btrim(p_reason) else null end
    where id = p_submission_id;
  if p_decision = 'disputed' then
    insert into public.service_cases (job_id, submission_id, kind, opened_by, operation_key, reason)
      values (v_job.id, p_submission_id, 'dispute', v_owner, gen_random_uuid(), btrim(p_reason));
  end if;
  update public.service_jobs set stage = case p_decision when 'accepted' then 'completed'
    when 'revision_requested' then 'working' else 'submitted' end, version = version + 1 where id = v_job.id;
  insert into public.service_job_events (job_id, actor_id, event, version)
    values (v_job.id, v_owner, p_decision, v_job.version + 1);
  return p_submission_id;
end;
$$;

create or replace function nestscout_private.notify_worker_job_event()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  case new.event
    when 'accepted' then
      perform nestscout_private.notify_job_worker(new.job_id, 'work_approved', 'Khách đã nghiệm thu', 'đã được khách nghiệm thu.');
    when 'auto_accepted' then
      perform nestscout_private.notify_job_worker(new.job_id, 'work_approved', 'Đơn đã tự động nghiệm thu',
        'đã được tự động nghiệm thu vì khách không phản hồi trong 48 giờ. Mở đơn để ghi nhận tiền đã thu.');
    when 'revision_requested' then
      perform nestscout_private.notify_job_worker(new.job_id, 'revision_requested', 'Khách yêu cầu chỉnh sửa', 'cần chỉnh sửa theo ghi chú của khách.');
    when 'disputed' then
      perform nestscout_private.notify_job_worker(new.job_id, 'work_disputed', 'Khách khiếu nại kết quả', 'đang có khiếu nại từ khách.');
    when 'scope_approved' then
      perform nestscout_private.notify_job_worker(new.job_id, 'scope_approved', 'Khách đồng ý đổi phạm vi', 'có đề xuất phạm vi đã được khách đồng ý.');
    when 'scope_rejected' then
      perform nestscout_private.notify_job_worker(new.job_id, 'scope_rejected', 'Khách từ chối đổi phạm vi', 'có đề xuất phạm vi bị khách từ chối.');
    when 'resumed' then
      perform nestscout_private.notify_job_worker(new.job_id, 'resume_agreed', 'Khách đồng ý làm tiếp', 'được khách đồng ý làm tiếp.');
    else
      null;
  end case;
  return new;
end;
$$;

create or replace function nestscout_private.notify_job_stage_changed()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.stage = 'submitted' then
    perform nestscout_private.notify_request_owner(new.request_id, 'work_submitted', 'Thợ đã gửi kết quả', 'đang chờ bạn nghiệm thu. Sau 48 giờ không có phản hồi, hệ thống sẽ tự nghiệm thu.');
  elsif new.stage = 'completed' and nestscout_private.job_auto_accepted(new.id) then
    perform nestscout_private.notify_request_owner(new.request_id, 'job_completed', 'Việc đã tự động nghiệm thu',
      'đã được tự động nghiệm thu vì quá 48 giờ chưa có phản hồi. Bạn vẫn có thể yêu cầu bảo hành trong thời hạn.');
  elsif new.stage = 'completed' then
    perform nestscout_private.notify_request_owner(new.request_id, 'job_completed', 'Việc đã hoàn tất', 'đã hoàn tất.');
  elsif new.stage = 'en_route' then
    perform nestscout_private.notify_request_owner(new.request_id, 'job_en_route', 'Công việc có cập nhật', 'có thợ đang trên đường tới.');
  elsif new.stage = 'arrived' then
    perform nestscout_private.notify_request_owner(new.request_id, 'job_arrived', 'Công việc có cập nhật', 'có thợ đã đến nơi.');
  elsif new.stage = 'working' then
    perform nestscout_private.notify_request_owner(new.request_id, 'job_working', 'Công việc có cập nhật', 'đang được thực hiện.');
  elsif new.stage = 'paused' then
    perform nestscout_private.notify_request_owner(new.request_id, 'job_paused', 'Công việc có cập nhật', 'đang tạm dừng.');
  else
    perform nestscout_private.notify_request_owner(new.request_id, 'job_progress', 'Công việc có cập nhật', 'có cập nhật mới.');
  end if;
  return new;
end;
$$;

create function nestscout_private.sweep_submitted_work(p_batch integer default 100)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_due record;
  v_job public.service_jobs%rowtype;
  v_owner uuid;
  v_accepted integer := 0;
begin
  if p_batch is null or p_batch not between 1 and 500 then
    raise exception using errcode = '22023', message = 'invalid batch';
  end if;
  for v_due in
    select s.id, s.job_id from public.service_submissions s
    join public.service_jobs j on j.id = s.job_id and j.stage = 'submitted'
    where s.decision = 'pending' and s.review_due_at <= clock_timestamp()
    order by s.review_due_at, s.id limit p_batch
  loop
    select * into v_job from public.service_jobs j where j.id = v_due.job_id for update skip locked;
    if not found or v_job.stage <> 'submitted' then
      continue;
    end if;
    select r.owner_id into v_owner from public.service_requests r where r.id = v_job.request_id;
    update public.service_submissions set decision = 'accepted', auto_accepted = true, decided_by = v_owner,
      decided_at = clock_timestamp(), decided_from_version = v_job.version
      where id = v_due.id and decision = 'pending';
    if not found then
      continue;
    end if;
    update public.service_jobs set stage = 'completed', version = version + 1 where id = v_job.id;
    insert into public.service_job_events (job_id, actor_id, event, version)
      values (v_job.id, v_owner, 'auto_accepted', v_job.version + 1);
    v_accepted := v_accepted + 1;
  end loop;
  with due as (
    select s.id, j.request_id, step.hours
    from public.service_submissions s
    join public.service_jobs j on j.id = s.job_id and j.stage = 'submitted'
    cross join lateral (
      select h.hours from (values (2), (24), (42)) h (hours)
      where s.review_due_at - make_interval(hours => 48 - h.hours) <= clock_timestamp()
      order by h.hours desc limit 1
    ) step
    where s.decision = 'pending' and s.review_due_at > clock_timestamp()
  ), marked as (
    insert into nestscout_private.submission_reminders (submission_id, hours)
      select d.id, d.hours from due d on conflict do nothing returning submission_id, hours
  )
  insert into public.notifications (recipient_id, kind, request_id, title, body)
    select r.owner_id, 'work_submitted', r.id, 'Nhắc bạn nghiệm thu',
      'Yêu cầu “' || left(btrim(split_part(btrim(r.description), E'\n', 1)), 48) || '” đang chờ bạn nghiệm thu. Còn khoảng '
        || (48 - m.hours) || ' giờ trước khi hệ thống tự nghiệm thu.'
    from marked m join due d on d.id = m.submission_id join public.service_requests r on r.id = d.request_id;
  return v_accepted;
end;
$$;
revoke all on function nestscout_private.sweep_submitted_work(integer) from public;

create function nestscout_private.schedule_submitted_work_sweep()
returns text
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_extension e where e.extname = 'pg_cron') then
    return 'pg_cron not installed';
  end if;
  execute 'select cron.unschedule(j.jobid) from cron.job j where j.jobname = ''nestscout-submitted-work-sweeper''';
  execute 'select cron.schedule(''nestscout-submitted-work-sweeper'', ''*/5 * * * *'', ''select nestscout_private.sweep_submitted_work()'')';
  return 'scheduled';
end;
$$;
revoke all on function nestscout_private.schedule_submitted_work_sweep() from public;
select nestscout_private.schedule_submitted_work_sweep();

create or replace function nestscout_private.worker_earnings()
returns table(job_id uuid, title text, amount_minor bigint, currency text, accepted_at timestamptz, completed_on date)
language sql stable security definer set search_path = ''
as $$
  select j.id, left(btrim(split_part(r.description, E'\n', 1)), 80), coalesce(s.new_amount_minor, q.amount_minor), q.currency,
    a.accepted_at, (a.accepted_at at time zone 'Asia/Ho_Chi_Minh')::date
  from public.service_jobs j
  join public.service_quotes q on q.id = j.quote_id and q.request_id = j.request_id
  join public.service_requests r on r.id = j.request_id
  join lateral (select max(e.created_at) as accepted_at from public.service_job_events e where e.job_id = j.id and e.event in ('accepted', 'auto_accepted')) a on a.accepted_at is not null
  left join lateral (select c.new_amount_minor from public.service_scope_changes c
    where c.job_id = j.id and c.decision = 'approved' order by c.sequence desc limit 1) s on true
  where j.worker_id = auth.uid() and j.stage = 'completed' and nestscout_private.current_worker_eligible()
  order by a.accepted_at desc, j.id
  limit 500;
$$;

create or replace function nestscout_private.finance_approved_source(p_job uuid, p_completed boolean)
returns table(job_id uuid, request_id uuid, customer_id uuid, worker_id uuid, quote_id uuid, quote_version integer, scope_change_id uuid, gross_minor bigint, materials_minor bigint, evidenced_minor bigint)
language sql stable set search_path = ''
as $$
  select j.id, r.id, r.owner_id, j.worker_id, q.id, q.version, c.id, price.gross,
    least(m.declared, price.gross), least(m.evidenced, price.gross)
  from public.service_jobs j
  join public.service_requests r on r.id = j.request_id and r.cancelled_at is null
  join public.service_quotes q on q.id = j.quote_id and q.request_id = r.id and q.accepted_by = r.owner_id
  left join lateral (
    select s.id, s.new_amount_minor from public.service_scope_changes s
    where s.job_id = j.id and s.decision = 'approved'
    order by s.sequence desc limit 1
  ) c on true
  left join nestscout_private.service_job_adjustments a on a.job_id = j.id
  cross join lateral (select coalesce(c.new_amount_minor, q.amount_minor) - coalesce(a.reduction_minor, 0) as gross) price
  cross join lateral (
    select coalesce(sum(x.amount_minor), 0)::bigint as declared,
      coalesce(sum(x.amount_minor) filter (where x.receipt_path is not null), 0)::bigint as evidenced
    from public.service_scope_materials x where x.scope_change_id = c.id
  ) m
  where j.id = p_job and r.owner_id <> j.worker_id
    and case when j.stage = 'completed' then exists (
      select 1 from public.service_job_events e where e.job_id = j.id and case e.event when 'auto_accepted' then e.actor_id = r.owner_id when 'accepted' then (e.actor_id = r.owner_id or exists (
        select 1 from public.service_cases s join nestscout_private.service_case_resolutions x on x.case_id = s.id
        where s.job_id = j.id and s.kind = 'dispute' and x.outcome = 'accepted' and x.resolved_by = e.actor_id
      )) else false end
    ) else not p_completed and j.stage in ('assigned', 'en_route', 'arrived', 'working', 'paused', 'submitted') and exists (
      select 1 from public.service_job_events e where e.job_id = j.id and e.event = 'assigned' and e.actor_id = j.worker_id
    ) end
    and price.gross between 1 and 9007199254740991
    and not exists (select 1 from nestscout_private.job_settlements s where s.request_id = r.id)
    and not exists (select 1 from public.service_deposit_intents i where i.request_id = r.id)
    and not exists (
      select 1 from public.service_cases s where s.job_id = j.id
        and not exists (select 1 from nestscout_private.service_case_resolutions x where x.case_id = s.id)
    );
$$;

create or replace function nestscout_private.finance_v2_signature_present(p_job uuid, p_customer uuid)
returns boolean
language sql stable set search_path = ''
as $$
  select nestscout_private.job_auto_accepted(p_job) or exists (select 1 from nestscout_private.job_signoffs g
    where g.job_id = p_job and g.owner_id = p_customer and g.signed_at is not null
      and g.finance_terms = nestscout_private.finance_v2_signature_terms(p_job, p_customer));
$$;

create function nestscout_private.finance_checkout_party(p_job uuid, p_actor uuid, p_customer uuid, p_worker uuid)
returns boolean
language sql stable set search_path = ''
as $$
  select p_actor = p_customer or (p_actor = p_worker and nestscout_private.job_auto_accepted(p_job));
$$;
revoke all on function nestscout_private.finance_checkout_party(uuid, uuid, uuid, uuid) from public;

create or replace function nestscout_private.finance_order_json(p_job uuid, p_actor uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'state', o.status, 'reference', o.reference, 'method', o.method, 'gross', o.gross_minor::text,
    'discount', o.discount_minor::text, 'payable', o.payable_minor::text, 'currency', o.currency,
    'promotion_bps', case when p.policy_revision < 2 or o.customer_id <> p_actor then null when r.job_id is not null then 1499
      when e.source_job is not null then 1000 else null end,
    'worker_earnings', case when o.worker_id = p_actor then o.worker_earnings_minor::text end,
    'cash_review', p.policy_revision >= 2 and o.method='direct' and o.status='review',
    'confirmed', case when p.policy_revision >= 2 and o.method = 'direct' and o.status = 'review' then exists (
      select 1 from nestscout_private.finance_direct_review_confirmations c where c.job_id = o.job_id and c.actor_id = p_actor
    ) else exists (
      select 1 from nestscout_private.finance_direct_confirmations c where c.job_id = o.job_id and c.actor_id = p_actor
    ) end,
    'sandbox', p.test_run is not null,
    'qr_payload', case when o.customer_id = p_actor and o.status = 'awaiting_payment' and i.expires_at > statement_timestamp()
      then 'NS-SYNTHETIC:' || i.reference::text || ':VND:' || i.payable_minor::text end,
    'settled_at', j.posted_at,
    'refund', case when p.policy_revision >= 2 and f.job_id is not null then jsonb_build_object(
      'state', case when exists (select 1 from nestscout_private.finance_refund_adjustments a where a.job_id = f.job_id) then 'posted' else f.outcome end, 'amount', f.refund_minor::text) end
  ) || case when p.policy_revision < 3 then '{}'::jsonb else jsonb_build_object('auto_accepted', nestscout_private.job_auto_accepted(o.job_id), 'receipt', jsonb_build_object(
    'labour', (o.gross_minor - o.materials_minor)::text, 'materials', o.materials_minor::text,
    'reduction', (select x.reduction_minor::text from nestscout_private.service_job_adjustments x where x.job_id = o.job_id),
    'commission', case when o.worker_id = p_actor then o.commission_minor::text end,
    'commission_base', case when o.worker_id = p_actor then o.labour_minor::text end,
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('name', m.name, 'quantity', m.quantity, 'unit_price', m.unit_price_minor::text,
      'amount', m.amount_minor::text, 'evidenced', m.receipt_path is not null) order by m.position), '[]'::jsonb)
      from public.service_scope_materials m where m.scope_change_id = o.scope_change_id)
  )) end from nestscout_private.finance_orders o
  join nestscout_private.finance_policy_versions p on p.version = o.policy_version
  left join nestscout_private.finance_collection_intents i on i.job_id = o.job_id
  left join nestscout_private.finance_referral_reservations r on r.job_id = o.job_id
  left join nestscout_private.finance_inviter_entitlements e on e.reserved_job = o.job_id
  left join nestscout_private.finance_order_journal j on j.job_id = o.job_id
  left join nestscout_private.finance_refund_evidence f on f.job_id = o.job_id
  where o.job_id = p_job and p_actor in (o.customer_id, o.worker_id);
$$;

create or replace function nestscout_private.finance_checkout_read(p_job uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_order jsonb;
  v_source record;
  v_policy nestscout_private.finance_policy_versions%rowtype;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  v_order := nestscout_private.finance_order_json(p_job, v_actor);
  if v_order is not null then return v_order; end if;
  select * into v_source from nestscout_private.finance_source(p_job) s
    where nestscout_private.finance_checkout_party(p_job, v_actor, s.customer_id, s.worker_id);
  if not found then return jsonb_build_object('state', 'unavailable'); end if;
  select * into v_policy from nestscout_private.finance_policy_for_actor(v_source.customer_id, v_source.worker_id);
  if not found or v_policy.direct_debt_limit is null or (v_policy.policy_revision < 3 and v_actor <> v_source.customer_id) then
    return jsonb_build_object('state', 'unavailable');
  end if;
  if v_policy.policy_revision >= 2 and not nestscout_private.finance_v2_signature_present(p_job, v_source.customer_id) then
    return jsonb_build_object('state', 'signature_required');
  end if;
  return jsonb_build_object('state', 'ready', 'gross', v_source.gross_minor::text, 'synthetic_qr', v_policy.policy_revision >= 2 and v_policy.test_run is not null)
    || case when v_policy.policy_revision < 3 then '{}'::jsonb else jsonb_build_object('revision', v_policy.policy_revision,
      'auto_accepted', nestscout_private.job_auto_accepted(p_job),
      'labour', (v_source.gross_minor - v_source.materials_minor)::text, 'materials', v_source.materials_minor::text) end;
end;
$$;

create or replace function nestscout_private.finance_v2_checkout_basis(p_job uuid, p_actor uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('gross', s.gross_minor::text, 'policy', p.version::text,
    'limit', p.direct_debt_limit::text, 'balance', x.balance::text, 'reserved', x.reserved::text, 'held', x.held::text)
    || nestscout_private.finance_v2_promotion(p_job, s.customer_id, p.version)
    || case when p.policy_revision < 3 then '{}'::jsonb else jsonb_build_object('revision', p.policy_revision,
      'materials', s.materials_minor::text, 'evidenced', s.evidenced_minor::text) end
  from nestscout_private.finance_source(p_job) s
  cross join lateral nestscout_private.finance_policy_for_actor(s.customer_id, s.worker_id) p
  cross join lateral nestscout_private.finance_worker_position(s.worker_id) x
  where nestscout_private.finance_checkout_party(p_job, p_actor, s.customer_id, s.worker_id)
    and p.policy_revision >= case when p_actor = s.customer_id then 2 else 3 end
    and nestscout_private.finance_v2_signature_present(p_job, s.customer_id);
$$;

create or replace function nestscout_private.finance_v2_open(p_job uuid, p_actor uuid, p_method text, p_basis jsonb, p_commission bigint, p_discount bigint)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_source record;
  v_order nestscout_private.finance_orders%rowtype;
  v_policy nestscout_private.finance_policy_versions%rowtype;
  v_promotion integer := (p_basis ->> 'promotion')::integer;
  v_bps integer;
  v_labour bigint;
begin
  if p_method is null or p_method not in ('direct', 'enterprise_qr') then
    raise exception using errcode = '22023', message = 'unsupported method';
  end if;
  perform 1 from public.service_jobs j where j.id = p_job for update;
  select * into v_order from nestscout_private.finance_orders where job_id = p_job;
  if found then
    if nestscout_private.finance_checkout_party(p_job, p_actor, v_order.customer_id, v_order.worker_id) and v_order.method = p_method then
      return nestscout_private.finance_order_json(p_job, p_actor);
    end if;
    raise exception using errcode = '22023', message = 'payment method already committed';
  end if;
  select * into v_source from nestscout_private.finance_source(p_job) s
    where nestscout_private.finance_checkout_party(p_job, p_actor, s.customer_id, s.worker_id);
  if not found then raise exception using errcode = '42501', message = 'checkout unavailable'; end if;
  if p_actor <> v_source.customer_id and p_method <> 'direct' then
    raise exception using errcode = '22023', message = 'unsupported method';
  end if;
  perform pg_advisory_xact_lock(9731105);
  insert into nestscout_private.finance_worker_accounts (worker_id) values (v_source.worker_id) on conflict do nothing;
  perform 1 from nestscout_private.finance_worker_accounts where worker_id = v_source.worker_id for update;
  if p_basis is null or p_basis is distinct from nestscout_private.finance_v2_checkout_basis(p_job, p_actor) then
    raise exception using errcode = '40001', message = 'checkout changed; retry';
  end if;
  select * into strict v_policy from nestscout_private.finance_policy_versions where version = (p_basis ->> 'policy')::bigint;
  if p_method = 'enterprise_qr' and v_policy.test_run is null then
    raise exception using errcode = '22023', message = 'business payment unavailable';
  end if;
  v_labour := case when v_policy.policy_revision < 3 then v_source.gross_minor
    when v_source.materials_minor < 200000 then v_source.gross_minor - v_source.materials_minor
    else v_source.gross_minor - v_source.evidenced_minor end;
  v_bps := case v_promotion when 0 then 0 when 1 then 1499 when 2 then 1000 end;
  if v_bps is null or p_discount is distinct from trunc((v_labour::numeric * v_bps + 5000) / 10000) then
    raise exception using errcode = '22023', message = 'promotion terms changed';
  end if;
  if v_policy.policy_revision < 3 and p_method = 'direct' and not exists (
    select 1 from nestscout_private.finance_active_commitments(v_source.worker_id) c where c.job_id = p_job
  ) and (
    (p_basis ->> 'reserved')::numeric + (p_basis ->> 'held')::numeric + p_commission - p_discount
      - (p_basis ->> 'balance')::numeric > v_policy.direct_debt_limit
    or exists (select 1 from nestscout_private.finance_open_debts(v_source.worker_id) d
      where d.due_on < (statement_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date)
  ) then
    raise exception using errcode = '22023', message = 'direct payment exposure limit';
  end if;
  insert into nestscout_private.finance_orders (job_id, request_id, customer_id, worker_id, quote_id, quote_version,
    scope_change_id, policy_version, gross_minor, materials_minor, evidenced_minor, commission_minor, discount_minor, method)
  values (p_job, v_source.request_id, v_source.customer_id, v_source.worker_id, v_source.quote_id, v_source.quote_version,
    v_source.scope_change_id, v_policy.version, v_source.gross_minor,
    case when v_policy.policy_revision < 3 then 0 else v_source.materials_minor end,
    case when v_policy.policy_revision < 3 then 0 else v_source.evidenced_minor end, p_commission, p_discount, p_method)
  returning * into v_order;
  if v_promotion = 1 then
    insert into nestscout_private.finance_referral_reservations (job_id, customer_id, inviter_id)
      values (p_job, v_source.customer_id, (p_basis ->> 'inviter')::uuid);
  elsif v_promotion = 2 then
    update nestscout_private.finance_inviter_entitlements set reserved_job = p_job
      where source_job = (p_basis ->> 'entitlement')::uuid and owner_id = v_source.customer_id and reserved_job is null;
    if not found then raise exception using errcode = '40001', message = 'entitlement changed; retry'; end if;
  end if;
  if p_method = 'enterprise_qr' then
    insert into nestscout_private.finance_collection_intents (job_id, reference, channel, recipient_scope, payable_minor, currency, expires_at)
      values (p_job, v_order.reference, 'synthetic_qr', v_policy.test_run, v_order.payable_minor, v_order.currency, v_policy.test_expires_at);
  end if;
  return nestscout_private.finance_order_json(p_job, p_actor);
end;
$$;

create or replace function nestscout_private.finance_confirm_direct(p_job uuid, p_reference uuid, p_amount bigint)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_order nestscout_private.finance_orders%rowtype;
  v_previous bigint;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if p_amount is null or p_amount < 0 or p_amount > 9007199254740991 then
    raise exception using errcode = '22023', message = 'invalid amount';
  end if;
  perform 1 from public.service_jobs j where j.id = p_job for update;
  select * into v_order from nestscout_private.finance_orders o
    where o.job_id = p_job and v_actor in (o.customer_id, o.worker_id) and o.reference = p_reference
      and o.method = 'direct' for update;
  if not found or not nestscout_private.finance_order_scope_active(v_order.policy_version, v_order.customer_id, v_order.worker_id)
    then raise exception using errcode = '42501', message = 'checkout unavailable'; end if;
  select c.amount_minor into v_previous from nestscout_private.finance_direct_confirmations c
    where c.job_id = p_job and c.actor_id = v_actor;
  if found then
    if v_previous <> p_amount then raise exception using errcode = '22023', message = 'confirmation already recorded'; end if;
    return nestscout_private.finance_order_json(p_job, v_actor);
  end if;
  if v_order.status = 'settled' then raise exception using errcode = '22023', message = 'checkout settled'; end if;
  insert into nestscout_private.finance_direct_confirmations (job_id, actor_id, amount_minor) values (p_job, v_actor, p_amount);
  if p_amount <> v_order.payable_minor or not exists (
    select 1 from nestscout_private.finance_source(p_job) s where s.quote_id = v_order.quote_id
      and s.quote_version = v_order.quote_version and s.scope_change_id is not distinct from v_order.scope_change_id
      and s.gross_minor = v_order.gross_minor
  ) then
    update nestscout_private.finance_orders set status = 'review' where job_id = p_job;
  elsif v_order.status = 'awaiting_payment' and (
    (select count(*) from nestscout_private.finance_direct_confirmations c where c.job_id = p_job
      and c.amount_minor = v_order.payable_minor) = 2
    or (v_actor = v_order.worker_id and nestscout_private.job_auto_accepted(p_job))
  ) then
    perform 1 from nestscout_private.finance_worker_accounts a where a.worker_id = v_order.worker_id for update;
    insert into nestscout_private.finance_order_journal
      (job_id, actor_id, commission_minor, promotion_minor, enterprise_cash_minor, worker_delta_minor)
    values (p_job, v_actor, v_order.commission_minor, v_order.discount_minor, 0, v_order.discount_minor - v_order.commission_minor);
    update nestscout_private.finance_orders set status = 'settled' where job_id = p_job;
  end if;
  return nestscout_private.finance_order_json(p_job, v_actor);
end;
$$;

create or replace function nestscout_private.finance_reconfirm_direct(p_job uuid, p_reference uuid, p_amount bigint)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_order nestscout_private.finance_orders%rowtype;
begin
  if v_actor is null or coalesce(auth.jwt()->>'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'sign-in required';
  end if;
  perform 1 from public.service_jobs where id=p_job for update;
  select o.* into v_order from nestscout_private.finance_orders o
    join nestscout_private.finance_policy_versions original on original.version=o.policy_version
    cross join lateral nestscout_private.finance_policy_for_actor(o.customer_id,o.worker_id) active
    where o.job_id=p_job and o.reference=p_reference and v_actor in (o.customer_id,o.worker_id)
      and o.method='direct' and original.policy_revision >= 2 and active.policy_revision >= 2
      and original.test_run is not distinct from active.test_run for update of o;
  if not found then raise exception using errcode = '42501', message = 'cash review unavailable'; end if;
  if p_amount is distinct from v_order.payable_minor then
    raise exception using errcode = '22023', message = 'reconfirmation amount does not match the order';
  end if;
  if exists (select 1 from nestscout_private.finance_direct_review_confirmations c where c.job_id=p_job and c.actor_id=v_actor) then
    return nestscout_private.finance_order_json(p_job,v_actor);
  end if;
  if v_order.status<>'review' or not exists (
    select 1 from nestscout_private.finance_source(p_job) s where s.quote_id=v_order.quote_id and s.quote_version=v_order.quote_version
      and s.scope_change_id is not distinct from v_order.scope_change_id and s.gross_minor=v_order.gross_minor
  ) or not nestscout_private.finance_v2_signature_present(p_job,v_order.customer_id) then
    raise exception using errcode = '22023', message = 'cash review requires unchanged signed terms';
  end if;
  insert into nestscout_private.finance_direct_review_confirmations (job_id,actor_id,amount_minor) values (p_job,v_actor,p_amount);
  if (select count(*) from nestscout_private.finance_direct_review_confirmations where job_id=p_job) = 2
    or (v_actor = v_order.worker_id and nestscout_private.job_auto_accepted(p_job) and not exists (
      select 1 from nestscout_private.finance_direct_confirmations c
      where c.job_id = p_job and c.actor_id = v_order.customer_id and c.amount_minor <> v_order.payable_minor
    )) then
    perform 1 from nestscout_private.finance_worker_accounts where worker_id=v_order.worker_id for update;
    insert into nestscout_private.finance_order_journal
      (job_id,actor_id,commission_minor,promotion_minor,enterprise_cash_minor,worker_delta_minor)
    values (p_job,v_actor,v_order.commission_minor,v_order.discount_minor,0,v_order.discount_minor-v_order.commission_minor);
    update nestscout_private.finance_orders set status='settled' where job_id=p_job;
  end if;
  return nestscout_private.finance_order_json(p_job,v_actor);
end;
$$;
