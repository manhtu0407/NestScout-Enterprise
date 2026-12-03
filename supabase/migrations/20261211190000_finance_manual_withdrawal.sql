alter table nestscout_private.finance_policy_versions
  add column withdrawal_minimum_minor bigint check (withdrawal_minimum_minor > 0),
  add column withdrawal_maximum_minor bigint check (withdrawal_maximum_minor between withdrawal_minimum_minor and 9999999999999),
  add constraint finance_withdrawal_policy_complete check (num_nonnulls(withdrawal_minimum_minor, withdrawal_maximum_minor) in (0, 2));

create table nestscout_private.finance_bank_bins (
  bank_code text primary key,
  bin text not null unique check (bin ~ '^[0-9]{6}$'),
  approval_reference text not null check (length(btrim(approval_reference)) > 0)
);

create table nestscout_private.finance_withdrawal_requests (
  id uuid primary key default gen_random_uuid(),
  request_key uuid not null,
  worker_id uuid not null references nestscout_private.finance_worker_accounts (worker_id),
  policy_version bigint not null references nestscout_private.finance_policy_versions (version),
  amount_minor bigint not null check (amount_minor between 1 and 9007199254740991),
  bank_code text not null,
  bank_name text not null,
  bank_bin text not null check (bank_bin ~ '^[0-9]{6}$'),
  account_number text not null,
  account_holder text not null,
  bank_verified_version timestamptz not null,
  memo text not null unique default upper('NS' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20)),
  state text not null default 'requested' check (state in ('requested', 'processing', 'uncertain', 'paid', 'rejected', 'failed')),
  requested_at timestamptz not null default clock_timestamp(),
  unique (worker_id, request_key)
);
create index finance_withdrawals_worker on nestscout_private.finance_withdrawal_requests (worker_id, requested_at desc);
create unique index finance_withdrawals_active_amount on nestscout_private.finance_withdrawal_requests (worker_id, amount_minor)
  where state in ('requested', 'processing', 'uncertain');
create index finance_withdrawals_inbox on nestscout_private.finance_withdrawal_requests (requested_at, id)
  where state in ('requested', 'processing', 'uncertain');

create table nestscout_private.finance_withdrawal_events (
  request_id uuid not null references nestscout_private.finance_withdrawal_requests (id),
  state text not null check (state in ('processing', 'uncertain', 'paid', 'rejected', 'failed')),
  actor_id uuid not null references auth.users (id),
  occurred_at timestamptz not null default clock_timestamp(),
  reason text not null check (length(btrim(reason)) between 1 and 240),
  transaction_id text unique,
  bank_time timestamptz,
  statement_reference text,
  primary key (request_id, state),
  check ((state = 'paid') = (transaction_id is not null and bank_time is not null and statement_reference is not null))
);

alter table nestscout_private.finance_bank_bins enable row level security;
alter table nestscout_private.finance_withdrawal_requests enable row level security;
alter table nestscout_private.finance_withdrawal_events enable row level security;
revoke all on table nestscout_private.finance_bank_bins, nestscout_private.finance_withdrawal_requests,
  nestscout_private.finance_withdrawal_events from public, anon, authenticated, service_role;

create or replace function nestscout_private.finance_worker_position(p_worker uuid)
returns table (balance bigint, reserved bigint, held bigint)
language sql stable set search_path = ''
as $$
  with posted as (
    select coalesce(sum(j.worker_delta_minor), 0) as balance,
      coalesce(sum(o.commission_minor) filter (where o.method = 'direct' and o.status <> 'settled'), 0) as reserved
    from nestscout_private.finance_orders o
    left join nestscout_private.finance_order_journal j on j.job_id = o.job_id
    where o.worker_id = p_worker
  ), withdrawals as (
    select coalesce(sum(w.amount_minor) filter (where w.state = 'paid'), 0) as paid,
      coalesce(sum(w.amount_minor) filter (where w.state in ('requested', 'processing', 'uncertain')), 0) as held
    from nestscout_private.finance_withdrawal_requests w where w.worker_id = p_worker
  )
  select (p.balance - w.paid)::bigint, p.reserved::bigint, w.held::bigint from posted p cross join withdrawals w;
$$;

create function nestscout_private.finance_view_withdrawal(p_request nestscout_private.finance_withdrawal_requests)
returns jsonb
language sql stable set search_path = ''
as $$ select jsonb_build_object('id', p_request.id, 'amount', p_request.amount_minor::text, 'state', p_request.state,
  'requested_at', p_request.requested_at); $$;

create function nestscout_private.finance_withdrawal_basis(p_actor uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('policy', p.version::text, 'minimum', p.withdrawal_minimum_minor::text,
    'maximum', p.withdrawal_maximum_minor::text, 'balance', x.balance::text, 'held', x.held::text, 'reserved', x.reserved::text,
    'bank_version', a.updated_at)
  from nestscout_private.finance_policy_for_actor(p_actor, null) p
  join public.worker_payout_accounts a on a.worker_id = p_actor and a.status = 'verified'
  join nestscout_private.finance_bank_bins b on b.bank_code = a.bank_code
  join public.worker_access_grants g on g.user_id = p_actor and g.status = 'active' and g.revoked_at is null
  cross join lateral nestscout_private.finance_worker_position(p_actor) x
  where p.withdrawal_minimum_minor is not null;
$$;

create function public.finance_withdrawal_basis(p_actor uuid)
returns jsonb
language sql stable set search_path = ''
as $$ select nestscout_private.finance_withdrawal_basis(p_actor); $$;

create function nestscout_private.finance_request_withdrawal(p_actor uuid, p_key uuid, p_amount bigint, p_basis jsonb, p_approved boolean)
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
  if exists (select 1 from nestscout_private.finance_withdrawal_requests w where w.worker_id = p_actor
    and w.amount_minor = p_amount and w.state in ('requested', 'processing', 'uncertain')) then
    raise exception using errcode = '22023', message = 'withdrawal already pending';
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

create function public.finance_request_withdrawal(p_actor uuid, p_key uuid, p_amount bigint, p_basis jsonb, p_approved boolean)
returns jsonb
language sql set search_path = ''
as $$ select nestscout_private.finance_request_withdrawal(p_actor, p_key, p_amount, p_basis, p_approved); $$;

create function nestscout_private.finance_my_withdrawals()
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
  v_basis := nestscout_private.finance_withdrawal_basis(v_actor);
  return jsonb_build_object('minimum', v_basis -> 'minimum', 'maximum', v_basis -> 'maximum', 'items', (
    select coalesce(jsonb_agg(w.item order by w.requested_at desc, w.id), '[]'::jsonb)
    from (
      select x.id, x.requested_at, nestscout_private.finance_view_withdrawal(x) as item
      from nestscout_private.finance_withdrawal_requests x
      where x.worker_id = v_actor order by x.requested_at desc, x.id limit 25
    ) w
  ));
end;
$$;

create function public.finance_my_withdrawals()
returns jsonb
language sql stable set search_path = ''
as $$ select nestscout_private.finance_my_withdrawals(); $$;

create function nestscout_private.can_reconcile_finance_withdrawals()
returns boolean
language sql stable set search_path = ''
as $$ select coalesce(auth.jwt() ->> 'aal' = 'aal2', false)
  and nestscout_private.is_escalation_operator(auth.uid())
  and exists (select 1 from nestscout_private.operator_finance_policy where enabled); $$;

create function nestscout_private.admin_finance_withdrawals(p_request uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform nestscout_private.require_admin_read();
  return jsonb_build_object('items', case when nestscout_private.can_reconcile_finance_withdrawals() then (
    select coalesce(jsonb_agg(x.item order by x.requested_at, x.id), '[]'::jsonb) from (
      select w.requested_at, w.id, nestscout_private.finance_view_withdrawal(w) || jsonb_build_object(
        'worker_id', w.worker_id, 'worker_name', coalesce(f.display_name, w.account_holder),
        'bank_name', w.bank_name, 'bin', w.bank_bin, 'account', w.account_number, 'holder', w.account_holder,
        'memo', w.memo, 'sandbox', p.test_run is not null,
        'events', (select coalesce(jsonb_agg(jsonb_build_object('state', e.state, 'at', e.occurred_at, 'actor', e.actor_id,
          'reason', e.reason) order by e.occurred_at), '[]'::jsonb)
          from nestscout_private.finance_withdrawal_events e where e.request_id = w.id)
      ) as item
      from nestscout_private.finance_withdrawal_requests w
      join nestscout_private.finance_policy_versions p on p.version = w.policy_version
      left join public.worker_public_profiles f on f.worker_id = w.worker_id
      where (p_request is null and w.state in ('requested', 'processing', 'uncertain')) or w.id = p_request
      order by w.requested_at, w.id limit 50
    ) x
  ) end, 'pending_count', (select count(*) from nestscout_private.finance_withdrawal_requests w
    join nestscout_private.finance_policy_versions p on p.version = w.policy_version
    where p.test_run is null and w.state in ('requested', 'processing', 'uncertain')));
end;
$$;

create function public.admin_finance_withdrawals(p_request uuid default null)
returns jsonb
language sql stable set search_path = ''
as $$ select nestscout_private.admin_finance_withdrawals(p_request); $$;

create function nestscout_private.admin_finance_withdrawal_update(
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
begin
  perform nestscout_private.require_admin_read();
  if not nestscout_private.can_reconcile_finance_withdrawals() then
    raise exception using errcode = '42501', message = 'verified finance operator required';
  end if;
  perform 1 from nestscout_private.finance_worker_accounts a
    where a.worker_id = (select w.worker_id from nestscout_private.finance_withdrawal_requests w where w.id = p_request)
    for update;
  select * into v_request from nestscout_private.finance_withdrawal_requests w where w.id = p_request for update;
  if not found or v_request.worker_id = v_actor then raise exception using errcode = '42501', message = 'withdrawal unavailable'; end if;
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
    if exists (select 1 from nestscout_private.operator_finance_policy where require_second_approver)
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
      or exists (select 1 from nestscout_private.finance_policy_versions p
        where p.version = v_request.policy_version and p.test_run is not null) then
        raise exception using errcode = '22023', message = 'verified bank evidence required';
    end if;
  elsif p_state = 'failed' then
    if nullif(btrim(p_statement), '') is null or length(btrim(p_statement)) > 100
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

create function public.admin_finance_withdrawal_update(
  p_request uuid, p_state text, p_reason text, p_transaction text default null, p_bank_time timestamptz default null,
  p_statement text default null, p_amount bigint default null, p_account text default null, p_memo text default null
)
returns jsonb
language sql set search_path = ''
as $$ select nestscout_private.admin_finance_withdrawal_update(
  p_request, p_state, p_reason, p_transaction, p_bank_time, p_statement, p_amount, p_account, p_memo
); $$;

revoke all on function
  nestscout_private.finance_view_withdrawal(nestscout_private.finance_withdrawal_requests),
  nestscout_private.finance_withdrawal_basis(uuid), public.finance_withdrawal_basis(uuid),
  nestscout_private.finance_request_withdrawal(uuid, uuid, bigint, jsonb, boolean), public.finance_request_withdrawal(uuid, uuid, bigint, jsonb, boolean),
  nestscout_private.finance_my_withdrawals(), public.finance_my_withdrawals(),
  nestscout_private.can_reconcile_finance_withdrawals(),
  nestscout_private.admin_finance_withdrawals(uuid), public.admin_finance_withdrawals(uuid),
  nestscout_private.admin_finance_withdrawal_update(uuid, text, text, text, timestamptz, text, bigint, text, text),
  public.admin_finance_withdrawal_update(uuid, text, text, text, timestamptz, text, bigint, text, text)
  from public, anon, authenticated, service_role;

grant execute on function nestscout_private.finance_withdrawal_basis(uuid), public.finance_withdrawal_basis(uuid),
  nestscout_private.finance_request_withdrawal(uuid, uuid, bigint, jsonb, boolean), public.finance_request_withdrawal(uuid, uuid, bigint, jsonb, boolean)
  to service_role;

grant execute on function nestscout_private.finance_my_withdrawals(), public.finance_my_withdrawals(),
  nestscout_private.admin_finance_withdrawals(uuid), public.admin_finance_withdrawals(uuid),
  nestscout_private.admin_finance_withdrawal_update(uuid, text, text, text, timestamptz, text, bigint, text, text),
  public.admin_finance_withdrawal_update(uuid, text, text, text, timestamptz, text, bigint, text, text)
  to authenticated;
