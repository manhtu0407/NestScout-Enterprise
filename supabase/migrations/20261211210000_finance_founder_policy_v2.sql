
alter table nestscout_private.finance_policy_versions
  add column policy_revision smallint not null default 1 check (policy_revision in (1, 2)),
  add column direct_debt_warning_minor bigint check (direct_debt_warning_minor >= 0),
  add column v2_worker_referral_points integer check (v2_worker_referral_points > 0),
  add constraint finance_v2_synthetic_only check (
    policy_revision = 1 or (
      test_run is not null and direct_debt_limit is not null and direct_debt_warning_minor is not null
      and direct_debt_warning_minor <= direct_debt_limit
    )
  );


create function nestscout_private.finance_approved_source(p_job uuid, p_completed boolean)
returns table (
  job_id uuid, request_id uuid, customer_id uuid, worker_id uuid, quote_id uuid,
  quote_version integer, scope_change_id uuid, gross_minor bigint
)
language sql stable set search_path = ''
as $$
  select j.id, r.id, r.owner_id, j.worker_id, q.id, q.version, c.id, coalesce(c.new_amount_minor, q.amount_minor)
  from public.service_jobs j
  join public.service_requests r on r.id = j.request_id and r.cancelled_at is null
  join public.service_quotes q on q.id = j.quote_id and q.request_id = r.id and q.accepted_by = r.owner_id
  left join lateral (
    select s.id, s.new_amount_minor from public.service_scope_changes s
    where s.job_id = j.id and s.decision = 'approved'
    order by s.sequence desc limit 1
  ) c on true
  where j.id = p_job
    and (j.stage = 'completed' or (not p_completed and j.stage in ('assigned', 'en_route', 'arrived', 'working', 'paused', 'submitted')))
    and r.owner_id <> j.worker_id
    and exists (select 1 from public.service_job_events e where e.job_id = j.id and e.event = 'accepted')
    and coalesce(c.new_amount_minor, q.amount_minor) between 1 and 9007199254740991
    and not exists (select 1 from nestscout_private.job_settlements s where s.request_id = r.id)
    and not exists (select 1 from public.service_deposit_intents i where i.request_id = r.id)
    and not exists (
      select 1 from public.service_cases s where s.job_id = j.id
        and not exists (select 1 from nestscout_private.service_case_resolutions x where x.case_id = s.id)
    );
$$;

create or replace function nestscout_private.finance_source(p_job uuid)
returns table (
  job_id uuid, request_id uuid, customer_id uuid, worker_id uuid, quote_id uuid,
  quote_version integer, scope_change_id uuid, gross_minor bigint
)
language sql stable set search_path = ''
as $$ select * from nestscout_private.finance_approved_source(p_job, true); $$;

create table nestscout_private.finance_direct_commitments (
  job_id uuid primary key references public.service_jobs (id),
  worker_id uuid not null references nestscout_private.finance_worker_accounts (worker_id),
  quote_id uuid not null references public.service_quotes (id),
  quote_version integer not null,
  scope_change_id uuid references public.service_scope_changes (id),
  commission_minor bigint not null check (commission_minor >= 0),
  policy_version bigint not null references nestscout_private.finance_policy_versions (version),
  reserved_at timestamptz not null default clock_timestamp()
);
create index finance_direct_commitments_worker on nestscout_private.finance_direct_commitments (worker_id);
alter table nestscout_private.finance_direct_commitments enable row level security;
revoke all on table nestscout_private.finance_direct_commitments from public, anon, authenticated, service_role;

create function nestscout_private.finance_active_commitments(p_worker uuid)
returns setof nestscout_private.finance_direct_commitments
language sql stable set search_path = ''
as $$
  select c.* from nestscout_private.finance_direct_commitments c
  join nestscout_private.finance_policy_versions p on p.version = c.policy_version and p.test_expires_at > statement_timestamp()
  cross join lateral nestscout_private.finance_approved_source(c.job_id, false) s
  where c.worker_id = p_worker
    and (c.worker_id, c.quote_id, c.quote_version, c.scope_change_id) is not distinct from
      (s.worker_id, s.quote_id, s.quote_version, s.scope_change_id)
    and not exists (select 1 from nestscout_private.finance_orders o where o.job_id = c.job_id);
$$;

revoke all on function nestscout_private.finance_approved_source(uuid, boolean),
  nestscout_private.finance_active_commitments(uuid) from public, anon, authenticated, service_role;

alter table nestscout_private.job_signoffs alter column settlement_id drop not null;
alter table nestscout_private.job_signoffs add column finance_terms jsonb;
alter table nestscout_private.job_signoffs add constraint job_signoff_source check (
  (settlement_id is not null) <> (finance_terms is not null)
);

create or replace function nestscout_private.guard_job_signoff_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.signed_at is not null or new.signed_at is null
    or (new.job_id, new.settlement_id, new.owner_id, new.opened_at, new.expires_at, new.finance_terms)
      is distinct from (old.job_id, old.settlement_id, old.owner_id, old.opened_at, old.expires_at, old.finance_terms) then
    raise exception using errcode = '22023', message = 'signature record is immutable';
  end if;
  return new;
end;
$$;

create function nestscout_private.finance_v2_signature_terms(p_job uuid, p_customer uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object('quote', s.quote_id, 'version', s.quote_version, 'scope_change', s.scope_change_id,
    'gross', s.gross_minor::text, 'worker', s.worker_id)
  from nestscout_private.finance_source(p_job) s
  where s.customer_id = p_customer;
$$;

create function nestscout_private.finance_v2_signature_present(p_job uuid, p_customer uuid)
returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from nestscout_private.job_signoffs g
    where g.job_id = p_job and g.owner_id = p_customer and g.signed_at is not null
      and g.finance_terms = nestscout_private.finance_v2_signature_terms(p_job, p_customer));
$$;

create function nestscout_private.finance_request_signature(p_job uuid)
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
    where s.customer_id = v_actor and p.policy_revision = 2;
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

create function public.finance_request_signature(p_job uuid)
returns jsonb
language sql set search_path = ''
as $$ select nestscout_private.finance_request_signature(p_job); $$;

create or replace function nestscout_private.sign_job_completion(p_job_id uuid, p_strokes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_signoff nestscout_private.job_signoffs%rowtype;
  v_signed timestamptz;
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'signature unavailable';
  end if;
  select g.* into v_signoff from nestscout_private.job_signoffs g
    left join nestscout_private.job_settlements t on t.id = g.settlement_id and t.status = 'closed'
    where g.job_id = p_job_id and g.owner_id = auth.uid()
      and (t.id is not null or g.finance_terms = nestscout_private.finance_v2_signature_terms(p_job_id, auth.uid()))
    for update of g;
  if not found then
    raise exception using errcode = '42501', message = 'signature unavailable';
  end if;
  if v_signoff.signed_at is not null then
    raise exception using errcode = '22023', message = 'already signed';
  end if;
  v_signed := clock_timestamp();
  if v_signed >= v_signoff.expires_at then
    raise exception using errcode = '22023', message = 'signature expired';
  end if;
  if not nestscout_private.valid_signature_strokes(p_strokes) then
    raise exception using errcode = '22023', message = 'invalid signature';
  end if;
  update nestscout_private.job_signoffs g set signed_at = v_signed, strokes = p_strokes where g.job_id = v_signoff.job_id;
  return jsonb_build_object('job_id', v_signoff.job_id, 'state', 'signed', 'signed_at', v_signed);
end;
$$;

create table nestscout_private.finance_inviter_entitlements (
  source_job uuid primary key references nestscout_private.finance_order_journal (job_id),
  owner_id uuid not null references auth.users (id),
  earned_at timestamptz not null default clock_timestamp(),
  reserved_job uuid unique references nestscout_private.finance_orders (job_id)
);
create index finance_inviter_entitlements_owner on nestscout_private.finance_inviter_entitlements (owner_id, earned_at, source_job)
  where reserved_job is null;
alter table nestscout_private.finance_inviter_entitlements enable row level security;
revoke all on table nestscout_private.finance_inviter_entitlements from public, anon, authenticated, service_role;

create function nestscout_private.finance_first_order_inviter(p_job uuid, p_customer uuid)
returns uuid
language sql stable set search_path = ''
as $$
  select a.inviter_id from nestscout_private.finance_referral_attributions a
  join public.service_jobs j on j.id = p_job and j.created_at >= a.attributed_at
  where a.customer_id = p_customer
    and not exists (select 1 from nestscout_private.finance_referral_reservations r where r.customer_id = p_customer)
    and not exists (
      select 1 from public.service_jobs previous
      join public.service_requests r on r.id = previous.request_id
      where r.owner_id = p_customer and r.cancelled_at is null and (previous.created_at, previous.id) < (j.created_at, j.id)
    );
$$;

create function nestscout_private.finance_v2_promotion(p_job uuid, p_customer uuid, p_version bigint)
returns jsonb
language sql stable set search_path = ''
as $$
  select case
    when not p.referral_enabled then jsonb_build_object('promotion', 0)
    when f.inviter is not null then jsonb_build_object('promotion', 1, 'inviter', f.inviter)
    when e.source_job is not null then jsonb_build_object('promotion', 2, 'entitlement', e.source_job)
    else jsonb_build_object('promotion', 0)
  end
  from nestscout_private.finance_policy_versions p
  cross join lateral (select nestscout_private.finance_first_order_inviter(p_job, p_customer) as inviter) f
  left join lateral (
    select e.source_job
    from nestscout_private.finance_inviter_entitlements e
    join nestscout_private.finance_orders o on o.job_id = e.source_job
    join nestscout_private.finance_policy_versions v on v.version = o.policy_version
    where e.owner_id = p_customer and e.reserved_job is null and v.test_run is not distinct from p.test_run
      and not exists (
        select 1 from public.service_cases c where c.job_id = o.job_id and not exists (
          select 1 from nestscout_private.service_case_resolutions r where r.case_id = c.id and r.outcome = 'accepted'
        )
      )
    order by e.earned_at, e.source_job limit 1
  ) e on true
  where p.version = p_version;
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
  if v_policy.policy_revision = 2 and not nestscout_private.finance_v2_signature_present(p_job, v_actor) then
    return jsonb_build_object('state', 'signature_required');
  end if;
  return jsonb_build_object('state', 'ready', 'gross', v_source.gross_minor::text, 'synthetic_qr', v_policy.policy_revision = 2);
end;
$$;

create function nestscout_private.finance_v2_checkout_basis(p_job uuid, p_actor uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('gross', s.gross_minor::text, 'policy', p.version::text,
    'limit', p.direct_debt_limit::text, 'balance', x.balance::text, 'reserved', x.reserved::text, 'held', x.held::text)
    || nestscout_private.finance_v2_promotion(p_job, p_actor, p.version)
  from nestscout_private.finance_source(p_job) s
  cross join lateral nestscout_private.finance_policy_for_actor(p_actor, s.worker_id) p
  cross join lateral nestscout_private.finance_worker_position(s.worker_id) x
  where s.customer_id = p_actor and p.policy_revision = 2
    and nestscout_private.finance_v2_signature_present(p_job, p_actor);
$$;

create function public.finance_v2_checkout_basis(p_job uuid, p_actor uuid)
returns jsonb
language sql stable set search_path = ''
as $$ select nestscout_private.finance_v2_checkout_basis(p_job, p_actor); $$;

create or replace function nestscout_private.finance_checkout_basis(p_job uuid, p_actor uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('gross', s.gross_minor::text, 'policy', p.version::text, 'limit', p.direct_debt_limit::text,
    'balance', x.balance::text, 'reserved', x.reserved::text, 'held', x.held::text,
    'discount', nestscout_private.finance_referral_offer(p_job, p_actor, s.gross_minor, p.version)::text)
  from nestscout_private.finance_source(p_job) s
  cross join lateral nestscout_private.finance_policy_for_actor(p_actor, s.worker_id) p
  cross join lateral nestscout_private.finance_worker_position(s.worker_id) x
  where s.customer_id = p_actor and p.policy_revision = 1 and p.direct_debt_limit is not null;
$$;

revoke all on function nestscout_private.finance_v2_signature_terms(uuid, uuid),
  nestscout_private.finance_v2_signature_present(uuid, uuid),
  nestscout_private.finance_request_signature(uuid), public.finance_request_signature(uuid),
  nestscout_private.finance_first_order_inviter(uuid, uuid),
  nestscout_private.finance_v2_promotion(uuid, uuid, bigint),
  nestscout_private.finance_v2_checkout_basis(uuid, uuid), public.finance_v2_checkout_basis(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function nestscout_private.finance_request_signature(uuid), public.finance_request_signature(uuid) to authenticated;
grant execute on function nestscout_private.finance_v2_checkout_basis(uuid, uuid), public.finance_v2_checkout_basis(uuid, uuid) to service_role;


create table nestscout_private.finance_debt_obligations (
  job_id uuid primary key references nestscout_private.finance_order_journal (job_id),
  worker_id uuid not null references nestscout_private.finance_worker_accounts (worker_id),
  amount_minor bigint not null check (amount_minor > 0),
  incurred_at timestamptz not null,
  due_on date generated always as (((incurred_at at time zone 'Asia/Ho_Chi_Minh')::date) + 30) stored
);
create index finance_debt_worker_due on nestscout_private.finance_debt_obligations (worker_id, due_on, incurred_at, job_id);

create table nestscout_private.finance_debt_allocations (
  debt_job uuid not null references nestscout_private.finance_debt_obligations (job_id),
  credit_job uuid not null references nestscout_private.finance_order_journal (job_id),
  amount_minor bigint not null check (amount_minor > 0),
  primary key (debt_job, credit_job)
);

create function nestscout_private.finance_open_debts(p_worker uuid)
returns table (job_id uuid, incurred_at timestamptz, due_on date, outstanding bigint)
language sql stable set search_path = ''
as $$
  select d.job_id, d.incurred_at, d.due_on, (d.amount_minor - coalesce(sum(a.amount_minor), 0))::bigint
  from nestscout_private.finance_debt_obligations d
  left join nestscout_private.finance_debt_allocations a on a.debt_job = d.job_id
  where d.worker_id = p_worker
  group by d.job_id
  having d.amount_minor > coalesce(sum(a.amount_minor), 0)
  order by d.due_on, d.incurred_at, d.job_id;
$$;

create table nestscout_private.finance_collection_intents (
  job_id uuid primary key references nestscout_private.finance_orders (job_id),
  reference uuid not null unique,
  channel text not null check (channel = 'synthetic_qr'),
  recipient_scope text not null,
  payable_minor bigint not null check (payable_minor > 0),
  currency text not null check (currency = 'VND'),
  expires_at timestamptz not null
);

create table nestscout_private.finance_collection_evidence (
  channel text not null check (channel = 'synthetic_qr'),
  event_id uuid not null,
  reference uuid not null references nestscout_private.finance_collection_intents (reference),
  observed_recipient text not null,
  observed_amount bigint not null check (observed_amount >= 0),
  observed_currency text not null,
  observed_final boolean not null,
  disposition text not null check (disposition in ('matched','partial','mismatch','late','uncertain','already_closed')),
  received_at timestamptz not null default clock_timestamp(),
  actor_id uuid not null references auth.users (id),
  primary key (channel, event_id)
);
create index finance_collection_evidence_reference on nestscout_private.finance_collection_evidence (reference);

alter table nestscout_private.finance_debt_obligations enable row level security;
alter table nestscout_private.finance_debt_allocations enable row level security;
alter table nestscout_private.finance_collection_intents enable row level security;
alter table nestscout_private.finance_collection_evidence enable row level security;
revoke all on table nestscout_private.finance_debt_obligations, nestscout_private.finance_debt_allocations,
  nestscout_private.finance_collection_intents, nestscout_private.finance_collection_evidence from public, anon, authenticated, service_role;

create or replace function nestscout_private.finance_order_json(p_job uuid, p_actor uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'state', o.status, 'reference', o.reference, 'method', o.method, 'gross', o.gross_minor::text,
    'discount', o.discount_minor::text, 'payable', o.payable_minor::text, 'currency', o.currency,
    'promotion_bps', case when p.policy_revision <> 2 or o.customer_id <> p_actor then null when r.job_id is not null then 1499
      when e.source_job is not null then 1000 else null end,
    'worker_earnings', case when o.worker_id = p_actor then o.worker_earnings_minor::text end,
    'confirmed', exists (select 1 from nestscout_private.finance_direct_confirmations c
      where c.job_id = o.job_id and c.actor_id = p_actor),
    'sandbox', p.test_run is not null,
    'qr_payload', case when o.customer_id = p_actor and o.status = 'awaiting_payment' and i.expires_at > statement_timestamp()
      then 'NS-SYNTHETIC:' || i.reference::text || ':VND:' || i.payable_minor::text end,
    'settled_at', (select j.posted_at from nestscout_private.finance_order_journal j where j.job_id = o.job_id)
  ) from nestscout_private.finance_orders o
  join nestscout_private.finance_policy_versions p on p.version = o.policy_version
  left join nestscout_private.finance_collection_intents i on i.job_id = o.job_id
  left join nestscout_private.finance_referral_reservations r on r.job_id = o.job_id
  left join nestscout_private.finance_inviter_entitlements e on e.reserved_job = o.job_id
  where o.job_id = p_job and p_actor in (o.customer_id, o.worker_id);
$$;

create function nestscout_private.finance_v2_open(p_job uuid, p_actor uuid, p_method text, p_basis jsonb,
  p_commission bigint, p_discount bigint)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_source record;
  v_order nestscout_private.finance_orders%rowtype;
  v_policy nestscout_private.finance_policy_versions%rowtype;
  v_promotion integer := (p_basis ->> 'promotion')::integer;
  v_bps integer;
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
  v_bps := case v_promotion when 0 then 0 when 1 then 1499 when 2 then 1000 end;
  if v_bps is null or p_discount is distinct from trunc((v_source.gross_minor::numeric * v_bps + 5000) / 10000) then
    raise exception using errcode = '22023', message = 'promotion terms changed';
  end if;
  select * into strict v_policy from nestscout_private.finance_policy_versions where version = (p_basis ->> 'policy')::bigint;
  if p_method = 'direct' and not exists (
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
    scope_change_id, policy_version, gross_minor, commission_minor, discount_minor, method)
  values (p_job, v_source.request_id, v_source.customer_id, v_source.worker_id, v_source.quote_id, v_source.quote_version,
    v_source.scope_change_id, v_policy.version, v_source.gross_minor, p_commission, p_discount, p_method)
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

create function public.finance_v2_open(p_job uuid, p_actor uuid, p_method text, p_basis jsonb,
  p_commission bigint, p_discount bigint)
returns jsonb language sql set search_path = ''
as $$ select nestscout_private.finance_v2_open(p_job, p_actor, p_method, p_basis, p_commission, p_discount); $$;

create function nestscout_private.finance_simulation_context(p_job uuid, p_actor uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('reference', i.reference, 'scope', i.recipient_scope,
    'amount', i.payable_minor::text, 'currency', i.currency)
  from nestscout_private.finance_collection_intents i
  join nestscout_private.finance_orders o using (job_id)
  join auth.users u on u.id = o.customer_id and u.raw_app_meta_data ->> 'test_run' = i.recipient_scope
  where i.job_id = p_job and o.customer_id = p_actor and i.channel = 'synthetic_qr';
$$;

create function public.finance_simulation_context(p_job uuid, p_actor uuid)
returns jsonb language sql stable set search_path = ''
as $$ select nestscout_private.finance_simulation_context(p_job, p_actor); $$;

create function nestscout_private.finance_record_collection(p_job uuid, p_actor uuid, p_event uuid,
  p_reference uuid, p_scope text, p_amount bigint, p_currency text, p_final boolean)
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

create function public.finance_record_collection(p_job uuid, p_actor uuid, p_event uuid,
  p_reference uuid, p_scope text, p_amount bigint, p_currency text, p_final boolean)
returns jsonb language sql set search_path = ''
as $$ select nestscout_private.finance_record_collection(p_job, p_actor, p_event, p_reference, p_scope, p_amount, p_currency, p_final); $$;

create function nestscout_private.finance_v2_journal_guard()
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
    where p.version = v_order.policy_version and p.policy_revision = 2) then return new; end if;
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

create trigger finance_v2_journal_completion before insert on nestscout_private.finance_order_journal
  for each row execute function nestscout_private.finance_v2_journal_guard();

alter table nestscout_private.finance_debt_obligations alter constraint finance_debt_obligations_job_id_fkey deferrable initially deferred;
alter table nestscout_private.finance_debt_allocations alter constraint finance_debt_allocations_credit_job_fkey deferrable initially deferred;

revoke all on function nestscout_private.finance_open_debts(uuid),
  nestscout_private.finance_v2_open(uuid, uuid, text, jsonb, bigint, bigint), public.finance_v2_open(uuid, uuid, text, jsonb, bigint, bigint),
  nestscout_private.finance_simulation_context(uuid, uuid), public.finance_simulation_context(uuid, uuid),
  nestscout_private.finance_record_collection(uuid, uuid, uuid, uuid, text, bigint, text, boolean),
  public.finance_record_collection(uuid, uuid, uuid, uuid, text, bigint, text, boolean),
  nestscout_private.finance_v2_journal_guard() from public, anon, authenticated, service_role;
grant execute on function nestscout_private.finance_v2_open(uuid, uuid, text, jsonb, bigint, bigint),
  public.finance_v2_open(uuid, uuid, text, jsonb, bigint, bigint),
  nestscout_private.finance_simulation_context(uuid, uuid), public.finance_simulation_context(uuid, uuid),
  nestscout_private.finance_record_collection(uuid, uuid, uuid, uuid, text, bigint, text, boolean),
  public.finance_record_collection(uuid, uuid, uuid, uuid, text, bigint, text, boolean) to service_role;


create table nestscout_private.finance_monthly_awards (
  worker_id uuid not null references nestscout_private.finance_worker_accounts (worker_id),
  cycle date not null,
  milestone integer not null check (milestone in (5, 25, 50, 100)),
  amount_minor bigint not null check (amount_minor = case milestone when 5 then 100000 when 25 then 200000 when 50 then 200000 when 100 then 500000 end),
  policy_version bigint not null references nestscout_private.finance_policy_versions (version),
  source_job uuid not null references nestscout_private.finance_order_journal (job_id),
  awarded_at timestamptz not null default clock_timestamp(),
  primary key (worker_id, cycle, milestone)
);

alter table nestscout_private.finance_monthly_awards enable row level security;
revoke all on table nestscout_private.finance_monthly_awards from public, anon, authenticated, service_role;

create function nestscout_private.finance_business_month(p_at timestamptz)
returns date
language sql immutable set search_path = ''
as $$ select date_trunc('month', p_at at time zone 'Asia/Ho_Chi_Minh')::date; $$;

create function nestscout_private.finance_v2_accrue(p_order nestscout_private.finance_orders,
  p_policy nestscout_private.finance_policy_versions, p_posted_at timestamptz)
returns void
language plpgsql set search_path = ''
as $$
declare
  v_cycle date := nestscout_private.finance_business_month(p_posted_at);
  v_orders bigint;
  v_inviter uuid;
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
  select count(*) into v_orders
  from nestscout_private.finance_reward_points r
  join nestscout_private.finance_policy_versions p on p.version = r.policy_version
  where r.worker_id = p_order.worker_id and r.kind = 'order' and p.policy_revision = 2
    and nestscout_private.finance_business_month(r.posted_at) = v_cycle
    and not exists (
      select 1 from public.service_cases c where c.job_id = r.job_id and not exists (
        select 1 from nestscout_private.service_case_resolutions s where s.case_id = c.id and s.outcome = 'accepted'
      )
    );
  insert into nestscout_private.finance_monthly_awards (worker_id, cycle, milestone, amount_minor, policy_version, source_job)
    select p_order.worker_id, v_cycle, t.milestone, t.amount, p_policy.version, p_order.job_id
    from (values (5, 100000), (25, 200000), (50, 200000), (100, 500000)) t(milestone, amount)
    where t.milestone <= v_orders on conflict (worker_id, cycle, milestone) do nothing;
end;
$$;

create function nestscout_private.finance_v2_worker_progress(p_worker uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  with cycle as (select nestscout_private.finance_business_month(statement_timestamp()) as starts)
  select jsonb_build_object(
    'cycle', c.starts,
    'points', (select coalesce(sum(r.points) filter (where r.kind = 'referral'), 0)::text
      from nestscout_private.finance_reward_points r join nestscout_private.finance_policy_versions p on p.version = r.policy_version
      where r.worker_id = p_worker and p.policy_revision = 2 and nestscout_private.finance_business_month(r.posted_at) = c.starts),
    'orders', (select count(*)::text
      from nestscout_private.finance_reward_points r join nestscout_private.finance_policy_versions p on p.version = r.policy_version
      where r.worker_id = p_worker and r.kind = 'order' and p.policy_revision = 2
        and nestscout_private.finance_business_month(r.posted_at) = c.starts),
    'released', (select coalesce(sum(amount_minor), 0)::text from nestscout_private.finance_monthly_awards a
      where a.worker_id = p_worker and a.cycle = c.starts),
    'claim_available', false
  ) from cycle c;
$$;

revoke all on function nestscout_private.finance_business_month(timestamptz),
  nestscout_private.finance_v2_accrue(nestscout_private.finance_orders, nestscout_private.finance_policy_versions, timestamptz),
  nestscout_private.finance_v2_worker_progress(uuid) from public, anon, authenticated, service_role;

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
  if v_policy.policy_revision = 2 then
    perform nestscout_private.finance_v2_accrue(v_order, v_policy, new.posted_at);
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
  if exists (select 1 from nestscout_private.finance_policy_for_actor(v_actor, null) p where p.policy_revision = 2)
    or exists (select 1 from nestscout_private.finance_monthly_awards a where a.worker_id = v_actor) then
    return nestscout_private.finance_v2_worker_progress(v_actor);
  end if;
  v_basis := nestscout_private.finance_reward_basis(v_actor);
  return jsonb_build_object('points', v_basis -> 'earned_points', 'released', v_basis -> 'released',
    'claim_available', coalesce((v_basis ->> 'target')::numeric - (v_basis ->> 'released')::numeric
      between 1 and least((v_basis ->> 'remaining')::numeric, (v_basis ->> 'worker_cap')::numeric - (v_basis ->> 'released')::numeric), false));
end;
$$;

create or replace function nestscout_private.finance_worker_position(p_worker uuid)
returns table (balance bigint, reserved bigint, held bigint)
language sql stable set search_path = ''
as $$
  with posted as (
    select coalesce(sum(j.worker_delta_minor), 0) as balance,
      coalesce(sum(case when v.policy_revision = 2 then o.commission_minor - o.discount_minor else o.commission_minor end)
        filter (where o.method = 'direct' and o.status <> 'settled'), 0) as reserved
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
  select (p.balance + r.earned - w.paid)::bigint,
    (p.reserved + (select coalesce(sum(c.commission_minor), 0) from nestscout_private.finance_active_commitments(p_worker) c))::bigint,
    w.held::bigint
  from posted p cross join withdrawals w cross join rewards r;
$$;

create function nestscout_private.finance_direct_commitment(p_job uuid, p_reserve boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_source record;
  v_position record;
  v_policy nestscout_private.finance_policy_versions%rowtype;
  v_commission bigint;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if p_reserve then perform 1 from public.service_jobs j where j.id = p_job for update; end if;
  select s.* into v_source from nestscout_private.finance_approved_source(p_job, false) s
    join public.service_jobs j on j.id = s.job_id and j.stage in ('assigned', 'en_route', 'arrived', 'working', 'paused')
    where s.customer_id = v_actor;
  if not found then return jsonb_build_object('state', 'unavailable'); end if;
  select * into v_policy from nestscout_private.finance_policy_for_actor(v_actor, v_source.worker_id) p where p.policy_revision = 2;
  if not found then return jsonb_build_object('state', 'unavailable'); end if;
  if p_reserve then
    insert into nestscout_private.finance_worker_accounts (worker_id) values (v_source.worker_id) on conflict do nothing;
    perform 1 from nestscout_private.finance_worker_accounts where worker_id = v_source.worker_id for update;
  end if;
  if exists (select 1 from nestscout_private.finance_active_commitments(v_source.worker_id) c where c.job_id = p_job) then
    return jsonb_build_object('state', 'reserved');
  end if;
  select * into v_position from nestscout_private.finance_worker_position(v_source.worker_id);
  v_commission := (v_source.gross_minor * 15 + 50) / 100;
  if v_position.reserved::numeric + v_position.held + v_commission - v_position.balance > v_policy.direct_debt_limit
    or exists (select 1 from nestscout_private.finance_open_debts(v_source.worker_id) d
      where d.due_on < (statement_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date) then
    return jsonb_build_object('state', 'qr_available');
  end if;
  if not p_reserve then return jsonb_build_object('state', 'eligible'); end if;
  insert into nestscout_private.finance_direct_commitments
    (job_id, worker_id, quote_id, quote_version, scope_change_id, commission_minor, policy_version)
  values (p_job, v_source.worker_id, v_source.quote_id, v_source.quote_version, v_source.scope_change_id, v_commission, v_policy.version)
  on conflict (job_id) do update set worker_id = excluded.worker_id, quote_id = excluded.quote_id,
    quote_version = excluded.quote_version, scope_change_id = excluded.scope_change_id, commission_minor = excluded.commission_minor,
    policy_version = excluded.policy_version, reserved_at = clock_timestamp();
  return jsonb_build_object('state', 'reserved');
end;
$$;

create function public.finance_direct_commitment(p_job uuid, p_reserve boolean)
returns jsonb language sql set search_path = ''
as $$ select nestscout_private.finance_direct_commitment(p_job, p_reserve); $$;

revoke all on function nestscout_private.finance_direct_commitment(uuid, boolean),
  public.finance_direct_commitment(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.finance_direct_commitment(uuid, boolean),
  public.finance_direct_commitment(uuid, boolean) to authenticated;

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
    'earned', (select coalesce(sum(o.worker_earnings_minor), 0)::text from nestscout_private.finance_orders o
      join nestscout_private.finance_order_journal j on j.job_id = o.job_id where o.worker_id = v_actor),
    'debt_obligations', (select coalesce(jsonb_agg(jsonb_build_object('job', d.job_id, 'incurred', d.incurred_at,
      'due_on', d.due_on, 'outstanding', d.outstanding::text) order by d.due_on, d.incurred_at, d.job_id), '[]'::jsonb)
      from nestscout_private.finance_open_debts(v_actor) d),
    'debt_warning', coalesce((select greatest(0, v_position.reserved + v_position.held - v_position.balance::numeric)
      >= p.direct_debt_warning_minor from nestscout_private.finance_policy_for_actor(v_actor, null) p where p.policy_revision = 2), false),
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
        where o.worker_id = v_actor order by j.posted_at desc, o.job_id limit 25
      ) recent
    )
  );
end;
$$;


create table nestscout_private.finance_sandbox_admins (
  test_run text not null,
  user_id uuid not null references auth.users (id),
  revoked_at timestamptz,
  primary key (test_run, user_id)
);
alter table nestscout_private.finance_sandbox_admins enable row level security;
revoke all on table nestscout_private.finance_sandbox_admins from public, anon, authenticated, service_role;

create function nestscout_private.finance_sandbox_admin_run(p_mfa boolean)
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
      where p.test_run = g.test_run and p.policy_revision = 2 and p.test_expires_at > statement_timestamp());
$$;

create function nestscout_private.finance_sandbox_access()
returns text language sql stable security definer set search_path = ''
as $$
  select case when nestscout_private.finance_sandbox_admin_run(true) is not null then 'allowed'
    when nestscout_private.finance_sandbox_admin_run(false) is not null then 'mfa_required' else 'denied' end;
$$;

create function public.finance_sandbox_access()
returns text language sql stable set search_path = ''
as $$ select nestscout_private.finance_sandbox_access(); $$;

revoke all on function nestscout_private.finance_sandbox_admin_run(boolean), nestscout_private.finance_sandbox_access(),
  public.finance_sandbox_access() from public, anon, authenticated, service_role;
grant execute on function nestscout_private.finance_sandbox_access(), public.finance_sandbox_access() to authenticated;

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
    ), movements as (
      select o.worker_id, j.worker_delta_minor as delta from scoped o join nestscout_private.finance_order_journal j using (job_id)
      union all select worker_id, amount_minor from awards
      union all select worker_id, -amount_minor from payouts where state = 'paid'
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
        coalesce(sum(case when o.policy_revision = 2 then j.enterprise_cash_minor - j.worker_delta_minor else j.commission_minor end)
          filter (where j.enterprise_cash_minor > 0), 0)
          + coalesce(sum(-j.worker_delta_minor - coalesce(d.amount_minor, 0))
            filter (where o.policy_revision = 2 and o.method = 'direct' and j.worker_delta_minor < 0), 0)
          + (select coalesce(sum(a.amount_minor), 0) from nestscout_private.finance_debt_allocations a
            join scoped debt on debt.job_id = a.debt_job) as collected
      from nestscout_private.finance_order_journal j join scoped o using (job_id)
      left join nestscout_private.finance_debt_obligations d on d.job_id = j.job_id
    ), open_debts as (
      select d.due_on, d.amount_minor - coalesce(sum(a.amount_minor), 0) as remaining
      from nestscout_private.finance_debt_obligations d join scoped o on o.job_id = d.job_id
      left join nestscout_private.finance_debt_allocations a on a.debt_job = d.job_id group by d.job_id
    )
    select jsonb_build_object(
      'sandbox', p_sandbox, 'gmv', p.gmv::text, 'commission_accrued', p.fee::text,
      'promotion_cost', p.promo::text, 'enterprise_receipts', p.enterprise_cash::text, 'commission_collected', p.collected::text,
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
      'payment_exceptions', (select count(*) from scoped where status = 'review')
    ) from posted p
  );
end;
$$;

create or replace function nestscout_private.finance_withdrawal_basis(p_actor uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('policy', p.version::text, 'minimum', (case when p.policy_revision = 2 then 1 else p.withdrawal_minimum_minor end)::text,
    'maximum', (case when p.policy_revision = 2 then least(9999999999999, greatest(0, x.balance::numeric - x.held - x.reserved))
      else p.withdrawal_maximum_minor end)::text, 'balance', x.balance::text, 'held', x.held::text, 'reserved', x.reserved::text,
    'bank_version', a.updated_at)
  from nestscout_private.finance_policy_for_actor(p_actor, null) p
  join public.worker_payout_accounts a on a.worker_id = p_actor and a.status = 'verified'
  join nestscout_private.finance_bank_bins b on b.bank_code = a.bank_code
  join public.worker_access_grants g on g.user_id = p_actor and g.status = 'active' and g.revoked_at is null
  cross join lateral nestscout_private.finance_worker_position(p_actor) x
  where p.policy_revision = 2 or p.withdrawal_minimum_minor is not null;
$$;

drop index nestscout_private.finance_withdrawals_active_amount;

create or replace function nestscout_private.finance_request_withdrawal(p_actor uuid, p_key uuid, p_amount bigint, p_basis jsonb, p_approved boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_request nestscout_private.finance_withdrawal_requests%rowtype;
begin
  perform 1 from nestscout_private.finance_worker_accounts a where a.worker_id = p_actor for update;
  if not found then raise exception using errcode = '22023', message = 'withdrawal unavailable'; end if;
  select * into v_request from nestscout_private.finance_withdrawal_requests w
    where w.worker_id = p_actor and w.request_key = p_key;
  if found then
    if v_request.amount_minor is distinct from p_amount then
      raise exception using errcode = '22023', message = 'withdrawal request changed';
    end if;
    return nestscout_private.finance_view_withdrawal(v_request);
  end if;
  perform 1 from public.worker_payout_accounts a where a.worker_id = p_actor for share;
  if p_key is null or p_basis is null or p_basis is distinct from nestscout_private.finance_withdrawal_basis(p_actor) then
    raise exception using errcode = '40001', message = 'withdrawal changed; retry';
  end if;
  if p_approved is distinct from true or p_amount is null or p_amount not between (p_basis ->> 'minimum')::bigint and (p_basis ->> 'maximum')::bigint
    or p_amount::numeric + (p_basis ->> 'held')::numeric + (p_basis ->> 'reserved')::numeric > (p_basis ->> 'balance')::numeric then
    raise exception using errcode = '22023', message = 'withdrawal amount unavailable';
  end if;
  insert into nestscout_private.finance_withdrawal_requests (
    request_key, worker_id, policy_version, amount_minor, bank_code, bank_name, bank_bin, account_number, account_holder, bank_verified_version
  ) select p_key, p_actor, (p_basis ->> 'policy')::bigint, p_amount, a.bank_code, a.bank_name, b.bin,
    a.account_number, a.account_holder, a.updated_at
  from public.worker_payout_accounts a join nestscout_private.finance_bank_bins b using (bank_code)
  where a.worker_id = p_actor and a.status = 'verified'
  returning * into v_request;
  if not found then raise exception using errcode = '40001', message = 'withdrawal destination changed'; end if;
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
        'synthetic_reconciliation', v_run is not null and p.test_run = v_run and p.policy_revision = 2,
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

create or replace function nestscout_private.admin_finance_withdrawal_update(
  p_request uuid, p_state text, p_reason text, p_transaction text, p_bank_time timestamptz,
  p_statement text, p_amount bigint, p_account text, p_memo text
)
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
    where w.id = p_request and p.test_run = v_run and p.policy_revision = 2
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
