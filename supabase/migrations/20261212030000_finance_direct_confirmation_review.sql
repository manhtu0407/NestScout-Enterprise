create table nestscout_private.finance_direct_review_confirmations (
  job_id uuid not null references nestscout_private.finance_orders (job_id),
  actor_id uuid not null references auth.users (id),
  amount_minor bigint not null check (amount_minor between 1 and 9007199254740991),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (job_id, actor_id)
);
alter table nestscout_private.finance_direct_review_confirmations enable row level security;
revoke all on table nestscout_private.finance_direct_review_confirmations from public, anon, authenticated, service_role;

create function nestscout_private.finance_reconfirm_direct(p_job uuid, p_reference uuid, p_amount bigint)
returns jsonb language plpgsql security definer set search_path = ''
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
      and o.method='direct' and original.policy_revision=2 and active.policy_revision=2
      and original.test_run=active.test_run for update of o;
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

create function public.finance_reconfirm_direct(p_job uuid, p_reference uuid, p_amount bigint)
returns jsonb language sql set search_path = ''
as $$ select nestscout_private.finance_reconfirm_direct(p_job,p_reference,p_amount); $$;

revoke all on function nestscout_private.finance_reconfirm_direct(uuid,uuid,bigint),
  public.finance_reconfirm_direct(uuid,uuid,bigint) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.finance_reconfirm_direct(uuid,uuid,bigint),
  public.finance_reconfirm_direct(uuid,uuid,bigint) to authenticated;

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
    'cash_review', p.policy_revision=2 and o.method='direct' and o.status='review',
    'confirmed', case when p.policy_revision=2 and o.method = 'direct' and o.status = 'review' then exists (
      select 1 from nestscout_private.finance_direct_review_confirmations c where c.job_id = o.job_id and c.actor_id = p_actor
    ) else exists (
      select 1 from nestscout_private.finance_direct_confirmations c where c.job_id = o.job_id and c.actor_id = p_actor
    ) end,
    'sandbox', p.test_run is not null,
    'qr_payload', case when o.customer_id = p_actor and o.status = 'awaiting_payment' and i.expires_at > statement_timestamp()
      then 'NS-SYNTHETIC:' || i.reference::text || ':VND:' || i.payable_minor::text end,
    'settled_at', j.posted_at,
    'refund', case when p.test_run is not null and f.job_id is not null then jsonb_build_object(
      'state', f.outcome, 'amount', f.refund_minor::text) end
  ) from nestscout_private.finance_orders o
  join nestscout_private.finance_policy_versions p on p.version = o.policy_version
  left join nestscout_private.finance_collection_intents i on i.job_id = o.job_id
  left join nestscout_private.finance_referral_reservations r on r.job_id = o.job_id
  left join nestscout_private.finance_inviter_entitlements e on e.reserved_job = o.job_id
  left join nestscout_private.finance_order_journal j on j.job_id = o.job_id
  left join nestscout_private.finance_refund_evidence f on f.job_id = o.job_id
  where o.job_id = p_job and p_actor in (o.customer_id, o.worker_id);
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
    'expected', o.payable_minor::text, 'method', o.method, 'review', nestscout_private.finance_refund_review_json(o.job_id))
    order by o.created_at desc, o.job_id) from (
      select ranked.* from (
        select orders.*, row_number() over (partition by orders.method order by orders.created_at desc, orders.job_id) as rank
        from nestscout_private.finance_orders orders
        join nestscout_private.finance_policy_versions p on p.version = orders.policy_version
        where p.test_run = v_run and p.policy_revision = 2 and orders.status = 'settled'
      ) ranked where ranked.rank <= 25
    ) o), '[]'::jsonb);
end;
$$;
