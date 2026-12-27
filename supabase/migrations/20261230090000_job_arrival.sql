create table nestscout_private.arrival_events (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.service_jobs(id) on delete cascade,
  kind text not null check (kind in ('arrived','met','unseen','remind1','remind2','automatic','unreachable','support')),
  actor uuid,
  at timestamptz not null default clock_timestamp(),
  unique(job_id,kind)
);
create index arrival_due on nestscout_private.arrival_events(at) where kind='arrived';
alter table nestscout_private.arrival_events enable row level security;
revoke all on nestscout_private.arrival_events from public,anon,authenticated,service_role;

create function nestscout_private.record_arrival() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into nestscout_private.arrival_events(job_id,kind,actor)
    values(new.id,'arrived',new.worker_id) on conflict do nothing;
  return new;
end;
$$;
create trigger record_arrival after update of stage on public.service_jobs
for each row when (old.stage='en_route' and new.stage='arrived') execute function nestscout_private.record_arrival();

create function nestscout_private.arrival_actions(p_job uuid) returns text[]
language sql stable set search_path='' as $$
  with times as (
    select min(at) filter(where kind='arrived') as start_at,
      max(at) filter(where kind in ('remind1','remind2','automatic')) as latest,
      array_agg(kind) as done
    from nestscout_private.arrival_events where job_id=p_job
  )
  select case when start_at is null or 'met'=any(done) then '{}'::text[]
    when 'unseen'=any(done) then array['met']
    else array_remove(array['met','unseen',
      case when statement_timestamp()>=greatest(start_at,latest)+interval '3 minutes' and not 'remind2'=any(done)
        then case when 'remind1'=any(done) then 'remind2' else 'remind1' end end,
      case when statement_timestamp()>=start_at+interval '10 minutes' and not 'unreachable'=any(done) then 'unreachable' end,
      case when statement_timestamp()>=start_at+interval '15 minutes' and not 'support'=any(done) then 'support' end
    ],null) end from times
$$;

create function nestscout_private.job_arrival(p_job uuid,p_action text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  j public.service_jobs%rowtype;
  owner_id uuid;
  allowed text[];
  event_id uuid;
  active boolean;
begin
  if not nestscout_private.current_session_live() or coalesce(auth.jwt()->>'is_anonymous','false')<>'false' then
    raise exception using errcode='42501',message='arrival unavailable';
  end if;
  select * into j from public.service_jobs where id=p_job;
  if uid=j.worker_id and p_action is not null then perform nestscout_private.lock_current_worker(); end if;
  select r.owner_id into owner_id from public.service_requests r
    where r.id=j.request_id and uid in (r.owner_id,j.worker_id);
  if not found then raise exception using errcode='42501',message='arrival unavailable'; end if;
  if p_action is not null then
    perform from public.service_requests where id=j.request_id and cancelled_at is null for share;
    if not found then raise exception using errcode='42501',message='arrival unavailable'; end if;
    select * into j from public.service_jobs where id=p_job and worker_id=j.worker_id for update;
    if not found then raise exception using errcode='42501',message='arrival unavailable'; end if;
  end if;
  active := j.stage='arrived' and exists(select from public.service_requests where id=j.request_id and cancelled_at is null);
  if p_action is not null and not exists(select from nestscout_private.arrival_events
    where job_id=p_job and kind=p_action and actor=uid and kind not in ('arrived','automatic')) then
    if not active or (uid=owner_id) is distinct from (p_action in ('met','unseen'))
      or not p_action=any(nestscout_private.arrival_actions(p_job)) then
      raise exception using errcode='42501',message='arrival unavailable';
    end if;
    if p_action='support' then
      insert into public.service_job_escalations(job_id,request_id,worker_id,raised_by,kind,job_version,note,operation_key)
        values(j.id,j.request_id,j.worker_id,uid,'no_progress_after_arrival',j.version,'Thợ đã đến nơi nhưng chưa liên lạc được với khách.',gen_random_uuid())
        on conflict(job_id,kind) do nothing;
    end if;
    insert into nestscout_private.arrival_events(job_id,kind,actor) values(p_job,p_action,uid) returning id into event_id;
    if uid=owner_id then
      perform nestscout_private.queue_device_push(j.worker_id,'worker-notifications','arrival:'||event_id);
    elsif p_action in ('remind1','remind2') then
      perform nestscout_private.queue_device_push(owner_id,'requests','arrival:'||event_id);
    end if;
  end if;
  select array(select a from unnest(nestscout_private.arrival_actions(p_job)) a
    where active and (uid=owner_id)=(a in ('met','unseen'))) into allowed;
  return jsonb_build_object('actions',allowed,'events',coalesce((select jsonb_agg(
    jsonb_build_object('kind',kind,'at',at) order by at,id) from nestscout_private.arrival_events where job_id=p_job),'[]'));
end;
$$;

create function public.job_arrival(p_job uuid,p_action text) returns jsonb language sql security invoker set search_path=''
as $$ select nestscout_private.job_arrival(p_job,p_action) $$;

create function nestscout_private.remind_arrivals() returns integer
language plpgsql security definer set search_path='' as $$
declare
  row_due record;
  event_id uuid;
  sent integer := 0;
begin
  for row_due in
    select j.id,r.owner_id from nestscout_private.arrival_events e
    join public.service_jobs j on j.id=e.job_id
    join public.service_requests r on r.id=j.request_id
    where e.kind='arrived' and j.stage='arrived' and r.cancelled_at is null
      and e.at<=statement_timestamp()-interval '5 minutes'
      and not exists(select from nestscout_private.arrival_events a where a.job_id=j.id and a.kind in ('met','unseen','automatic'))
    order by e.at limit 100 for update of j skip locked for share of r skip locked
  loop
    if exists(select from nestscout_private.arrival_events a where a.job_id=row_due.id
      and (a.kind in ('met','unseen','automatic') or (a.kind in ('remind1','remind2') and a.at>statement_timestamp()-interval '3 minutes'))) then
      continue;
    end if;
    insert into nestscout_private.arrival_events(job_id,kind) values(row_due.id,'automatic') returning id into event_id;
    perform nestscout_private.queue_device_push(row_due.owner_id,'requests','arrival:'||event_id);
    sent := sent+1;
  end loop;
  return sent;
end;
$$;

revoke execute on function nestscout_private.record_arrival(),nestscout_private.arrival_actions(uuid),
  nestscout_private.job_arrival(uuid,text),public.job_arrival(uuid,text),nestscout_private.remind_arrivals()
  from public,anon,authenticated,service_role;
grant execute on function nestscout_private.job_arrival(uuid,text),public.job_arrival(uuid,text) to authenticated;

alter table nestscout_private.device_push add column job uuid,add column message_kind text,add column focus uuid;

create function nestscout_private.tag_job_push() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  request uuid;
  worker uuid;
begin
  if new.event_key like 'arrival:%' then
    select e.kind,j.id,j.request_id,j.worker_id into new.message_kind,new.job,request,worker
      from nestscout_private.arrival_events e join public.service_jobs j on j.id=e.job_id
      where e.id=split_part(new.event_key,':',2)::uuid;
  elsif new.event_key like 'notifications:%' then
    select n.kind,j.id,j.request_id,j.worker_id into new.message_kind,new.job,request,worker
      from public.notifications n join public.service_jobs j on j.request_id=n.request_id
      where n.id=split_part(new.event_key,':',2)::uuid and n.recipient_id=new.recipient
        and n.kind in ('job_assigned','job_en_route','job_arrived','job_working','work_submitted','job_completed','work_approved','job_auto_accepted');
  end if;
  if new.job is not null then
    new.focus := case when worker=new.recipient then new.job else request end;
  end if;
  return new;
end;
$$;
revoke execute on function nestscout_private.tag_job_push() from public,anon,authenticated,service_role;
create trigger tag_job_push before insert on nestscout_private.device_push
for each row execute function nestscout_private.tag_job_push();

create or replace function nestscout_private.dispatch_devices(p_results jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  item jsonb;
  batch jsonb;
begin
  if p_results is not null then
    for item in select value from jsonb_array_elements(p_results) loop
      if item->>'outcome'='unregistered' then
        delete from public.push_tokens t using nestscout_private.device_push d
        where d.id=(item->>'id')::uuid and d.lease=(item->>'lease')::uuid and t.token=d.token
          and t.user_id=d.recipient and t.registered_at<=d.created_at;
      end if;
      update nestscout_private.device_push set lease=null, outcome=item->>'outcome',
        ticket=case when item->>'outcome'='resend' then null else coalesce(item->>'ticket',ticket) end,
        tries=case when item->>'outcome' in ('accepted','resend') then 0 else tries end,
        due=case when item->>'outcome'='accepted' then now()+interval '15 minutes'
          when item->>'outcome'='resend' and sends<5 then now()+interval '5 minutes'
          when item->>'outcome'='retry' and tries<5 then now()+interval '5 minutes' end
      where id=(item->>'id')::uuid and lease=(item->>'lease')::uuid;
    end loop;
    return '[]';
  end if;
  delete from nestscout_private.device_push where created_at<now()-interval '1 day';
  with picked as (
    select d.id,nestscout_private.push_enabled(d.recipient,d.destination)
      and (d.job is null or d.ticket is not null or exists (
        select from public.service_jobs j join public.service_requests r on r.id=j.request_id
        where j.id=d.job and r.cancelled_at is null and d.recipient in (r.owner_id,j.worker_id)
          and case
            when d.message_kind in ('job_arrived','remind1','remind2','automatic') then j.stage='arrived'
              and not exists(select from nestscout_private.arrival_events a where a.job_id=j.id and a.kind in ('met','unseen'))
            when d.message_kind='unseen' then j.stage='arrived'
              and not exists(select from nestscout_private.arrival_events a where a.job_id=j.id and a.kind='met')
            when d.message_kind='job_en_route' then j.stage='en_route'
            when d.message_kind='job_assigned' then j.stage='assigned'
            when d.message_kind='job_working' then j.stage='working'
            when d.message_kind='work_submitted' then j.stage='submitted'
            else true end))
      and (s.not_after is null or s.not_after>now()) and d.tries<5 and (d.ticket is not null or d.sends<5) as eligible
    from nestscout_private.device_push d join public.push_tokens t on t.token=d.token and t.user_id=d.recipient
    join auth.sessions s on s.id=t.auth_session and s.user_id=t.user_id
    where d.due<=now() order by d.due,d.id limit 100 for update of d skip locked
  ), leased as (
    update nestscout_private.device_push d set lease=gen_random_uuid(),tries=tries+1,
      sends=sends+case when ticket is null then 1 else 0 end,
      due=case when p.eligible then now()+interval '5 minutes' end
    from picked p where p.id=d.id returning d.*
  ) select coalesce(jsonb_agg(jsonb_build_object('id',id,'lease',lease,'token',token,'ticket',ticket,'destination',destination,'kind',message_kind,'focus',focus)),'[]')
    into batch from leased where due is not null;
  return batch;
end;
$$;
