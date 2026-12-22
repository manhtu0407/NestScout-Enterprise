alter table public.worker_public_profiles
  drop constraint worker_public_profiles_service_ids_check,
  add constraint worker_public_profiles_service_ids_check
    check (cardinality(service_ids) <= 8 and service_ids <@ array['electric', 'water', 'aircon', 'house-cleaning', 'sofa', 'minor-repair', 'other', 'paint']::text[]);

alter table public.service_requests
  drop constraint service_requests_service_id_check,
  add constraint service_requests_service_id_check
    check (service_id is null or service_id in ('electric', 'water', 'aircon', 'house-cleaning', 'sofa', 'minor-repair', 'other', 'paint'));

alter table nestscout_private.fixture_service_prices
  drop constraint fixture_service_prices_service_id_check,
  add constraint fixture_service_prices_service_id_check
    check (service_id in ('electric', 'water', 'aircon', 'house-cleaning', 'sofa', 'minor-repair', 'other', 'paint'));

insert into nestscout_private.fixture_service_prices (service_id, scope, amount_minor) values
  ('house-cleaning', 'Công khảo sát tại chỗ và báo phương án vệ sinh nhà. Chưa gồm vật tư và hạng mục phát sinh.', 250000),
  ('minor-repair', 'Công khảo sát tại chỗ và báo phương án lắp đặt hoặc sửa chữa nhỏ. Chưa gồm vật tư và hạng mục phát sinh.', 250000);

create or replace function public.submit_service_request(p_submission_key uuid, p_description text, p_location text default '', p_service_id text default null)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_id uuid;
  v_description text;
  v_location text;
  v_service text;
  v_new_location text := btrim(coalesce(p_location, ''));
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if p_submission_key is null or p_description is null
    or char_length(btrim(p_description)) not between 1 and 4000 or char_length(v_new_location) > 200
    or (p_service_id is not null and p_service_id not in ('electric', 'water', 'aircon', 'house-cleaning', 'sofa', 'minor-repair', 'other', 'paint')) then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;

  insert into public.service_requests (submission_key, description, location, service_id)
  values (p_submission_key, btrim(p_description), v_new_location, p_service_id)
  on conflict (owner_id, submission_key) do nothing
  returning id into v_id;

  if v_id is null then
    select id, description, location, service_id into v_id, v_description, v_location, v_service
    from public.service_requests
    where owner_id = v_owner and submission_key = p_submission_key;
    if v_description is distinct from btrim(p_description) or v_location is distinct from v_new_location
      or v_service is distinct from p_service_id then
      raise exception using errcode = '22023', message = 'submission key conflict';
    end if;
  end if;
  return v_id;
end;
$$;

create or replace function nestscout_private.set_request_service(p_request_id uuid, p_service_id text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_request public.service_requests%rowtype;
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if p_service_id is null or p_service_id not in ('electric', 'water', 'aircon', 'house-cleaning', 'sofa', 'minor-repair', 'other', 'paint') then
    raise exception using errcode = '22023', message = 'invalid service';
  end if;
  select * into v_request from public.service_requests r where r.id = p_request_id and r.owner_id = v_owner for update;
  if not found then
    raise exception using errcode = '42501', message = 'request unavailable';
  end if;
  if v_request.cancelled_at is not null then
    raise exception using errcode = '22023', message = 'request cancelled';
  end if;
  if exists (select 1 from public.service_jobs j where j.request_id = p_request_id) then
    raise exception using errcode = '40001', message = 'already assigned';
  end if;
  if v_request.service_id is not null then
    if v_request.service_id = p_service_id then
      return p_service_id;
    end if;
    raise exception using errcode = '22023', message = 'service already set';
  end if;
  update public.service_requests set service_id = p_service_id where id = p_request_id;
  return p_service_id;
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
    or not (p_service_ids <@ array['electric', 'water', 'aircon', 'house-cleaning', 'sofa', 'minor-repair', 'other', 'paint']::text[]) then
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

alter table public.worker_public_profiles disable trigger worker_profiles_change_qualification;

update public.worker_public_profiles p
set service_ids = (
  select array_agg(distinct s.service_id order by s.service_id)
  from (
    select unnest(p.service_ids) as service_id
    union all select 'minor-repair'
    union all select 'house-cleaning' where 'other' = any (p.service_ids)
  ) s
)
where p.service_ids && array['other', 'paint']::text[];

alter table public.worker_public_profiles enable trigger worker_profiles_change_qualification;
