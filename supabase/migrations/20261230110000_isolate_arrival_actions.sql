create function nestscout_private.archive_prior_arrivals() returns void
language sql set search_path='' as $$
  with prior as (
    delete from nestscout_private.arrival_events a using public.service_job_events e, public.service_jobs j
    where a.job_id=j.id and e.id=a.id and e.job_id=a.job_id and e.event='arrived' and a.kind='arrived'
      and (exists (select from public.service_job_events later where later.job_id=j.id
        and later.version>e.version and later.event='rescheduled')
      or (j.stage='paused' and exists (select from public.service_job_pauses p
        where p.job_id=j.id and p.resumed_at is null and p.prior_stage in ('assigned','en_route'))))
    returning a.id,a.job_id,a.kind,a.actor,a.at
  )
  insert into nestscout_private.arrival_history(id,job_id,kind,actor,at) select * from prior
$$;
revoke execute on function nestscout_private.archive_prior_arrivals() from public,anon,authenticated,service_role;
select nestscout_private.archive_prior_arrivals();

create or replace function nestscout_private.job_arrival(p_job uuid,p_action text,p_visit uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  j public.service_jobs%rowtype;
  customer uuid;
  visit uuid;
  allowed text[];
  event_id uuid;
  active boolean;
  prior jsonb;
begin
  if not nestscout_private.current_session_live() or coalesce(auth.jwt()->>'is_anonymous','false')<>'false' then
    raise exception using errcode='42501',message='arrival unavailable';
  end if;
  if p_action is not null then
    if exists(select from public.service_jobs where id=p_job and worker_id=uid) then
      perform nestscout_private.lock_current_worker();
    end if;
    select x.* into j from public.service_jobs x join public.service_requests r on r.id=x.request_id
      where x.id=p_job and uid in (x.worker_id,r.owner_id) for update of x;
    select r.owner_id into customer from public.service_requests r
      where r.id=j.request_id and uid in (j.worker_id,r.owner_id) and r.cancelled_at is null for share;
  else
    select x.* into j from public.service_jobs x join public.service_requests r on r.id=x.request_id
      where x.id=p_job and uid in (x.worker_id,r.owner_id) for share of x;
    select r.owner_id into customer from public.service_requests r
      where r.id=j.request_id and uid in (j.worker_id,r.owner_id);
  end if;
  if customer is null then raise exception using errcode='42501',message='arrival unavailable'; end if;
  select id into visit from nestscout_private.arrival_events where job_id=p_job and kind='arrived';
  active := visit is not null and j.stage='arrived' and exists(
    select from public.service_requests where id=j.request_id and cancelled_at is null);
  if p_action is not null then
    if visit is null or p_visit is distinct from visit then
      raise exception using errcode='42501',message='arrival unavailable';
    end if;
    if not exists(select from nestscout_private.arrival_events
      where job_id=p_job and kind=p_action and actor=uid and kind not in ('arrived','automatic')) then
      if not active or (uid=customer) is distinct from (p_action in ('met','unseen'))
        or not p_action=any(nestscout_private.arrival_actions(p_job)) then
        raise exception using errcode='42501',message='arrival unavailable';
      end if;
      insert into nestscout_private.arrival_events(job_id,kind,actor) values(p_job,p_action,uid) returning id into event_id;
      if uid=customer then
        perform nestscout_private.queue_device_push(j.worker_id,'worker-notifications','arrival:'||event_id);
      elsif p_action in ('remind1','remind2') then
        perform nestscout_private.queue_device_push(customer,'requests','arrival:'||event_id);
      end if;
    end if;
  end if;
  select array(select a from unnest(nestscout_private.arrival_actions(p_job)) a
    where active and (uid=customer)=(a in ('met','unseen'))) into allowed;
  select jsonb_agg(jsonb_build_object('kind',kind,'at',at) order by at,id) into prior
    from nestscout_private.arrival_history where job_id=p_job;
  return jsonb_build_object('active',active,'visit',visit,'prior',coalesce(prior,'[]'),'actions',allowed,
    'events',coalesce((select jsonb_agg(jsonb_build_object('kind',kind,'at',at) order by at,id)
      from nestscout_private.arrival_events where job_id=p_job),'[]'));
end;
$$;
drop function nestscout_private.arrival_state(uuid,text);

alter table nestscout_private.device_push add column visit uuid;
create function nestscout_private.guard_visit_push() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    select id into new.visit from nestscout_private.arrival_events where job_id=new.job and kind='arrived';
  end if;
  if new.ticket is null and new.due is not null and not exists (
    select from nestscout_private.arrival_events where job_id=new.job and kind='arrived' and id=new.visit
  ) then
    new.due := null;
    new.lease := null;
  end if;
  return new;
end;
$$;
revoke execute on function nestscout_private.guard_visit_push() from public,anon,authenticated,service_role;
create trigger validate_visit_push before insert or update on nestscout_private.device_push
for each row when (new.message_kind in ('job_arrived','remind1','remind2','automatic','unseen','met'))
execute function nestscout_private.guard_visit_push();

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
