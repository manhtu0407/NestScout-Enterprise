create function nestscout_private.finance_participant_capability(p_audience text)
returns timestamptz
language sql stable security definer set search_path = ''
as $$
  select p.test_expires_at
  from nestscout_private.finance_policy_for_actor(auth.uid(), null) p
  join auth.users u on u.id = auth.uid()
  where auth.uid() is not null and not u.is_anonymous
    and coalesce(auth.jwt()->>'is_anonymous', 'false') = 'false'
    and (u.banned_until is null or u.banned_until <= statement_timestamp())
    and p.policy_revision = 2 and p.test_run is not null and p.test_expires_at > statement_timestamp()
    and case p_audience when 'customer' then true
      when 'worker' then nestscout_private.current_worker_eligible() else false end;
$$;

create function public.finance_participant_capability(p_audience text)
returns timestamptz
language sql stable set search_path = ''
as $$ select nestscout_private.finance_participant_capability(p_audience); $$;

revoke all on function nestscout_private.finance_participant_capability(text),
  public.finance_participant_capability(text) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.finance_participant_capability(text),
  public.finance_participant_capability(text) to authenticated;

create function nestscout_private.admin_finance_sandbox_summary()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if nestscout_private.finance_sandbox_admin_run(true) is null then
    raise exception using errcode = '42501', message = 'synthetic finance administration required';
  end if;
  return nestscout_private.admin_finance_summary(true);
end;
$$;

create function public.admin_finance_sandbox_summary()
returns jsonb language sql stable set search_path = ''
as $$ select nestscout_private.admin_finance_sandbox_summary(); $$;

create function nestscout_private.admin_finance_sandbox_withdrawals(p_request uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if nestscout_private.finance_sandbox_admin_run(true) is null then
    raise exception using errcode = '42501', message = 'synthetic finance administration required';
  end if;
  return nestscout_private.admin_finance_withdrawals(p_request);
end;
$$;

create function public.admin_finance_sandbox_withdrawals(p_request uuid default null)
returns jsonb language sql stable set search_path = ''
as $$ select nestscout_private.admin_finance_sandbox_withdrawals(p_request); $$;

create function nestscout_private.admin_finance_sandbox_withdrawal_update(
  p_request uuid, p_state text, p_reason text, p_transaction text, p_bank_time timestamptz, p_statement text,
  p_amount bigint, p_account text, p_memo text
) returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if nestscout_private.finance_sandbox_admin_run(true) is null then
    raise exception using errcode = '42501', message = 'synthetic finance administration required';
  end if;
  return nestscout_private.admin_finance_withdrawal_update(p_request, p_state, p_reason, p_transaction, p_bank_time,
    p_statement, p_amount, p_account, p_memo);
end;
$$;

create function public.admin_finance_sandbox_withdrawal_update(p_request uuid, p_state text, p_reason text,
  p_transaction text default null, p_bank_time timestamptz default null, p_statement text default null,
  p_amount bigint default null, p_account text default null, p_memo text default null
) returns jsonb language sql set search_path = ''
as $$ select nestscout_private.admin_finance_sandbox_withdrawal_update(p_request, p_state, p_reason, p_transaction, p_bank_time,
  p_statement, p_amount, p_account, p_memo); $$;

revoke all on function nestscout_private.admin_finance_sandbox_summary(), public.admin_finance_sandbox_summary(),
  nestscout_private.admin_finance_sandbox_withdrawals(uuid),
  public.admin_finance_sandbox_withdrawals(uuid),
  nestscout_private.admin_finance_sandbox_withdrawal_update(uuid, text, text, text, timestamptz, text, bigint, text, text),
  public.admin_finance_sandbox_withdrawal_update(uuid, text, text, text, timestamptz, text, bigint, text, text)
  from public, anon, authenticated, service_role;
grant execute on function nestscout_private.admin_finance_sandbox_summary(), public.admin_finance_sandbox_summary(),
  nestscout_private.admin_finance_sandbox_withdrawals(uuid),
  public.admin_finance_sandbox_withdrawals(uuid),
  nestscout_private.admin_finance_sandbox_withdrawal_update(uuid, text, text, text, timestamptz, text, bigint, text, text),
  public.admin_finance_sandbox_withdrawal_update(uuid, text, text, text, timestamptz, text, bigint, text, text)
  to authenticated;

do $$
begin
  if exists (
    select 1 from (
      select o.policy_version, x.id as user_id from nestscout_private.finance_orders o
        cross join lateral (values (o.customer_id), (o.worker_id)) x(id)
      union all select policy_version, worker_id from nestscout_private.finance_withdrawal_requests
      union all select policy_version, worker_id from nestscout_private.finance_debt_repayment_intents
      union all select policy_version, worker_id from nestscout_private.finance_monthly_awards
      union all select policy_version, worker_id from nestscout_private.finance_reward_awards
      union all select policy_version, worker_id from nestscout_private.finance_reward_points
      union all select policy_version, worker_id from nestscout_private.finance_direct_commitments
      union all select o.policy_version, e.owner_id from nestscout_private.finance_inviter_entitlements e
        join nestscout_private.finance_orders o on o.job_id = e.source_job
    ) f join nestscout_private.finance_policy_versions p on p.version = f.policy_version
    join auth.users u on u.id = f.user_id
    where nullif(u.raw_app_meta_data->>'test_run', '') is distinct from p.test_run
  ) or exists (
    select 1 from nestscout_private.finance_referral_attributions r
    join auth.users c on c.id = r.customer_id join auth.users i on i.id = r.inviter_id
    where nullif(c.raw_app_meta_data->>'test_run', '') is distinct from nullif(i.raw_app_meta_data->>'test_run', '')
  ) then
    raise exception using errcode = '23514', message = 'existing finance history needs scope reconciliation before migration';
  end if;
end;
$$;

create function nestscout_private.finance_identity_scope_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_old text := nullif(old.raw_app_meta_data->>'test_run', '');
  v_new text := nullif(new.raw_app_meta_data->>'test_run', '');
begin
  if v_old is distinct from v_new and (
    exists (select 1 from nestscout_private.finance_policy_versions p
      where p.test_run is not distinct from v_old or p.test_run is not distinct from v_new)
    or exists (select 1 from nestscout_private.finance_worker_accounts w where w.worker_id = old.id)
    or exists (select 1 from nestscout_private.finance_orders o where o.customer_id = old.id)
    or exists (select 1 from nestscout_private.finance_referral_codes c where c.owner_id = old.id)
    or exists (select 1 from nestscout_private.finance_referral_attributions a where a.customer_id = old.id or a.inviter_id = old.id)
  ) then
    raise exception using errcode = '42501', message = 'finance identity scope is immutable';
  end if;
  return new;
end;
$$;

revoke all on function nestscout_private.finance_identity_scope_guard() from public, anon, authenticated, service_role;
create trigger finance_identity_scope_guard before update of raw_app_meta_data on auth.users
  for each row execute function nestscout_private.finance_identity_scope_guard();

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
