create function nestscout_private.worker_qualified(p_worker uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from nestscout_private.worker_qualifications q
    where q.user_id = p_worker and q.status = 'approved' and q.decided_by is not null and q.decided_at is not null);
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

do $migrate$
declare
  v_function record;
  v_definition text;
  v_rewritten text;
begin
  for v_function in
    select p.oid, p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'nestscout_private') and p.prokind = 'f'
      and p.prosrc like '%worker_dispatch_eligibility%'
      and p.proname not in ('worker_operationally_eligible', 'lock_current_worker', 'fixture_worker_dispatchable')
  loop
    v_definition := pg_get_functiondef(v_function.oid);
    v_rewritten := regexp_replace(v_definition,
      'exists \(\s*select 1 from public\.worker_access_grants g\s+join nestscout_private\.worker_dispatch_eligibility e on e\.user_id = g\.user_id\s+where g\.user_id = (\S+) and g\.status = ''active'' and e\.active and e\.basis = ''local_fixture''\s*\)',
      'nestscout_private.worker_operationally_eligible(\1)', 'g');
    v_rewritten := regexp_replace(v_rewritten,
      'join nestscout_private\.worker_dispatch_eligibility e on e\.user_id = p_worker and e\.active and e\.basis = ''local_fixture''',
      'join (select p_worker as user_id where nestscout_private.worker_operationally_eligible(p_worker)) e on true', 'g');
    if v_rewritten = v_definition or v_rewritten like '%worker_dispatch_eligibility%' then
      raise exception 'unhandled eligibility predicate in %', v_function.proname;
    end if;
    execute v_rewritten;
  end loop;
end
$migrate$;
