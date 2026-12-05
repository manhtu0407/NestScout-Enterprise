create table if not exists nestscout_private.service_order_references (
  request_id uuid unique references public.service_requests (id) on delete set null,
  reference text primary key check (reference ~ '^NS(-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}){3}$')
);

revoke all on table nestscout_private.service_order_references from public, anon, authenticated, service_role;

alter table public.service_jobs add column if not exists order_reference text
  references nestscout_private.service_order_references (reference);
grant select (order_reference) on public.service_jobs to authenticated;

create or replace function nestscout_private.order_reference_candidate()
returns text
language sql volatile set search_path = ''
as $$
  select 'NS-' || substr(code, 1, 4) || '-' || substr(code, 5, 4) || '-' || substr(code, 9, 4)
  from (
    select string_agg(substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', 1 + (get_byte(bytes, i) & 31), 1), '' order by i) as code
    from (select extensions.gen_random_bytes(12) as bytes) entropy
    cross join generate_series(0, 11) i
  ) generated;
$$;

create or replace function nestscout_private.reserve_order_reference(p_request uuid)
returns text
language plpgsql volatile set search_path = ''
as $$
declare
  v_reference text;
begin
  perform 1 from public.service_requests where id = p_request for update;
  if not found then
    raise exception using errcode = '23503', message = 'order request unavailable';
  end if;
  select reference into v_reference from nestscout_private.service_order_references where request_id = p_request;
  if found then
    return v_reference;
  end if;
  for attempt in 1..8 loop
    insert into nestscout_private.service_order_references (request_id, reference)
      values (p_request, nestscout_private.order_reference_candidate())
      on conflict (reference) do nothing
      returning reference into v_reference;
    if found then
      return v_reference;
    end if;
  end loop;
  raise exception using errcode = '23505', message = 'could not reserve a unique order reference';
end;
$$;

create or replace function nestscout_private.bind_service_order_reference()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.order_reference := nestscout_private.reserve_order_reference(new.request_id);
  elsif new.request_id is distinct from old.request_id then
    raise exception using errcode = '23514', message = 'job request cannot change';
  elsif new.order_reference is distinct from old.order_reference then
    if old.order_reference is not null or new.order_reference is null
      or new.order_reference is distinct from nestscout_private.reserve_order_reference(new.request_id)
    then
      raise exception using errcode = '23514', message = 'order reference cannot change';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function nestscout_private.order_reference_candidate(),
  nestscout_private.reserve_order_reference(uuid), nestscout_private.bind_service_order_reference()
  from public, anon, authenticated, service_role;

drop trigger if exists service_jobs_set_order_reference on public.service_jobs;
create trigger service_jobs_set_order_reference
  before insert or update of request_id, order_reference on public.service_jobs
  for each row execute function nestscout_private.bind_service_order_reference();

create or replace function public.worker_jobs_with_references()
returns table (job_id uuid, stage text, version integer, scope text, amount_minor bigint, currency text, order_reference text)
language sql stable security invoker set search_path = ''
as $$
  select j.job_id, j.stage, j.version, j.scope, j.amount_minor, j.currency, s.order_reference
  from public.worker_jobs() j
  join public.service_jobs s on s.id = j.job_id;
$$;

revoke all on function public.worker_jobs_with_references() from public, anon, authenticated, service_role;
grant execute on function public.worker_jobs_with_references() to authenticated;

create or replace function nestscout_private.admin_journeys_with_references(
  p_status text, p_offset integer, p_request uuid, p_from date, p_to date, p_reference text
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_reference text;
  v_request uuid := p_request;
begin
  perform nestscout_private.require_admin_read();
  if p_reference is not null then
    if char_length(p_reference) > 64 or p_reference collate "C" !~ '^[[:space:]]*[Nn][Ss][-[:space:]]*[23456789A-HJ-NP-Za-hj-np-z]{4}[-[:space:]]*[23456789A-HJ-NP-Za-hj-np-z]{4}[-[:space:]]*[23456789A-HJ-NP-Za-hj-np-z]{4}[[:space:]]*$' then
      return '[]'::jsonb;
    end if;
    v_reference := upper(regexp_replace(p_reference collate "C", '[-[:space:]]', '', 'g'));
    select r.request_id into v_request
    from nestscout_private.service_order_references r
    where r.reference = 'NS-' || substr(v_reference, 3, 4) || '-' || substr(v_reference, 7, 4) || '-' || substr(v_reference, 11, 4)
      and (p_request is null or r.request_id = p_request);
    if v_request is null then
      return '[]'::jsonb;
    end if;
  end if;
  return (
    select coalesce(jsonb_agg(j.value || jsonb_build_object('order_reference', r.reference) order by j.ordinality), '[]'::jsonb)
    from jsonb_array_elements(nestscout_private.admin_journeys(p_status, p_offset, v_request, p_from, p_to))
      with ordinality j(value, ordinality)
    left join nestscout_private.service_order_references r on r.request_id = (j.value ->> 'id')::uuid
  );
end;
$$;

create or replace function public.admin_journeys_with_references(
  p_status text, p_offset integer, p_request uuid default null, p_from date default null, p_to date default null, p_reference text default null
)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select nestscout_private.admin_journeys_with_references(p_status, p_offset, p_request, p_from, p_to, p_reference); $$;

revoke all on function nestscout_private.admin_journeys_with_references(text, integer, uuid, date, date, text),
  public.admin_journeys_with_references(text, integer, uuid, date, date, text) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.admin_journeys_with_references(text, integer, uuid, date, date, text),
  public.admin_journeys_with_references(text, integer, uuid, date, date, text) to authenticated;
