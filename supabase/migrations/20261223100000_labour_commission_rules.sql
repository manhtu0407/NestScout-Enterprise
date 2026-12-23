alter table nestscout_private.finance_policy_versions
  drop constraint finance_policy_versions_policy_revision_check,
  add constraint finance_policy_versions_policy_revision_check check (policy_revision in (1, 2, 3)),
  drop constraint finance_v2_synthetic_only,
  add constraint finance_policy_revision_scope check (policy_revision = 1 or (
    (policy_revision = 3 or test_run is not null) and direct_debt_limit is not null
    and direct_debt_warning_minor is not null and direct_debt_warning_minor <= direct_debt_limit
  ));

alter table nestscout_private.finance_orders
  add column materials_minor bigint not null default 0,
  add column evidenced_minor bigint not null default 0,
  add constraint finance_orders_materials check (materials_minor between 0 and gross_minor and evidenced_minor between 0 and materials_minor),
  add column labour_minor bigint not null generated always as (
    case when materials_minor < 200000 then gross_minor - materials_minor else gross_minor - evidenced_minor end
  ) stored,
  drop constraint finance_orders_check,
  add constraint finance_orders_commission check (commission_minor = (labour_minor * 15 + 50) / 100);

alter table nestscout_private.finance_debt_obligations add column overdue_notified_at timestamptz;

create table nestscout_private.finance_debt_refund_allocations (
  debt_job uuid not null references nestscout_private.finance_debt_obligations (job_id),
  refund_job uuid not null references nestscout_private.finance_refund_adjustments (job_id),
  amount_minor bigint not null check (amount_minor > 0),
  primary key (debt_job, refund_job)
);

create table nestscout_private.finance_business_payee (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  bank_bin text check (bank_bin ~ '^[0-9]{6}$'),
  bank_name text check (char_length(btrim(bank_name)) between 1 and 120),
  account_number text check (account_number ~ '^[0-9A-Za-z]{4,24}$'),
  account_holder text check (char_length(btrim(account_holder)) between 1 and 120),
  approval_reference text check (char_length(btrim(approval_reference)) between 4 and 120),
  updated_at timestamptz not null default clock_timestamp(),
  check (not enabled or num_nulls(bank_bin, bank_name, account_number, account_holder, approval_reference) = 0)
);
insert into nestscout_private.finance_business_payee default values;

alter table nestscout_private.finance_debt_refund_allocations enable row level security;
alter table nestscout_private.finance_business_payee enable row level security;
revoke all on table nestscout_private.finance_debt_refund_allocations, nestscout_private.finance_business_payee
  from public, anon, authenticated, service_role;

create or replace view nestscout_private.finance_debt_recoveries with (security_invoker = true) as
  select debt_job, amount_minor from nestscout_private.finance_debt_allocations
  union all select debt_job, amount_minor from nestscout_private.finance_debt_repayment_allocations
  union all select debt_job, amount_minor from nestscout_private.finance_debt_refund_allocations;

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'quote_received', 'job_assigned', 'job_progress', 'work_submitted', 'job_completed', 'scope_proposed', 'job_offered',
  'work_approved', 'revision_requested', 'work_disputed', 'scope_approved', 'scope_rejected', 'resume_agreed', 'review_received',
  'change_requested', 'change_decided', 'job_auto_accepted', 'dispatch_exhausted', 'job_released', 'job_withdrawn',
  'job_escalated', 'escalation_received', 'escalation_resolved', 'job_en_route', 'job_arrived', 'job_working', 'job_paused',
  'booking_hold_ended', 'refund_update', 'balance_due', 'case_resolved', 'payout_update', 'signature_requested', 'debt_notice'
));

drop function nestscout_private.finance_source(uuid);
drop function nestscout_private.finance_approved_source(uuid, boolean);
create function nestscout_private.finance_approved_source(p_job uuid, p_completed boolean)
returns table (job_id uuid, request_id uuid, customer_id uuid, worker_id uuid, quote_id uuid, quote_version integer,
  scope_change_id uuid, gross_minor bigint, materials_minor bigint, evidenced_minor bigint)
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
      select 1 from public.service_job_events e where e.job_id = j.id and e.event = 'accepted' and (e.actor_id = r.owner_id or exists (
        select 1 from public.service_cases s join nestscout_private.service_case_resolutions x on x.case_id = s.id
        where s.job_id = j.id and s.kind = 'dispute' and x.outcome = 'accepted' and x.resolved_by = e.actor_id
      ))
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
create function nestscout_private.finance_source(p_job uuid)
returns table (job_id uuid, request_id uuid, customer_id uuid, worker_id uuid, quote_id uuid, quote_version integer,
  scope_change_id uuid, gross_minor bigint, materials_minor bigint, evidenced_minor bigint)
language sql stable set search_path = ''
as $$ select * from nestscout_private.finance_approved_source(p_job, true); $$;
revoke all on function nestscout_private.finance_approved_source(uuid, boolean) from public;
revoke all on function nestscout_private.finance_source(uuid) from public;

create or replace function nestscout_private.finance_v2_signature_terms(p_job uuid, p_customer uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object('quote', s.quote_id, 'version', s.quote_version, 'scope_change', s.scope_change_id,
    'gross', s.gross_minor::text, 'worker', s.worker_id)
    || case when s.materials_minor > 0 then jsonb_build_object('materials', s.materials_minor::text) else '{}'::jsonb end
  from nestscout_private.finance_source(p_job) s
  where s.customer_id = p_customer;
$$;

create or replace function nestscout_private.finance_order_scope_active(p_policy bigint, p_customer uuid, p_worker uuid)
returns boolean
language sql stable set search_path = ''
as $$
  select exists (
    select 1 from nestscout_private.finance_policy_versions pinned
    where pinned.version = p_policy and (pinned.test_run is null or (
      pinned.test_expires_at > statement_timestamp() and exists (
        select 1 from nestscout_private.finance_policy_for_actor(p_customer, p_worker) active
          where active.test_run = pinned.test_run and (active.policy_revision = pinned.policy_revision
            or least(active.policy_revision, pinned.policy_revision) >= 2)
      )))
  );
$$;

create or replace function nestscout_private.finance_participant_capability(p_audience text)
returns timestamptz
language sql stable security definer set search_path = ''
as $$
  select coalesce(p.test_expires_at, statement_timestamp() + interval '30 days')
  from nestscout_private.finance_policy_for_actor(auth.uid(), null) p
  join auth.users u on u.id = auth.uid()
  where auth.uid() is not null and not u.is_anonymous
    and coalesce(auth.jwt()->>'is_anonymous', 'false') = 'false'
    and (u.banned_until is null or u.banned_until <= statement_timestamp())
    and p.policy_revision >= 2 and (p.test_run is null or p.test_expires_at > statement_timestamp())
    and case p_audience when 'customer' then true
      when 'worker' then nestscout_private.current_worker_eligible() else false end;
$$;

create or replace function nestscout_private.finance_worker_position(p_worker uuid)
returns table(balance bigint, reserved bigint, held bigint)
language sql stable set search_path = ''
as $$
  with posted as (
    select coalesce(sum(j.worker_delta_minor), 0) as balance,
      coalesce(sum(case when v.policy_revision >= 2 then o.commission_minor - o.discount_minor else o.commission_minor end)
        filter (where o.method = 'direct' and o.status <> 'settled'
          and nestscout_private.finance_order_scope_active(o.policy_version, o.customer_id, o.worker_id)), 0) as reserved
    from nestscout_private.finance_orders o
    join nestscout_private.finance_policy_versions v on v.version = o.policy_version
    left join nestscout_private.finance_order_journal j on j.job_id = o.job_id
    where o.worker_id = p_worker
  ), withdrawals as (
    select coalesce(sum(w.amount_minor) filter (where w.state = 'paid'), 0) as paid,
      coalesce(sum(w.amount_minor) filter (where w.state in ('requested', 'processing', 'uncertain')), 0) as held
    from nestscout_private.finance_withdrawal_requests w where w.worker_id = p_worker
  ), rewards as (
    select coalesce(sum(a.amount_minor), 0) as earned from (
      select x.amount_minor from nestscout_private.finance_reward_awards x where x.worker_id = p_worker
      union all
      select x.amount_minor from nestscout_private.finance_monthly_awards x where x.worker_id = p_worker
    ) a
  )
  select (p.balance + r.earned - w.paid + (select coalesce(sum(j.amount_minor), 0)
    from nestscout_private.finance_debt_repayment_journal j where j.worker_id = p_worker)
    - (select coalesce(sum(a.worker_delta_minor), 0) from nestscout_private.finance_refund_adjustments a
      join nestscout_private.finance_orders o using (job_id) where o.worker_id = p_worker))::bigint,
    (p.reserved + (select coalesce(sum(c.commission_minor), 0) from nestscout_private.finance_active_commitments(p_worker) c))::bigint,
    w.held::bigint
  from posted p cross join withdrawals w cross join rewards r;
$$;

create function nestscout_private.finance_debt_text(p_amount bigint)
returns text
language sql immutable set search_path = ''
as $$ select replace(to_char(p_amount, 'FM999,999,999,999,999,999'), ',', '.') || 'đ'; $$;
revoke all on function nestscout_private.finance_debt_text(bigint) from public;

create function nestscout_private.finance_notify_debt(p_order nestscout_private.finance_orders,
  p_policy nestscout_private.finance_policy_versions, p_added bigint)
returns void
language plpgsql set search_path = ''
as $$
declare
  v_debt bigint;
  v_limit boolean;
begin
  select greatest(0, -x.balance) into v_debt from nestscout_private.finance_worker_position(p_order.worker_id) x;
  v_limit := v_debt > p_policy.direct_debt_limit;
  if p_added <= 0 or v_debt < p_policy.direct_debt_warning_minor
    or (v_debt - p_added >= p_policy.direct_debt_warning_minor and (not v_limit or v_debt - p_added > p_policy.direct_debt_limit)) then
    return;
  end if;
  insert into public.notifications (recipient_id, kind, request_id, title, body)
  values (p_order.worker_id, 'debt_notice', p_order.request_id,
    case when v_limit then 'Bạn đang nợ quá mức cho phép' else 'Bạn sắp chạm mức nợ tối đa' end,
    'Bạn đang nợ NestScout ' || nestscout_private.finance_debt_text(v_debt) || ' hoa hồng, mức tối đa là '
      || nestscout_private.finance_debt_text(p_policy.direct_debt_limit)
      || '. Bạn vẫn nhận việc bình thường. Xem số nợ và hạn trả trong mục Thu nhập.');
end;
$$;
revoke all on function nestscout_private.finance_notify_debt(nestscout_private.finance_orders, nestscout_private.finance_policy_versions, bigint) from public;

create function nestscout_private.remind_overdue_debts()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_count integer;
begin
  with overdue as (
    select d.job_id, d.worker_id, d.due_on, d.amount_minor - coalesce(sum(a.amount_minor), 0) as remaining
    from nestscout_private.finance_debt_obligations d
    join nestscout_private.finance_orders o on o.job_id = d.job_id
    join nestscout_private.finance_policy_versions p on p.version = o.policy_version and p.policy_revision = 3
    left join nestscout_private.finance_debt_recoveries a on a.debt_job = d.job_id
    where d.overdue_notified_at is null and d.due_on < (statement_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date
    group by d.job_id having d.amount_minor > coalesce(sum(a.amount_minor), 0)
  ), marked as (
    update nestscout_private.finance_debt_obligations d set overdue_notified_at = clock_timestamp()
      from overdue x where d.job_id = x.job_id and d.overdue_notified_at is null returning d.job_id
  )
  insert into public.notifications (recipient_id, kind, request_id, title, body)
    select x.worker_id, 'debt_notice', (array_agg(o.request_id order by x.due_on, x.job_id))[1], 'Bạn có khoản nợ quá hạn',
      'Bạn đang quá hạn trả ' || nestscout_private.finance_debt_text(sum(x.remaining)::bigint)
        || ' hoa hồng cho NestScout. Bạn vẫn nhận việc bình thường. Xem chi tiết trong mục Thu nhập.'
    from overdue x join marked using (job_id) join nestscout_private.finance_orders o using (job_id)
    group by x.worker_id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function nestscout_private.remind_overdue_debts() from public;

create function nestscout_private.schedule_overdue_debt_reminders()
returns text
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_extension e where e.extname = 'pg_cron') then
    return 'pg_cron not installed';
  end if;
  execute 'select cron.unschedule(j.jobid) from cron.job j where j.jobname = ''nestscout-overdue-debt-reminders''';
  execute 'select cron.schedule(''nestscout-overdue-debt-reminders'', ''7 2 * * *'', ''select nestscout_private.remind_overdue_debts()'')';
  return 'scheduled';
end;
$$;
revoke all on function nestscout_private.schedule_overdue_debt_reminders() from public;
select nestscout_private.schedule_overdue_debt_reminders();

create function nestscout_private.finance_rewardable_orders(p_worker uuid, p_cycle date)
returns table (job_id uuid)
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
      ) else o.gross_minor - o.materials_minor >= 150000 end
  ) x where x.policy_revision = 2 or x.position <= 2;
$$;
revoke all on function nestscout_private.finance_rewardable_orders(uuid, date) from public;

create or replace function nestscout_private.finance_v2_accrue(p_order nestscout_private.finance_orders, p_policy nestscout_private.finance_policy_versions, p_posted_at timestamptz)
returns void
language plpgsql set search_path = ''
as $$
declare
  v_cycle date := nestscout_private.finance_business_month(p_posted_at);
  v_orders bigint;
  v_inviter uuid;
  v_debt record;
  v_remaining bigint;
begin
  insert into nestscout_private.finance_reward_points (policy_version, worker_id, job_id, kind, points, posted_at)
    values (p_policy.version, p_order.worker_id, p_order.job_id, 'order', 1, p_posted_at);
  select r.inviter_id into v_inviter from nestscout_private.finance_referral_reservations r where r.job_id = p_order.job_id;
  if found then
    if exists (select 1 from public.worker_access_grants g where g.user_id = v_inviter and g.status = 'active' and g.revoked_at is null) then
      if p_policy.v2_worker_referral_points is not null then
        insert into nestscout_private.finance_reward_points (policy_version, worker_id, job_id, kind, points, posted_at)
          values (p_policy.version, v_inviter, p_order.job_id, 'referral', p_policy.v2_worker_referral_points, p_posted_at);
      end if;
    else
      insert into nestscout_private.finance_inviter_entitlements (source_job, owner_id, earned_at)
        values (p_order.job_id, v_inviter, p_posted_at);
    end if;
  end if;
  select count(*) into v_orders from nestscout_private.finance_rewardable_orders(p_order.worker_id, v_cycle);
  with awarded as (
    insert into nestscout_private.finance_monthly_awards (worker_id, cycle, milestone, amount_minor, policy_version, source_job)
      select p_order.worker_id, v_cycle, t.milestone, t.amount, p_policy.version, p_order.job_id
      from (values (5, 100000), (25, 200000), (50, 200000), (100, 500000)) t(milestone, amount)
      where t.milestone <= v_orders on conflict (worker_id, cycle, milestone) do nothing
      returning amount_minor
  ) select coalesce(sum(amount_minor), 0) into v_remaining from awarded;
  if p_policy.policy_revision < 3 then return; end if;
  for v_debt in select * from nestscout_private.finance_open_debts(p_order.worker_id) loop
    exit when v_remaining <= 0;
    insert into nestscout_private.finance_debt_allocations as a (debt_job, credit_job, amount_minor)
      values (v_debt.job_id, p_order.job_id, least(v_remaining, v_debt.outstanding))
      on conflict (debt_job, credit_job) do update set amount_minor = a.amount_minor + excluded.amount_minor;
    v_remaining := v_remaining - v_debt.outstanding;
  end loop;
end;
$$;

create or replace function nestscout_private.finance_accrue_points()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_order nestscout_private.finance_orders%rowtype;
  v_policy nestscout_private.finance_policy_versions%rowtype;
  v_inviter uuid;
begin
  select * into strict v_order from nestscout_private.finance_orders o where o.job_id = new.job_id;
  select * into strict v_policy from nestscout_private.finance_policy_versions p where p.version = v_order.policy_version;
  if v_policy.policy_revision >= 2 then
    perform nestscout_private.finance_v2_accrue(v_order, v_policy, new.posted_at);
    if v_policy.policy_revision = 3 then
      perform nestscout_private.finance_notify_debt(v_order, v_policy, -new.worker_delta_minor);
    end if;
    return new;
  end if;
  if v_policy.reward_cycle_start is null or v_order.gross_minor < v_policy.reward_minimum_order_minor
    or new.posted_at < v_policy.reward_cycle_start or new.posted_at >= v_policy.reward_cycle_end then return new; end if;
  insert into nestscout_private.finance_reward_points (policy_version, worker_id, job_id, kind, points)
    values (v_policy.version, v_order.worker_id, new.job_id, 'order', v_policy.reward_order_points);
  select r.inviter_id into v_inviter
    from nestscout_private.finance_referral_reservations r
    join public.worker_access_grants g on g.user_id = r.inviter_id and g.status = 'active' and g.revoked_at is null
    where r.job_id = new.job_id;
  if found then
    insert into nestscout_private.finance_reward_points (policy_version, worker_id, job_id, kind, points)
      values (v_policy.version, v_inviter, new.job_id, 'referral', v_policy.reward_referral_points);
  end if;
  return new;
end;
$$;

create or replace function nestscout_private.finance_v2_worker_progress(p_worker uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  with cycle as (select nestscout_private.finance_business_month(statement_timestamp()) as starts)
  select jsonb_build_object(
    'cycle', c.starts,
    'points', (select coalesce(sum(r.points) filter (where r.kind = 'referral'), 0)::text
      from nestscout_private.finance_reward_points r join nestscout_private.finance_policy_versions p on p.version = r.policy_version
      where r.worker_id = p_worker and p.policy_revision >= 2 and nestscout_private.finance_business_month(r.posted_at) = c.starts
        and not exists (select 1 from nestscout_private.finance_refund_evidence e where e.job_id = r.job_id)),
    'orders', (select count(*)::text from nestscout_private.finance_rewardable_orders(p_worker, c.starts)),
    'released', (select coalesce(sum(amount_minor), 0)::text from nestscout_private.finance_monthly_awards a
      where a.worker_id = p_worker and a.cycle = c.starts),
    'claim_available', false
  ) from cycle c;
$$;

create or replace function nestscout_private.finance_v2_journal_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_order nestscout_private.finance_orders%rowtype;
  v_position record;
  v_debt record;
  v_remaining bigint;
  v_amount bigint;
begin
  select o.* into strict v_order from nestscout_private.finance_orders o where o.job_id = new.job_id;
  if not exists (select 1 from nestscout_private.finance_policy_versions p
    where p.version = v_order.policy_version and p.policy_revision >= 2) then return new; end if;
  if not nestscout_private.finance_v2_signature_present(new.job_id, v_order.customer_id) then
    raise exception using errcode = '42501', message = 'completion signature required';
  end if;
  if new.worker_delta_minor < 0 then
    select * into v_position from nestscout_private.finance_worker_position(v_order.worker_id);
    v_amount := (greatest(0, -new.worker_delta_minor::numeric - greatest(0, v_position.balance::numeric - v_position.held)))::bigint;
    if v_amount > 0 then
      insert into nestscout_private.finance_debt_obligations (job_id, worker_id, amount_minor, incurred_at)
        values (new.job_id, v_order.worker_id, v_amount, new.posted_at);
    end if;
  elsif new.worker_delta_minor > 0 then
    v_remaining := new.worker_delta_minor;
    for v_debt in select * from nestscout_private.finance_open_debts(v_order.worker_id) loop
      exit when v_remaining <= 0;
      v_amount := least(v_remaining, v_debt.outstanding);
      insert into nestscout_private.finance_debt_allocations (debt_job, credit_job, amount_minor)
        values (v_debt.job_id, new.job_id, v_amount);
      v_remaining := v_remaining - v_amount;
    end loop;
  end if;
  return new;
end;
$$;

create or replace function nestscout_private.finance_worker_rewards()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_basis jsonb;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.current_worker_eligible() then
    raise exception using errcode = '42501', message = 'worker access required';
  end if;
  if exists (select 1 from nestscout_private.finance_policy_for_actor(v_actor, null) p where p.policy_revision >= 2)
    or exists (select 1 from nestscout_private.finance_monthly_awards a where a.worker_id = v_actor) then
    return nestscout_private.finance_v2_worker_progress(v_actor);
  end if;
  v_basis := nestscout_private.finance_reward_basis(v_actor);
  return jsonb_build_object('points', v_basis -> 'earned_points', 'released', v_basis -> 'released',
    'claim_available', coalesce((v_basis ->> 'target')::numeric - (v_basis ->> 'released')::numeric
      between 1 and least((v_basis ->> 'remaining')::numeric, (v_basis ->> 'worker_cap')::numeric - (v_basis ->> 'released')::numeric), false));
end;
$$;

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
  ) || case when p.policy_revision < 3 then '{}'::jsonb else jsonb_build_object('receipt', jsonb_build_object(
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
  select * into v_source from nestscout_private.finance_source(p_job) s where s.customer_id = v_actor;
  if not found then return jsonb_build_object('state', 'unavailable'); end if;
  select * into v_policy from nestscout_private.finance_policy_for_actor(v_actor, v_source.worker_id);
  if not found or v_policy.direct_debt_limit is null then return jsonb_build_object('state', 'unavailable'); end if;
  if v_policy.policy_revision >= 2 and not nestscout_private.finance_v2_signature_present(p_job, v_actor) then
    return jsonb_build_object('state', 'signature_required');
  end if;
  return jsonb_build_object('state', 'ready', 'gross', v_source.gross_minor::text, 'synthetic_qr', v_policy.policy_revision >= 2 and v_policy.test_run is not null)
    || case when v_policy.policy_revision < 3 then '{}'::jsonb else jsonb_build_object('revision', v_policy.policy_revision,
      'labour', (v_source.gross_minor - v_source.materials_minor)::text, 'materials', v_source.materials_minor::text) end;
end;
$$;

create or replace function nestscout_private.finance_v2_checkout_basis(p_job uuid, p_actor uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('gross', s.gross_minor::text, 'policy', p.version::text,
    'limit', p.direct_debt_limit::text, 'balance', x.balance::text, 'reserved', x.reserved::text, 'held', x.held::text)
    || nestscout_private.finance_v2_promotion(p_job, p_actor, p.version)
    || case when p.policy_revision < 3 then '{}'::jsonb else jsonb_build_object('revision', p.policy_revision,
      'materials', s.materials_minor::text, 'evidenced', s.evidenced_minor::text) end
  from nestscout_private.finance_source(p_job) s
  cross join lateral nestscout_private.finance_policy_for_actor(p_actor, s.worker_id) p
  cross join lateral nestscout_private.finance_worker_position(s.worker_id) x
  where s.customer_id = p_actor and p.policy_revision >= 2
    and nestscout_private.finance_v2_signature_present(p_job, p_actor);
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
    if v_order.customer_id = p_actor and v_order.method = p_method then
      return nestscout_private.finance_order_json(p_job, p_actor);
    end if;
    raise exception using errcode = '22023', message = 'payment method already committed';
  end if;
  select * into v_source from nestscout_private.finance_source(p_job) s where s.customer_id = p_actor;
  if not found then raise exception using errcode = '42501', message = 'checkout unavailable'; end if;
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
      values (p_job, p_actor, (p_basis ->> 'inviter')::uuid);
  elsif v_promotion = 2 then
    update nestscout_private.finance_inviter_entitlements set reserved_job = p_job
      where source_job = (p_basis ->> 'entitlement')::uuid and owner_id = p_actor and reserved_job is null;
    if not found then raise exception using errcode = '40001', message = 'entitlement changed; retry'; end if;
  end if;
  if p_method = 'enterprise_qr' then
    insert into nestscout_private.finance_collection_intents (job_id, reference, channel, recipient_scope, payable_minor, currency, expires_at)
      values (p_job, v_order.reference, 'synthetic_qr', v_policy.test_run, v_order.payable_minor, v_order.currency, v_policy.test_expires_at);
  end if;
  return nestscout_private.finance_order_json(p_job, p_actor);
end;
$$;

create or replace function nestscout_private.finance_request_signature(p_job uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_source record;
  v_terms jsonb;
  v_window nestscout_private.job_signoffs%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'signature unavailable';
  end if;
  perform 1 from public.service_jobs where id = p_job for update;
  select s.* into v_source from nestscout_private.finance_source(p_job) s
    cross join lateral nestscout_private.finance_policy_for_actor(v_actor, s.worker_id) p
    where s.customer_id = v_actor and p.policy_revision >= 2;
  if not found then raise exception using errcode = '42501', message = 'signature unavailable'; end if;
  v_terms := nestscout_private.finance_v2_signature_terms(p_job, v_actor);
  select * into v_window from nestscout_private.job_signoffs g where g.job_id = p_job for update;
  if found and (v_window.owner_id <> v_actor or v_window.finance_terms is null
    or (v_window.signed_at is not null and v_window.finance_terms is distinct from v_terms)) then
    raise exception using errcode = '42501', message = 'signature unavailable';
  end if;
  if v_window.job_id is not null and v_window.signed_at is null
    and (v_window.expires_at <= v_now or v_window.finance_terms <> v_terms) then
    delete from nestscout_private.job_signoffs where job_id = p_job and signed_at is null;
    v_window := null;
  end if;
  if v_window.job_id is null then
    insert into nestscout_private.job_signoffs (job_id, owner_id, opened_at, expires_at, finance_terms)
      values (p_job, v_actor, v_now, v_now + interval '10 minutes', v_terms) returning * into v_window;
  end if;
  return jsonb_build_object('state', case when v_window.signed_at is null then 'awaiting' else 'signed' end,
    'expires_at', v_window.expires_at, 'server_now', v_now,
    'summary', (select description from public.service_requests where id = v_source.request_id));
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
  if (select count(*) from nestscout_private.finance_direct_review_confirmations where job_id=p_job) = 2 then
    perform 1 from nestscout_private.finance_worker_accounts where worker_id=v_order.worker_id for update;
    insert into nestscout_private.finance_order_journal
      (job_id,actor_id,commission_minor,promotion_minor,enterprise_cash_minor,worker_delta_minor)
    values (p_job,v_actor,v_order.commission_minor,v_order.discount_minor,0,v_order.discount_minor-v_order.commission_minor);
    update nestscout_private.finance_orders set status='settled' where job_id=p_job;
  end if;
  return nestscout_private.finance_order_json(p_job,v_actor);
end;
$$;

create or replace function nestscout_private.finance_withdrawal_basis(p_actor uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('policy', p.version::text, 'minimum', (case when p.policy_revision >= 2 and p.test_run is not null then 1 else p.withdrawal_minimum_minor end)::text,
    'maximum', (case when p.policy_revision >= 2 and p.test_run is not null then least(9999999999999, greatest(0, x.balance::numeric - x.held - x.reserved))
      else p.withdrawal_maximum_minor end)::text, 'balance', x.balance::text, 'held', x.held::text, 'reserved', x.reserved::text,
    'bank_version', a.updated_at)
  from nestscout_private.finance_policy_for_actor(p_actor, null) p
  join public.worker_payout_accounts a on a.worker_id = p_actor and a.status = 'verified'
  join nestscout_private.finance_bank_bins b on b.bank_code = a.bank_code
  join public.worker_access_grants g on g.user_id = p_actor and g.status = 'active' and g.revoked_at is null
  cross join lateral nestscout_private.finance_worker_position(p_actor) x
  where (p.policy_revision >= 2 and p.test_run is not null) or p.withdrawal_minimum_minor is not null;
$$;

create or replace function nestscout_private.finance_simulation_context(p_job uuid, p_actor uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('reference', i.reference, 'scope', i.recipient_scope,
    'amount', i.payable_minor::text, 'currency', i.currency)
  from nestscout_private.finance_collection_intents i
  join nestscout_private.finance_orders o using (job_id)
  join auth.users u on u.id = o.customer_id and u.raw_app_meta_data ->> 'test_run' = i.recipient_scope
  join nestscout_private.finance_policy_versions p on p.version = o.policy_version and p.test_run = i.recipient_scope
    and p.policy_revision >= 2 and p.test_expires_at > statement_timestamp()
  where i.job_id = p_job and o.customer_id = p_actor and i.channel = 'synthetic_qr'
    and nestscout_private.finance_order_scope_active(o.policy_version, o.customer_id, o.worker_id);
$$;

create or replace function nestscout_private.finance_record_collection(p_job uuid, p_actor uuid, p_event uuid, p_reference uuid, p_scope text, p_amount bigint, p_currency text, p_final boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_order nestscout_private.finance_orders%rowtype;
  v_intent nestscout_private.finance_collection_intents%rowtype;
  v_evidence nestscout_private.finance_collection_evidence%rowtype;
  v_disposition text;
begin
  perform 1 from public.service_jobs j where j.id = p_job for update;
  select * into v_order from nestscout_private.finance_orders where job_id = p_job and customer_id = p_actor and method = 'enterprise_qr' for update;
  select * into v_intent from nestscout_private.finance_collection_intents where job_id = v_order.job_id and reference = p_reference;
  if not found or not exists (
    select 1 from nestscout_private.finance_policy_versions p where p.version = v_order.policy_version
      and p.test_run = v_intent.recipient_scope and p.policy_revision >= 2 and p.test_expires_at > statement_timestamp()
  ) or not exists (
    select 1 from auth.users u where u.id = p_actor and u.raw_app_meta_data ->> 'test_run' = v_intent.recipient_scope
  ) then raise exception using errcode = '42501', message = 'synthetic collection unavailable'; end if;
  select * into v_evidence from nestscout_private.finance_collection_evidence
    where channel = 'synthetic_qr' and event_id = p_event;
  if found then
    if (v_evidence.reference, v_evidence.observed_recipient, v_evidence.observed_amount, v_evidence.observed_currency, v_evidence.observed_final)
      is distinct from (p_reference, p_scope, p_amount, p_currency, coalesce(p_final, false)) then
      raise exception using errcode = '22023', message = 'collection evidence conflict';
    end if;
    return nestscout_private.finance_order_json(p_job, p_actor);
  end if;
  v_disposition := case
    when v_order.status = 'settled' then 'already_closed'
    when statement_timestamp() >= v_intent.expires_at then 'late'
    when p_scope <> v_intent.recipient_scope or p_currency <> v_intent.currency or p_amount > v_intent.payable_minor then 'mismatch'
    when p_final is distinct from true or v_order.status <> 'awaiting_payment'
      or not nestscout_private.finance_v2_signature_present(p_job, p_actor) then 'uncertain'
    when p_amount < v_intent.payable_minor then 'partial'
    else 'matched'
  end;
  insert into nestscout_private.finance_collection_evidence
    (channel, event_id, reference, observed_recipient, observed_amount, observed_currency, observed_final, disposition, actor_id)
    values (v_intent.channel, p_event, p_reference, p_scope, p_amount, p_currency, coalesce(p_final, false), v_disposition, p_actor);
  if v_disposition = 'matched' then
    perform 1 from nestscout_private.finance_worker_accounts where worker_id = v_order.worker_id for update;
    insert into nestscout_private.finance_order_journal
      (job_id, actor_id, commission_minor, promotion_minor, enterprise_cash_minor, worker_delta_minor)
    values (p_job, p_actor, v_order.commission_minor, v_order.discount_minor, p_amount, v_order.worker_earnings_minor);
    update nestscout_private.finance_orders set status = 'settled' where job_id = p_job;
  elsif v_order.status <> 'settled' then
    update nestscout_private.finance_orders set status = 'review' where job_id = p_job;
  end if;
  return nestscout_private.finance_order_json(p_job, p_actor);
end;
$$;

create or replace function nestscout_private.finance_sandbox_admin_run(p_mfa boolean)
returns text
language sql stable set search_path = ''
as $$
  select g.test_run
  from nestscout_private.finance_sandbox_admins g
  join auth.users u on u.id = g.user_id and u.raw_app_meta_data ->> 'test_run' = g.test_run
  join auth.sessions s on s.user_id = u.id and s.id::text = auth.jwt() ->> 'session_id'
  where g.user_id = auth.uid() and g.revoked_at is null and u.email_confirmed_at is not null and not u.is_anonymous
    and (u.banned_until is null or u.banned_until <= statement_timestamp())
    and s.created_at > statement_timestamp() - interval '12 hours'
    and (s.not_after is null or s.not_after > statement_timestamp())
    and auth.jwt() ->> 'role' = 'authenticated' and auth.jwt() ->> 'is_anonymous' = 'false'
    and auth.jwt() -> 'amr' @> '[{"method":"password"}]'::jsonb
    and (not p_mfa or (auth.jwt() ->> 'aal' = 'aal2' and exists (
      select 1 from auth.mfa_factors f where f.user_id = u.id and f.status = 'verified'
    )))
    and exists (select 1 from nestscout_private.finance_policy_versions p
      where p.test_run = g.test_run and p.policy_revision >= 2 and p.test_expires_at > statement_timestamp());
$$;

create or replace function nestscout_private.finance_debt_repayment_basis(p_worker uuid)
returns table(policy_version bigint, run_scope text, expires_at timestamptz, outstanding bigint)
language sql stable set search_path = ''
as $$
  select p.version, p.test_run, coalesce(p.test_expires_at, statement_timestamp() + interval '7 days'), sum(d.outstanding)::bigint
  from nestscout_private.finance_policy_for_actor(p_worker, null) p
  join public.worker_access_grants g on g.user_id = p_worker and g.status = 'active'
  cross join lateral nestscout_private.finance_open_debts(p_worker) d
  join nestscout_private.finance_orders o on o.job_id = d.job_id
  join nestscout_private.finance_policy_versions debt_policy on debt_policy.version = o.policy_version
    and debt_policy.test_run is not distinct from p.test_run
  where p.policy_revision >= 2 and (p.test_run is not null
    or exists (select 1 from nestscout_private.finance_business_payee b where b.enabled)) and nestscout_private.worker_operationally_eligible(p_worker)
  group by p.version, p.test_run, p.test_expires_at;
$$;

create or replace function nestscout_private.finance_debt_repayment_context(p_worker uuid, p_reference uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('scope', p.test_run, 'amount', i.amount_minor::text)
  from nestscout_private.finance_debt_repayment_intents i
  join nestscout_private.finance_policy_versions pinned on pinned.version = i.policy_version
  join nestscout_private.finance_policy_for_actor(p_worker, null) p on p.test_run = pinned.test_run and p.policy_revision >= 2
  join public.worker_access_grants g on g.user_id = p_worker and g.status = 'active'
  where i.worker_id = p_worker and i.reference = p_reference and nestscout_private.worker_operationally_eligible(p_worker);
$$;

create function nestscout_private.finance_debt_memo(p_reference uuid)
returns text
language sql immutable set search_path = ''
as $$ select 'NS' || upper(substr(replace(p_reference::text, '-', ''), 1, 20)); $$;
revoke all on function nestscout_private.finance_debt_memo(uuid) from public;

create or replace function nestscout_private.finance_debt_repayment_json(p_reference uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object('reference', i.reference, 'amount', i.amount_minor::text, 'state',
    case when exists (select 1 from nestscout_private.finance_debt_repayment_journal j where j.reference = i.reference) then 'settled'
      when exists (select 1 from nestscout_private.finance_debt_repayment_evidence e where e.reference = i.reference) then 'review'
      else 'awaiting_payment' end)
    || coalesce((select jsonb_build_object('expires_at', i.expires_at, 'transfer', jsonb_build_object('bank_bin', b.bank_bin,
        'bank_name', b.bank_name, 'account_number', b.account_number, 'account_holder', b.account_holder,
        'memo', nestscout_private.finance_debt_memo(i.reference)))
      from nestscout_private.finance_business_payee b join nestscout_private.finance_policy_versions p on p.version = i.policy_version
      where b.enabled and p.test_run is null), '{}'::jsonb)
  from nestscout_private.finance_debt_repayment_intents i where i.reference = p_reference;
$$;

create or replace function nestscout_private.finance_open_debt_repayment(p_worker uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_basis record;
  v_reference uuid;
begin
  perform 1 from nestscout_private.finance_worker_accounts where worker_id = p_worker for update;
  select * into v_basis from nestscout_private.finance_debt_repayment_basis(p_worker);
  if not found then return null; end if;
  select i.reference into v_reference from nestscout_private.finance_debt_repayment_intents i
    join nestscout_private.finance_policy_versions p on p.version = i.policy_version and p.test_run is not distinct from v_basis.run_scope
    where i.worker_id = p_worker and (v_basis.run_scope is not null or i.amount_minor = v_basis.outstanding)
      and (i.expires_at > clock_timestamp() or exists (select 1 from nestscout_private.finance_debt_repayment_evidence e where e.reference = i.reference))
      and not exists (select 1 from nestscout_private.finance_debt_repayment_journal j where j.reference = i.reference)
    order by i.created_at desc, i.reference limit 1;
  if v_reference is null then
    insert into nestscout_private.finance_debt_repayment_intents (worker_id, policy_version, amount_minor, expires_at)
    values (p_worker, v_basis.policy_version, v_basis.outstanding, v_basis.expires_at) returning reference into v_reference;
  end if;
  return nestscout_private.finance_debt_repayment_json(v_reference);
end;
$$;

create or replace function nestscout_private.finance_worker_account()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_position record;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.current_worker_eligible() then
    raise exception using errcode = '42501', message = 'worker access required';
  end if;
  select * into v_position from nestscout_private.finance_worker_position(v_actor);
  return jsonb_build_object(
    'earned', (select coalesce(sum(o.worker_earnings_minor - coalesce(a.worker_delta_minor, 0) - coalesce(a.direct_cash_minor, 0)), 0)::text from nestscout_private.finance_orders o
      join nestscout_private.finance_order_journal j on j.job_id = o.job_id
      left join nestscout_private.finance_refund_adjustments a on a.job_id = o.job_id where o.worker_id = v_actor),
    'debt_obligations', (select coalesce(jsonb_agg(jsonb_build_object('job', d.job_id, 'incurred', d.incurred_at,
      'due_on', d.due_on, 'outstanding', d.outstanding::text) order by d.due_on, d.incurred_at, d.job_id), '[]'::jsonb)
      from nestscout_private.finance_open_debts(v_actor) d),
    'debt_repayment_available', exists (select 1 from nestscout_private.finance_debt_repayment_basis(v_actor)),
    'debt_warning', coalesce((select case when p.policy_revision = 3 then greatest(0, -v_position.balance::numeric)
      else greatest(0, v_position.reserved + v_position.held - v_position.balance::numeric) end
      >= p.direct_debt_warning_minor from nestscout_private.finance_policy_for_actor(v_actor, null) p where p.policy_revision >= 2), false),
    'debt_limit', (select p.direct_debt_limit::text from nestscout_private.finance_policy_for_actor(v_actor, null) p where p.policy_revision = 3),
    'balance', v_position.balance::text, 'reserved', v_position.reserved::text, 'held', v_position.held::text,
    'available', greatest(0, v_position.balance - v_position.reserved - v_position.held)::text,
    'debt', greatest(0::numeric, -v_position.balance::numeric)::text,
    'entries', (
      select coalesce(jsonb_agg(row_item order by posted_at desc, job_id), '[]'::jsonb)
      from (
        select o.job_id, j.posted_at, jsonb_build_object('job', o.job_id, 'at', j.posted_at,
          'commission', j.commission_minor::text, 'promotion', j.promotion_minor::text,
          'delta', j.worker_delta_minor::text, 'earnings', o.worker_earnings_minor::text) as row_item
        from nestscout_private.finance_order_journal j join nestscout_private.finance_orders o on o.job_id = j.job_id
        where o.worker_id = v_actor
        union all
        select j.reference, j.posted_at, jsonb_build_object('job', j.reference, 'at', j.posted_at,
          'commission', '0', 'promotion', '0', 'delta', j.amount_minor::text, 'kind', 'debt_repayment')
        from nestscout_private.finance_debt_repayment_journal j where j.worker_id = v_actor
        union all
        select r.reference, a.recorded_at, jsonb_build_object('job', r.reference, 'at', a.recorded_at,
          'commission', a.commission_minor::text, 'promotion', '0', 'delta', (-a.worker_delta_minor)::text, 'kind', 'refund')
        from nestscout_private.finance_refund_adjustments a
        join nestscout_private.finance_refund_reviews r using (job_id)
        join nestscout_private.finance_orders o using (job_id) where o.worker_id = v_actor
        order by posted_at desc, job_id limit 25
      ) recent
    )
  );
end;
$$;

create function nestscout_private.admin_finance_cash_refund_basis(p_job uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not nestscout_private.can_reconcile_finance_withdrawals() then
    raise exception using errcode = '42501', message = 'finance reconciliation access required';
  end if;
  return (
    select jsonb_build_object('commission', o.commission_minor::text, 'discount', o.discount_minor::text,
      'labour', o.labour_minor::text, 'payable', o.payable_minor::text)
    from nestscout_private.finance_orders o join nestscout_private.finance_policy_versions p on p.version = o.policy_version
    where o.job_id = p_job and o.status = 'settled' and o.method = 'direct' and p.policy_revision = 3 and p.test_run is null
      and auth.uid() not in (o.customer_id, o.worker_id)
  );
end;
$$;
revoke all on function nestscout_private.admin_finance_cash_refund_basis(uuid) from public;
grant execute on function nestscout_private.admin_finance_cash_refund_basis(uuid) to authenticated;

create function nestscout_private.finance_post_cash_refund(p_actor uuid, p_job uuid, p_refund bigint, p_labour bigint, p_returned bigint, p_note text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_order nestscout_private.finance_orders%rowtype;
  v_reference uuid;
  v_commission bigint;
  v_remaining bigint := p_returned;
  v_debt record;
  v_previous record;
begin
  select o.* into v_order from nestscout_private.finance_orders o
    join nestscout_private.finance_policy_versions p on p.version = o.policy_version and p.policy_revision = 3 and p.test_run is null
    where o.job_id = p_job and o.status = 'settled' and o.method = 'direct' for update of o;
  if not found or not nestscout_private.is_escalation_operator(p_actor) or p_actor in (v_order.customer_id, v_order.worker_id) then
    raise exception using errcode = '42501', message = 'cash refund unavailable';
  end if;
  if p_note is null or length(btrim(p_note)) not between 4 and 500 or p_refund is null or p_refund not between 1 and v_order.payable_minor
    or p_labour is null or p_labour not between 0 and least(v_order.labour_minor, p_refund + v_order.discount_minor)
    or p_returned is distinct from (case when v_order.labour_minor = 0 then 0
      else round((v_order.commission_minor - v_order.discount_minor)::numeric * p_labour / v_order.labour_minor)::bigint end) then
    raise exception using errcode = '22023', message = 'refund terms do not match the order';
  end if;
  select a.direct_cash_minor, -a.worker_delta_minor as returned into v_previous
    from nestscout_private.finance_refund_adjustments a where a.job_id = p_job;
  if found then
    if (v_previous.direct_cash_minor, v_previous.returned) is distinct from (p_refund, p_returned) then
      raise exception using errcode = '22023', message = 'refund already recorded';
    end if;
    return jsonb_build_object('refund', p_refund::text, 'returned', p_returned::text);
  end if;
  v_commission := case when v_order.labour_minor = 0 then 0
    else round(v_order.commission_minor::numeric * p_labour / v_order.labour_minor)::bigint end;
  perform pg_advisory_xact_lock(9731105);
  perform 1 from nestscout_private.finance_worker_accounts where worker_id = v_order.worker_id for update;
  insert into nestscout_private.finance_refund_reviews (job_id, requested_by, reason, requested_minor)
    values (p_job, p_actor, btrim(p_note), p_refund) returning reference into v_reference;
  insert into nestscout_private.finance_refund_evidence (job_id, event_reference, actor_id, refund_minor, outcome, reason)
    values (p_job, 'CASH-REFUND-' || upper(v_reference::text), p_actor, p_refund, 'posted', 'direct_cash_review');
  insert into nestscout_private.finance_refund_adjustments
    (job_id, actor_id, commission_minor, promotion_minor, enterprise_cash_minor, direct_cash_minor, worker_delta_minor)
    values (p_job, p_actor, v_commission, v_commission - p_returned, 0, p_refund, -p_returned);
  for v_debt in select * from nestscout_private.finance_open_debts(v_order.worker_id) d order by d.job_id <> p_job, d.due_on, d.incurred_at, d.job_id loop
    exit when v_remaining <= 0;
    insert into nestscout_private.finance_debt_refund_allocations (debt_job, refund_job, amount_minor)
      values (v_debt.job_id, p_job, least(v_remaining, v_debt.outstanding));
    v_remaining := v_remaining - v_debt.outstanding;
  end loop;
  insert into public.notifications (recipient_id, kind, request_id, title, body)
    values (v_order.worker_id, 'refund_update', v_order.request_id, 'NestScout đã trả lại hoa hồng',
      'Khoản hoàn ' || nestscout_private.finance_debt_text(p_refund) || ' cho khách đã được ghi nhận. NestScout trả lại bạn '
        || nestscout_private.finance_debt_text(p_returned) || ' hoa hồng.');
  return jsonb_build_object('refund', p_refund::text, 'returned', p_returned::text);
end;
$$;
revoke all on function nestscout_private.finance_post_cash_refund(uuid, uuid, bigint, bigint, bigint, text) from public;
grant execute on function nestscout_private.finance_post_cash_refund(uuid, uuid, bigint, bigint, bigint, text) to service_role;

create function nestscout_private.admin_finance_debt_collections()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not nestscout_private.can_reconcile_finance_withdrawals() then
    raise exception using errcode = '42501', message = 'finance reconciliation access required';
  end if;
  return coalesce((select jsonb_agg(x.item order by x.created_at, x.reference) from (
    select i.created_at, i.reference, jsonb_build_object('reference', i.reference, 'worker', w.display_name, 'amount', i.amount_minor::text,
      'memo', nestscout_private.finance_debt_memo(i.reference), 'requested_at', i.created_at) as item
    from nestscout_private.finance_debt_repayment_intents i
    join nestscout_private.finance_policy_versions p on p.version = i.policy_version and p.test_run is null
    left join public.worker_public_profiles w on w.worker_id = i.worker_id
    where not exists (select 1 from nestscout_private.finance_debt_repayment_journal j where j.reference = i.reference)
    order by i.created_at desc, i.reference limit 50
  ) x), '[]'::jsonb);
end;
$$;
revoke all on function nestscout_private.admin_finance_debt_collections() from public;
grant execute on function nestscout_private.admin_finance_debt_collections() to authenticated;

create function nestscout_private.admin_finance_confirm_debt_collection(p_reference uuid, p_amount bigint, p_bank_reference text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_intent nestscout_private.finance_debt_repayment_intents%rowtype;
  v_bank text := btrim(coalesce(p_bank_reference, ''));
  v_remaining bigint;
  v_debt record;
begin
  if not nestscout_private.can_reconcile_finance_withdrawals() then
    raise exception using errcode = '42501', message = 'finance reconciliation access required';
  end if;
  select i.* into v_intent from nestscout_private.finance_debt_repayment_intents i
    join nestscout_private.finance_policy_versions p on p.version = i.policy_version and p.test_run is null
    where i.reference = p_reference;
  if not found or v_intent.worker_id = v_actor then
    raise exception using errcode = '42501', message = 'debt collection unavailable';
  end if;
  if length(v_bank) not between 4 and 120 or p_amount is distinct from v_intent.amount_minor then
    raise exception using errcode = '22023', message = 'transfer does not match the requested amount';
  end if;
  perform pg_advisory_xact_lock(9731105);
  perform 1 from nestscout_private.finance_worker_accounts where worker_id = v_intent.worker_id for update;
  if exists (select 1 from nestscout_private.finance_debt_repayment_evidence e where e.observed_scope = v_bank and e.reference <> p_reference)
    or exists (select 1 from nestscout_private.finance_debt_repayment_evidence e where e.reference = p_reference and e.observed_scope <> v_bank) then
    raise exception using errcode = '22023', message = 'bank reference already used';
  end if;
  if not exists (select 1 from nestscout_private.finance_debt_repayment_journal j where j.reference = p_reference) then
    insert into nestscout_private.finance_debt_repayment_evidence
      (event_id, reference, observed_scope, observed_amount, observed_currency, observed_final, disposition)
      values (p_reference, p_reference, v_bank, p_amount, 'VND', true, 'matched');
    insert into nestscout_private.finance_debt_repayment_journal (reference, worker_id, amount_minor, event_id)
      values (p_reference, v_intent.worker_id, p_amount, p_reference);
    v_remaining := p_amount;
    for v_debt in select * from nestscout_private.finance_open_debts(v_intent.worker_id) loop
      exit when v_remaining <= 0;
      insert into nestscout_private.finance_debt_repayment_allocations (debt_job, reference, amount_minor)
        values (v_debt.job_id, p_reference, least(v_remaining, v_debt.outstanding));
      v_remaining := v_remaining - v_debt.outstanding;
    end loop;
  end if;
  return jsonb_build_object('reference', p_reference, 'state', 'settled');
end;
$$;
revoke all on function nestscout_private.admin_finance_confirm_debt_collection(uuid, bigint, text) from public;
grant execute on function nestscout_private.admin_finance_confirm_debt_collection(uuid, bigint, text) to authenticated;

create function public.admin_finance_cash_refund_basis(p_job uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select nestscout_private.admin_finance_cash_refund_basis(p_job); $$;
create function public.finance_post_cash_refund(p_actor uuid, p_job uuid, p_refund bigint, p_labour bigint, p_returned bigint, p_note text)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.finance_post_cash_refund(p_actor, p_job, p_refund, p_labour, p_returned, p_note); $$;
create function public.admin_finance_debt_collections()
returns jsonb language sql stable security invoker set search_path = ''
as $$ select nestscout_private.admin_finance_debt_collections(); $$;
create function public.admin_finance_confirm_debt_collection(p_reference uuid, p_amount bigint, p_bank_reference text)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.admin_finance_confirm_debt_collection(p_reference, p_amount, p_bank_reference); $$;
revoke all on function public.admin_finance_cash_refund_basis(uuid) from public, anon, authenticated, service_role;
revoke all on function public.finance_post_cash_refund(uuid, uuid, bigint, bigint, bigint, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_finance_debt_collections() from public, anon, authenticated, service_role;
revoke all on function public.admin_finance_confirm_debt_collection(uuid, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_finance_cash_refund_basis(uuid) to authenticated;
grant execute on function public.finance_post_cash_refund(uuid, uuid, bigint, bigint, bigint, text) to service_role;
grant execute on function public.admin_finance_debt_collections() to authenticated;
grant execute on function public.admin_finance_confirm_debt_collection(uuid, bigint, text) to authenticated;

create or replace function nestscout_private.admin_finance_summary(p_sandbox boolean)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_run text := nestscout_private.finance_sandbox_admin_run(true);
begin
  if v_run is null or p_sandbox is distinct from true then perform nestscout_private.require_admin_read(); end if;
  return (
    with scoped as (
      select o.*, p.policy_revision from nestscout_private.finance_orders o join nestscout_private.finance_policy_versions p on p.version = o.policy_version
      where (p.test_run is not null) = p_sandbox and (v_run is null or p.test_run = v_run)
    ), payouts as (
      select w.* from nestscout_private.finance_withdrawal_requests w
      join nestscout_private.finance_policy_versions p on p.version = w.policy_version where (p.test_run is not null) = p_sandbox and (v_run is null or p.test_run = v_run)
    ), awards as (
      select a.worker_id, a.amount_minor from nestscout_private.finance_reward_awards a
      join nestscout_private.finance_policy_versions p on p.version = a.policy_version where (p.test_run is not null) = p_sandbox and (v_run is null or p.test_run = v_run)
      union all
      select a.worker_id, a.amount_minor from nestscout_private.finance_monthly_awards a
      join nestscout_private.finance_policy_versions p on p.version = a.policy_version where (p.test_run is not null) = p_sandbox and (v_run is null or p.test_run = v_run)
    ), repayments as (
      select j.* from nestscout_private.finance_debt_repayment_journal j
      join nestscout_private.finance_debt_repayment_intents i using (reference)
      join nestscout_private.finance_policy_versions p on p.version = i.policy_version
      where (p.test_run is not null) = p_sandbox and (v_run is null or p.test_run = v_run)
    ), refund_evidence as (
      select e.* from nestscout_private.finance_refund_evidence e join scoped o using (job_id)
    ), adjustments as (
      select a.*, o.worker_id from nestscout_private.finance_refund_adjustments a join scoped o using (job_id)
    ), movements as (
      select o.worker_id, j.worker_delta_minor as delta from scoped o join nestscout_private.finance_order_journal j using (job_id)
      union all select worker_id, amount_minor from awards
      union all select worker_id, -amount_minor from payouts where state = 'paid'
      union all select worker_id, amount_minor from repayments
      union all select worker_id, -worker_delta_minor from adjustments
    ), positions as (
      select worker_id, sum(delta) as balance from movements group by worker_id
    ), legacy_movements as (
      select o.worker_id, j.worker_delta_minor as delta from scoped o join nestscout_private.finance_order_journal j using (job_id)
      where o.policy_revision = 1
      union all
      select a.worker_id, a.amount_minor from nestscout_private.finance_reward_awards a
      join nestscout_private.finance_policy_versions p on p.version = a.policy_version
      where (p.test_run is not null) = p_sandbox and (v_run is null or p.test_run = v_run)
      union all
      select w.worker_id, -w.amount_minor from payouts w
      join nestscout_private.finance_policy_versions p on p.version = w.policy_version and p.policy_revision = 1
      where w.state = 'paid'
    ), posted as (
      select coalesce(sum(o.gross_minor), 0) as gmv, coalesce(sum(j.commission_minor), 0) as fee,
        coalesce(sum(j.promotion_minor), 0) as promo, coalesce(sum(j.enterprise_cash_minor), 0) as enterprise_cash,
        coalesce(sum(case when o.policy_revision >= 2 then j.enterprise_cash_minor - j.worker_delta_minor else j.commission_minor end)
          filter (where j.enterprise_cash_minor > 0), 0)
          + coalesce(sum(-j.worker_delta_minor - coalesce(d.amount_minor, 0))
            filter (where o.policy_revision >= 2 and o.method = 'direct' and j.worker_delta_minor < 0), 0)
          + (select coalesce(sum(a.amount_minor), 0) from nestscout_private.finance_debt_recoveries a
            join scoped debt on debt.job_id = a.debt_job) as collected
      from nestscout_private.finance_order_journal j join scoped o using (job_id)
      left join nestscout_private.finance_debt_obligations d on d.job_id = j.job_id
    ), open_debts as (
      select d.due_on, d.amount_minor - coalesce(sum(a.amount_minor), 0) as remaining
      from nestscout_private.finance_debt_obligations d join scoped o on o.job_id = d.job_id
      left join nestscout_private.finance_debt_recoveries a on a.debt_job = d.job_id group by d.job_id
    ), debtors as (
      select b.worker_id, -b.balance as debt, min(d.due_on) as due_on, -b.balance > limits.direct_debt_limit as over_limit
      from positions b
      cross join lateral (
        select p.direct_debt_limit, p.direct_debt_warning_minor from nestscout_private.finance_policy_versions p
        where p.policy_revision = 3 and (p.test_run is not null) = p_sandbox and (v_run is null or p.test_run = v_run)
        order by p.version desc limit 1
      ) limits
      left join lateral nestscout_private.finance_open_debts(b.worker_id) d on true
      where -b.balance >= limits.direct_debt_warning_minor
      group by b.worker_id, b.balance, limits.direct_debt_limit
    ), exceptions as (
      select coalesce(i.reference, o.reference) as reference, o.method as kind, o.payable_minor as expected,
        e.observed_amount as observed, coalesce(e.disposition, 'confirmation_mismatch') as reason,
        coalesce(e.received_at, o.created_at) as reported_at
      from scoped o
      left join nestscout_private.finance_collection_intents i using (job_id)
      left join lateral (
        select x.observed_amount, x.disposition, x.received_at from nestscout_private.finance_collection_evidence x
        where x.reference = i.reference order by x.received_at desc, x.event_id limit 1
      ) e on true where o.status = 'review'
      union all
      select i.reference, 'debt_repayment', i.amount_minor, e.observed_amount, e.disposition, e.received_at
      from nestscout_private.finance_debt_repayment_intents i
      join nestscout_private.finance_policy_versions p on p.version = i.policy_version
      cross join lateral (
        select x.observed_amount, x.disposition, x.received_at from nestscout_private.finance_debt_repayment_evidence x
        where x.reference = i.reference order by x.received_at desc, x.event_id limit 1
      ) e
      where (p.test_run is not null) = p_sandbox and (v_run is null or p.test_run = v_run)
        and not exists (select 1 from nestscout_private.finance_debt_repayment_journal j where j.reference = i.reference)
    )
    select jsonb_build_object(
      'sandbox', p_sandbox, 'gmv', p.gmv::text, 'commission_accrued',
        (p.fee - (select coalesce(sum(commission_minor), 0) from adjustments))::text,
      'promotion_cost', (p.promo - (select coalesce(sum(promotion_minor), 0) from adjustments))::text,
      'enterprise_receipts', (p.enterprise_cash + (select coalesce(sum(amount_minor), 0) from repayments))::text,
      'commission_collected', (p.collected - (select coalesce(sum(commission_minor - promotion_minor), 0) from adjustments))::text,
      'refunds_verified', (select coalesce(sum(refund_minor), 0)::text from refund_evidence),
      'refunds_manual_review', (select count(*) from refund_evidence e where e.outcome = 'manual_review'
        and not exists (select 1 from adjustments a where a.job_id = e.job_id)),
      'commission_receivable', ((select coalesce(sum(remaining), 0) from open_debts)
        + (select coalesce(sum(greatest(0, -balance)), 0)
          from (select sum(delta) as balance from legacy_movements group by worker_id) legacy))::text,
      'overdue_debt', (select coalesce(sum(remaining) filter
        (where due_on < (statement_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date), 0)::text from open_debts),
      'referred_orders', (select count(*) from scoped o join nestscout_private.finance_referral_reservations r on r.job_id = o.job_id
        join nestscout_private.finance_order_journal j on j.job_id = o.job_id),
      'worker_payable', (select coalesce(sum(greatest(0, balance)), 0)::text from positions),
      'payout_pending', (select coalesce(sum(amount_minor), 0)::text from payouts where state in ('requested', 'processing', 'uncertain')),
      'payout_paid', (select coalesce(sum(amount_minor), 0)::text from payouts where state = 'paid'),
      'reward_cost', (select coalesce(sum(amount_minor), 0)::text from awards),
      'debtors', (select coalesce(jsonb_agg(jsonb_build_object('worker', d.worker_id, 'name', w.display_name, 'debt', d.debt::text,
        'due_on', d.due_on, 'over_limit', d.over_limit) order by d.debt desc, d.worker_id), '[]'::jsonb)
        from (select * from debtors order by debt desc, worker_id limit 50) d
        left join public.worker_public_profiles w on w.worker_id = d.worker_id),
      'payment_exceptions', (select count(*) from exceptions),
      'review_items', (select coalesce(jsonb_agg(jsonb_build_object('reference', e.reference, 'kind', e.kind,
        'expected', e.expected::text, 'observed', e.observed::text, 'reason', e.reason, 'reported_at', e.reported_at)
        order by e.reported_at desc, e.reference), '[]'::jsonb)
        from (select * from exceptions order by reported_at desc, reference limit 25) e)
    ) from posted p
  );
end;
$$;

create or replace function nestscout_private.admin_finance_refund_reviews()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_run text := nestscout_private.finance_sandbox_admin_run(true);
begin
  if v_run is null then raise exception using errcode = '42501', message = 'synthetic finance administration required'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('job', o.job_id, 'order_reference', o.reference,
    'expected', o.payable_minor::text, 'method', o.method, 'quote', o.quote_id, 'quote_version', o.quote_version,
    'gross', o.gross_minor::text, 'commission', j.commission_minor::text, 'promotion', j.promotion_minor::text,
    'worker', j.worker_delta_minor::text, 'settled_at', j.posted_at,
    'review', nestscout_private.finance_refund_review_json(o.job_id))
    order by o.open_review desc, o.created_at desc, o.job_id) from (
      select ranked.* from (
        select orders.*, r.job_id is not null and (e.outcome is null or e.outcome = 'manual_review')
          and a.job_id is null as open_review,
          row_number() over (partition by orders.method order by
            (r.job_id is not null and (e.outcome is null or e.outcome = 'manual_review') and a.job_id is null) desc,
            orders.created_at desc, orders.job_id) as rank
        from nestscout_private.finance_orders orders
        join nestscout_private.finance_policy_versions p on p.version = orders.policy_version
        left join nestscout_private.finance_refund_reviews r using (job_id)
        left join nestscout_private.finance_refund_evidence e using (job_id)
        left join nestscout_private.finance_refund_adjustments a using (job_id)
        where p.test_run = v_run and p.policy_revision >= 2 and orders.status = 'settled'
      ) ranked where ranked.rank <= 25
    ) o join nestscout_private.finance_order_journal j using (job_id)), '[]'::jsonb);
end;
$$;

create or replace function nestscout_private.admin_finance_refund_review(p_job uuid, p_note text, p_evidence text, p_amount bigint)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_run text := nestscout_private.finance_sandbox_admin_run(true);
  v_order nestscout_private.finance_orders%rowtype;
  v_review nestscout_private.finance_refund_reviews%rowtype;
  v_evidence nestscout_private.finance_refund_evidence%rowtype;
  v_journal nestscout_private.finance_order_journal%rowtype;
  v_position record;
  v_reason text;
  v_expected bigint;
begin
  if v_run is null or not exists (select 1 from nestscout_private.finance_policy_versions p
    where p.test_run = v_run and p.policy_revision >= 2 and p.test_expires_at > statement_timestamp()) then
    raise exception using errcode = '42501', message = 'synthetic finance administration required';
  end if;
  select o.* into v_order from nestscout_private.finance_orders o
    join nestscout_private.finance_policy_versions p on p.version = o.policy_version
    where o.job_id = p_job and p.test_run = v_run and p.policy_revision >= 2
      and o.status = 'settled' for update of o;
  if not found then raise exception using errcode = '42501', message = 'synthetic refund unavailable'; end if;
  select * into strict v_journal from nestscout_private.finance_order_journal where job_id = p_job;
  select * into v_review from nestscout_private.finance_refund_reviews where job_id = p_job;
  if p_evidence is null then
    if v_review.job_id is null then
      if p_note is null or length(btrim(p_note)) not between 4 and 500 then
        raise exception using errcode = '22023', message = 'refund review reason required';
      end if;
      v_expected := coalesce(p_amount, v_order.payable_minor);
      if v_expected <= 0 or v_expected > v_order.payable_minor then
        raise exception using errcode = '22023', message = 'refund amount exceeds the original payment';
      end if;
      insert into nestscout_private.finance_refund_reviews (job_id, requested_by, reason, requested_minor)
        values (p_job, v_actor, btrim(p_note), v_expected);
    elsif p_amount is not null and p_amount is distinct from coalesce(v_review.requested_minor, v_order.payable_minor) then
      raise exception using errcode = '22023', message = 'refund amount already recorded';
    end if;
    return nestscout_private.finance_refund_review_json(p_job);
  end if;
  if v_review.job_id is null or v_actor = v_review.requested_by then
    raise exception using errcode = '42501', message = 'independent refund reconciliation required';
  end if;
  if p_evidence is distinct from 'SYNTHETIC-REFUND-' || upper(v_review.reference::text)
    or p_amount is distinct from coalesce(v_review.requested_minor, v_order.payable_minor) then
    raise exception using errcode = '22023', message = 'refund evidence does not match';
  end if;
  select * into v_evidence from nestscout_private.finance_refund_evidence where job_id = p_job;
  if found then return nestscout_private.finance_refund_review_json(p_job); end if;

  perform pg_advisory_xact_lock(9731105);
  perform 1 from nestscout_private.finance_worker_accounts where worker_id = v_order.worker_id for update;
  select * into v_position from nestscout_private.finance_worker_position(v_order.worker_id);
  v_reason := case
    when v_order.method = 'direct' then 'direct_cash_review'
    when v_position.balance::numeric - v_position.reserved - v_position.held < v_journal.worker_delta_minor or exists (
      select 1 from nestscout_private.finance_withdrawal_requests w
      join nestscout_private.finance_withdrawal_events e on e.request_id = w.id and e.state = 'paid'
      where w.worker_id = v_order.worker_id and e.occurred_at >= v_journal.posted_at
    ) or exists (
      select 1 from nestscout_private.finance_order_journal later
      join nestscout_private.finance_orders o using (job_id)
      where o.worker_id = v_order.worker_id and later.posted_at > v_journal.posted_at and later.worker_delta_minor < 0
    ) then 'worker_funds_used'
    when exists (select 1 from nestscout_private.finance_inviter_entitlements e where e.source_job = p_job and e.reserved_job is not null)
      or exists (select 1 from nestscout_private.finance_inviter_entitlements e where e.reserved_job = p_job)
      or exists (select 1 from nestscout_private.finance_monthly_awards a where a.worker_id = v_order.worker_id
        and a.cycle = nestscout_private.finance_business_month(v_journal.posted_at) and a.awarded_at >= v_journal.posted_at)
      then 'benefit_used'
    when exists (select 1 from nestscout_private.finance_debt_allocations a where a.credit_job = p_job) then 'debt_recovered'
    when p_amount < v_order.payable_minor then 'partial_allocation_review'
    else 'available' end;
  insert into nestscout_private.finance_refund_evidence (job_id, event_reference, actor_id, refund_minor, outcome, reason)
    values (p_job, p_evidence, v_actor, p_amount, case when v_reason = 'available' then 'posted' else 'manual_review' end, v_reason);
  if v_reason = 'available' then
    insert into nestscout_private.finance_refund_adjustments
      (job_id, actor_id, commission_minor, promotion_minor, enterprise_cash_minor, worker_delta_minor)
    values (p_job, v_actor, v_journal.commission_minor, v_journal.promotion_minor, v_journal.enterprise_cash_minor, v_journal.worker_delta_minor);
  end if;
  return nestscout_private.finance_refund_review_json(p_job);
end;
$$;

create or replace function nestscout_private.admin_finance_refund_allocate(p_job uuid, p_approval text, p_rationale text, p_commission bigint, p_promotion bigint, p_worker bigint, p_reconcile boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_run text := nestscout_private.finance_sandbox_admin_run(true);
  v_order nestscout_private.finance_orders%rowtype;
  v_journal nestscout_private.finance_order_journal%rowtype;
  v_evidence nestscout_private.finance_refund_evidence%rowtype;
  v_allocation nestscout_private.finance_refund_allocations%rowtype;
  v_position record;
  v_enterprise bigint;
begin
  select o.* into v_order from nestscout_private.finance_orders o
    join nestscout_private.finance_policy_versions p on p.version = o.policy_version
    where o.job_id = p_job and o.status = 'settled' and p.test_run = v_run and p.policy_revision >= 2
      and p.test_expires_at > statement_timestamp() for update of o;
  if not found then raise exception using errcode = '42501', message = 'synthetic refund unavailable'; end if;
  select * into strict v_journal from nestscout_private.finance_order_journal where job_id = p_job;
  select * into v_evidence from nestscout_private.finance_refund_evidence where job_id = p_job;
  if v_evidence.job_id is null or v_evidence.outcome <> 'manual_review' or v_evidence.refund_minor > v_order.payable_minor then
    raise exception using errcode = '22023', message = 'verified manual refund required';
  end if;
  v_enterprise := case when v_order.method = 'enterprise_qr' then v_evidence.refund_minor else 0 end;
  if p_reconcile is null or btrim(p_approval) is null or btrim(p_rationale) is null
    or length(btrim(p_approval)) not between 4 and 120 or length(btrim(p_rationale)) not between 4 and 500
    or p_commission is null or p_promotion is null or p_worker is null
    or p_commission not between 0 and v_journal.commission_minor or p_promotion not between 0 and v_journal.promotion_minor
    or p_worker not between least(0, v_journal.worker_delta_minor) and greatest(0, v_journal.worker_delta_minor)
    or v_enterprise - p_worker::numeric <> p_commission::numeric - p_promotion then
    raise exception using errcode = '22023', message = 'authorized allocation does not balance against the original journal';
  end if;
  select * into v_allocation from nestscout_private.finance_refund_allocations where job_id = p_job;
  if not found then
    if p_reconcile then
      raise exception using errcode = '22023', message = 'authorized allocation required before reconciliation';
    end if;
    insert into nestscout_private.finance_refund_allocations
      (job_id, proposed_by, approval_reference, rationale, commission_minor, promotion_minor, worker_delta_minor)
      values (p_job, v_actor, btrim(p_approval), btrim(p_rationale), p_commission, p_promotion, p_worker);
    return nestscout_private.finance_refund_review_json(p_job);
  end if;
  if (v_allocation.approval_reference, v_allocation.rationale, v_allocation.commission_minor,
      v_allocation.promotion_minor, v_allocation.worker_delta_minor)
    is distinct from (btrim(p_approval), btrim(p_rationale), p_commission, p_promotion, p_worker) then
    raise exception using errcode = '22023', message = 'refund allocation already recorded';
  end if;
  if not p_reconcile then return nestscout_private.finance_refund_review_json(p_job); end if;
  if v_actor = v_allocation.proposed_by then
    raise exception using errcode = '42501', message = 'independent allocation reconciliation required';
  end if;
  if v_allocation.reconciled_at is not null then return nestscout_private.finance_refund_review_json(p_job); end if;

  perform pg_advisory_xact_lock(9731105);
  perform 1 from nestscout_private.finance_worker_accounts where worker_id = v_order.worker_id for update;
  select * into v_position from nestscout_private.finance_worker_position(v_order.worker_id);
  if (p_worker > 0 and v_position.balance::numeric - v_position.held - v_position.reserved < p_worker)
    or (p_worker <> 0 and (exists (select 1 from nestscout_private.finance_debt_obligations where job_id = p_job)
      or exists (select 1 from nestscout_private.finance_debt_allocations where credit_job = p_job))) then
    raise exception using errcode = '22023', message = 'allocation affects unavailable funds or previously allocated debt';
  end if;
  insert into nestscout_private.finance_refund_adjustments
    (job_id, actor_id, commission_minor, promotion_minor, enterprise_cash_minor, direct_cash_minor, worker_delta_minor)
    values (p_job, v_actor, p_commission, p_promotion, v_enterprise, v_evidence.refund_minor - v_enterprise, p_worker);
  update nestscout_private.finance_refund_allocations set reconciled_by = v_actor, reconciled_at = clock_timestamp()
    where job_id = p_job;
  return nestscout_private.finance_refund_review_json(p_job);
end;
$$;

create or replace function nestscout_private.admin_finance_refund_cancel_allocation(p_job uuid, p_approval text, p_note text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_run text := nestscout_private.finance_sandbox_admin_run(true);
  v_proposal nestscout_private.finance_refund_allocations%rowtype;
  v_withdrawal nestscout_private.finance_refund_allocation_cancellations%rowtype;
begin
  perform 1 from nestscout_private.finance_orders o join nestscout_private.finance_policy_versions p on p.version=o.policy_version
    where o.job_id=p_job and p.test_run=v_run and p.policy_revision >= 2 and p.test_expires_at>statement_timestamp()
    for update of o;
  if not found then raise exception using errcode = '42501', message = 'synthetic refund unavailable'; end if;
  if p_approval is null or p_note is null or length(btrim(p_note)) not between 4 and 500 then
    raise exception using errcode = '22023', message = 'withdrawal reason required';
  end if;
  select * into v_withdrawal from nestscout_private.finance_refund_allocation_cancellations
    where job_id = p_job and approval_reference = btrim(p_approval);
  if found then
    if v_withdrawal.withdrawn_by <> v_actor or v_withdrawal.reason <> btrim(p_note) then
      raise exception using errcode = '42501', message = 'allocation withdrawal unavailable';
    end if;
    return nestscout_private.finance_refund_review_json(p_job);
  end if;
  select * into v_proposal from nestscout_private.finance_refund_allocations where job_id = p_job;
  if not found or v_actor <> v_proposal.proposed_by or v_proposal.reconciled_at is not null
    or v_proposal.approval_reference <> btrim(p_approval) then
    raise exception using errcode = '42501', message = 'allocation withdrawal unavailable';
  end if;
  insert into nestscout_private.finance_refund_allocation_cancellations
    (job_id, approval_reference, proposal, withdrawn_by, reason)
    values (p_job, v_proposal.approval_reference, to_jsonb(v_proposal), v_actor, btrim(p_note));
  delete from nestscout_private.finance_refund_allocations where job_id = p_job;
  return nestscout_private.finance_refund_review_json(p_job);
end;
$$;

create or replace function nestscout_private.admin_finance_collection_review(p_event uuid, p_action text, p_note text, p_reconcile boolean)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_run text := nestscout_private.finance_sandbox_admin_run(true);
  v_order nestscout_private.finance_orders%rowtype;
  v_evidence nestscout_private.finance_collection_evidence%rowtype;
  v_intent nestscout_private.finance_collection_intents%rowtype;
  v_review nestscout_private.finance_collection_reviews%rowtype;
begin
  if v_run is null then raise exception using errcode = '42501', message = 'synthetic collection review unavailable'; end if;
  select * into v_evidence from nestscout_private.finance_collection_evidence
    where channel = 'synthetic_qr' and event_id = p_event and disposition <> 'matched';
  select * into v_intent from nestscout_private.finance_collection_intents where reference = v_evidence.reference;
  perform 1 from public.service_jobs where id = v_intent.job_id for update;
  select o.* into v_order from nestscout_private.finance_orders o
    join nestscout_private.finance_policy_versions p on p.version = o.policy_version
    where o.job_id = v_intent.job_id and o.method = 'enterprise_qr' and p.policy_revision >= 2
      and p.test_run = v_run and v_intent.recipient_scope = v_run
      and p.test_expires_at > statement_timestamp() for update of o;
  if not found then raise exception using errcode = '42501', message = 'synthetic collection review unavailable'; end if;
  if p_reconcile is null or p_action is null or p_action not in ('retain','settle')
    or p_note is null or length(btrim(p_note)) not between 4 and 500 then
    raise exception using errcode = '22023', message = 'collection review decision required';
  end if;
  select * into v_review from nestscout_private.finance_collection_reviews where event_id = p_event;
  if v_review.event_id is not null then
    if (v_review.disposition, v_review.note) is distinct from (p_action, btrim(p_note)) then
      raise exception using errcode = '22023', message = 'collection decision already recorded';
    end if;
    if p_reconcile and v_actor = v_review.proposed_by then
      raise exception using errcode = '42501', message = 'independent collection reconciliation required';
    end if;
    if v_review.reconciled_at is not null then return v_review.disposition; end if;
    if not p_reconcile then return 'awaiting_reconciliation'; end if;
  elsif p_reconcile then
    raise exception using errcode = '22023', message = 'collection decision required before reconciliation';
  end if;

  if p_action = 'settle' and (v_order.status <> 'review'
    or v_evidence.actor_id <> v_order.customer_id or v_evidence.observed_recipient <> v_run
    or v_evidence.observed_currency <> v_intent.currency or v_evidence.observed_amount <> v_intent.payable_minor
    or not v_evidence.observed_final or v_intent.payable_minor <> v_order.payable_minor
    or not nestscout_private.finance_v2_signature_present(v_order.job_id, v_order.customer_id)
    or exists (select 1 from nestscout_private.finance_collection_evidence e where e.reference = v_intent.reference
      and e.event_id <> p_event and e.observed_amount > 0)) then
    raise exception using errcode = '22023', message = 'an unambiguous exact receipt is required';
  end if;
  if not p_reconcile then
    insert into nestscout_private.finance_collection_reviews (event_id, disposition, note, proposed_by)
      values (p_event, p_action, btrim(p_note), v_actor);
    return 'awaiting_reconciliation';
  end if;
  if p_action = 'settle' then
    perform 1 from nestscout_private.finance_worker_accounts where worker_id = v_order.worker_id for update;
    insert into nestscout_private.finance_order_journal
      (job_id, actor_id, commission_minor, promotion_minor, enterprise_cash_minor, worker_delta_minor)
      values (v_order.job_id, v_actor, v_order.commission_minor, v_order.discount_minor, v_intent.payable_minor, v_order.worker_earnings_minor);
    update nestscout_private.finance_orders set status = 'settled' where job_id = v_order.job_id;
  end if;
  update nestscout_private.finance_collection_reviews set reconciled_by = v_actor, reconciled_at = clock_timestamp()
    where event_id = p_event;
  return p_action;
end;
$$;

create or replace function nestscout_private.admin_finance_collection_reviews()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_run text := nestscout_private.finance_sandbox_admin_run(true);
begin
  if v_run is null then raise exception using errcode = '42501', message = 'synthetic finance administration required'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('event', x.event_id, 'reference', x.reference,
    'expected', x.expected::text, 'observed', x.observed_amount::text, 'reason', x.disposition,
    'currency', x.observed_currency, 'final', x.observed_final, 'received_at', x.received_at,
    'action', x.action, 'note', x.note, 'reconciled_at', x.reconciled_at)
    order by x.reconciled_at nulls first, x.received_at desc, x.event_id) from (
    select e.*, i.payable_minor as expected, r.disposition as action, r.note, r.reconciled_at
    from nestscout_private.finance_collection_evidence e
    join nestscout_private.finance_collection_intents i using (reference)
    join nestscout_private.finance_orders o using (job_id)
    join nestscout_private.finance_policy_versions p on p.version = o.policy_version
    left join nestscout_private.finance_collection_reviews r using (event_id)
    where p.test_run = v_run and p.policy_revision >= 2 and p.test_expires_at > statement_timestamp()
      and e.disposition <> 'matched'
    order by r.reconciled_at nulls first, e.received_at desc, e.event_id limit 25
  ) x), '[]'::jsonb);
end;
$$;

create or replace function nestscout_private.admin_finance_withdrawal_update(p_request uuid, p_state text, p_reason text, p_transaction text, p_bank_time timestamptz, p_statement text, p_amount bigint, p_account text, p_memo text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_request nestscout_private.finance_withdrawal_requests%rowtype;
  v_event nestscout_private.finance_withdrawal_events%rowtype;
  v_now timestamptz := clock_timestamp();
  v_run text := nestscout_private.finance_sandbox_admin_run(true);
  v_policy nestscout_private.finance_policy_versions%rowtype;
begin
  if v_run is null then
    perform nestscout_private.require_admin_read();
    if not nestscout_private.can_reconcile_finance_withdrawals() then
      raise exception using errcode = '42501', message = 'verified finance operator required';
    end if;
  elsif not exists (
    select 1 from nestscout_private.finance_withdrawal_requests w
    join nestscout_private.finance_policy_versions p on p.version = w.policy_version
    where w.id = p_request and p.test_run = v_run and p.policy_revision >= 2
  ) then raise exception using errcode = '42501', message = 'withdrawal unavailable';
  end if;
  perform 1 from nestscout_private.finance_worker_accounts a
    where a.worker_id = (select w.worker_id from nestscout_private.finance_withdrawal_requests w where w.id = p_request)
    for update;
  select * into v_request from nestscout_private.finance_withdrawal_requests w where w.id = p_request for update;
  if not found or v_request.worker_id = v_actor then raise exception using errcode = '42501', message = 'withdrawal unavailable'; end if;
  select * into strict v_policy from nestscout_private.finance_policy_versions where version = v_request.policy_version;
  select * into v_event from nestscout_private.finance_withdrawal_events e where e.request_id = p_request and e.state = p_state;
  if found then
    if (p_state = 'paid' and (p_amount, p_account, p_memo)
      is distinct from (v_request.amount_minor, v_request.account_number, v_request.memo))
      or (v_event.actor_id, v_event.reason, v_event.transaction_id, v_event.bank_time, v_event.statement_reference)
      is distinct from (v_actor, btrim(p_reason), upper(btrim(p_transaction)), p_bank_time, btrim(p_statement)) then
      raise exception using errcode = '22023', message = 'withdrawal evidence changed';
    end if;
    return nestscout_private.finance_view_withdrawal(v_request);
  end if;
  if p_state is null or not (
    (v_request.state = 'requested' and p_state in ('processing', 'rejected'))
    or (v_request.state = 'processing' and p_state in ('uncertain', 'paid', 'failed'))
    or (v_request.state = 'uncertain' and p_state in ('paid', 'failed'))
  ) then raise exception using errcode = '22023', message = 'withdrawal transition unavailable'; end if;

  if p_state = 'paid' then
    if (v_run is not null or exists (select 1 from nestscout_private.operator_finance_policy where require_second_approver))
      and exists (select 1 from nestscout_private.finance_withdrawal_events e
        where e.request_id = p_request and e.state = 'processing' and e.actor_id = v_actor) then
      raise exception using errcode = '42501', message = 'independent reconciliation required';
    end if;
    if p_amount is distinct from v_request.amount_minor or p_account is distinct from v_request.account_number
      or p_memo is distinct from v_request.memo or p_bank_time is null or p_bank_time not between (
        select e.occurred_at from nestscout_private.finance_withdrawal_events e where e.request_id = p_request and e.state = 'processing'
      ) and v_now
      or nullif(btrim(p_transaction), '') is null or length(btrim(p_transaction)) > 100
      or nullif(btrim(p_statement), '') is null or length(btrim(p_statement)) > 100
      or (v_policy.test_run is not null and (v_run is distinct from v_policy.test_run
        or upper(btrim(p_transaction)) is distinct from 'SYNTHETIC-' || upper(v_request.id::text)
        or btrim(p_statement) is distinct from 'SYNTHETIC-STATEMENT-' || upper(v_request.id::text))) then
        raise exception using errcode = '22023', message = 'verified bank evidence required';
    end if;
  elsif p_state = 'failed' then
    if (v_run is not null and btrim(p_statement) is distinct from 'SYNTHETIC-NO-TRANSFER-' || upper(v_request.id::text))
      or nullif(btrim(p_statement), '') is null or length(btrim(p_statement)) > 100
      or num_nonnulls(p_transaction, p_bank_time, p_amount, p_account, p_memo) <> 0 then
      raise exception using errcode = '22023', message = 'statement review required';
    end if;
  elsif num_nonnulls(p_transaction, p_bank_time, p_statement, p_amount, p_account, p_memo) <> 0 then
    raise exception using errcode = '22023', message = 'unexpected bank evidence';
  end if;
  insert into nestscout_private.finance_withdrawal_events
    (request_id, state, actor_id, reason, transaction_id, bank_time, statement_reference)
    values (p_request, p_state, v_actor, btrim(p_reason), upper(btrim(p_transaction)), p_bank_time, btrim(p_statement));
  update nestscout_private.finance_withdrawal_requests w set state = p_state where w.id = p_request returning * into v_request;
  return nestscout_private.finance_view_withdrawal(v_request);
end;
$$;

create or replace function nestscout_private.admin_finance_withdrawals(p_request uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_run text := nestscout_private.finance_sandbox_admin_run(true);
begin
  if v_run is null then perform nestscout_private.require_admin_read(); end if;
  return jsonb_build_object('items', case when v_run is not null or nestscout_private.can_reconcile_finance_withdrawals() then (
    select coalesce(jsonb_agg(x.item order by x.requested_at, x.id), '[]'::jsonb) from (
      select w.requested_at, w.id, nestscout_private.finance_view_withdrawal(w) || jsonb_build_object(
        'worker_id', w.worker_id, 'worker_name', coalesce(f.display_name, w.account_holder),
        'bank_name', w.bank_name, 'bin', w.bank_bin, 'account', w.account_number, 'holder', w.account_holder,
        'memo', w.memo, 'sandbox', p.test_run is not null,
        'synthetic_reconciliation', v_run is not null and p.test_run = v_run and p.policy_revision >= 2,
        'events', (select coalesce(jsonb_agg(jsonb_build_object('state', e.state, 'at', e.occurred_at, 'actor', e.actor_id,
          'reason', e.reason) order by e.occurred_at), '[]'::jsonb)
          from nestscout_private.finance_withdrawal_events e where e.request_id = w.id)
      ) as item
      from nestscout_private.finance_withdrawal_requests w
      join nestscout_private.finance_policy_versions p on p.version = w.policy_version
      left join public.worker_public_profiles f on f.worker_id = w.worker_id
      where (v_run is null or p.test_run = v_run)
        and ((p_request is null and w.state in ('requested', 'processing', 'uncertain')) or w.id = p_request)
      order by w.requested_at, w.id limit 50
    ) x
  ) end, 'pending_count', (select count(*) from nestscout_private.finance_withdrawal_requests w
    join nestscout_private.finance_policy_versions p on p.version = w.policy_version
    where p.test_run is not distinct from v_run and w.state in ('requested', 'processing', 'uncertain')));
end;
$$;
