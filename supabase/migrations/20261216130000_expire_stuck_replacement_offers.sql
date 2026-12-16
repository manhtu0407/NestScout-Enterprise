create or replace function nestscout_private.sweep_expired_invitations(p_batch integer default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch integer := coalesce(p_batch, (select s.sweep_batch from nestscout_private.auto_dispatch_settings s));
  v_request uuid;
  v_quote uuid;
  v_expired integer;
  v_handoffs integer;
  v_handled integer := 0;
begin
  if v_batch is null or v_batch not between 1 and 500 then
    raise exception using errcode = '22023', message = 'invalid batch';
  end if;
  for v_request in
    select e.request_id from (
      select i.request_id, i.expires_at from public.service_invitations i
        where i.state = 'open' and i.expires_at <= clock_timestamp()
      union all
      select h.request_id, h.expires_at from nestscout_private.service_quote_reviewer_handoffs h
        where h.state = 'pending' and h.expires_at <= clock_timestamp()
    ) e
    group by e.request_id
    order by min(e.expires_at)
    limit v_batch
  loop
    perform 1 from public.service_requests r where r.id = v_request for update skip locked;
    if not found then
      continue;
    end if;
    update public.service_invitations set state = 'expired'
      where request_id = v_request and state = 'open' and expires_at <= clock_timestamp();
    get diagnostics v_expired = row_count;
    select count(*) into v_handoffs from nestscout_private.service_quote_reviewer_handoffs h
      where h.request_id = v_request and h.state = 'pending' and h.expires_at <= clock_timestamp();
    if v_expired = 0 and v_handoffs = 0 then
      continue;
    end if;
    v_handled := v_handled + 1;
    select q.id into v_quote from public.service_quotes q where q.request_id = v_request and q.accepted_at is not null;
    if v_quote is not null then
      perform nestscout_private.dispatch_request(v_request, v_quote, 'expired');
    end if;
    update nestscout_private.service_quote_reviewer_handoffs set state = 'expired', resolved_at = clock_timestamp()
      where request_id = v_request and state = 'pending' and expires_at <= clock_timestamp();
  end loop;
  return v_handled;
end;
$$;

revoke all on function nestscout_private.sweep_expired_invitations(integer) from public, anon, authenticated;
