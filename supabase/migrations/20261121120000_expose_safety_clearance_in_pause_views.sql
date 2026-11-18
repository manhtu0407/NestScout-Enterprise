grant select (cleared_at) on public.service_job_pauses to authenticated;

drop function public.worker_pauses();
drop function public.customer_pauses();

create function public.worker_pauses()
returns table (job_id uuid, category text, prior_stage text, paused_from_version integer, resume_requested boolean, created_at timestamptz,
  safety_cleared boolean)
language sql
stable
set search_path = ''
as $$
  select p.job_id, p.category, p.prior_stage, p.paused_from_version,
    p.resume_requested_at is not null and (p.category = 'ordinary_interruption' or p.cleared_at is not null), p.created_at,
    p.category = 'safety_concern' and p.cleared_at is not null
  from public.service_job_pauses p
  where p.resumed_at is null and p.job_id in (select w.job_id from nestscout_private.worker_jobs() w)
  order by p.job_id;
$$;
revoke all on function public.worker_pauses() from public, anon, authenticated;
grant execute on function public.worker_pauses() to authenticated;

create function public.customer_pauses()
returns table (job_id uuid, category text, prior_stage text, paused_from_version integer, resume_requested boolean, created_at timestamptz,
  safety_cleared boolean)
language sql
stable
set search_path = ''
as $$
  select p.job_id, p.category, p.prior_stage, p.paused_from_version,
    p.resume_requested_at is not null and (p.category = 'ordinary_interruption' or p.cleared_at is not null), p.created_at,
    p.category = 'safety_concern' and p.cleared_at is not null
  from public.service_job_pauses p
  where p.resumed_at is null and p.job_id in (
    select j.id from public.service_jobs j join public.service_requests r on r.id = j.request_id
    where r.owner_id = (select auth.uid()))
  order by p.job_id;
$$;
revoke all on function public.customer_pauses() from public, anon, authenticated;
grant execute on function public.customer_pauses() to authenticated;
