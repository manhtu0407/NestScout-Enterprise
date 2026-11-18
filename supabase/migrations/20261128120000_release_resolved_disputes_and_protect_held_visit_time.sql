create or replace function nestscout_private.job_has_dispute(p_job_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.service_cases c
      where c.job_id = p_job_id and c.kind = 'dispute'
        and not exists (select 1 from nestscout_private.service_case_resolutions r where r.case_id = c.id))
    or exists (select 1 from public.service_submissions s
      where s.job_id = p_job_id and s.decision = 'disputed'
        and not exists (select 1 from public.service_cases c
          join nestscout_private.service_case_resolutions r on r.case_id = c.id
          where c.job_id = p_job_id and c.kind = 'dispute' and c.submission_id = s.id));
$$;

create or replace function nestscout_private.set_request_preferred_visit(p_request_id uuid, p_at timestamptz)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if p_request_id is null then
    raise exception using errcode = '22023', message = 'invalid request';
  end if;
  perform 1 from public.service_requests r where r.id = p_request_id and r.owner_id = v_owner for update;
  if not found then
    raise exception using errcode = '42501', message = 'request unavailable';
  end if;
  if p_at is not null and (p_at < clock_timestamp() + interval '1 hour' or p_at > clock_timestamp() + interval '60 days') then
    raise exception using errcode = '22023', message = 'invalid visit time';
  end if;
  if exists (select 1 from public.service_jobs j where j.request_id = p_request_id)
    or exists (select 1 from public.service_booking_holds h
      where h.request_id = p_request_id and (h.state = 'confirmed' or (h.state = 'held' and h.expires_at > clock_timestamp()))) then
    raise exception using errcode = '22023', message = 'step unavailable';
  end if;
  update public.service_requests set preferred_visit_at = p_at where id = p_request_id;
  return p_at;
end;
$$;
