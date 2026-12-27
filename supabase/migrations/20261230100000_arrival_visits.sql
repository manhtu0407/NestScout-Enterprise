create table nestscout_private.arrival_history (
  like nestscout_private.arrival_events including constraints,
  primary key(id),
  foreign key(job_id) references public.service_jobs(id) on delete cascade
);
create index arrival_history_job on nestscout_private.arrival_history(job_id,at);
alter table nestscout_private.arrival_history enable row level security;
revoke all on nestscout_private.arrival_history from public,anon,authenticated,service_role;

create function nestscout_private.archive_arrival() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  with prior as (
    delete from nestscout_private.arrival_events where job_id=new.id returning id,job_id,kind,actor,at
  )
  insert into nestscout_private.arrival_history(id,job_id,kind,actor,at) select * from prior;
  update nestscout_private.device_push set due=null,lease=null
    where job=new.id and ticket is null and due is not null and message_kind in
      ('job_arrived','remind1','remind2','automatic','unseen','met');
  return new;
end;
$$;
revoke execute on function nestscout_private.archive_arrival() from public,anon,authenticated,service_role;
create trigger archive_arrival after update of stage on public.service_jobs
for each row when (old.stage='arrived' and new.stage='assigned') execute function nestscout_private.archive_arrival();

insert into nestscout_private.arrival_history(id,job_id,kind,actor,at)
select e.id,e.job_id,'arrived',e.actor_id,e.created_at
from public.service_job_events e join public.service_jobs j on j.id=e.job_id
where e.event='arrived' and (j.stage in ('assigned','en_route') or exists (
  select from public.service_job_events newer where newer.job_id=e.job_id and newer.event='arrived' and newer.version>e.version
));

insert into nestscout_private.arrival_events(id,job_id,kind,actor,at)
select distinct on (e.job_id) e.id,e.job_id,'arrived',e.actor_id,e.created_at
from public.service_job_events e join public.service_jobs j on j.id=e.job_id
where e.event='arrived' and j.stage not in ('assigned','en_route')
order by e.job_id,e.version desc on conflict do nothing;

drop function public.job_arrival(uuid,text);
revoke execute on function nestscout_private.job_arrival(uuid,text) from authenticated;
alter function nestscout_private.job_arrival(uuid,text) rename to arrival_state;

create function nestscout_private.job_arrival(p_job uuid,p_action text,p_visit uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  visit uuid;
  state jsonb;
  prior jsonb;
begin
  if p_action is not null then
    if exists(select from public.service_jobs where id=p_job and worker_id=auth.uid()) then
      perform nestscout_private.lock_current_worker();
    end if;
    perform from public.service_requests r join public.service_jobs j on j.request_id=r.id
      where j.id=p_job and auth.uid() in (r.owner_id,j.worker_id) for share of r;
    if not found then raise exception using errcode='42501',message='arrival unavailable'; end if;
    perform from public.service_jobs where id=p_job for update;
    if p_visit is null or not exists(select from nestscout_private.arrival_events
      where job_id=p_job and kind='arrived' and id=p_visit) then
      raise exception using errcode='42501',message='arrival unavailable';
    end if;
  else
    perform from public.service_jobs j join public.service_requests r on r.id=j.request_id
      where j.id=p_job and auth.uid() in (r.owner_id,j.worker_id) for share of j;
  end if;
  state := nestscout_private.arrival_state(p_job,p_action);
  select id into visit from nestscout_private.arrival_events where job_id=p_job and kind='arrived';
  select jsonb_agg(jsonb_build_object('kind',kind,'at',at) order by at,id) into prior
    from nestscout_private.arrival_history where job_id=p_job;
  return state||jsonb_build_object('visit',visit,'prior',coalesce(prior,'[]'));
end;
$$;

create function public.job_arrival(p_job uuid,p_action text,p_visit uuid default null)
returns jsonb language sql security invoker set search_path=''
as $$ select nestscout_private.job_arrival(p_job,p_action,p_visit) $$;
revoke execute on function nestscout_private.job_arrival(uuid,text,uuid),public.job_arrival(uuid,text,uuid)
  from public,anon,authenticated,service_role;
grant execute on function nestscout_private.job_arrival(uuid,text,uuid),public.job_arrival(uuid,text,uuid) to authenticated;

do $$
begin
  if exists(select from pg_catalog.pg_extension where extname='pg_cron') then
    perform cron.schedule('nestscout-visit-reminders','* * * * *','select nestscout_private.remind_arrivals()');
    perform cron.schedule('nestscout-push-fast','5 seconds',command) from cron.job
      where jobname='nestscout-device-push' and username=current_user and active;
  end if;
end;
$$;
