drop function public.customer_booking_status();
drop function nestscout_private.customer_booking_status();

create function nestscout_private.customer_booking_status()
returns table (request_id uuid, hold_id uuid, hold_state text, quote_id uuid, quote_version integer, amount_minor bigint, currency text,
  hold_expires_at timestamptz, intent_id uuid, intent_status text, deposit_minor bigint, consented_at timestamptz,
  collected_minor bigint, refund_requested_minor bigint, refund_succeeded_minor bigint, phase text, updated_at timestamptz,
  payment_failure_count integer, last_payment_failure_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select h.request_id, h.id, h.state, h.quote_id, h.quote_version, q.amount_minor, q.currency, h.expires_at,
    i.id, i.status, i.amount_minor, i.consented_at,
    coalesce(nestscout_private.intent_collected_minor(i.id), 0),
    coalesce((select sum(r.amount_minor) from nestscout_private.service_refunds r where r.intent_id = i.id and r.status <> 'failed'), 0)::bigint,
    coalesce((select sum(r.amount_minor) from nestscout_private.service_refunds r where r.intent_id = i.id and r.status = 'succeeded'), 0)::bigint,
    nestscout_private.booking_phase(h.state, h.expires_at > clock_timestamp(), i.status, i.confirmed_at is not null),
    greatest(h.created_at, coalesce(h.resolved_at, h.created_at), coalesce(i.confirmed_at, h.created_at), coalesce(i.consented_at, h.created_at)),
    coalesce((select count(*) from nestscout_private.payment_evidence e
      where e.intent_id = i.id and e.kind = 'payment_failed' and e.purpose = 'deposit' and e.disposition = 'failure_recorded'), 0)::integer,
    (select max(e.received_at) from nestscout_private.payment_evidence e
      where e.intent_id = i.id and e.kind = 'payment_failed' and e.purpose = 'deposit' and e.disposition = 'failure_recorded')
  from (select distinct on (x.request_id) x.* from public.service_booking_holds x
          where x.owner_id = auth.uid() order by x.request_id, x.created_at desc) h
  join public.service_quotes q on q.id = h.quote_id and q.request_id = h.request_id
  left join public.service_deposit_intents i on i.hold_id = h.id
  where coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'false'
  order by 17 desc
  limit 100;
$$;
revoke all on function nestscout_private.customer_booking_status() from public, anon, authenticated;
grant execute on function nestscout_private.customer_booking_status() to authenticated;
create function public.customer_booking_status()
returns table (request_id uuid, hold_id uuid, hold_state text, quote_id uuid, quote_version integer, amount_minor bigint, currency text,
  hold_expires_at timestamptz, intent_id uuid, intent_status text, deposit_minor bigint, consented_at timestamptz,
  collected_minor bigint, refund_requested_minor bigint, refund_succeeded_minor bigint, phase text, updated_at timestamptz,
  payment_failure_count integer, last_payment_failure_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from nestscout_private.customer_booking_status(); $$;
revoke all on function public.customer_booking_status() from public, anon, authenticated;
grant execute on function public.customer_booking_status() to authenticated;

create or replace function nestscout_private.operator_finance_exceptions()
returns table (kind text, subject_id uuid, intent_id uuid, amount_minor bigint, status text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.is_escalation_operator(auth.uid()) then
    raise exception using errcode = '42501', message = 'operator required';
  end if;
  return query
    select 'unmatched_payment'::text, e.id, null::uuid, e.amount_minor, e.disposition, e.received_at
      from nestscout_private.payment_evidence e where e.disposition in ('unmatched', 'mismatch')
    union all
    select 'deposit_payment_failed', e.id, e.intent_id, e.amount_minor, e.disposition, e.received_at
      from nestscout_private.payment_evidence e
      join public.service_deposit_intents i on i.id = e.intent_id
      join public.service_booking_holds h on h.id = i.hold_id
      where e.disposition = 'failure_recorded' and e.kind = 'payment_failed' and e.purpose = 'deposit' and i.confirmed_at is null
        and i.status = 'awaiting_payment' and h.state = 'held' and h.expires_at > clock_timestamp()
    union all
    select 'refund_' || r.status, r.id, r.intent_id, r.amount_minor, r.status, r.created_at
      from nestscout_private.service_refunds r where r.status in ('requested', 'approved', 'processing', 'unknown', 'failed')
    union all
    select 'paid_unconfirmed', i.id, i.id, i.amount_minor, i.status, i.created_at
      from public.service_deposit_intents i where i.status = 'paid' and i.confirmed_at is null
    union all
    select 'balance_failed', s.id, s.intent_id, s.balance_due_minor, s.status, coalesce(s.last_failure_at, s.created_at)
      from nestscout_private.job_settlements s where s.status = 'balance_failed'
    order by 6, 1, 2
    limit 500;
end;
$$;
