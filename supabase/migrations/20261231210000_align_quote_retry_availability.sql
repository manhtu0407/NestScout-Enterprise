create or replace function nestscout_private.dispatch_state(p_owner uuid, p_request_ids uuid[])
returns table(request_id uuid, state text, open_invites integer, earliest_expiry timestamptz, rounds integer, can_retry boolean, can_cancel boolean, can_reclassify boolean, next_retry_at timestamptz, retries_left integer, last_outcome text, can_reassign boolean, reassign_at timestamptz, job_stage text, can_escalate boolean, escalate_at timestamptz, escalated_at timestamptz, escalation_status text, escalation_resolution text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_settings nestscout_private.auto_dispatch_settings%rowtype;
begin
  select * into v_settings from nestscout_private.auto_dispatch_settings;
  return query
  with f as (
    select r.id as rid, r.service_id as sid, r.cancelled_at is not null as cancelled,
      jj.id is not null as has_job,
      exists (select 1 from public.service_quotes q where q.request_id = r.id and q.accepted_at is not null) as has_accepted,
      (select count(*) from public.service_invitations i where i.request_id = r.id and i.state = 'open' and i.expires_at > clock_timestamp()) as live,
      (select min(i.expires_at) from public.service_invitations i where i.request_id = r.id and i.state = 'open' and i.expires_at > clock_timestamp()) as next_expiry,
      (select count(*) from public.service_invitations i where i.request_id = r.id and i.state = 'open' and i.expires_at <= clock_timestamp()) as lapsed,
      (select count(*) from public.service_invitations i where i.request_id = r.id) as total,
      jj.stage as job_stage,
      rec.action as rec_action, rec.available_at as rec_at, rec.escalated_at as rec_escalated,
      esc.status as esc_status, esc.resolution as esc_resolution,
      d.round_count, d.last_outcome as last_round_outcome, d.manual_used, d.last_invited, d.last_empty
    from public.service_requests r
    left join lateral (select j.id, j.stage from public.service_jobs j where j.request_id = r.id) jj on true
    left join lateral nestscout_private.job_recovery(jj.id) rec on jj.id is not null
    left join lateral (
      select case when x.status = 'reviewing' and nestscout_private.escalation_review_stale(x.reviewed_at, x.reviewed_by) then 'open' else x.status end as status,
        x.resolution
      from public.service_job_escalations x where x.job_id = jj.id
    ) esc on jj.id is not null
    left join lateral (
      select count(*) as round_count,
        (array_agg(x.outcome order by x.round desc))[1] as last_outcome,
        count(*) filter (where x.reason = 'manual_retry' and x.outcome = 'invited') as manual_used,
        max(x.created_at) filter (where x.outcome = 'invited') as last_invited,
        max(x.created_at) filter (where x.outcome = 'no_eligible_worker' and x.reason in ('manual_retry', 'recovery')) as last_empty
      from public.service_dispatch_rounds x where x.request_id = r.id
    ) d on true
    where r.id = any (p_request_ids) and r.owner_id = p_owner
  ), s as (
    select f.*,
      case
        when f.cancelled then 'cancelled'
        when f.has_job then 'assigned'
        when not f.has_accepted then 'awaiting_acceptance'
        when f.live > 0 then 'searching'
        when f.lapsed > 0 then 'recovering'
        when f.sid is null then 'needs_service'
        when f.total = 0 and f.round_count = 0 then 'not_dispatched'
        when f.total = 0 then 'no_match'
        else 'exhausted'
      end as st,
      greatest(f.last_invited + make_interval(mins => v_settings.retry_cooldown_minutes),
        f.last_empty + make_interval(secs => v_settings.empty_retry_cooldown_seconds)) as retry_at
    from f
  )
  select s.rid, s.st, s.live::integer, s.next_expiry, s.round_count::integer,
    s.st in ('not_dispatched', 'no_match', 'exhausted') and exists (
      select 1 from public.service_quotes q
      where q.request_id = s.rid and q.accepted_at is not null
        and case when q.basis in ('kael_evidence', 'staff_quote') then
          exists (select 1 from nestscout_private.booking_v3_settings where singleton and not enabled)
          and nestscout_private.kael_quote_current(q.id)
        else v_settings.enabled end
    )
      and (s.st = 'not_dispatched' or s.manual_used < v_settings.max_manual_retries)
      and (s.retry_at is null or s.retry_at <= clock_timestamp()),
    s.st not in ('cancelled', 'assigned') or (s.st = 'assigned' and s.job_stage = 'assigned'),
    s.st = 'needs_service',
    case when s.retry_at > clock_timestamp() then s.retry_at end,
    case when s.st in ('not_dispatched', 'no_match', 'exhausted') then greatest(v_settings.max_manual_retries - s.manual_used, 0)::integer end,
    s.last_round_outcome,
    s.st = 'assigned' and coalesce(s.rec_action = 'reassign' and s.rec_at <= clock_timestamp(), false),
    case when s.st = 'assigned' and s.rec_action = 'reassign' then s.rec_at end,
    s.job_stage,
    s.st = 'assigned' and coalesce(s.rec_action = 'escalate' and s.rec_escalated is null and s.rec_at <= clock_timestamp(), false),
    case when s.st = 'assigned' and s.rec_action = 'escalate' and s.rec_escalated is null then s.rec_at end,
    case when s.st = 'assigned' and s.rec_action = 'escalate' then s.rec_escalated end,
    case when s.st = 'assigned' then s.esc_status end,
    case when s.st = 'assigned' then s.esc_resolution end
  from s;
end;
$$;
