create table nestscout_private.released_arrivals (
  like nestscout_private.arrival_events including constraints,
  primary key(id),
  foreign key(job_id) references public.service_job_releases(job_id) on delete cascade,
  order_reference text
);
create index released_arrivals_job on nestscout_private.released_arrivals(job_id,at);
alter table nestscout_private.released_arrivals enable row level security;
revoke all on nestscout_private.released_arrivals from public,anon,authenticated,service_role;

create function nestscout_private.keep_released_arrivals() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into nestscout_private.released_arrivals(id,job_id,kind,actor,at,order_reference)
    select a.id,a.job_id,a.kind,a.actor,a.at,j.order_reference
    from (
      select id,job_id,kind,actor,at from nestscout_private.arrival_events where job_id=new.job_id
      union all
      select id,job_id,kind,actor,at from nestscout_private.arrival_history where job_id=new.job_id
    ) a join public.service_jobs j on j.id=a.job_id;
  return new;
end;
$$;
revoke execute on function nestscout_private.keep_released_arrivals() from public,anon,authenticated,service_role;
create trigger keep_released_arrivals after insert on public.service_job_releases
for each row execute function nestscout_private.keep_released_arrivals();

create or replace view nestscout_private.admin_support_rows with (security_invoker = true) as
  select a.id,'support'::text as source,r.owner_id as customer_id,a.actor as reporter_id,
    'worker'::text as reporter_kind,r.id as request_id,j.id as job_id,
    'Thợ đã đến nhưng chưa liên lạc được với khách · '||coalesce(j.order_reference,j.id::text) as subject,
    null::text as status,a.at as created_at
  from (
    select id,job_id,actor,at from nestscout_private.arrival_events where kind='support'
    union all
    select id,job_id,actor,at from nestscout_private.arrival_history where kind='support'
  ) a join public.service_jobs j on j.id=a.job_id
  join public.service_requests r on r.id=j.request_id
  union all
  select a.id,'support',r.owner_id,a.actor,'worker',r.id,a.job_id,
    'Thợ đã đến nhưng chưa liên lạc được với khách · '||coalesce(a.order_reference,a.job_id::text),
    null::text,a.at
  from nestscout_private.released_arrivals a
  join public.service_job_releases l on l.job_id=a.job_id
  join public.service_requests r on r.id=l.request_id
  where a.kind='support'
  union all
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
