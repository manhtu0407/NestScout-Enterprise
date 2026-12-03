create or replace view nestscout_private.admin_journey_rows with (security_invoker = true) as
  select r.id, r.owner_id as customer_id, r.service_id, r.created_at, r.cancelled_at,
    q.version as quote_version, q.id as quote_id, j.id as job_id, j.version as job_version,
    j.worker_id, j.stage as job_stage, h.state as hold_state, d.outcome as dispatch_outcome,
    case
      when r.cancelled_at is not null then 'cancelled'
      when j.id is not null then j.stage
      when a.reason = 'safety_termination' and (d.created_at is null or d.created_at <= a.released_at) then 'safety_termination'
      when h.state = 'held' and h.expires_at <= statement_timestamp() then 'hold_expired'
      when h.state = 'expired' and (d.created_at is null or d.created_at <= h.resolved_at) then 'hold_expired'
      when h.state = 'held' then 'held'
      when d.outcome is not null and q.accepted_at is not null then d.outcome
      when q.rejected_at is not null then 'quote_rejected'
      when q.accepted_at is not null then 'quote_accepted'
      when q.expires_at <= statement_timestamp() then 'quote_expired'
      when q.id is not null then 'quoted'
      else 'requested'
    end as status
  from public.service_requests r
  left join lateral (
    select qu.id, qu.version, qu.accepted_at, qu.rejected_at, qu.expires_at
    from public.service_quotes qu where qu.request_id = r.id order by qu.version desc, qu.id desc limit 1
  ) q on true
  left join lateral (
    select jo.id, jo.stage, jo.version, jo.worker_id
    from public.service_jobs jo where jo.request_id = r.id order by jo.created_at desc, jo.id desc limit 1
  ) j on true
  left join lateral (
    select ho.state, ho.expires_at, ho.resolved_at from public.service_booking_holds ho
    where ho.request_id = r.id and ho.quote_id = q.id
    order by ho.created_at desc, ho.id desc limit 1
  ) h on true
  left join lateral (
    select dr.outcome, dr.created_at from public.service_dispatch_rounds dr
    where dr.request_id = r.id and dr.quote_id = q.id order by dr.round desc, dr.id desc limit 1
  ) d on true
  left join lateral (
    select released.reason, released.released_at from public.service_job_releases released
    where j.id is null and released.request_id = r.id and released.quote_id = q.id
    order by released.released_at desc, released.id desc limit 1
  ) a on true;

create or replace function nestscout_private.admin_journey_events(p_request uuid, p_offset integer)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform nestscout_private.require_admin_read();
  if p_request is null or p_offset is null or p_offset < 0 or p_offset % 25 <> 0
  then raise exception using errcode = '22023', message = 'invalid admin timeline filter';
  end if;
  return (
    with events as (
      select r.id, 'request'::text as source, 'requested'::text as state, r.created_at as at, null::integer as version, null::uuid as job_id
      from public.service_requests r where r.id = p_request
      union all
      select r.id, 'request', 'cancelled', r.cancelled_at, null, null
      from public.service_requests r where r.id = p_request and r.cancelled_at is not null
      union all
      select q.id, 'quote', v.state, v.at, q.version, null
      from public.service_quotes q
      cross join lateral (values ('quote_accepted', q.accepted_at), ('quote_rejected', q.rejected_at),
        ('quote_expired', case when q.accepted_at is null and q.rejected_at is null
          and q.expires_at <= statement_timestamp() then q.expires_at end)) v(state, at)
      where q.request_id = p_request and v.at is not null
      union all
      select d.id, 'dispatch', d.outcome, d.created_at, d.round, null
      from public.service_dispatch_rounds d where d.request_id = p_request
      union all
      select h.id, 'hold', v.state, v.at, h.quote_version, null
      from public.service_booking_holds h cross join lateral (values ('held', h.created_at),
        (h.state, h.resolved_at), ('hold_expired', case when h.resolved_at is null
          and h.expires_at <= statement_timestamp() then h.expires_at end)) v(state, at)
      where h.request_id = p_request and v.at is not null
      union all
      select e.id, 'job', e.event, e.created_at, e.version, e.job_id
      from public.service_job_events e join public.service_jobs j on j.id = e.job_id where j.request_id = p_request
      union all
      select e.id, 'job', e.event, e.created_at, e.version, a.job_id
      from public.service_job_releases a
      cross join lateral jsonb_to_recordset(a.events) e(id uuid, event text, created_at timestamptz, version integer)
      where a.request_id = p_request
      union all
      select a.id, 'release',
        case when a.reason in ('agreed_cancellation', 'safety_termination') then a.reason else 'job_released' end,
        a.released_at, a.job_version, a.job_id
      from public.service_job_releases a where a.request_id = p_request
      union all
      select s.id, 'settlement', v.state, v.at, null, s.job_id
      from nestscout_private.job_settlements s cross join lateral (values ('awaiting_balance', case when s.balance_due_minor > 0 then s.created_at end),
        ('balance_failed', s.last_failure_at), ('closed', s.closed_at)) v(state, at)
      where s.request_id = p_request and v.at is not null
      union all
      select g.job_id, 'signoff', v.state, v.at, null, g.job_id
      from nestscout_private.admin_signoff_timing g join public.service_jobs j on j.id = g.job_id
      cross join lateral (values ('signoff_opened', g.opened_at), ('signed', g.signed_at),
        ('signoff_expired', case when g.signed_at is null and g.expires_at <= statement_timestamp() then g.expires_at end)) v(state, at)
      where j.request_id = p_request and v.at is not null
    )
    select coalesce(jsonb_agg(to_jsonb(row) order by row.at desc, row.source, row.id, row.state), '[]'::jsonb)
    from (
      select * from events order by at desc, source, id, state limit 26 offset p_offset
    ) row
  );
end;
$$;
