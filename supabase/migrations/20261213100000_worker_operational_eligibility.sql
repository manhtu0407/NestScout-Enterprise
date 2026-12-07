create function nestscout_private.worker_qualified(p_worker uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from nestscout_private.worker_qualifications q
    where q.user_id = p_worker and q.status = 'approved' and q.reviewed);
$$;
revoke all on function nestscout_private.worker_qualified(uuid) from public, anon, authenticated;

create function nestscout_private.worker_operationally_eligible(p_worker uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.worker_access_grants g
      join auth.users u on u.id = g.user_id
    where g.user_id = p_worker and g.status = 'active' and not u.is_anonymous
      and (u.banned_until is null or u.banned_until <= statement_timestamp())
      and (
        exists (select 1 from nestscout_private.worker_dispatch_eligibility e
          where e.user_id = g.user_id and e.active and e.basis = 'local_fixture')
        or (nestscout_private.worker_qualified(g.user_id)
          and exists (select 1 from public.worker_public_profiles p
            where p.worker_id = g.user_id and cardinality(p.service_ids) > 0)
          and cardinality(nestscout_private.worker_missing_items(g.user_id)) = 0)));
$$;
revoke all on function nestscout_private.worker_operationally_eligible(uuid) from public, anon, authenticated;

create or replace function nestscout_private.lock_current_worker()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_worker uuid := auth.uid();
begin
  if v_worker is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'worker unavailable';
  end if;
  perform 1 from public.worker_public_profiles p where p.worker_id = v_worker for update;
  perform 1 from nestscout_private.worker_qualifications q where q.user_id = v_worker for share;
  perform 1 from public.worker_access_grants g where g.user_id = v_worker and g.status = 'active' for share;
  if not found then
    raise exception using errcode = '42501', message = 'worker unavailable';
  end if;
  perform 1 from nestscout_private.worker_dispatch_eligibility e where e.user_id = v_worker for share;
  if not nestscout_private.worker_operationally_eligible(v_worker) then
    raise exception using errcode = '42501', message = 'worker unavailable';
  end if;
  return v_worker;
end;
$$;

create or replace function nestscout_private.fixture_worker_dispatchable(p_worker uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select nestscout_private.worker_operationally_eligible(p_worker)
    and exists (select 1 from public.worker_public_profiles p
      where p.worker_id = p_worker and p.accepting_jobs
        and cardinality(array_remove(nestscout_private.worker_missing_items(p_worker),
          case when nestscout_private.worker_qualified(p_worker) then null else 'identity' end)) = 0);
$$;

create or replace function nestscout_private.consent_service_resume(p_job_id uuid, p_version integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_job public.service_jobs%rowtype;
  v_pause public.service_job_pauses%rowtype;
  v_open boolean;
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'job unavailable';
  end if;
  select j.* into v_job from public.service_jobs j join public.service_requests r on r.id = j.request_id
    where j.id = p_job_id and r.owner_id = v_owner for update of j;
  if not found then raise exception using errcode = '42501', message = 'job unavailable'; end if;
  if p_version is not null and exists (select 1 from public.service_job_events e where e.job_id = p_job_id
    and e.version = p_version + 1 and e.actor_id = v_owner and e.event = 'resumed') then
    return p_version + 1;
  end if;
  if v_job.version is distinct from p_version then raise exception using errcode = '40001', message = 'stale job'; end if;
  select * into v_pause from public.service_job_pauses p where p.job_id = p_job_id and p.resumed_at is null for update;
  v_open := found;
  if v_job.stage <> 'paused' or not v_open or (v_pause.category <> 'ordinary_interruption' and (v_pause.category <> 'safety_concern' or v_pause.cleared_at is null))
    or v_pause.resume_requested_at is null or v_pause.resume_requested_from_version + 1 <> v_job.version then
    raise exception using errcode = '22023', message = 'invalid transition';
  end if;
  if nestscout_private.job_has_dispute(p_job_id) then
    raise exception using errcode = '22023', message = 'dispute hold';
  end if;
  if not nestscout_private.worker_operationally_eligible(v_job.worker_id) then
    raise exception using errcode = '42501', message = 'worker unavailable';
  end if;
  update public.service_job_pauses set resumed_by = v_owner, resumed_from_version = p_version,
    resumed_at = clock_timestamp() where id = v_pause.id;
  update public.service_jobs set stage = v_pause.prior_stage, version = version + 1 where id = p_job_id;
  insert into public.service_job_events (job_id, actor_id, event, version) values (p_job_id, v_owner, 'resumed', v_job.version + 1);
  return v_job.version + 1;
end;
$$;

create or replace function nestscout_private.current_worker_eligible()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'false'
    and nestscout_private.worker_operationally_eligible(auth.uid());
$$;

create or replace function nestscout_private.finance_debt_repayment_basis(p_worker uuid)
returns table(policy_version bigint, run_scope text, expires_at timestamp with time zone, outstanding bigint)
language sql
stable
set search_path = ''
as $$
  select p.version, p.test_run, p.test_expires_at, sum(d.outstanding)::bigint
  from nestscout_private.finance_policy_for_actor(p_worker, null) p
  join public.worker_access_grants g on g.user_id = p_worker and g.status = 'active'
  cross join lateral nestscout_private.finance_open_debts(p_worker) d
  join nestscout_private.finance_orders o on o.job_id = d.job_id
  join nestscout_private.finance_policy_versions debt_policy on debt_policy.version = o.policy_version
    and debt_policy.test_run = p.test_run
  where p.policy_revision = 2 and p.test_run is not null and nestscout_private.worker_operationally_eligible(p_worker)
  group by p.version, p.test_run, p.test_expires_at;
$$;

create or replace function nestscout_private.finance_debt_repayment_context(p_worker uuid, p_reference uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('scope', p.test_run, 'amount', i.amount_minor::text)
  from nestscout_private.finance_debt_repayment_intents i
  join nestscout_private.finance_policy_versions pinned on pinned.version = i.policy_version
  join nestscout_private.finance_policy_for_actor(p_worker, null) p on p.test_run = pinned.test_run and p.policy_revision = 2
  join public.worker_access_grants g on g.user_id = p_worker and g.status = 'active'
  where i.worker_id = p_worker and i.reference = p_reference and nestscout_private.worker_operationally_eligible(p_worker);
$$;

create or replace function nestscout_private.kael_worker_dispatchable(p_worker uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select nestscout_private.worker_operationally_eligible(p_worker);
$$;

create or replace function nestscout_private.set_worker_accepting(p_accepting boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_worker uuid;
  v_id uuid;
  v_missing text[];
begin
  v_worker := nestscout_private.lock_current_worker();
  if p_accepting is null then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  if p_accepting then
    v_missing := nestscout_private.worker_missing_items(v_worker);
    if cardinality(v_missing) > 0 and not (
      cardinality(array_remove(v_missing, 'identity')) = 0
      and nestscout_private.worker_operationally_eligible(v_worker)
    ) then
      raise exception using errcode = '22023', message = 'profile incomplete';
    end if;
  end if;
  update public.worker_public_profiles set accepting_jobs = p_accepting where worker_id = v_worker returning id into v_id;
  if v_id is null then
    raise exception using errcode = '22023', message = 'profile required';
  end if;
  return p_accepting;
end;
$$;
