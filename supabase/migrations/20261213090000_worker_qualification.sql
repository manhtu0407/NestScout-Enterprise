create table nestscout_private.worker_qualifications (
  user_id uuid primary key references auth.users (id) on delete cascade,
  status text not null default 'incomplete'
    check (status in ('incomplete', 'pending_review', 'approved', 'rejected', 'suspended')),
  profile_version integer not null default 1 check (profile_version > 0),
  submitted_version integer check (submitted_version is null or submitted_version between 1 and profile_version),
  submitted_at timestamptz,
  decided_at timestamptz,
  decided_by uuid,
  reviewed boolean not null default false,
  grant_revoked boolean not null default false,
  reason text check (reason is null or char_length(reason) between 1 and 500),
  updated_at timestamptz not null default now(),
  check (not reviewed or status in ('approved', 'suspended')),
  check (status <> 'pending_review' or (submitted_version is not null and submitted_at is not null))
);

create table nestscout_private.worker_qualification_decisions (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references auth.users (id) on delete cascade,
  actor_id uuid,
  decision text not null
    check (decision in ('submitted', 'approved', 'rejected', 'correction_requested', 'suspended', 'reinstated', 'invalidated')),
  profile_version integer not null check (profile_version > 0),
  reason text check (reason is null or char_length(reason) between 1 and 500),
  created_at timestamptz not null default now()
);
create index worker_qualification_decisions_worker on nestscout_private.worker_qualification_decisions (worker_id, created_at desc);

create table nestscout_private.admin_qualification_grants (
  user_id uuid primary key references nestscout_private.admin_read_grants (user_id) on delete cascade,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  check (revoked_at is null or revoked_at >= granted_at)
);

alter table nestscout_private.worker_qualifications enable row level security;
alter table nestscout_private.worker_qualification_decisions enable row level security;
alter table nestscout_private.admin_qualification_grants enable row level security;
revoke all on table nestscout_private.worker_qualifications, nestscout_private.worker_qualification_decisions,
  nestscout_private.admin_qualification_grants from public, anon, authenticated, service_role;

create function nestscout_private.current_workspace_worker()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'false'
    and exists (select 1 from auth.users u where u.id = auth.uid()
      and (u.banned_until is null or u.banned_until <= statement_timestamp()));
$$;
revoke all on function nestscout_private.current_workspace_worker() from public, anon, authenticated;
grant execute on function nestscout_private.current_workspace_worker() to authenticated;

create function nestscout_private.lock_workspace_worker()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not nestscout_private.current_workspace_worker() then
    raise exception using errcode = '42501', message = 'worker unavailable';
  end if;
  return auth.uid();
end;
$$;
revoke all on function nestscout_private.lock_workspace_worker() from public, anon, authenticated;

create function nestscout_private.require_admin_qualification()
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform nestscout_private.require_admin_read();
  if not exists (select 1 from nestscout_private.admin_qualification_grants g
    where g.user_id = auth.uid() and g.revoked_at is null and g.granted_at <= statement_timestamp()) then
    raise exception using errcode = '42501', message = 'admin access required';
  end if;
  return auth.uid();
end;
$$;
revoke all on function nestscout_private.require_admin_qualification() from public, anon, authenticated, service_role;

create function nestscout_private.worker_qualification_status(p_worker uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select q.status from nestscout_private.worker_qualifications q where q.user_id = p_worker),
    (select case g.status when 'active' then 'approved' else 'suspended' end
      from public.worker_access_grants g where g.user_id = p_worker),
    'incomplete');
$$;
revoke all on function nestscout_private.worker_qualification_status(uuid) from public, anon, authenticated;

create function nestscout_private.revoke_worker_grant_for_qualification(p_worker uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.worker_access_grants set status = 'revoked', revoked_at = now() where user_id = p_worker and status = 'active';
  if found then
    update nestscout_private.worker_qualifications set grant_revoked = true where user_id = p_worker;
  end if;
end;
$$;
revoke all on function nestscout_private.revoke_worker_grant_for_qualification(uuid) from public, anon, authenticated, service_role;

create function nestscout_private.restore_worker_grant_for_qualification(p_worker uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from nestscout_private.worker_qualifications q where q.user_id = p_worker and q.grant_revoked) then
    update public.worker_access_grants set status = 'active', granted_at = now(), revoked_at = null where user_id = p_worker and status = 'revoked';
    update nestscout_private.worker_qualifications set grant_revoked = false where user_id = p_worker;
  end if;
  insert into public.worker_access_grants (user_id, status) values (p_worker, 'active') on conflict (user_id) do nothing;
end;
$$;
revoke all on function nestscout_private.restore_worker_grant_for_qualification(uuid) from public, anon, authenticated, service_role;

create function nestscout_private.invalidate_worker_qualification(p_worker uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row nestscout_private.worker_qualifications%rowtype;
begin
  perform 1 from public.worker_public_profiles p where p.worker_id = p_worker for update;
  select * into v_row from nestscout_private.worker_qualifications q where q.user_id = p_worker for update;
  if not found or not (v_row.status = 'pending_review' or (v_row.status = 'approved' and v_row.reviewed)) then
    return;
  end if;
  update nestscout_private.worker_qualifications
  set status = 'incomplete', submitted_version = null, submitted_at = null, reviewed = false, reason = p_reason, updated_at = now()
  where user_id = p_worker;
  insert into nestscout_private.worker_qualification_decisions (worker_id, decision, profile_version, reason)
  values (p_worker, 'invalidated', v_row.profile_version, p_reason);
  if v_row.status = 'approved' then
    perform nestscout_private.revoke_worker_grant_for_qualification(p_worker);
    update public.worker_public_profiles set accepting_jobs = false where worker_id = p_worker;
  end if;
end;
$$;
revoke all on function nestscout_private.invalidate_worker_qualification(uuid, text) from public, anon, authenticated, service_role;

create function nestscout_private.touch_worker_qualification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_worker uuid := case when tg_op = 'DELETE' then old.worker_id else new.worker_id end;
begin
  if not exists (select 1 from auth.users u where u.id = v_worker) then
    return null;
  end if;
  insert into nestscout_private.worker_qualifications (user_id, status)
  select v_worker, nestscout_private.worker_qualification_status(v_worker)
  where not exists (select 1 from nestscout_private.worker_qualifications e where e.user_id = v_worker)
  on conflict (user_id) do nothing;
  update nestscout_private.worker_qualifications
  set profile_version = profile_version + 1, updated_at = now()
  where user_id = v_worker;
  perform nestscout_private.invalidate_worker_qualification(v_worker, 'Profile changed; submit again for review');
  return null;
end;
$$;
revoke all on function nestscout_private.touch_worker_qualification() from public, anon, authenticated;

create trigger worker_profiles_touch_qualification
  after insert on public.worker_public_profiles
  for each row execute function nestscout_private.touch_worker_qualification();

create trigger worker_profiles_change_qualification
  after update of display_name, trade, area, experience_years, about, skills, service_areas, radius_km, service_ids
  on public.worker_public_profiles
  for each row
  when (old.display_name is distinct from new.display_name or old.trade is distinct from new.trade or old.area is distinct from new.area
    or old.experience_years is distinct from new.experience_years or old.about is distinct from new.about or old.skills is distinct from new.skills
    or old.service_areas is distinct from new.service_areas or old.radius_km is distinct from new.radius_km or old.service_ids is distinct from new.service_ids)
  execute function nestscout_private.touch_worker_qualification();

create trigger worker_documents_touch_qualification
  after insert or delete on public.worker_documents
  for each row execute function nestscout_private.touch_worker_qualification();

create trigger worker_certificates_touch_qualification
  after insert or delete on public.worker_certificates
  for each row execute function nestscout_private.touch_worker_qualification();

create or replace function nestscout_private.save_worker_profile(p_display_name text, p_trade text, p_area text, p_experience_years integer, p_about text, p_skills text[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_worker uuid;
  v_name text := btrim(coalesce(p_display_name, ''));
  v_trade text := btrim(coalesce(p_trade, ''));
  v_area text := btrim(coalesce(p_area, ''));
  v_about text := btrim(coalesce(p_about, ''));
  v_skills text[];
  v_id uuid;
begin
  v_worker := nestscout_private.lock_workspace_worker();
  if char_length(v_name) not between 1 and 80 or char_length(v_trade) not between 1 and 80 or char_length(v_area) not between 1 and 80
    or p_experience_years is null or p_experience_years not between 0 and 80 or char_length(v_about) > 600 or p_skills is null then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  select coalesce(array_agg(s.skill order by s.first_position), '{}') into v_skills
  from (select btrim(u.skill) as skill, min(u.idx) as first_position
    from unnest(p_skills) with ordinality as u(skill, idx) group by btrim(u.skill)) s;
  if cardinality(v_skills) > 12 or exists (select 1 from unnest(v_skills) as x(skill) where char_length(x.skill) not between 1 and 40) then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  insert into public.worker_public_profiles (worker_id, display_name, trade, area, experience_years, about, skills, service_areas, basis, accepting_jobs)
  values (v_worker, v_name, v_trade, v_area, p_experience_years, v_about, v_skills, array[v_area], 'worker_submitted', false)
  on conflict (worker_id) do update set display_name = excluded.display_name, trade = excluded.trade, area = excluded.area,
    experience_years = excluded.experience_years, about = excluded.about, skills = excluded.skills,
    service_areas = excluded.service_areas, basis = 'worker_submitted'
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function nestscout_private.save_worker_coverage(p_radius_km integer, p_service_ids text[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_worker uuid;
  v_services text[];
  v_id uuid;
begin
  v_worker := nestscout_private.lock_workspace_worker();
  if p_radius_km is null or p_radius_km not in (3, 5, 10) or p_service_ids is null
    or not (p_service_ids <@ array['electric', 'water', 'aircon', 'paint', 'sofa', 'other']::text[]) then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  select coalesce(array_agg(u.service_id order by u.service_id), '{}') into v_services from (select distinct x as service_id from unnest(p_service_ids) as x) u;
  update public.worker_public_profiles set radius_km = p_radius_km, service_ids = v_services where worker_id = v_worker returning id into v_id;
  if v_id is null then
    raise exception using errcode = '22023', message = 'profile required';
  end if;
  return v_id;
end;
$$;

create or replace function nestscout_private.add_worker_certificate(p_title text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_worker uuid;
  v_title text := btrim(coalesce(p_title, ''));
  v_id uuid;
begin
  v_worker := nestscout_private.lock_workspace_worker();
  if char_length(v_title) not between 1 and 80 then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('worker_certificates:' || v_worker::text, 0));
  select c.id into v_id from public.worker_certificates c where c.worker_id = v_worker and lower(c.title) = lower(v_title);
  if v_id is not null then
    return v_id;
  end if;
  if (select count(*) from public.worker_certificates c where c.worker_id = v_worker) >= 10 then
    raise exception using errcode = '22023', message = 'certificate limit';
  end if;
  insert into public.worker_certificates (worker_id, title) values (v_worker, v_title) returning id into v_id;
  return v_id;
end;
$$;

create or replace function nestscout_private.remove_worker_certificate(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_worker uuid;
begin
  v_worker := nestscout_private.lock_workspace_worker();
  if p_id is null then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  delete from public.worker_certificates where id = p_id and worker_id = v_worker;
  return p_id;
end;
$$;

create or replace function nestscout_private.add_worker_document(p_kind text, p_path text, p_title text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_worker uuid;
  v_title text := btrim(coalesce(p_title, ''));
  v_limit integer;
  v_id uuid;
begin
  v_worker := nestscout_private.lock_workspace_worker();
  if p_kind is null or p_kind not in ('identity', 'qualification', 'portfolio') or p_path is null
    or char_length(v_title) not between 1 and 80 or p_path not like v_worker::text || '/%' or p_path like v_worker::text || '/%/%' then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'worker-documents' and o.name = p_path) then
    raise exception using errcode = '22023', message = 'file not found';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('worker_documents:' || v_worker::text, 0));
  select d.id into v_id from public.worker_documents d where d.path = p_path;
  if v_id is not null then
    return v_id;
  end if;
  v_limit := case p_kind when 'identity' then 2 when 'qualification' then 10 else 6 end;
  if (select count(*) from public.worker_documents d where d.worker_id = v_worker and d.kind = p_kind) >= v_limit then
    raise exception using errcode = '22023', message = 'document limit';
  end if;
  insert into public.worker_documents (worker_id, kind, title, path) values (v_worker, p_kind, v_title, p_path) returning id into v_id;
  return v_id;
end;
$$;

create or replace function nestscout_private.remove_worker_document(p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_worker uuid;
  v_path text;
begin
  v_worker := nestscout_private.lock_workspace_worker();
  if p_id is null then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  delete from public.worker_documents where id = p_id and worker_id = v_worker returning path into v_path;
  return v_path;
end;
$$;

create or replace function nestscout_private.my_worker_profile()
returns table (
  profile_id uuid, display_name text, trade text, area text, experience_years integer, skills text[], about text, radius_km integer,
  accepting_jobs boolean, service_ids text[], listed boolean, certificates jsonb, review_count integer, rating_average numeric,
  completed_jobs integer, strengths jsonb, reviews jsonb, documents jsonb, missing_items text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not nestscout_private.current_workspace_worker() then
    raise exception using errcode = '42501', message = 'worker unavailable';
  end if;
  return query
  select p.id, p.display_name, p.trade, p.area, p.experience_years, p.skills, p.about, p.radius_km, p.accepting_jobs, p.service_ids, p.listed,
    coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'status', c.status) order by c.created_at, c.id)
      from public.worker_certificates c where c.worker_id = p.worker_id), '[]'::jsonb),
    (select count(*)::integer from public.worker_reviews r where r.profile_id = p.id),
    coalesce((select round(avg(r.rating), 1) from public.worker_reviews r where r.profile_id = p.id), 0),
    (select count(*)::integer from public.service_jobs j where j.worker_id = p.worker_id and j.stage = 'completed'),
    coalesce((select jsonb_agg(jsonb_build_object('label', t.tag, 'count', t.n) order by t.n desc, t.tag)
      from (select u.tag, count(*)::integer as n from public.worker_reviews r cross join lateral unnest(r.tags) as u(tag)
        where r.profile_id = p.id group by u.tag order by count(*) desc, u.tag limit 5) t), '[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'author', l.author_label, 'service', l.service_label,
        'text', l.body, 'created_at', l.created_at) order by l.created_at desc, l.id)
      from (select r.id, r.author_label, r.service_label, r.body, r.created_at from public.worker_reviews r
        where r.profile_id = p.id order by r.created_at desc, r.id limit 20) l), '[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'status', d.status, 'path', d.path) order by d.created_at, d.id)
      from public.worker_documents d where d.worker_id = p.worker_id), '[]'::jsonb),
    nestscout_private.worker_missing_items(p.worker_id)
  from public.worker_public_profiles p
  where p.worker_id = auth.uid();
end;
$$;

drop policy worker_documents_select_owner on storage.objects;
drop policy worker_documents_insert_owner on storage.objects;
drop policy worker_documents_delete_owner on storage.objects;

create policy worker_documents_select_owner on storage.objects
  for select to authenticated
  using (bucket_id = 'worker-documents' and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select nestscout_private.current_workspace_worker()));

create policy worker_documents_insert_owner on storage.objects
  for insert to authenticated
  with check (bucket_id = 'worker-documents' and (storage.foldername(name))[1] = (select auth.uid())::text
    and array_length(storage.foldername(name), 1) = 1
    and (select nestscout_private.current_workspace_worker()));

create policy worker_documents_delete_owner on storage.objects
  for delete to authenticated
  using (bucket_id = 'worker-documents' and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select nestscout_private.current_workspace_worker())
    and not exists (select 1 from public.worker_documents d where d.path = storage.objects.name));

create function nestscout_private.admin_can_review_qualifications()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform nestscout_private.require_admin_qualification();
  return true;
exception when insufficient_privilege then
  return false;
end;
$$;
revoke all on function nestscout_private.admin_can_review_qualifications() from public, anon, authenticated;
grant execute on function nestscout_private.admin_can_review_qualifications() to authenticated;

create policy worker_documents_select_admin_review on storage.objects
  for select to authenticated
  using (bucket_id = 'worker-documents' and (select nestscout_private.admin_can_review_qualifications()));

create function nestscout_private.my_worker_qualification()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_worker uuid;
  v_row nestscout_private.worker_qualifications%rowtype;
  v_status text;
  v_missing text[];
begin
  v_worker := nestscout_private.lock_workspace_worker();
  select * into v_row from nestscout_private.worker_qualifications q where q.user_id = v_worker;
  v_status := nestscout_private.worker_qualification_status(v_worker);
  v_missing := nestscout_private.worker_missing_items(v_worker);
  return jsonb_build_object(
    'status', v_status,
    'reason', case when v_status in ('rejected', 'incomplete', 'suspended') then v_row.reason end,
    'profile_version', coalesce(v_row.profile_version, 1),
    'submitted_at', v_row.submitted_at,
    'decided_at', v_row.decided_at,
    'missing_items', to_jsonb(v_missing),
    'can_submit', v_status in ('incomplete', 'rejected') and cardinality(v_missing) = 0,
    'work_available', v_status = 'approved' and exists (select 1 from public.worker_access_grants g
      where g.user_id = v_worker and g.status = 'active') and nestscout_private.current_worker_eligible());
end;
$$;
revoke all on function nestscout_private.my_worker_qualification() from public, anon, authenticated;
grant execute on function nestscout_private.my_worker_qualification() to authenticated;

create function nestscout_private.submit_worker_qualification()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_worker uuid;
  v_row nestscout_private.worker_qualifications%rowtype;
begin
  v_worker := nestscout_private.lock_workspace_worker();
  insert into nestscout_private.worker_qualifications (user_id, status)
  select v_worker, nestscout_private.worker_qualification_status(v_worker)
  where not exists (select 1 from nestscout_private.worker_qualifications e where e.user_id = v_worker)
  on conflict (user_id) do nothing;
  select * into v_row from nestscout_private.worker_qualifications q where q.user_id = v_worker for update;
  if v_row.status not in ('incomplete', 'rejected') then
    raise exception using errcode = '22023', message = 'submission not allowed';
  end if;
  if cardinality(nestscout_private.worker_missing_items(v_worker)) > 0 then
    raise exception using errcode = '22023', message = 'profile incomplete';
  end if;
  update nestscout_private.worker_qualifications
  set status = 'pending_review', submitted_version = profile_version, submitted_at = now(), decided_at = null, decided_by = null,
    reason = null, updated_at = now()
  where user_id = v_worker;
  insert into nestscout_private.worker_qualification_decisions (worker_id, actor_id, decision, profile_version)
  values (v_worker, v_worker, 'submitted', v_row.profile_version);
  return nestscout_private.my_worker_qualification();
end;
$$;
revoke all on function nestscout_private.submit_worker_qualification() from public, anon, authenticated;
grant execute on function nestscout_private.submit_worker_qualification() to authenticated;

create function nestscout_private.admin_worker_qualifications(p_status text, p_offset integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_total integer;
begin
  perform nestscout_private.require_admin_qualification();
  if p_status is null or p_status not in ('pending_review', 'approved', 'rejected', 'suspended', 'incomplete') or p_offset is null or p_offset < 0 then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  select count(*)::integer into v_total from nestscout_private.worker_qualifications w where w.status = p_status;
  return jsonb_build_object(
    'total', v_total,
    'next_offset', case when p_offset + 50 < v_total then p_offset + 50 end,
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'worker_id', q.user_id, 'display_name', p.display_name, 'trade', p.trade, 'area', p.area, 'status', q.status,
        'profile_version', q.profile_version, 'submitted_version', q.submitted_version, 'submitted_at', q.submitted_at,
        'reason', q.reason) order by q.submitted_at nulls last, q.user_id)
      from (select * from nestscout_private.worker_qualifications w where w.status = p_status
        order by w.submitted_at nulls last, w.user_id limit 50 offset p_offset) q
      left join public.worker_public_profiles p on p.worker_id = q.user_id), '[]'::jsonb));
end;
$$;

create function nestscout_private.admin_worker_qualification_detail(p_worker uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row nestscout_private.worker_qualifications%rowtype;
begin
  perform nestscout_private.require_admin_qualification();
  select * into v_row from nestscout_private.worker_qualifications q where q.user_id = p_worker;
  if not found then
    raise exception using errcode = 'P0002', message = 'not found';
  end if;
  return jsonb_build_object(
    'worker_id', p_worker,
    'status', v_row.status,
    'profile_version', v_row.profile_version,
    'submitted_version', v_row.submitted_version,
    'submitted_at', v_row.submitted_at,
    'reason', v_row.reason,
    'profile', (select jsonb_build_object('display_name', p.display_name, 'trade', p.trade, 'area', p.area,
        'experience_years', p.experience_years, 'about', p.about, 'skills', p.skills, 'service_ids', p.service_ids,
        'radius_km', p.radius_km) from public.worker_public_profiles p where p.worker_id = p_worker),
    'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'title', d.title,
        'status', d.status, 'path', d.path) order by d.created_at, d.id) from public.worker_documents d where d.worker_id = p_worker), '[]'::jsonb),
    'certificates', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'status', c.status)
        order by c.created_at, c.id) from public.worker_certificates c where c.worker_id = p_worker), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('decision', d.decision, 'profile_version', d.profile_version,
        'reason', d.reason, 'actor_id', d.actor_id, 'created_at', d.created_at) order by d.created_at desc, d.id)
      from nestscout_private.worker_qualification_decisions d where d.worker_id = p_worker), '[]'::jsonb));
end;
$$;

create function nestscout_private.admin_decide_worker_qualification(p_worker uuid, p_version integer, p_decision text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_row nestscout_private.worker_qualifications%rowtype;
  v_status text;
  v_next text;
  v_logged text;
begin
  v_actor := nestscout_private.require_admin_qualification();
  if p_worker is null or p_version is null or p_decision is null
    or p_decision not in ('approve', 'reject', 'request_correction', 'suspend', 'reinstate')
    or (v_reason is not null and char_length(v_reason) > 500)
    or (p_decision not in ('approve') and v_reason is null) then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  if p_worker = v_actor then
    raise exception using errcode = '42501', message = 'self review not allowed';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_worker) then
    raise exception using errcode = 'P0002', message = 'not found';
  end if;
  insert into nestscout_private.worker_qualifications (user_id, status)
  select p_worker, nestscout_private.worker_qualification_status(p_worker)
  where not exists (select 1 from nestscout_private.worker_qualifications e where e.user_id = p_worker)
  on conflict (user_id) do nothing;
  perform 1 from public.worker_public_profiles p where p.worker_id = p_worker for update;
  select * into v_row from nestscout_private.worker_qualifications q where q.user_id = p_worker for update;
  v_status := v_row.status;
  if not ((v_status = 'approved' and p_decision = 'suspend')
    or (v_status = 'suspended' and p_decision in ('reinstate', 'request_correction'))
    or (v_status = 'pending_review' and p_decision in ('approve', 'reject', 'request_correction'))) then
    raise exception using errcode = '22023', message = 'decision not allowed';
  end if;
  if p_decision in ('approve', 'reject', 'request_correction', 'reinstate') and v_status <> 'approved' then
    if p_version <> v_row.profile_version or (v_status = 'pending_review' and p_version <> v_row.submitted_version) then
      raise exception using errcode = '22023', message = 'stale submission';
    end if;
  end if;
  if p_decision in ('approve', 'reinstate') and cardinality(nestscout_private.worker_missing_items(p_worker)) > 0 then
    raise exception using errcode = '22023', message = 'profile incomplete';
  end if;
  v_next := case p_decision when 'approve' then 'approved' when 'reinstate' then 'approved' when 'reject' then 'rejected'
    when 'suspend' then 'suspended' else 'incomplete' end;
  v_logged := case p_decision when 'approve' then 'approved' when 'reinstate' then 'reinstated' when 'reject' then 'rejected'
    when 'suspend' then 'suspended' else 'correction_requested' end;
  update nestscout_private.worker_qualifications
  set status = v_next, decided_at = now(), decided_by = v_actor, reason = v_reason, updated_at = now(),
    reviewed = (v_next in ('approved', 'suspended') and (v_next = 'approved' or reviewed))
  where user_id = p_worker;
  if v_next = 'approved' then
    perform nestscout_private.restore_worker_grant_for_qualification(p_worker);
  elsif v_next = 'suspended' then
    perform nestscout_private.revoke_worker_grant_for_qualification(p_worker);
    update public.worker_public_profiles set accepting_jobs = false where worker_id = p_worker;
  end if;
  insert into nestscout_private.worker_qualification_decisions (worker_id, actor_id, decision, profile_version, reason)
  values (p_worker, v_actor, v_logged, v_row.profile_version, v_reason);
  return jsonb_build_object('status', v_next);
end;
$$;

revoke all on function nestscout_private.admin_worker_qualifications(text, integer), nestscout_private.admin_worker_qualification_detail(uuid),
  nestscout_private.admin_decide_worker_qualification(uuid, integer, text, text) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.admin_worker_qualifications(text, integer), nestscout_private.admin_worker_qualification_detail(uuid),
  nestscout_private.admin_decide_worker_qualification(uuid, integer, text, text) to authenticated;

create function public.my_worker_qualification()
returns jsonb language sql stable security invoker set search_path = ''
as $$ select nestscout_private.my_worker_qualification(); $$;

create function public.submit_worker_qualification()
returns jsonb language sql volatile security invoker set search_path = ''
as $$ select nestscout_private.submit_worker_qualification(); $$;

create function public.admin_worker_qualifications(p_status text, p_offset integer)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select nestscout_private.admin_worker_qualifications(p_status, p_offset); $$;

create function public.admin_worker_qualification_detail(p_worker uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select nestscout_private.admin_worker_qualification_detail(p_worker); $$;

create function public.admin_decide_worker_qualification(p_worker uuid, p_version integer, p_decision text, p_reason text)
returns jsonb language sql volatile security invoker set search_path = ''
as $$ select nestscout_private.admin_decide_worker_qualification(p_worker, p_version, p_decision, p_reason); $$;

revoke all on function public.my_worker_qualification(), public.submit_worker_qualification(),
  public.admin_worker_qualifications(text, integer), public.admin_worker_qualification_detail(uuid),
  public.admin_decide_worker_qualification(uuid, integer, text, text) from public, anon, authenticated;
grant execute on function public.my_worker_qualification(), public.submit_worker_qualification(),
  public.admin_worker_qualifications(text, integer), public.admin_worker_qualification_detail(uuid),
  public.admin_decide_worker_qualification(uuid, integer, text, text) to authenticated;
