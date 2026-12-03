alter table nestscout_private.finance_policy_versions
  add column referral_enabled boolean not null default false,
  add column referral_discount_minor bigint check (referral_discount_minor > 0),
  add column referral_budget_minor bigint check (referral_budget_minor > 0),
  add column referral_minimum_minor bigint check (referral_minimum_minor > 0),
  add column referral_expires_at timestamptz,
  add constraint finance_referral_policy_complete check (
    num_nonnulls(referral_discount_minor, referral_budget_minor, referral_minimum_minor, referral_expires_at) in (0, 4)
    and (referral_discount_minor is null or referral_enabled and referral_discount_minor <= referral_budget_minor
      and referral_discount_minor <= referral_minimum_minor)
  );

create table nestscout_private.finance_referral_codes (
  owner_id uuid primary key references auth.users (id) on delete cascade,
  code text not null unique default upper(encode(extensions.gen_random_bytes(9), 'hex'))
);

create table nestscout_private.finance_referral_attributions (
  customer_id uuid primary key references auth.users (id) on delete cascade,
  inviter_id uuid not null references auth.users (id) on delete cascade,
  attributed_at timestamptz not null default clock_timestamp(),
  check (customer_id <> inviter_id)
);

create table nestscout_private.finance_referral_limits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  starts_at timestamptz not null,
  attempts integer not null check (attempts between 1 and 5)
);

create table nestscout_private.finance_referral_reservations (
  job_id uuid primary key references nestscout_private.finance_orders (job_id),
  customer_id uuid not null unique references auth.users (id),
  inviter_id uuid not null references auth.users (id),
  reserved_at timestamptz not null default clock_timestamp()
);

alter table nestscout_private.finance_referral_codes enable row level security;
alter table nestscout_private.finance_referral_attributions enable row level security;
alter table nestscout_private.finance_referral_limits enable row level security;
alter table nestscout_private.finance_referral_reservations enable row level security;
revoke all on table nestscout_private.finance_referral_codes, nestscout_private.finance_referral_attributions,
  nestscout_private.finance_referral_limits, nestscout_private.finance_referral_reservations
  from public, anon, authenticated, service_role;

create function nestscout_private.finance_referral_identity()
returns uuid
language plpgsql stable set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not exists (select 1 from auth.users u where u.id = v_actor and u.phone_confirmed_at is not null
      and u.phone is not null and not u.is_anonymous and (u.banned_until is null or u.banned_until <= statement_timestamp())) then
    raise exception using errcode = '42501', message = 'verified phone required';
  end if;
  return v_actor;
end;
$$;

create function nestscout_private.finance_referral(p_code text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.finance_referral_identity();
  v_policy nestscout_private.finance_policy_versions%rowtype;
  v_own text;
  v_inviter uuid;
  v_claimed boolean;
  v_can_claim boolean;
  v_now timestamptz := statement_timestamp();
begin
  select * into v_policy from nestscout_private.finance_policy_for_actor(v_actor, null);
  if not coalesce(v_policy.referral_enabled, false) then
    return jsonb_build_object('state', 'unavailable');
  end if;

  if p_code is not null then
    perform pg_advisory_xact_lock(9731104);
  end if;
  select exists (select 1 from nestscout_private.finance_referral_attributions where customer_id = v_actor) into v_claimed;
  v_can_claim := not v_claimed and not exists (
    select 1 from public.service_requests r where r.owner_id = v_actor and (
      exists (select 1 from public.service_jobs j where j.request_id = r.id)
      or exists (select 1 from public.service_deposit_intents d where d.request_id = r.id and d.confirmed_at is not null)
    )
  );

  if p_code is not null then
    if not v_can_claim then return jsonb_build_object('state', 'ineligible'); end if;
    insert into nestscout_private.finance_referral_limits as l (user_id, starts_at, attempts) values (v_actor, v_now, 1)
      on conflict (user_id) do update
      set attempts = case when l.starts_at <= v_now - interval '1 hour' then 1 else l.attempts + 1 end,
        starts_at = case when l.starts_at <= v_now - interval '1 hour' then v_now else l.starts_at end
      where l.attempts < 5 or l.starts_at <= v_now - interval '1 hour';
    if not found then return jsonb_build_object('state', 'rate_limited'); end if;
    if char_length(p_code) > 24 then return jsonb_build_object('state', 'invalid'); end if;
    select c.owner_id into v_inviter
    from nestscout_private.finance_referral_codes c
    join auth.users inviter on inviter.id = c.owner_id and inviter.phone_confirmed_at is not null
    join auth.users claimant on claimant.id = v_actor
    where c.code = upper(btrim(p_code)) and c.owner_id <> v_actor
      and regexp_replace(inviter.phone, '[^0-9]', '', 'g') <> regexp_replace(claimant.phone, '[^0-9]', '', 'g')
      and nullif(inviter.raw_app_meta_data ->> 'test_run', '') is not distinct from v_policy.test_run
      and (inviter.banned_until is null or inviter.banned_until <= v_now);
    if not found or exists (
      with recursive ancestors(user_id) as (
        select v_inviter
        union
        select a.inviter_id from ancestors x join nestscout_private.finance_referral_attributions a on a.customer_id = x.user_id
      )
      select 1 from ancestors where user_id = v_actor
    ) then return jsonb_build_object('state', 'invalid'); end if;
    insert into nestscout_private.finance_referral_attributions (customer_id, inviter_id) values (v_actor, v_inviter);
    v_claimed := true;
    v_can_claim := false;
  end if;

  insert into nestscout_private.finance_referral_codes (owner_id) values (v_actor) on conflict (owner_id) do nothing;
  select code into v_own from nestscout_private.finance_referral_codes where owner_id = v_actor;
  return jsonb_build_object('state', 'ready', 'code', v_own, 'claimed', v_claimed, 'can_claim', v_can_claim);
end;
$$;

create function public.finance_referral(p_code text default null)
returns jsonb
language sql set search_path = ''
as $$ select nestscout_private.finance_referral(p_code); $$;

create function nestscout_private.finance_referral_offer(p_job uuid, p_customer uuid, p_gross bigint, p_policy bigint)
returns bigint
language sql stable set search_path = ''
as $$
  select coalesce((
    select p.referral_discount_minor from nestscout_private.finance_policy_versions p
    join nestscout_private.finance_referral_attributions a on a.customer_id = p_customer
    join public.service_jobs j on j.id = p_job and j.created_at >= a.attributed_at
    where p.version = p_policy and p.referral_enabled and p_gross >= p.referral_minimum_minor
      and p.referral_expires_at > statement_timestamp()
      and not exists (select 1 from nestscout_private.finance_referral_reservations x where x.customer_id = p_customer)
      and not exists (
        select 1 from public.service_requests r
        join public.service_jobs previous on previous.request_id = r.id
        where r.owner_id = p_customer and r.cancelled_at is null and (previous.created_at, previous.id) < (j.created_at, j.id)
      )
      and p.referral_discount_minor + (
        select coalesce(sum(o.discount_minor), 0) from nestscout_private.finance_orders o
        join nestscout_private.finance_referral_reservations x using (job_id)
        join nestscout_private.finance_policy_versions budget on budget.version = o.policy_version
        where budget.test_run is not distinct from p.test_run
      ) <= p.referral_budget_minor
  ), 0);
$$;

create or replace function nestscout_private.finance_checkout_basis(p_job uuid, p_actor uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'gross', s.gross_minor::text, 'policy', p.version::text, 'limit', p.direct_debt_limit::text,
    'balance', x.balance::text, 'reserved', x.reserved::text, 'held', x.held::text,
    'discount', nestscout_private.finance_referral_offer(p_job, p_actor, s.gross_minor, p.version)::text
  )
  from nestscout_private.finance_source(p_job) s
  cross join lateral nestscout_private.finance_policy_for_actor(p_actor, s.worker_id) p
  cross join lateral nestscout_private.finance_worker_position(s.worker_id) x
  where s.customer_id = p_actor and p.direct_debt_limit is not null;
$$;

create or replace function nestscout_private.finance_open_direct(
  p_job uuid, p_actor uuid, p_basis jsonb, p_commission bigint
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_source record;
  v_existing nestscout_private.finance_orders%rowtype;
  v_discount bigint;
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
  v_discount := (p_basis ->> 'discount')::bigint;
  if v_discount > 0 then perform pg_advisory_xact_lock(9731105); end if;
  insert into nestscout_private.finance_worker_accounts (worker_id) values (v_source.worker_id)
    on conflict do nothing;
  perform 1 from nestscout_private.finance_worker_accounts a where a.worker_id = v_source.worker_id for update;
  if p_basis is null or p_basis is distinct from nestscout_private.finance_checkout_basis(p_job, p_actor) then
    raise exception using errcode = '40001', message = 'checkout changed; retry';
  end if;
  if (p_basis ->> 'reserved')::numeric + (p_basis ->> 'held')::numeric + p_commission
    - (p_basis ->> 'balance')::numeric > (p_basis ->> 'limit')::numeric then
    raise exception using errcode = '22023', message = 'direct payment exposure limit';
  end if;
  insert into nestscout_private.finance_orders (
    job_id, request_id, customer_id, worker_id, quote_id, quote_version, scope_change_id,
    policy_version, gross_minor, commission_minor, discount_minor, method
  ) values (
    p_job, v_source.request_id, v_source.customer_id, v_source.worker_id, v_source.quote_id, v_source.quote_version,
    v_source.scope_change_id, (p_basis ->> 'policy')::bigint, v_source.gross_minor, p_commission, v_discount, 'direct'
  );
  if v_discount > 0 then
    insert into nestscout_private.finance_referral_reservations (job_id, customer_id, inviter_id)
      select p_job, a.customer_id, a.inviter_id from nestscout_private.finance_referral_attributions a where a.customer_id = p_actor;
  end if;
  return nestscout_private.finance_order_json(p_job, p_actor);
end;
$$;

revoke all on function nestscout_private.finance_referral_identity(), nestscout_private.finance_referral_offer(uuid, uuid, bigint, bigint),
  nestscout_private.finance_referral(text), public.finance_referral(text) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.finance_referral(text), public.finance_referral(text) to authenticated;
