create table nestscout_private.finance_collection_reviews (
  channel text not null default 'synthetic_qr' check (channel = 'synthetic_qr'),
  event_id uuid primary key,
  disposition text not null check (disposition in ('retain', 'settle')),
  note text not null check (length(note) between 4 and 500),
  proposed_by uuid not null references auth.users (id),
  proposed_at timestamptz not null default clock_timestamp(),
  reconciled_by uuid references auth.users (id),
  reconciled_at timestamptz,
  foreign key (channel, event_id) references nestscout_private.finance_collection_evidence (channel, event_id),
  check ((reconciled_by is null) = (reconciled_at is null)),
  check (reconciled_by <> proposed_by)
);

alter table nestscout_private.finance_collection_reviews enable row level security;
revoke all on table nestscout_private.finance_collection_reviews from public, anon, authenticated, service_role;

create function nestscout_private.admin_finance_collection_reviews()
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
    where p.test_run = v_run and p.policy_revision = 2 and p.test_expires_at > statement_timestamp()
      and e.disposition <> 'matched'
    order by r.reconciled_at nulls first, e.received_at desc, e.event_id limit 25
  ) x), '[]'::jsonb);
end;
$$;

create function nestscout_private.admin_finance_collection_review(p_event uuid, p_action text, p_note text, p_reconcile boolean)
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
    where o.job_id = v_intent.job_id and o.method = 'enterprise_qr' and p.policy_revision = 2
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

create function public.admin_finance_collection_reviews()
returns jsonb
language sql stable set search_path = ''
as $$ select nestscout_private.admin_finance_collection_reviews(); $$;

create function public.admin_finance_collection_review(p_event uuid, p_action text, p_note text, p_reconcile boolean)
returns text
language sql set search_path = ''
as $$ select nestscout_private.admin_finance_collection_review(p_event, p_action, p_note, p_reconcile); $$;

revoke all on function nestscout_private.admin_finance_collection_reviews(), public.admin_finance_collection_reviews(),
  nestscout_private.admin_finance_collection_review(uuid, text, text, boolean),
  public.admin_finance_collection_review(uuid, text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.admin_finance_collection_reviews(), public.admin_finance_collection_reviews(),
  nestscout_private.admin_finance_collection_review(uuid, text, text, boolean),
  public.admin_finance_collection_review(uuid, text, text, boolean) to authenticated;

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
  where i.job_id = p_job and o.customer_id = p_actor and i.channel = 'synthetic_qr';
$$;

create or replace function nestscout_private.finance_record_collection(p_job uuid, p_actor uuid, p_event uuid,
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
    select 1 from nestscout_private.finance_policy_versions p where p.version = v_order.policy_version
      and p.test_run = v_intent.recipient_scope and p.policy_revision = 2 and p.test_expires_at > statement_timestamp()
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
