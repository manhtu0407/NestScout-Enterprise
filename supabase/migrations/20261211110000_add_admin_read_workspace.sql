create table nestscout_private.admin_read_grants (
  user_id uuid primary key references nestscout_private.operator_grants (user_id) on delete cascade,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  check (revoked_at is null or revoked_at >= granted_at)
);

alter table nestscout_private.admin_read_grants enable row level security;
revoke all on table nestscout_private.admin_read_grants from public, anon, authenticated, service_role;

create function nestscout_private.require_admin_read()
returns void
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_claims jsonb := auth.jwt();
  v_subject uuid := auth.uid();
begin
  if v_subject is null
    or v_claims ->> 'role' is distinct from 'authenticated'
    or v_claims ->> 'is_anonymous' is distinct from 'false'
    or v_claims ->> 'aal' is distinct from 'aal2'
    or not coalesce(v_claims -> 'amr' @> '[{"method":"totp"}]'::jsonb, false)
    or not exists (
      select 1 from nestscout_private.admin_read_grants g
      where g.user_id = v_subject and g.revoked_at is null
        and g.granted_at <= statement_timestamp()
        and nestscout_private.is_escalation_operator(g.user_id)
    )
    or not exists (
      select 1 from auth.sessions s
      where s.id = nullif(v_claims ->> 'session_id', '')::uuid and s.user_id = v_subject
        and (s.not_after is null or s.not_after > statement_timestamp())
    )
  then
    raise exception using errcode = '42501', message = 'admin access required';
  end if;
end;
$$;

revoke all on function nestscout_private.require_admin_read() from public, anon, authenticated, service_role;

create view nestscout_private.admin_support_rows with (security_invoker = true) as
  select s.id, 'support'::text as source, s.owner_id as customer_id, s.owner_id as reporter_id,
    'customer'::text as reporter_kind, null::uuid as request_id, null::uuid as job_id,
    left(s.subject, 160) as subject, null::text as status, s.created_at
  from public.support_requests s
  union all
  select c.id, c.kind, r.owner_id, c.opened_by,
    case when c.opened_by = r.owner_id then 'customer' when c.opened_by = j.worker_id then 'worker' else 'other' end,
    r.id, j.id, null::text,
    coalesce(res.outcome, case when c.escalated_at is null then 'open' else 'escalated' end), c.created_at
  from public.service_cases c
  join public.service_jobs j on j.id = c.job_id
  join public.service_requests r on r.id = j.request_id
  left join nestscout_private.service_case_resolutions res on res.case_id = c.id
  union all
  select e.id, 'escalation', r.owner_id, e.raised_by,
    case when e.raised_by = r.owner_id then 'customer' when e.raised_by = e.worker_id then 'worker' else 'other' end,
    r.id, e.job_id, null::text, e.status, e.created_at
  from public.service_job_escalations e
  join public.service_requests r on r.id = e.request_id;

create view nestscout_private.admin_journey_rows with (security_invoker = true) as
  select r.id, r.owner_id as customer_id, r.service_id, r.created_at, r.cancelled_at,
    q.version as quote_version, q.id as quote_id, j.id as job_id, j.version as job_version,
    j.worker_id, j.stage as job_stage, h.state as hold_state, d.outcome as dispatch_outcome,
    case
      when r.cancelled_at is not null then 'cancelled'
      when j.id is not null then j.stage
      when h.state = 'held' and h.expires_at <= statement_timestamp() then 'hold_expired'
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
    select ho.state, ho.expires_at from public.service_booking_holds ho
    where ho.request_id = r.id and ho.quote_id = q.id
    order by ho.created_at desc, ho.id desc limit 1
  ) h on true
  left join lateral (
    select dr.outcome from public.service_dispatch_rounds dr
    where dr.request_id = r.id and dr.quote_id = q.id order by dr.round desc, dr.id desc limit 1
  ) d on true;

create view nestscout_private.admin_signoff_timing with (security_invoker = true) as
  select job_id, opened_at, expires_at, signed_at from nestscout_private.job_signoffs;

revoke all on table nestscout_private.admin_support_rows, nestscout_private.admin_journey_rows, nestscout_private.admin_signoff_timing
  from public, anon, authenticated, service_role;

create function nestscout_private.admin_access()
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform nestscout_private.require_admin_read();
  return true;
end;
$$;

create function nestscout_private.admin_overview()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform nestscout_private.require_admin_read();
  return jsonb_build_object(
    'workers', (select count(*) from public.worker_access_grants g where g.status = 'active' and g.revoked_at is null),
    'support', (select count(*) from nestscout_private.admin_support_rows),
    'journeys', (select count(*) from public.service_requests)
  );
end;
$$;

create function nestscout_private.admin_workers(p_status text, p_search text, p_offset integer)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform nestscout_private.require_admin_read();
  if p_offset is null or p_offset < 0 or p_offset % 25 <> 0
    or p_status is null or p_status not in ('all', 'active', 'revoked')
    or p_search is null or char_length(p_search) > 80
  then raise exception using errcode = '22023', message = 'invalid admin worker filter';
  end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(row) order by row.granted_at desc, row.id), '[]'::jsonb)
    from (
      select g.user_id as id, g.status, g.granted_at, g.revoked_at,
        p.display_name, p.trade, p.area, p.listed, p.accepting_jobs
      from public.worker_access_grants g
      left join public.worker_public_profiles p on p.worker_id = g.user_id
      where (p_status = 'all' or g.status = p_status)
        and (p_search = '' or strpos(lower(concat_ws(' ', g.user_id, p.display_name, p.trade, p.area)), lower(btrim(p_search))) > 0)
      order by g.granted_at desc, g.user_id
      limit 26 offset p_offset
    ) row
  );
end;
$$;

create function nestscout_private.admin_support(p_source text, p_offset integer, p_from date default null, p_to date default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform nestscout_private.require_admin_read();
  if p_offset is null or p_offset < 0 or p_offset % 25 <> 0
    or p_source is null or p_source not in ('all', 'support', 'dispute', 'aftercare', 'escalation')
    or p_from > p_to or p_from not between date '2000-01-01' and date '9999-12-31'
    or p_to not between date '2000-01-01' and date '9999-12-31'
  then raise exception using errcode = '22023', message = 'invalid admin support filter';
  end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(row) order by row.created_at desc, row.source, row.id), '[]'::jsonb)
    from (
      select s.id, s.source, s.customer_id, s.reporter_id, s.reporter_kind, s.request_id, s.job_id,
        s.subject, s.status, s.created_at, nullif(p.display_name, '') as customer_name
      from nestscout_private.admin_support_rows s
      left join public.customer_profiles p on p.user_id = s.customer_id
      where (p_source = 'all' or s.source = p_source)
        and (p_from is null or s.created_at >= p_from::timestamp at time zone 'Asia/Ho_Chi_Minh')
        and (p_to is null or s.created_at < (p_to + 1)::timestamp at time zone 'Asia/Ho_Chi_Minh')
      order by s.created_at desc, s.source, s.id
      limit 26 offset p_offset
    ) row
  );
end;
$$;

create function nestscout_private.admin_journeys(p_status text, p_offset integer, p_request uuid default null, p_from date default null, p_to date default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform nestscout_private.require_admin_read();
  if p_offset is null or p_offset < 0 or p_offset % 25 <> 0 or p_status is null or char_length(p_status) > 40 or p_status = ''
    or p_from > p_to or p_from not between date '2000-01-01' and date '9999-12-31'
    or p_to not between date '2000-01-01' and date '9999-12-31'
  then raise exception using errcode = '22023', message = 'invalid admin journey filter';
  end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(row) order by row.created_at desc, row.id), '[]'::jsonb)
    from (
      select j.* from nestscout_private.admin_journey_rows j
      where (p_request is null or j.id = p_request) and (p_status = 'all' or j.status = p_status)
        and (p_from is null or j.created_at >= p_from::timestamp at time zone 'Asia/Ho_Chi_Minh')
        and (p_to is null or j.created_at < (p_to + 1)::timestamp at time zone 'Asia/Ho_Chi_Minh')
      order by j.created_at desc, j.id
      limit 26 offset p_offset
    ) row
  );
end;
$$;

create function nestscout_private.admin_journey_events(p_request uuid, p_offset integer)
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
      from nestscout_private.job_settlements s cross join lateral (values ('awaiting_balance', s.created_at),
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

create function public.admin_access()
returns boolean
language sql stable security invoker set search_path = ''
as $$ select nestscout_private.admin_access(); $$;

create function public.admin_overview()
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select nestscout_private.admin_overview(); $$;

create function public.admin_workers(p_status text, p_search text, p_offset integer)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select nestscout_private.admin_workers(p_status, p_search, p_offset); $$;

create function public.admin_support(p_source text, p_offset integer, p_from date default null, p_to date default null)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select nestscout_private.admin_support(p_source, p_offset, p_from, p_to); $$;

create function public.admin_journeys(p_status text, p_offset integer, p_request uuid default null, p_from date default null, p_to date default null)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select nestscout_private.admin_journeys(p_status, p_offset, p_request, p_from, p_to); $$;

create function public.admin_journey_events(p_request uuid, p_offset integer)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select nestscout_private.admin_journey_events(p_request, p_offset); $$;

revoke all on function nestscout_private.admin_access(), nestscout_private.admin_overview(), nestscout_private.admin_workers(text, text, integer),
  nestscout_private.admin_support(text, integer, date, date), nestscout_private.admin_journeys(text, integer, uuid, date, date), nestscout_private.admin_journey_events(uuid, integer)
  from public, anon, authenticated, service_role;

revoke all on function public.admin_access(), public.admin_overview(), public.admin_workers(text, text, integer),
  public.admin_support(text, integer, date, date), public.admin_journeys(text, integer, uuid, date, date), public.admin_journey_events(uuid, integer)
  from public, anon, authenticated, service_role;

grant execute on function nestscout_private.admin_access(), nestscout_private.admin_overview(), nestscout_private.admin_workers(text, text, integer),
  nestscout_private.admin_support(text, integer, date, date), nestscout_private.admin_journeys(text, integer, uuid, date, date), nestscout_private.admin_journey_events(uuid, integer),
  public.admin_access(), public.admin_overview(), public.admin_workers(text, text, integer),
  public.admin_support(text, integer, date, date), public.admin_journeys(text, integer, uuid, date, date), public.admin_journey_events(uuid, integer)
  to authenticated;
