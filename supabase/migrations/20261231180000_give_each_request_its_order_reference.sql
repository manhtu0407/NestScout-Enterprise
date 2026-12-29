alter table public.service_requests add column order_reference text
  constraint service_requests_order_reference_key unique
  constraint service_requests_order_reference_format check (order_reference ~ '^NS(-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}){3}$');

update public.service_requests r set order_reference = coalesce(
  (select o.reference from nestscout_private.service_order_references o where o.request_id = r.id),
  nestscout_private.order_reference_candidate());
insert into nestscout_private.service_order_references (request_id, reference)
  select r.id, r.order_reference from public.service_requests r
  on conflict (request_id) do nothing;
alter table public.service_requests alter column order_reference set not null;

create or replace function nestscout_private.reserve_order_reference(p_request uuid)
returns text
language plpgsql volatile set search_path = ''
as $$
declare
  v_reference text;
begin
  select r.order_reference into v_reference from public.service_requests r where r.id = p_request for update;
  if not found then
    raise exception using errcode = '23503', message = 'order request unavailable';
  end if;
  insert into nestscout_private.service_order_references (request_id, reference)
    values (p_request, v_reference)
    on conflict (request_id) do nothing;
  return v_reference;
end;
$$;

create function nestscout_private.keep_request_order_reference()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_when = 'AFTER' then
    perform nestscout_private.reserve_order_reference(new.id);
    return null;
  end if;
  if tg_op = 'INSERT' then
    new.order_reference := nestscout_private.order_reference_candidate();
  elsif new.order_reference is distinct from old.order_reference then
    raise exception using errcode = '23514', message = 'order reference cannot change';
  end if;
  return new;
end;
$$;

revoke all on function nestscout_private.keep_request_order_reference() from public, anon, authenticated, service_role;

create trigger service_requests_set_order_reference before insert or update of order_reference on public.service_requests
  for each row execute function nestscout_private.keep_request_order_reference();
create trigger service_requests_reserve_order_reference after insert on public.service_requests
  for each row execute function nestscout_private.keep_request_order_reference();

create or replace function nestscout_private.finance_order_json(p_job uuid, p_actor uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'state', o.status, 'reference', o.reference, 'order_reference', s.order_reference, 'method', o.method, 'gross', o.gross_minor::text,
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
  join public.service_jobs s on s.id = o.job_id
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
  return coalesce((select jsonb_agg(jsonb_build_object('job', o.job_id, 'order_reference', s.order_reference,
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
    ) o join nestscout_private.finance_order_journal j using (job_id)
    join public.service_jobs s on s.id = o.job_id), '[]'::jsonb);
end;
$$;
