create function nestscout_private.accept_or_hold_service_invitation(p_invitation_id uuid, p_quote_id uuid, p_quote_version integer, p_key uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_enabled boolean;
  v_id uuid;
  v_expires timestamptz;
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'worker unavailable';
  end if;
  select enabled into v_enabled from nestscout_private.booking_v3_settings where singleton;
  if coalesce(v_enabled, false) then
    v_id := nestscout_private.create_booking_hold(p_invitation_id, p_quote_id, p_quote_version, p_key);
    select h.expires_at into v_expires from public.service_booking_holds h where h.id = v_id;
    return jsonb_build_object('kind', 'hold', 'id', v_id, 'expires_at', v_expires);
  end if;
  v_id := nestscout_private.accept_service_invitation(p_invitation_id, p_quote_id, p_quote_version);
  return jsonb_build_object('kind', 'job', 'id', v_id);
end;
$$;
revoke all on function nestscout_private.accept_or_hold_service_invitation(uuid, uuid, integer, uuid) from public, anon, authenticated;
grant execute on function nestscout_private.accept_or_hold_service_invitation(uuid, uuid, integer, uuid) to authenticated;

create function public.accept_or_hold_service_invitation(p_invitation_id uuid, p_quote_id uuid, p_quote_version integer, p_key uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.accept_or_hold_service_invitation(p_invitation_id, p_quote_id, p_quote_version, p_key); $$;
revoke all on function public.accept_or_hold_service_invitation(uuid, uuid, integer, uuid) from public, anon, authenticated;
grant execute on function public.accept_or_hold_service_invitation(uuid, uuid, integer, uuid) to authenticated;

create function nestscout_private.booking_v3_mode()
returns text
language sql stable security definer set search_path = ''
as $$
select case when auth.uid() is not null
 and coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'false'
 and (select enabled from nestscout_private.booking_v3_settings where singleton)
 then 'awaiting_deposit' else 'legacy' end;
$$;
revoke all on function nestscout_private.booking_v3_mode() from public, anon, authenticated;
grant execute on function nestscout_private.booking_v3_mode() to authenticated;
create function public.booking_v3_mode()
returns text language sql stable security invoker set search_path = ''
as $$ select nestscout_private.booking_v3_mode(); $$;
revoke all on function public.booking_v3_mode() from public, anon, authenticated;
grant execute on function public.booking_v3_mode() to authenticated;

create function nestscout_private.worker_booking_holds()
returns table (id uuid, request_id uuid, invitation_id uuid, quote_id uuid, quote_version integer,
 scope text, amount_minor bigint, currency text, expires_at timestamptz)
language sql stable security definer set search_path = ''
as $$
select h.id, h.request_id, h.invitation_id, h.quote_id, h.quote_version,
 q.scope, q.amount_minor, q.currency, h.expires_at
from public.service_booking_holds h
join public.service_quotes q on q.id = h.quote_id and q.request_id = h.request_id
where h.worker_id = auth.uid()
 and nestscout_private.current_worker_eligible()
 and h.state = 'held' and h.expires_at > clock_timestamp()
 and (select enabled from nestscout_private.booking_v3_settings where singleton);
$$;
revoke all on function nestscout_private.worker_booking_holds() from public, anon, authenticated;
grant execute on function nestscout_private.worker_booking_holds() to authenticated;
create function public.worker_booking_holds()
returns table (id uuid, request_id uuid, invitation_id uuid, quote_id uuid, quote_version integer,
 scope text, amount_minor bigint, currency text, expires_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from nestscout_private.worker_booking_holds(); $$;
revoke all on function public.worker_booking_holds() from public, anon, authenticated;
grant execute on function public.worker_booking_holds() to authenticated;

create function nestscout_private.customer_booking_holds()
returns table (id uuid, request_id uuid, quote_id uuid, quote_version integer, worker_id uuid,
 scope text, amount_minor bigint, currency text, expires_at timestamptz)
language sql stable security definer set search_path = ''
as $$
select h.id, h.request_id, h.quote_id, h.quote_version, h.worker_id,
 q.scope, q.amount_minor, q.currency, h.expires_at
from public.service_booking_holds h
join public.service_quotes q on q.id = h.quote_id and q.request_id = h.request_id
where h.owner_id = auth.uid()
 and coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'false'
 and h.state = 'held' and h.expires_at > clock_timestamp()
 and (select enabled from nestscout_private.booking_v3_settings where singleton);
$$;
revoke all on function nestscout_private.customer_booking_holds() from public, anon, authenticated;
grant execute on function nestscout_private.customer_booking_holds() to authenticated;
create function public.customer_booking_holds()
returns table (id uuid, request_id uuid, quote_id uuid, quote_version integer, worker_id uuid,
 scope text, amount_minor bigint, currency text, expires_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from nestscout_private.customer_booking_holds(); $$;
revoke all on function public.customer_booking_holds() from public, anon, authenticated;
grant execute on function public.customer_booking_holds() to authenticated;

create or replace function nestscout_private.worker_offers()
returns table (invitation_id uuid, quote_id uuid, quote_version integer, scope text, amount_minor bigint, currency text, expires_at timestamptz, basis text)
language sql stable security definer set search_path = ''
as $$
select i.id, q.id, q.version, q.scope, q.amount_minor, q.currency,
 coalesce(own_hold.expires_at, i.expires_at),
 case when own_hold.id is not null then 'booking_hold'::text else q.basis end
from public.service_invitations i
join public.service_quotes q on q.id = i.quote_id and q.request_id = i.request_id
left join public.service_booking_holds own_hold on own_hold.invitation_id = i.id
  and own_hold.worker_id = auth.uid() and own_hold.state = 'held'
  and own_hold.expires_at > clock_timestamp()
where i.worker_id = auth.uid() and nestscout_private.current_worker_eligible()
 and i.state = 'open' and i.expires_at > clock_timestamp() and q.accepted_at is not null
 and not exists (select 1 from public.service_jobs j where j.request_id = i.request_id)
 and (own_hold.id is not null or not exists (
   select 1 from public.service_booking_holds h where h.request_id = i.request_id
     and (h.state = 'confirmed' or (h.state = 'held' and h.expires_at > clock_timestamp()))));
$$;
revoke all on function nestscout_private.worker_offers() from public, anon, authenticated;
grant execute on function nestscout_private.worker_offers() to authenticated;

create function nestscout_private.release_booking_invitation_hold(p_invitation_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'hold unavailable';
  end if;
  select h.id into v_id from public.service_booking_holds h
    where h.invitation_id = p_invitation_id and h.worker_id = auth.uid()
      and h.state = 'held' and h.expires_at > clock_timestamp();
  if v_id is null then
    raise exception using errcode = '42501', message = 'hold unavailable';
  end if;
  return nestscout_private.release_booking_hold(v_id);
end;
$$;
revoke all on function nestscout_private.release_booking_invitation_hold(uuid) from public, anon, authenticated;
grant execute on function nestscout_private.release_booking_invitation_hold(uuid) to authenticated;
create function public.release_booking_invitation_hold(p_invitation_id uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select nestscout_private.release_booking_invitation_hold(p_invitation_id); $$;
revoke all on function public.release_booking_invitation_hold(uuid) from public, anon, authenticated;
grant execute on function public.release_booking_invitation_hold(uuid) to authenticated;

create or replace function nestscout_private.auto_accept_invitation(p_invitation_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invite public.service_invitations%rowtype;
  v_job uuid;
  v_label text;
begin
  if (select enabled from nestscout_private.booking_v3_settings where singleton) then
    return null;
  end if;
  select * into v_invite from public.service_invitations i where i.id = p_invitation_id;
  if not found then
    return null;
  end if;
  perform 1 from public.service_requests r where r.id = v_invite.request_id for update;
  select * into v_invite from public.service_invitations i where i.id = p_invitation_id for update;
  if v_invite.state <> 'open' or v_invite.expires_at <= clock_timestamp()
    or exists (select 1 from public.service_requests r where r.id = v_invite.request_id and r.cancelled_at is not null)
    or not exists (select 1 from public.service_quotes q where q.id = v_invite.quote_id and q.accepted_at is not null)
    or exists (select 1 from public.service_jobs j where j.request_id = v_invite.request_id)
    or not nestscout_private.fixture_worker_dispatchable(v_invite.worker_id)
    or nestscout_private.worker_unavailable_reason(v_invite.worker_id, v_invite.request_id) is not null
    or not exists (select 1 from public.kael_autonomy a where a.user_id = v_invite.worker_id and a.role = 'worker' and a.mode = 'auto') then
    return null;
  end if;
  begin
    v_job := nestscout_private.assign_invitation(v_invite.id, v_invite.worker_id);
  exception when serialization_failure then
    return null;
  end;
  select left(btrim(split_part(btrim(r.description), E'\n', 1)), 48) into v_label from public.service_requests r where r.id = v_invite.request_id;
  insert into public.notifications (recipient_id, kind, request_id, title, body)
    values (v_invite.worker_id, 'job_auto_accepted', v_invite.request_id, 'Kael đã nhận việc giúp bạn',
      'Việc “' || coalesce(v_label, '') || '” khớp hồ sơ của bạn nên Kael đã nhận. Bạn có thể xem trong Đã nhận việc.');
  return v_job;
end;
$$;
