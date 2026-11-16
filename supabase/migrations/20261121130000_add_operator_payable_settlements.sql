create function nestscout_private.operator_payable_settlements()
returns table (settlement_id uuid, job_id uuid, agreed_minor bigint, clawback_minor bigint, closed_at timestamptz, eligible_at timestamptz,
  hold_elapsed boolean, open_case boolean, payout_enabled boolean)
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
    select s.id, s.job_id, s.agreed_minor, c.clawback, s.closed_at,
      s.closed_at + make_interval(hours => p.hold_hours),
      s.closed_at + make_interval(hours => p.hold_hours) <= clock_timestamp(),
      exists (select 1 from public.service_cases k
        where k.job_id = s.job_id and not exists (select 1 from nestscout_private.service_case_resolutions r where r.case_id = k.id)),
      p.enabled and f.enabled
    from nestscout_private.job_settlements s
    cross join nestscout_private.worker_payout_policy p
    cross join nestscout_private.operator_finance_policy f
    cross join lateral (
      select coalesce(sum(r.amount_minor), 0)::bigint as clawback from nestscout_private.service_refunds r
      where r.intent_id = s.intent_id and r.status <> 'failed' and r.reason in ('case_resolution', 'operator_decision') and r.created_at >= s.created_at
    ) c
    where s.status = 'closed'
      and auth.uid() not in (s.owner_id, s.worker_id)
      and not exists (select 1 from nestscout_private.worker_payouts w where w.settlement_id = s.id and w.status <> 'failed')
    order by s.closed_at, s.id
    limit 200;
end;
$$;
revoke all on function nestscout_private.operator_payable_settlements() from public, anon, authenticated;
grant execute on function nestscout_private.operator_payable_settlements() to authenticated;
create function public.operator_payable_settlements()
returns table (settlement_id uuid, job_id uuid, agreed_minor bigint, clawback_minor bigint, closed_at timestamptz, eligible_at timestamptz,
  hold_elapsed boolean, open_case boolean, payout_enabled boolean)
language sql stable security invoker set search_path = ''
as $$ select * from nestscout_private.operator_payable_settlements(); $$;
revoke all on function public.operator_payable_settlements() from public, anon, authenticated;
grant execute on function public.operator_payable_settlements() to authenticated;
