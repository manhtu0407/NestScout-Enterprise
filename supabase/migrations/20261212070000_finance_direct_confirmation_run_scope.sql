create function nestscout_private.finance_order_scope_active(p_policy bigint, p_customer uuid, p_worker uuid)
returns boolean
language sql stable set search_path = ''
as $$
  select exists (
    select 1 from nestscout_private.finance_policy_versions pinned
    where pinned.version = p_policy and (pinned.test_run is null or (
      pinned.test_expires_at > statement_timestamp() and exists (
        select 1 from nestscout_private.finance_policy_for_actor(p_customer, p_worker) active
          where active.test_run = pinned.test_run and active.policy_revision = pinned.policy_revision
      )))
  );
$$;

create function nestscout_private.finance_order_posting_scope_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from nestscout_private.finance_orders o where o.job_id = new.job_id
    and nestscout_private.finance_order_scope_active(o.policy_version, o.customer_id, o.worker_id)) then
    raise exception using errcode = '42501', message = 'order posting scope unavailable';
  end if;
  return new;
end;
$$;

create trigger finance_order_posting_scope_guard before insert on nestscout_private.finance_order_journal
  for each row execute function nestscout_private.finance_order_posting_scope_guard();
create trigger finance_refund_posting_scope_guard before insert on nestscout_private.finance_refund_adjustments
  for each row execute function nestscout_private.finance_order_posting_scope_guard();

revoke all on function nestscout_private.finance_order_scope_active(bigint, uuid, uuid),
  nestscout_private.finance_order_posting_scope_guard() from public, anon, authenticated, service_role;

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
    and p.policy_revision = 2 and p.test_expires_at > statement_timestamp()
  where i.job_id = p_job and o.customer_id = p_actor and i.channel = 'synthetic_qr'
    and nestscout_private.finance_order_scope_active(o.policy_version, o.customer_id, o.worker_id);
$$;
