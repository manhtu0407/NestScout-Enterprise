create table public.service_areas (
  code text primary key check (code ~ '^hcm-[a-z0-9-]{1,30}$'),
  label text not null unique check (char_length(label) between 1 and 40),
  position smallint not null unique check (position > 0)
);
alter table public.service_areas enable row level security;
revoke all on public.service_areas from public, anon, authenticated;
grant select on public.service_areas to authenticated;
create policy service_areas_select_signed_in on public.service_areas for select to authenticated using (true);
insert into public.service_areas (code, label, position) values
  ('hcm-quan-1', 'Quận 1', 1), ('hcm-quan-2', 'Quận 2', 2), ('hcm-quan-3', 'Quận 3', 3), ('hcm-quan-4', 'Quận 4', 4),
  ('hcm-quan-5', 'Quận 5', 5), ('hcm-quan-6', 'Quận 6', 6), ('hcm-quan-7', 'Quận 7', 7), ('hcm-quan-8', 'Quận 8', 8),
  ('hcm-quan-9', 'Quận 9', 9), ('hcm-quan-10', 'Quận 10', 10), ('hcm-quan-11', 'Quận 11', 11), ('hcm-quan-12', 'Quận 12', 12),
  ('hcm-binh-tan', 'Bình Tân', 13), ('hcm-binh-thanh', 'Bình Thạnh', 14), ('hcm-go-vap', 'Gò Vấp', 15),
  ('hcm-phu-nhuan', 'Phú Nhuận', 16), ('hcm-tan-binh', 'Tân Bình', 17), ('hcm-tan-phu', 'Tân Phú', 18), ('hcm-thu-duc', 'Thủ Đức', 19),
  ('hcm-binh-chanh', 'Bình Chánh', 20), ('hcm-can-gio', 'Cần Giờ', 21), ('hcm-cu-chi', 'Củ Chi', 22), ('hcm-hoc-mon', 'Hóc Môn', 23),
  ('hcm-nha-be', 'Nhà Bè', 24);

alter table public.service_requests add column area_code text references public.service_areas(code);
create index service_requests_area_code on public.service_requests (area_code) where area_code is not null;
alter table public.worker_public_profiles add column area_codes text[] not null default '{}'
  constraint worker_public_profiles_area_codes_limit check (cardinality(area_codes) <= 40 and array_position(area_codes, null) is null);

create table nestscout_private.request_coordinates (
  request_id uuid primary key references public.service_requests(id) on delete cascade,
  latitude numeric(6,3) not null check (latitude between 10.3 and 11.2),
  longitude numeric(6,3) not null check (longitude between 106.3 and 107.1),
  created_at timestamptz not null default clock_timestamp()
);
create table nestscout_private.worker_coordinates (
  worker_id uuid primary key references auth.users(id) on delete cascade,
  latitude numeric(6,3) not null check (latitude between 10.3 and 11.2),
  longitude numeric(6,3) not null check (longitude between 106.3 and 107.1),
  updated_at timestamptz not null default clock_timestamp()
);
alter table nestscout_private.request_coordinates enable row level security;
alter table nestscout_private.worker_coordinates enable row level security;
revoke all on nestscout_private.request_coordinates, nestscout_private.worker_coordinates from public, anon, authenticated, service_role;

create function nestscout_private.worker_covers_request(p_worker uuid, p_request uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_request is null or coalesce((
    select (r.area_code is null or cardinality(p.area_codes) = 0 or r.area_code = any (p.area_codes))
      and (rc.request_id is null or wc.worker_id is null or 12742 * asin(least(1, sqrt(
        power(sin(radians((rc.latitude - wc.latitude)::double precision) / 2), 2)
        + cos(radians(wc.latitude::double precision)) * cos(radians(rc.latitude::double precision))
          * power(sin(radians((rc.longitude - wc.longitude)::double precision) / 2), 2)))) <= p.radius_km)
    from public.service_requests r
    join public.worker_public_profiles p on p.worker_id = p_worker
    left join nestscout_private.request_coordinates rc on rc.request_id = r.id
    left join nestscout_private.worker_coordinates wc on wc.worker_id = p_worker
    where r.id = p_request), false);
$$;
revoke all on function nestscout_private.worker_covers_request(uuid, uuid) from public;

create table nestscout_private.prepared_request_places (
  owner_id uuid not null references auth.users(id) on delete cascade,
  submission_key uuid not null,
  area_code text not null references public.service_areas(code),
  latitude numeric(6,3) check (latitude between 10.3 and 11.2),
  longitude numeric(6,3) check (longitude between 106.3 and 107.1),
  created_at timestamptz not null default clock_timestamp(),
  primary key (owner_id, submission_key),
  constraint prepared_request_places_position_complete check ((latitude is null) = (longitude is null))
);
alter table nestscout_private.prepared_request_places enable row level security;
revoke all on nestscout_private.prepared_request_places from public, anon, authenticated, service_role;

create function nestscout_private.prepare_request_place(p_submission_key uuid, p_area_code text, p_latitude double precision, p_longitude double precision)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if p_submission_key is null or p_area_code is null or not exists (select 1 from public.service_areas a where a.code = p_area_code)
    or (p_latitude is null) <> (p_longitude is null)
    or (p_latitude is not null and (p_latitude not between 10.3 and 11.2 or p_longitude not between 106.3 and 107.1)) then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  if exists (select 1 from public.service_requests r where r.owner_id = v_owner and r.submission_key = p_submission_key) then
    return false;
  end if;
  insert into nestscout_private.prepared_request_places (owner_id, submission_key, area_code, latitude, longitude)
    values (v_owner, p_submission_key, p_area_code, round(p_latitude::numeric, 3), round(p_longitude::numeric, 3))
    on conflict (owner_id, submission_key) do update
      set area_code = excluded.area_code, latitude = excluded.latitude, longitude = excluded.longitude, created_at = clock_timestamp();
  delete from nestscout_private.prepared_request_places p where p.owner_id = v_owner and p.submission_key in (
    select o.submission_key from nestscout_private.prepared_request_places o where o.owner_id = v_owner order by o.created_at desc offset 10);
  return true;
end;
$$;
create function public.prepare_request_place(p_submission_key uuid, p_area_code text,
  p_latitude double precision default null, p_longitude double precision default null)
returns boolean
language sql security invoker set search_path = ''
as $$ select nestscout_private.prepare_request_place(p_submission_key, p_area_code, p_latitude, p_longitude); $$;

create function nestscout_private.take_prepared_request_area()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.area_code is null then
    select p.area_code into new.area_code from nestscout_private.prepared_request_places p
      where p.owner_id = new.owner_id and p.submission_key = new.submission_key;
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.take_prepared_request_area() from public;
create trigger service_requests_area before insert on public.service_requests
  for each row execute function nestscout_private.take_prepared_request_area();

create function nestscout_private.keep_prepared_request_position()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_place nestscout_private.prepared_request_places%rowtype;
begin
  delete from nestscout_private.prepared_request_places p
    where p.owner_id = new.owner_id and p.submission_key = new.submission_key returning * into v_place;
  if v_place.latitude is not null then
    insert into nestscout_private.request_coordinates (request_id, latitude, longitude) values (new.id, v_place.latitude, v_place.longitude);
  end if;
  return null;
end;
$$;
revoke all on function nestscout_private.keep_prepared_request_position() from public;
create trigger service_requests_area_position after insert on public.service_requests
  for each row execute function nestscout_private.keep_prepared_request_position();

create function nestscout_private.my_work_areas()
returns table(area_codes text[], located_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not nestscout_private.current_workspace_worker() then
    raise exception using errcode = '42501', message = 'worker unavailable';
  end if;
  return query select p.area_codes, c.updated_at from public.worker_public_profiles p
    left join nestscout_private.worker_coordinates c on c.worker_id = p.worker_id where p.worker_id = auth.uid();
end;
$$;
create function public.my_work_areas()
returns table(area_codes text[], located_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from nestscout_private.my_work_areas(); $$;

create function nestscout_private.save_work_areas(p_area_codes text[])
returns text[]
language plpgsql security definer set search_path = ''
as $$
declare
  v_worker uuid := nestscout_private.lock_workspace_worker();
  v_codes text[];
begin
  select array_agg(a.code order by a.position) into v_codes from public.service_areas a where a.code = any (p_area_codes);
  if v_codes is null or cardinality(v_codes) <> cardinality(p_area_codes) then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  update public.worker_public_profiles p set area_codes = v_codes where p.worker_id = v_worker;
  if not found then
    raise exception using errcode = '22023', message = 'profile required';
  end if;
  return v_codes;
end;
$$;
create function public.save_work_areas(p_area_codes text[])
returns text[]
language sql security invoker set search_path = ''
as $$ select nestscout_private.save_work_areas(p_area_codes); $$;

create function nestscout_private.save_work_location(p_latitude double precision, p_longitude double precision)
returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  v_worker uuid := nestscout_private.lock_workspace_worker();
  v_saved timestamptz;
begin
  if p_latitude is null or p_longitude is null or p_latitude not between 10.3 and 11.2 or p_longitude not between 106.3 and 107.1 then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  perform 1 from public.worker_public_profiles p where p.worker_id = v_worker for update;
  if not found then
    raise exception using errcode = '22023', message = 'profile required';
  end if;
  insert into nestscout_private.worker_coordinates (worker_id, latitude, longitude)
    values (v_worker, round(p_latitude::numeric, 3), round(p_longitude::numeric, 3))
    on conflict (worker_id) do update set latitude = excluded.latitude, longitude = excluded.longitude, updated_at = clock_timestamp()
    returning updated_at into v_saved;
  return v_saved;
end;
$$;
create function public.save_work_location(p_latitude double precision, p_longitude double precision)
returns timestamptz
language sql security invoker set search_path = ''
as $$ select nestscout_private.save_work_location(p_latitude, p_longitude); $$;

create function nestscout_private.forget_my_locations()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_requests integer;
  v_worker integer;
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  delete from nestscout_private.request_coordinates c using public.service_requests r where r.id = c.request_id and r.owner_id = v_owner;
  get diagnostics v_requests = row_count;
  update nestscout_private.prepared_request_places p set latitude = null, longitude = null where p.owner_id = v_owner;
  delete from nestscout_private.worker_coordinates c where c.worker_id = v_owner;
  get diagnostics v_worker = row_count;
  return v_requests + v_worker;
end;
$$;
create function public.forget_my_locations()
returns integer
language sql security invoker set search_path = ''
as $$ select nestscout_private.forget_my_locations(); $$;

create function nestscout_private.purge_request_coordinates()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from nestscout_private.prepared_request_places p where p.created_at <= clock_timestamp() - interval '1 day';
  delete from nestscout_private.request_coordinates c using public.service_requests r
  where r.id = c.request_id and (
    r.cancelled_at <= clock_timestamp() - interval '30 days'
    or exists (select 1 from public.service_jobs j where j.request_id = r.id and j.stage = 'completed'
      and coalesce((select max(e.created_at) from public.service_job_events e where e.job_id = j.id), j.created_at) <= clock_timestamp() - interval '30 days')
    or (c.created_at <= clock_timestamp() - interval '90 days' and not exists (select 1 from public.service_jobs j where j.request_id = r.id)));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function nestscout_private.purge_request_coordinates() from public;

create function nestscout_private.schedule_request_coordinate_purge()
returns text
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_extension e where e.extname = 'pg_cron') then
    return 'pg_cron not installed';
  end if;
  execute 'select cron.unschedule(j.jobid) from cron.job j where j.jobname = ''nestscout-request-coordinate-purge''';
  execute 'select cron.schedule(''nestscout-request-coordinate-purge'', ''17 19 * * *'', ''select nestscout_private.purge_request_coordinates()'')';
  return 'scheduled';
end;
$$;
revoke all on function nestscout_private.schedule_request_coordinate_purge() from public;
select nestscout_private.schedule_request_coordinate_purge();

CREATE OR REPLACE FUNCTION nestscout_private.dispatch_request(p_request_id uuid, p_quote_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_settings nestscout_private.auto_dispatch_settings%rowtype;
  v_request public.service_requests%rowtype;
  v_round integer;
  v_worker uuid;
  v_signer uuid;
  v_handoff boolean := p_reason <> 'quote_accepted';
  v_basis text;
  v_invitation uuid;
  v_invited integer := 0;
  v_automatic_used integer;
  v_manual_used integer;
  v_retry_at timestamptz;
  v_outcome text;
  v_customer_started boolean := p_reason in ('manual_retry', 'recovery');
  v_label text;
begin
  if p_reason is null or p_reason not in ('quote_accepted', 'declined', 'expired', 'manual_retry', 'recovery', 'worker_released') then
    raise exception using errcode = '22023', message = 'invalid dispatch reason';
  end if;
  select * into v_settings from nestscout_private.auto_dispatch_settings;
  select * into v_request from public.service_requests r where r.id = p_request_id for update;
  if not found or not exists (select 1 from public.service_quotes q
    where q.id = p_quote_id and q.request_id = p_request_id and q.accepted_at is not null) then
    return jsonb_build_object('outcome', 'invalid_request');
  end if;
  select q.basis into v_basis from public.service_quotes q where q.id=p_quote_id;
  if v_basis = 'kael_evidence' then
    if not exists (select 1 from nestscout_private.booking_v3_settings where singleton and not enabled) then
      return jsonb_build_object('outcome','dispatch_disabled');
    end if;
    update nestscout_private.service_quote_reviewer_handoffs set state = 'expired', resolved_at = clock_timestamp()
      where quote_id = p_quote_id and state = 'pending' and expires_at <= clock_timestamp();
    select s.worker_id into v_signer from nestscout_private.service_quote_scope_reviews s
      where s.quote_id=p_quote_id and nestscout_private.kael_quote_attested(s.quote_id,s.worker_id,true);
    if v_signer is null then
      select s.worker_id into v_signer from nestscout_private.service_quote_scope_reviews s
        where s.quote_id=p_quote_id and nestscout_private.kael_quote_attested(s.quote_id,s.worker_id,false)
          and exists (select 1 from nestscout_private.service_quote_reviewer_handoffs h where h.quote_id=s.quote_id);
    end if;
    if v_signer is null then return jsonb_build_object('outcome','invalid_request'); end if;
  elsif not v_settings.enabled then
    return jsonb_build_object('outcome', 'dispatch_disabled');
  end if;
  if v_request.cancelled_at is not null then
    return jsonb_build_object('outcome', 'cancelled');
  end if;
  if exists (select 1 from public.service_jobs j where j.request_id = p_request_id) then
    return jsonb_build_object('outcome', 'already_assigned');
  end if;
  if v_request.service_id is null then
    return jsonb_build_object('outcome', 'needs_service');
  end if;
  if exists (select 1 from nestscout_private.service_quote_reviewer_handoffs h
    where h.quote_id = p_quote_id and h.state = 'pending') then
    return jsonb_build_object('outcome', 'already_searching');
  end if;
  update public.service_invitations set state = 'expired'
    where request_id = p_request_id and state = 'open' and expires_at <= clock_timestamp();
  if exists (select 1 from public.service_invitations i
    where i.request_id = p_request_id and i.state = 'open' and i.expires_at > clock_timestamp()) then
    return jsonb_build_object('outcome', 'already_searching');
  end if;
  select coalesce(max(d.round), 0) + 1,
    count(*) filter (where d.reason not in ('manual_retry', 'worker_released') and d.outcome <> 'limit_reached'),
    count(*) filter (where d.reason = 'manual_retry' and d.outcome = 'invited'),
    greatest(max(d.created_at) filter (where d.outcome = 'invited') + make_interval(mins => v_settings.retry_cooldown_minutes),
      max(d.created_at) filter (where d.outcome = 'no_eligible_worker' and d.reason in ('manual_retry', 'recovery'))
        + make_interval(secs => v_settings.empty_retry_cooldown_seconds))
    into v_round, v_automatic_used, v_manual_used, v_retry_at
    from public.service_dispatch_rounds d where d.request_id = p_request_id;
  if v_customer_started then
    if p_reason = 'manual_retry' and v_manual_used >= v_settings.max_manual_retries then
      return jsonb_build_object('outcome', 'limit_reached');
    end if;
    if v_retry_at is not null and v_retry_at > clock_timestamp() then
      return jsonb_build_object('outcome', 'cooldown', 'next_retry_at', v_retry_at);
    end if;
  end if;
  v_label := left(btrim(split_part(btrim(v_request.description), E'\n', 1)), 48);
  if not v_customer_started and p_reason <> 'worker_released' and v_automatic_used >= v_settings.max_rounds then
    insert into public.service_dispatch_rounds (request_id, quote_id, round, invited_count, reason, outcome)
      values (p_request_id, p_quote_id, v_round, 0, p_reason, 'limit_reached');
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      values (v_request.owner_id, 'dispatch_exhausted', p_request_id, 'Đã hết lượt tìm thợ tự động',
        'Yêu cầu “' || coalesce(v_label, '') || '” đã hết lượt tìm thợ tự động. Bạn có thể mời lại hoặc hủy trong Yêu cầu của tôi.');
    return jsonb_build_object('outcome', 'limit_reached', 'round', v_round, 'invited', 0);
  end if;
  for v_worker in
    select p.worker_id from public.worker_public_profiles p
    where (v_signer is null
      or (p.worker_id=v_signer and nestscout_private.kael_quote_attested(p_quote_id,p.worker_id,true))
      or (v_handoff and exists (
        select 1 from auth.users w join auth.users c on c.id = v_request.owner_id
        where w.id = p.worker_id and w.raw_app_meta_data->>'test_role' = 'worker' and c.raw_app_meta_data->>'test_role' = 'customer'
          and c.raw_app_meta_data->>'test_run' = w.raw_app_meta_data->>'test_run')))
      and not exists (select 1 from nestscout_private.service_quote_reviewer_handoffs h
        where h.quote_id = p_quote_id and p.worker_id in (h.from_worker_id, h.to_worker_id))
      and v_request.service_id = any (p.service_ids)
      and p.worker_id <> v_request.owner_id
      and (p.worker_id is not distinct from v_signer or nestscout_private.worker_covers_request(p.worker_id, p_request_id))
      and nestscout_private.fixture_worker_dispatchable(p.worker_id)
      and nestscout_private.worker_unavailable_reason(p.worker_id, p_request_id) is null
      and not exists (select 1 from public.service_invitations i
        where i.request_id = p_request_id and i.worker_id = p.worker_id
          and (i.state in ('open', 'accepted')
            or (i.state = 'cancelled' and i.closed_reason is distinct from 'superseded')
            or (i.state = 'declined' and coalesce(i.resolved_at, i.created_at) > clock_timestamp() - make_interval(mins => v_settings.reinvite_declined_after_minutes))
            or (i.state = 'expired' and i.expires_at > clock_timestamp() - make_interval(mins => v_settings.reinvite_expired_after_minutes))))
      and (select count(*) from public.service_invitations i where i.request_id = p_request_id and i.worker_id = p.worker_id) < v_settings.max_invites_per_worker
    order by (select count(*) from public.service_invitations i where i.request_id = p_request_id and i.worker_id = p.worker_id),
      (select count(*) from public.service_jobs j where j.worker_id = p.worker_id and j.stage not in ('submitted', 'completed')),
      p.worker_id
    limit case when v_signer is null then v_settings.max_invites else 1 end
  loop
    exit when exists (select 1 from public.service_jobs j where j.request_id = p_request_id);
    if v_signer is not null and v_worker is distinct from v_signer then
      insert into nestscout_private.service_quote_reviewer_handoffs
        (quote_id, request_id, from_worker_id, to_worker_id, reason, from_decision, from_decided_at, from_attested_terms, state, expires_at)
        select s.quote_id, p_request_id, s.worker_id, v_worker, p_reason, s.decision, s.decided_at, s.attested_terms, 'pending',
          clock_timestamp() + make_interval(mins => v_settings.offer_minutes)
        from nestscout_private.service_quote_scope_reviews s where s.quote_id = p_quote_id;
      update nestscout_private.service_quote_scope_reviews
        set worker_id = v_worker, decision = null, decided_at = null, counter_amount_minor = null, counter_reason = null
        where quote_id = p_quote_id;
      v_signer := v_worker;
      v_invited := v_invited + 1;
      continue;
    end if;
    insert into public.service_invitations (request_id, quote_id, worker_id, expires_at)
      values (p_request_id, p_quote_id, v_worker, clock_timestamp() + make_interval(mins => v_settings.offer_minutes))
      returning id into v_invitation;
    v_invited := v_invited + 1;
    if v_signer is null then perform nestscout_private.auto_accept_invitation(v_invitation); end if;
  end loop;
  v_outcome := case when v_invited > 0 then 'invited' else 'no_eligible_worker' end;
  insert into public.service_dispatch_rounds (request_id, quote_id, round, invited_count, reason, outcome)
    values (p_request_id, p_quote_id, v_round, v_invited, p_reason, v_outcome);
  if v_invited = 0 and not v_customer_started and p_reason <> 'worker_released' then
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      values (v_request.owner_id, 'dispatch_exhausted', p_request_id, 'Chưa có thợ nhận việc',
        'Yêu cầu “' || coalesce(v_label, '') || '” chưa có thợ nhận. Bạn có thể mời lại hoặc hủy trong Yêu cầu của tôi.');
  end if;
  return jsonb_build_object('outcome', v_outcome, 'round', v_round, 'invited', v_invited);
end;
$function$;

CREATE OR REPLACE FUNCTION nestscout_private.kael_evidence_reviewer(p_actor uuid, p_service text, p_request_id uuid, p_counter uuid, p_exclude uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.worker_id from public.worker_public_profiles p
    join auth.users w on w.id = p.worker_id and w.raw_app_meta_data->>'test_role' = 'worker'
    join auth.users c on c.id = p_actor and c.raw_app_meta_data->>'test_role' = 'customer'
      and c.raw_app_meta_data->>'test_run' = w.raw_app_meta_data->>'test_run'
    where p.worker_id <> p_actor and p.worker_id is distinct from p_exclude and p_service = any(p.service_ids)
      and nestscout_private.fixture_worker_dispatchable(p.worker_id)
      and (p_counter is not null or nestscout_private.worker_covers_request(p.worker_id, p_request_id))
      and (p_counter is null or exists (select 1 from nestscout_private.service_quote_scope_reviews s where s.quote_id = p_counter and s.worker_id = p.worker_id))
      and not exists (
        select 1 from nestscout_private.service_quote_scope_reviews s
        join public.service_quotes q on q.id = s.quote_id and q.request_id = p_request_id
        where s.worker_id = p.worker_id and s.decision = 'declined'
      )
    order by p.worker_id limit 1;
$function$;

CREATE OR REPLACE FUNCTION nestscout_private.kael_write_market_quote(p_actor uuid, p_run_id uuid, p_task_id uuid, p_task_version integer, p_request_id uuid, p_research_run_id uuid, p_amount_minor bigint, p_scope text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_run public.kael_runs := nestscout_private.kael_running_run(p_run_id, v_actor);
  v_request public.service_requests;
  v_task public.kael_tasks;
  v_research nestscout_private.kael_pilot_search_attempts;
  v_ready jsonb;
  v_case text;
  v_service text;
  v_worker uuid;
  v_quote public.service_quotes;
  v_version integer;
begin
  if v_run.id is null or not nestscout_private.has_consent(v_actor, 'ai_sharing')
    or not exists (
      select 1 from nestscout_private.kael_durable_runs d
      where d.run_id = p_run_id and d.owner_id = v_actor and d.mode = 'client' and d.lease_expires_at > clock_timestamp()
    ) then
    return jsonb_build_object('status', 'unavailable');
  end if;
  select * into v_request from public.service_requests r where r.id = p_request_id and r.owner_id = v_actor for update;
  if not found or v_request.cancelled_at is not null then return jsonb_build_object('status', 'unavailable'); end if;

  select * into v_task from public.kael_tasks t
    where t.id = p_task_id and t.owner_id = v_actor and t.kind = 'service_request' and t.status = 'completed'
      and t.conversation_id = v_run.conversation_id and t.version = p_task_version
    for share;
  if not found or v_task.artifact #>> '{effect_result,status}' is distinct from 'succeeded'
    or v_task.artifact #>> '{effect_result,resource_kind}' is distinct from 'service_request'
    or v_task.artifact #>> '{effect_result,resource_id}' is distinct from p_request_id::text
    or v_task.artifact #>> '{draft,description}' is distinct from v_request.description
    or v_task.artifact #>> '{draft,location}' is distinct from v_request.location then
    return jsonb_build_object('status', 'stale_draft');
  end if;
  v_ready := v_task.artifact->'diagnostic_readiness';
  if v_ready->>'research_run_id' is distinct from p_research_run_id::text
    or v_ready->'market_evidence_persisted' is distinct from 'true'::jsonb
    or v_ready->'comparable_market_evidence' is distinct from 'true'::jsonb then
    return jsonb_build_object('status', 'evidence_unavailable');
  end if;

  select a.* into v_research from nestscout_private.kael_pilot_search_attempts a
    join public.kael_runs r on r.id = a.run_id and r.owner_id = a.actor_id and r.conversation_id = v_run.conversation_id
    join nestscout_private.kael_pilot_budgets b on b.id = a.pilot_id and b.stack_id = 'hosted-canary:enrnsldktcgccgsqewqv'
    where a.run_id = p_research_run_id and a.actor_id = v_actor and a.outcome = 'ok'
      and a.attempted_at between clock_timestamp() - interval '24 hours' and clock_timestamp();
  if not found or v_research.market_evidence->>'kind' is distinct from 'market_estimate'
    or v_research.market_evidence->'binding' is distinct from 'false'::jsonb
    or v_research.market_evidence->>'currency' is distinct from 'VND'
    or v_research.market_evidence->>'scope' is distinct from p_scope
    or v_ready->>'scope' is distinct from p_scope
    or v_research.market_evidence->'units' is distinct from v_ready->'units'
    or jsonb_typeof(v_research.market_evidence->'exclusions') is distinct from 'string'
    or v_research.market_evidence->'min_vnd' is distinct from to_jsonb(p_amount_minor)
    or p_amount_minor is null or p_amount_minor not between 10000 and 100000000
    or v_research.market_evidence->>'formula' is distinct from v_ready->>'price_rule'
    or v_research.market_evidence->>'knowledge_ref' is distinct from v_ready->>'knowledge_ref'
    or v_research.provider_request_id is distinct from v_ready->>'provider_request_id'
    or v_research.market_evidence->>'case_id' is distinct from v_ready->>'case_id' then
    return jsonb_build_object('status', 'evidence_unavailable');
  end if;
  v_case := v_ready->>'case_id';
  v_service := case split_part(v_case, '.', 1) when 'air_conditioning' then 'aircon' when 'plumbing' then 'water' end;
  if v_service is null or v_request.service_id is distinct from v_service
    or not exists (
      select 1 from public.kael_knowledge_sources k
      where k.source_id = v_case and k.source_kind = 'synthetic_case' and k.is_current and k.publication = 'published'
        and k.effective_at <= clock_timestamp() and (k.expires_at is null or k.expires_at > clock_timestamp())
        and v_ready->>'knowledge_ref' = 'kael:' || k.source_id || '@' || k.revision::text || '#' || k.content_hash
    ) then
    return jsonb_build_object('status', 'stale_evidence');
  end if;

  select * into v_quote from public.service_quotes q where q.request_id = p_request_id and q.issue_key = p_research_run_id;
  if found then
    if v_quote.basis <> 'market_research' or v_quote.amount_minor <> p_amount_minor or v_quote.scope <> p_scope
      or v_quote.rejected_at is not null or v_quote.expires_at <= clock_timestamp()
      or exists (select 1 from public.service_quotes q where q.request_id = p_request_id and q.version > v_quote.version) then
      return jsonb_build_object('status', 'stale_proposal');
    end if;
    return jsonb_build_object('status', 'proposed', 'quote_id', v_quote.id, 'version', v_quote.version);
  end if;
  if exists (select 1 from public.service_quotes q where q.request_id = p_request_id and q.accepted_at is not null)
    or exists (select 1 from public.service_jobs j where j.request_id = p_request_id) then
    return jsonb_build_object('status', 'unavailable');
  end if;

  select p.worker_id into v_worker from public.worker_public_profiles p
    join auth.users w on w.id = p.worker_id and w.raw_app_meta_data->>'test_role' = 'worker'
    join auth.users c on c.id = v_actor and c.raw_app_meta_data->>'test_role' = 'customer'
      and c.raw_app_meta_data->>'test_run' = w.raw_app_meta_data->>'test_run'
    where p.worker_id <> v_actor and v_service = any(p.service_ids) and nestscout_private.fixture_worker_dispatchable(p.worker_id)
      and nestscout_private.worker_covers_request(p.worker_id, p_request_id)
      and not exists (
        select 1 from nestscout_private.service_quote_scope_reviews s
        join public.service_quotes q on q.id = s.quote_id and q.request_id = p_request_id
        where s.worker_id = p.worker_id and s.decision = 'declined'
      )
    order by p.worker_id limit 1;
  if not found then return jsonb_build_object('status', 'no_eligible_reviewer'); end if;

  select coalesce(max(q.version),0)+1 into v_version from public.service_quotes q where q.request_id = p_request_id;
  insert into public.service_quotes(request_id, version, scope, amount_minor, currency, expires_at, basis, issue_key, price_provenance)
    values(p_request_id, v_version, p_scope, p_amount_minor, 'VND',
      least(clock_timestamp()+interval '12 hours', v_research.attempted_at+interval '24 hours'),
      'market_research', p_research_run_id, v_research.market_evidence)
    returning * into v_quote;
  insert into nestscout_private.service_quote_scope_reviews(quote_id, worker_id) values(v_quote.id, v_worker);
  return jsonb_build_object('status', 'proposed', 'quote_id', v_quote.id, 'version', v_quote.version);
end;
$function$;

CREATE OR REPLACE FUNCTION nestscout_private.erase_account_data(p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  update public.service_requests r set cancelled_at = clock_timestamp(), cancelled_by = p_user
    where r.owner_id = p_user and r.cancelled_at is null and not exists (select 1 from public.service_jobs j where j.request_id = r.id);
  update public.service_invitations i set state = 'cancelled', closed_reason = 'request_cancelled'
    from public.service_requests r where r.id = i.request_id and r.owner_id = p_user and i.state = 'open';
  update public.kael_runs set status = 'interrupted', finished_at = clock_timestamp(), error_code = 'erased'
    where owner_id = p_user and status = 'running';
  update nestscout_private.kael_durable_runs set journal_state = 'purge_pending', holder = null, lease_expires_at = null, epoch = epoch + 1
    where owner_id = p_user and journal_state <> 'purged';
  delete from public.kael_messages where owner_id = p_user;
  delete from public.kael_memory_modes where owner_id = p_user;
  delete from public.push_tokens where user_id = p_user;
  delete from public.worker_documents where worker_id = p_user;
  delete from public.worker_payout_accounts where worker_id = p_user;
  update public.worker_public_profiles set listed = false, accepting_jobs = false where worker_id = p_user;
  delete from public.customer_saved_workers where customer_id = p_user;
  delete from public.customer_settings where user_id = p_user;
  delete from public.customer_profiles where user_id = p_user;
  delete from public.support_requests where owner_id = p_user;
  delete from public.notifications where recipient_id = p_user;
  delete from nestscout_private.conduct_events where user_id = p_user;
  delete from nestscout_private.job_signoffs where owner_id = p_user;
  delete from nestscout_private.request_coordinates c using public.service_requests r where r.id = c.request_id and r.owner_id = p_user;
  delete from nestscout_private.prepared_request_places where owner_id = p_user;
  delete from nestscout_private.worker_coordinates where worker_id = p_user;
  update auth.users set banned_until = 'infinity'::timestamptz where id = p_user;
end;
$function$;

CREATE OR REPLACE FUNCTION nestscout_private.export_my_data()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_owner uuid := auth.uid();
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  return jsonb_build_object(
    'exported_at', clock_timestamp(),
    'account', (select jsonb_build_object('id', u.id, 'phone', u.phone, 'email', u.email, 'created_at', u.created_at)
      from auth.users u where u.id = v_owner),
    'customer_profile', (select to_jsonb(p) from public.customer_profiles p where p.user_id = v_owner),
    'customer_settings', (select to_jsonb(s) from public.customer_settings s where s.user_id = v_owner),
    'worker_profile', (select to_jsonb(w) from public.worker_public_profiles w where w.worker_id = v_owner),
    'worker_documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'status', d.status, 'created_at', d.created_at) order by d.created_at)
      from public.worker_documents d where d.worker_id = v_owner), '[]'::jsonb),
    'worker_payout_account', (select jsonb_build_object('bank_name', a.bank_name, 'account_number', a.account_number, 'account_holder', a.account_holder, 'status', a.status, 'updated_at', a.updated_at)
      from public.worker_payout_accounts a where a.worker_id = v_owner),
    'service_requests', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at) from public.service_requests r where r.owner_id = v_owner), '[]'::jsonb),
    'request_photos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'request_id', p.request_id, 'created_at', p.created_at) order by p.created_at)
      from public.request_photos p where p.owner_id = v_owner), '[]'::jsonb),
    'quotes_received', coalesce((select jsonb_agg(to_jsonb(q) order by q.request_id, q.version) from public.service_quotes q
      join public.service_requests r on r.id = q.request_id where r.owner_id = v_owner), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'request_id', j.request_id, 'stage', j.stage, 'created_at', j.created_at) order by j.created_at)
      from public.service_jobs j join public.service_requests r on r.id = j.request_id where r.owner_id = v_owner or j.worker_id = v_owner), '[]'::jsonb),
    'released_jobs', coalesce((select jsonb_agg(jsonb_build_object('id', x.job_id, 'request_id', x.request_id, 'stage', x.stage, 'released_at', x.released_at,
        'reason', x.reason, 'released_by_role', x.released_by_role, 'change_requests', x.change_requests) order by x.released_at)
      from public.service_job_releases x join public.service_requests r on r.id = x.request_id where r.owner_id = v_owner or x.worker_id = v_owner), '[]'::jsonb),
    'job_change_requests', coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at) from public.job_change_requests c
      where nestscout_private.job_change_participant(c.job_id, v_owner)), '[]'::jsonb),
    'saved_workers', coalesce((select jsonb_agg(jsonb_build_object('profile_id', s.profile_id, 'created_at', s.created_at) order by s.created_at)
      from public.customer_saved_workers s where s.customer_id = v_owner), '[]'::jsonb),
    'notifications', coalesce((select jsonb_agg(to_jsonb(n) order by n.created_at) from public.notifications n where n.recipient_id = v_owner), '[]'::jsonb),
    'support_requests', coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at) from public.support_requests s where s.owner_id = v_owner), '[]'::jsonb),
    'kael_conversations', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'mode', c.mode, 'updated_at', c.updated_at,
        'messages', coalesce((select jsonb_agg(jsonb_build_object('seq', m.seq, 'role', m.role, 'content', m.content, 'created_at', m.created_at,
            'feedback', (select jsonb_build_object('rating', f.rating, 'reason', f.reason, 'updated_at', f.updated_at)
              from public.kael_message_feedback f where f.message_id = m.id and f.owner_id = v_owner)) order by m.seq)
          from public.kael_messages m where m.conversation_id = c.id), '[]'::jsonb)) order by c.updated_at)
      from public.kael_conversations c where c.owner_id = v_owner), '[]'::jsonb),
    'kael_memory', coalesce((select jsonb_agg(jsonb_build_object('mode', p.mode, 'preference', p.preference, 'value', p.value, 'updated_at', p.updated_at) order by p.mode, p.preference)
      from public.kael_memory_preferences p where p.owner_id = v_owner), '[]'::jsonb),
    'consents', coalesce((select jsonb_agg(jsonb_build_object('purpose', e.purpose, 'granted', e.granted, 'policy_version', e.policy_version, 'recorded_at', e.recorded_at) order by e.id)
      from public.consent_events e where e.user_id = v_owner), '[]'::jsonb),
    'terms_acceptances', coalesce((select jsonb_agg(to_jsonb(t) order by t.accepted_at) from public.terms_acceptances t where t.user_id = v_owner), '[]'::jsonb),
    'job_signoffs', coalesce((select jsonb_agg(jsonb_build_object('job_id', g.job_id, 'opened_at', g.opened_at, 'expires_at', g.expires_at,
        'signed_at', g.signed_at, 'strokes', g.strokes) order by g.opened_at)
      from nestscout_private.job_signoffs g where g.owner_id = v_owner), '[]'::jsonb),
    'conduct_events', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'points', e.points, 'occurred_at', e.occurred_at,
        'appeal_note', e.appeal_note, 'decision', e.decision, 'decision_note', e.decision_note) order by e.occurred_at)
      from nestscout_private.conduct_events e where e.user_id = v_owner), '[]'::jsonb),
    'request_locations', coalesce((select jsonb_agg(jsonb_build_object('request_id', c.request_id, 'latitude', c.latitude, 'longitude', c.longitude,
        'created_at', c.created_at) order by c.created_at)
      from nestscout_private.request_coordinates c join public.service_requests r on r.id = c.request_id where r.owner_id = v_owner), '[]'::jsonb),
    'work_location', (select jsonb_build_object('latitude', c.latitude, 'longitude', c.longitude, 'updated_at', c.updated_at)
      from nestscout_private.worker_coordinates c where c.worker_id = v_owner),
    'account_deletion_request', (select to_jsonb(d) from public.account_deletion_requests d where d.user_id = v_owner)
  );
end;
$function$;

revoke all on function nestscout_private.prepare_request_place(uuid, text, double precision, double precision), public.prepare_request_place(uuid, text, double precision, double precision) from public, anon;
grant execute on function nestscout_private.prepare_request_place(uuid, text, double precision, double precision), public.prepare_request_place(uuid, text, double precision, double precision) to authenticated;
revoke all on function nestscout_private.my_work_areas(), public.my_work_areas() from public, anon;
grant execute on function nestscout_private.my_work_areas(), public.my_work_areas() to authenticated;
revoke all on function nestscout_private.save_work_areas(text[]), public.save_work_areas(text[]) from public, anon;
grant execute on function nestscout_private.save_work_areas(text[]), public.save_work_areas(text[]) to authenticated;
revoke all on function nestscout_private.save_work_location(double precision, double precision), public.save_work_location(double precision, double precision) from public, anon;
grant execute on function nestscout_private.save_work_location(double precision, double precision), public.save_work_location(double precision, double precision) to authenticated;
revoke all on function nestscout_private.forget_my_locations(), public.forget_my_locations() from public, anon;
grant execute on function nestscout_private.forget_my_locations(), public.forget_my_locations() to authenticated;
