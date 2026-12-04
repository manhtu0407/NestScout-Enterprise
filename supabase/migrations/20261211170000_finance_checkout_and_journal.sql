create table nestscout_private.finance_policy_versions (
  version bigint generated always as identity primary key,
  recorded_at timestamptz not null default clock_timestamp(),
  direct_debt_limit bigint check (direct_debt_limit >= 0),
  test_run text,
  test_expires_at timestamptz check (test_expires_at > recorded_at),
  approval_reference text,
  check ((test_run is null) <> (approval_reference is null)),
  check ((test_run is null) = (test_expires_at is null)),
  check (test_run is null or length(btrim(test_run)) > 0),
  check (approval_reference is null or length(btrim(approval_reference)) > 0)
);

create table nestscout_private.finance_worker_accounts (
  worker_id uuid primary key references auth.users (id)
);

create table nestscout_private.finance_orders (
  job_id uuid primary key references public.service_jobs (id),
  request_id uuid not null unique references public.service_requests (id),
  customer_id uuid not null references auth.users (id),
  worker_id uuid not null references nestscout_private.finance_worker_accounts (worker_id),
  quote_id uuid not null references public.service_quotes (id),
  quote_version integer not null,
  scope_change_id uuid references public.service_scope_changes (id),
  policy_version bigint not null references nestscout_private.finance_policy_versions (version),
  reference uuid not null unique default gen_random_uuid(),
  gross_minor bigint not null check (gross_minor between 1 and 9007199254740991),
  commission_minor bigint not null check (commission_minor = (gross_minor * 15 + 50) / 100),
  discount_minor bigint not null check (discount_minor between 0 and gross_minor),
  payable_minor bigint generated always as (gross_minor - discount_minor) stored,
  worker_earnings_minor bigint generated always as (gross_minor - commission_minor) stored,
  currency text not null default 'VND' check (currency = 'VND'),
  method text not null check (method in ('direct', 'enterprise_qr')),
  status text not null default 'awaiting_payment' check (status in ('awaiting_payment', 'review', 'settled')),
  created_at timestamptz not null default clock_timestamp(),
  check (worker_id <> customer_id)
);
create index finance_orders_worker on nestscout_private.finance_orders (worker_id, created_at desc);

create table nestscout_private.finance_direct_confirmations (
  job_id uuid not null references nestscout_private.finance_orders (job_id),
  actor_id uuid not null references auth.users (id),
  amount_minor bigint not null check (amount_minor between 0 and 9007199254740991),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (job_id, actor_id)
);

create table nestscout_private.finance_order_journal (
  job_id uuid primary key references nestscout_private.finance_orders (job_id),
  actor_id uuid not null references auth.users (id),
  posted_at timestamptz not null default clock_timestamp(),
  commission_minor bigint not null check (commission_minor >= 0),
  promotion_minor bigint not null check (promotion_minor >= 0),
  enterprise_cash_minor bigint not null check (enterprise_cash_minor >= 0),
  worker_delta_minor bigint not null,
  check (enterprise_cash_minor - worker_delta_minor = commission_minor - promotion_minor)
);

alter table nestscout_private.finance_policy_versions enable row level security;
alter table nestscout_private.finance_worker_accounts enable row level security;
alter table nestscout_private.finance_orders enable row level security;
alter table nestscout_private.finance_direct_confirmations enable row level security;
alter table nestscout_private.finance_order_journal enable row level security;

revoke all on table nestscout_private.finance_policy_versions, nestscout_private.finance_worker_accounts,
  nestscout_private.finance_orders, nestscout_private.finance_direct_confirmations, nestscout_private.finance_order_journal
  from public, anon, authenticated, service_role;

create function nestscout_private.finance_policy_for_actor(p_actor uuid, p_participant uuid)
returns setof nestscout_private.finance_policy_versions
language sql stable set search_path = ''
as $$
  select p.*
  from nestscout_private.finance_policy_versions p
  join auth.users a on a.id = p_actor
  left join auth.users b on b.id = p_participant
  where (
    p.test_run is not null and p.test_expires_at > statement_timestamp() and a.raw_app_meta_data ->> 'test_run' = p.test_run
      and (p_participant is null or b.raw_app_meta_data ->> 'test_run' = p.test_run)
  ) or (
    p.test_run is null and nullif(a.raw_app_meta_data ->> 'test_run', '') is null
      and (p_participant is null or nullif(b.raw_app_meta_data ->> 'test_run', '') is null)
  )
  order by p.version desc limit 1;
$$;


create function nestscout_private.finance_source(p_job uuid)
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
  where j.id = p_job and j.stage = 'completed' and r.owner_id <> j.worker_id
    and exists (select 1 from public.service_job_events e where e.job_id = j.id and e.event = 'accepted')
    and coalesce(c.new_amount_minor, q.amount_minor) > 0
    and not exists (select 1 from nestscout_private.job_settlements s where s.request_id = r.id)
    and not exists (select 1 from public.service_deposit_intents i where i.request_id = r.id)
    and not exists (
      select 1 from public.service_cases s where s.job_id = j.id
        and not exists (select 1 from nestscout_private.service_case_resolutions x where x.case_id = s.id)
    );
$$;

create function nestscout_private.finance_worker_position(p_worker uuid)
returns table (balance bigint, reserved bigint, held bigint)
language sql stable set search_path = ''
as $$
  select coalesce(sum(j.worker_delta_minor), 0)::bigint,
    coalesce(sum(o.commission_minor) filter (where o.method = 'direct' and o.status <> 'settled'), 0)::bigint,
    0::bigint
  from nestscout_private.finance_orders o
  left join nestscout_private.finance_order_journal j on j.job_id = o.job_id
  where o.worker_id = p_worker;
$$;

create function nestscout_private.finance_order_json(p_job uuid, p_actor uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'state', o.status, 'reference', o.reference, 'method', o.method, 'gross', o.gross_minor::text,
    'discount', o.discount_minor::text, 'payable', o.payable_minor::text, 'currency', o.currency,
    'worker_earnings', case when o.worker_id = p_actor then o.worker_earnings_minor::text end,
    'confirmed', exists (select 1 from nestscout_private.finance_direct_confirmations c
      where c.job_id = o.job_id and c.actor_id = p_actor),
    'sandbox', (select p.test_run is not null from nestscout_private.finance_policy_versions p where p.version = o.policy_version),
    'settled_at', (select j.posted_at from nestscout_private.finance_order_journal j where j.job_id = o.job_id)
  ) from nestscout_private.finance_orders o where o.job_id = p_job and p_actor in (o.customer_id, o.worker_id);
$$;

create function nestscout_private.finance_checkout_read(p_job uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_order jsonb;
  v_source record;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  v_order := nestscout_private.finance_order_json(p_job, v_actor);
  if v_order is not null then return v_order; end if;
  select * into v_source from nestscout_private.finance_source(p_job) s
    where v_actor in (s.customer_id, s.worker_id);
  if not found then return jsonb_build_object('state', 'unavailable'); end if;
  if v_actor <> v_source.customer_id or not exists (
    select 1 from nestscout_private.finance_policy_for_actor(v_actor, v_source.worker_id) p
    where p.direct_debt_limit is not null
  ) then return jsonb_build_object('state', 'unavailable'); end if;
  return jsonb_build_object('state', 'ready', 'gross', v_source.gross_minor::text);
end;
$$;

create function public.finance_checkout_read(p_job uuid)
returns jsonb
language sql stable set search_path = ''
as $$ select nestscout_private.finance_checkout_read(p_job); $$;

create function nestscout_private.finance_checkout_basis(p_job uuid, p_actor uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'gross', s.gross_minor::text, 'policy', p.version::text, 'limit', p.direct_debt_limit::text,
    'balance', x.balance::text, 'reserved', x.reserved::text, 'held', x.held::text
  )
  from nestscout_private.finance_source(p_job) s
  cross join lateral nestscout_private.finance_policy_for_actor(p_actor, s.worker_id) p
  cross join lateral nestscout_private.finance_worker_position(s.worker_id) x
  where s.customer_id = p_actor and p.direct_debt_limit is not null;
$$;

create function public.finance_checkout_basis(p_job uuid, p_actor uuid)
returns jsonb
language sql stable set search_path = ''
as $$ select nestscout_private.finance_checkout_basis(p_job, p_actor); $$;

create function nestscout_private.finance_open_direct(
  p_job uuid, p_actor uuid, p_basis jsonb, p_commission bigint
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_source record;
  v_existing nestscout_private.finance_orders%rowtype;
begin
  perform 1 from public.service_jobs j where j.id = p_job for update;
  select * into v_existing from nestscout_private.finance_orders o where o.job_id = p_job;
  if found then
    if p_actor = v_existing.customer_id and v_existing.method = 'direct' then
      return nestscout_private.finance_order_json(p_job, p_actor);
    end if;
    raise exception using errcode = '42501', message = 'checkout unavailable';
  end if;
  select * into v_source from nestscout_private.finance_source(p_job) s where s.customer_id = p_actor;
  if not found then raise exception using errcode = '42501', message = 'checkout unavailable'; end if;
  insert into nestscout_private.finance_worker_accounts (worker_id) values (v_source.worker_id)
    on conflict do nothing;
  perform 1 from nestscout_private.finance_worker_accounts a where a.worker_id = v_source.worker_id for update;
  if p_basis is null or p_basis is distinct from nestscout_private.finance_checkout_basis(p_job, p_actor) then
    raise exception using errcode = '40001', message = 'checkout changed; retry';
  end if;
  insert into nestscout_private.finance_orders (
    job_id, request_id, customer_id, worker_id, quote_id, quote_version, scope_change_id,
    policy_version, gross_minor, commission_minor, discount_minor, method
  ) values (
    p_job, v_source.request_id, v_source.customer_id, v_source.worker_id, v_source.quote_id, v_source.quote_version,
    v_source.scope_change_id, (p_basis ->> 'policy')::bigint, v_source.gross_minor, p_commission, 0, 'direct'
  );
  return nestscout_private.finance_order_json(p_job, p_actor);
end;
$$;

create function public.finance_open_direct(p_job uuid, p_actor uuid, p_basis jsonb, p_commission bigint)
returns jsonb
language sql set search_path = ''
as $$ select nestscout_private.finance_open_direct(p_job, p_actor, p_basis, p_commission); $$;

create function nestscout_private.finance_confirm_direct(p_job uuid, p_reference uuid, p_amount bigint)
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
  if not found then raise exception using errcode = '42501', message = 'checkout unavailable'; end if;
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
    select count(*) from nestscout_private.finance_direct_confirmations c where c.job_id = p_job
      and c.amount_minor = v_order.payable_minor
  ) = 2 then
    perform 1 from nestscout_private.finance_worker_accounts a where a.worker_id = v_order.worker_id for update;
    insert into nestscout_private.finance_order_journal
      (job_id, actor_id, commission_minor, promotion_minor, enterprise_cash_minor, worker_delta_minor)
    values (p_job, v_actor, v_order.commission_minor, v_order.discount_minor, 0, v_order.discount_minor - v_order.commission_minor);
    update nestscout_private.finance_orders set status = 'settled' where job_id = p_job;
  end if;
  return nestscout_private.finance_order_json(p_job, v_actor);
end;
$$;

create function public.finance_confirm_direct(p_job uuid, p_reference uuid, p_amount bigint)
returns jsonb
language sql set search_path = ''
as $$ select nestscout_private.finance_confirm_direct(p_job, p_reference, p_amount); $$;

revoke all on function nestscout_private.finance_policy_for_actor(uuid, uuid), nestscout_private.finance_source(uuid), nestscout_private.finance_worker_position(uuid),
  nestscout_private.finance_order_json(uuid, uuid), nestscout_private.finance_checkout_read(uuid), public.finance_checkout_read(uuid),
  nestscout_private.finance_checkout_basis(uuid, uuid), public.finance_checkout_basis(uuid, uuid),
  nestscout_private.finance_open_direct(uuid, uuid, jsonb, bigint), public.finance_open_direct(uuid, uuid, jsonb, bigint),
  nestscout_private.finance_confirm_direct(uuid, uuid, bigint), public.finance_confirm_direct(uuid, uuid, bigint)
  from public, anon, authenticated, service_role;

grant usage on schema nestscout_private to service_role;
grant execute on function nestscout_private.finance_checkout_basis(uuid, uuid), public.finance_checkout_basis(uuid, uuid),
  nestscout_private.finance_open_direct(uuid, uuid, jsonb, bigint), public.finance_open_direct(uuid, uuid, jsonb, bigint) to service_role;
grant execute on function nestscout_private.finance_checkout_read(uuid), public.finance_checkout_read(uuid),
  nestscout_private.finance_confirm_direct(uuid, uuid, bigint), public.finance_confirm_direct(uuid, uuid, bigint) to authenticated;

create function nestscout_private.finance_worker_account()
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

create function public.finance_worker_account()
returns jsonb
language sql stable set search_path = ''
as $$ select nestscout_private.finance_worker_account(); $$;

create function nestscout_private.admin_finance_summary(p_sandbox boolean)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform nestscout_private.require_admin_read();
  return (
    with scoped as (
      select o.* from nestscout_private.finance_orders o join nestscout_private.finance_policy_versions p on p.version = o.policy_version
      where (p.test_run is not null) = p_sandbox
    ), positions as (
      select sum(j.worker_delta_minor) as balance from scoped o
      join nestscout_private.finance_order_journal j using (job_id) group by o.worker_id
    ),
    posted as (
      select coalesce(sum(o.gross_minor), 0) as gmv, coalesce(sum(j.commission_minor), 0) as fee,
        coalesce(sum(j.promotion_minor), 0) as promo, coalesce(sum(j.enterprise_cash_minor), 0) as enterprise_cash
      from nestscout_private.finance_order_journal j join scoped o using (job_id)
    )
    select jsonb_build_object(
      'sandbox', p_sandbox,
      'gmv', p.gmv::text, 'commission_accrued', p.fee::text, 'promotion_cost', p.promo::text,
      'enterprise_receipts', p.enterprise_cash::text,
      'commission_receivable', (select coalesce(sum(greatest(0, -balance::numeric)), 0)::text from positions),
      'worker_payable', (select coalesce(sum(greatest(0, balance)), 0)::text from positions),
      'commission_collected', (select coalesce(sum(j.commission_minor) filter (where j.enterprise_cash_minor > 0), 0)::text
        from nestscout_private.finance_order_journal j join scoped o using (job_id)),
      'payment_exceptions', (select count(*) from scoped where status = 'review')
    ) from posted p
  );
end;
$$;

create function public.admin_finance_summary(p_sandbox boolean default false)
returns jsonb
language sql stable set search_path = ''
as $$ select nestscout_private.admin_finance_summary(p_sandbox); $$;

revoke all on function nestscout_private.finance_worker_account(), public.finance_worker_account(),
  nestscout_private.admin_finance_summary(boolean), public.admin_finance_summary(boolean) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.finance_worker_account(), public.finance_worker_account(),
  nestscout_private.admin_finance_summary(boolean), public.admin_finance_summary(boolean) to authenticated;
