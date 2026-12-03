
create or replace function nestscout_private.finance_approved_source(p_job uuid, p_completed boolean)
returns table (
  job_id uuid, request_id uuid, customer_id uuid, worker_id uuid, quote_id uuid,
  quote_version integer, scope_change_id uuid, gross_minor bigint
)
language sql stable set search_path = ''
as $$
  select j.id, r.id, r.owner_id, j.worker_id, q.id, q.version, c.id, coalesce(c.new_amount_minor, q.amount_minor)
  from public.service_jobs j
  join public.service_requests r on r.id = j.request_id and r.cancelled_at is null
  join public.service_quotes q on q.id = j.quote_id and q.request_id = r.id and q.accepted_by = r.owner_id
  left join lateral (
    select s.id, s.new_amount_minor from public.service_scope_changes s
    where s.job_id = j.id and s.decision = 'approved'
    order by s.sequence desc limit 1
  ) c on true
  where j.id = p_job and r.owner_id <> j.worker_id
    and case when j.stage = 'completed' then exists (
      select 1 from public.service_job_events e where e.job_id = j.id and e.event = 'accepted' and e.actor_id = r.owner_id
    ) else not p_completed and j.stage in ('assigned', 'en_route', 'arrived', 'working', 'paused', 'submitted') and exists (
      select 1 from public.service_job_events e where e.job_id = j.id and e.event = 'assigned' and e.actor_id = j.worker_id
    ) end
    and coalesce(c.new_amount_minor, q.amount_minor) between 1 and 9007199254740991
    and not exists (select 1 from nestscout_private.job_settlements s where s.request_id = r.id)
    and not exists (select 1 from public.service_deposit_intents i where i.request_id = r.id)
    and not exists (
      select 1 from public.service_cases s where s.job_id = j.id
        and not exists (select 1 from nestscout_private.service_case_resolutions x where x.case_id = s.id)
    );
$$;
