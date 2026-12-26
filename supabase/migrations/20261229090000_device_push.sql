alter table public.push_tokens add column auth_session uuid references auth.sessions(id) on delete cascade;
create index push_tokens_session_idx on public.push_tokens(auth_session);

create table nestscout_private.device_push (
  id uuid primary key default gen_random_uuid(),
  token text not null references public.push_tokens(token) on delete cascade,
  recipient uuid not null,
  destination text not null,
  event_key text not null,
  created_at timestamptz not null default clock_timestamp(),
  due timestamptz default now(),
  lease uuid,
  ticket text,
  sends integer not null default 0,
  tries integer not null default 0,
  outcome text,
  unique(token,event_key)
);
create index device_push_due on nestscout_private.device_push(due) where due is not null;
alter table nestscout_private.device_push enable row level security;
revoke all on nestscout_private.device_push from public,anon,authenticated,service_role;

create function nestscout_private.bind_push_session() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  new.auth_session := (auth.jwt()->>'session_id')::uuid;
  if new.auth_session is not null and not exists (
    select from auth.sessions where id=new.auth_session and user_id=new.user_id
  ) then raise exception 'invalid push session'; end if;
  if tg_op='UPDATE' and old.auth_session is distinct from new.auth_session then
    delete from nestscout_private.device_push where token=old.token;
  end if;
  return new;
end;
$$;
create trigger bind_push_session before insert or update on public.push_tokens
for each row execute function nestscout_private.bind_push_session();

create function nestscout_private.push_enabled(p_user uuid,p_destination text) returns boolean
language sql stable security definer set search_path='' as $$
  select nestscout_private.has_consent(p_user,'push_notifications') and coalesce((
    select push and case when p_destination in ('quotes','worker-offers') then quotes
      when p_destination='community' then messages else true end
    from public.customer_settings where user_id=p_user
  ),true)
$$;

create function nestscout_private.queue_device_push(p_user uuid,p_destination text,p_event text) returns void
language sql security definer set search_path='' as $$
  insert into nestscout_private.device_push(token,recipient,destination,event_key)
  select token,user_id,p_destination,p_event from public.push_tokens
  where user_id=p_user and auth_session is not null and nestscout_private.push_enabled(user_id,p_destination)
  on conflict do nothing
$$;

create function nestscout_private.route_device_push() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  recipient uuid;
  destination text;
  event text := tg_table_name||':'||coalesce(to_jsonb(new)->>'id',to_jsonb(new)->>'quote_id',to_jsonb(new)->>'reference',to_jsonb(new)->>'worker_id');
begin
  case tg_table_name
  when 'notifications' then
    if new.kind='quote_received' then return new; end if;
    recipient:=new.recipient_id;
    destination:=case when new.kind='job_offered' then 'worker-offers'
      when new.kind in ('debt_notice','payout_update') then 'worker-earnings'
      when exists(select from public.service_requests where id=new.request_id and owner_id=recipient) then 'requests'
      when new.request_id is not null then 'worker-notifications'
      else 'notifications' end;
  when 'service_quotes' then
    if new.basis not in ('kael_evidence','market_research') then return new; end if;
    select owner_id into recipient from public.service_requests where id=new.request_id;
    destination:='quotes';
  when 'service_quote_scope_reviews' then
    if new.decision is null then recipient:=new.worker_id; destination:='worker-offers';
    else
      if new.decision not in ('countered','agreed') then return new; end if;
      select r.owner_id into recipient from public.service_quotes q join public.service_requests r on r.id=q.request_id where q.id=new.quote_id;
      destination:='quotes';
      event:=event||':'||new.decision;
    end if;
  when 'community_posts' then
    if new.status not in ('published','held','rejected','removed') then return new; end if;
    recipient:=new.author_id; destination:='community'; event:=event||':'||new.status;
  when 'community_comments' then
    if new.status<>'published' then return new; end if;
    if new.parent_id is null then select author_id into recipient from public.community_posts where id=new.post_id;
    else select author_id into recipient from public.community_comments where id=new.parent_id; end if;
    if recipient=new.author_id then return new; end if;
    destination:='community';
  when 'service_cases' then
    select case when j.worker_id=new.opened_by then r.owner_id else j.worker_id end,
      case when j.worker_id=new.opened_by then 'requests' else 'worker-notifications' end into recipient,destination
    from public.service_jobs j join public.service_requests r on r.id=j.request_id where j.id=new.job_id;
  when 'service_requests' then
    perform nestscout_private.queue_device_push(j.worker_id,'worker-notifications',event||':'||txid_current())
      from public.service_jobs j where j.request_id=new.id;
    return new;
  when 'finance_reward_awards' then
    recipient:=new.worker_id; destination:='worker-earnings'; event:=event||':'||new.tier||':'||new.awarded_at;
  when 'finance_orders' then
    recipient:=new.worker_id; destination:='worker-earnings'; event:=event||':'||new.status;
  end case;
  if recipient is not null and event is not null then
    perform nestscout_private.queue_device_push(recipient,destination,event);
  end if;
  return new;
end;
$$;
create trigger route_device_push after insert on public.notifications
for each row execute function nestscout_private.route_device_push();
create trigger route_device_push after insert on public.service_quotes
for each row execute function nestscout_private.route_device_push();
create trigger route_device_push after insert on public.service_cases
for each row execute function nestscout_private.route_device_push();
create trigger route_device_push after insert on nestscout_private.finance_reward_awards
for each row execute function nestscout_private.route_device_push();
create trigger route_device_push after insert or update of status on nestscout_private.finance_orders
for each row execute function nestscout_private.route_device_push();
create trigger route_device_push after insert or update of decision on nestscout_private.service_quote_scope_reviews
for each row execute function nestscout_private.route_device_push();
create trigger route_device_push after insert or update of status on public.community_posts
for each row execute function nestscout_private.route_device_push();
create trigger route_device_push after insert or update of status on public.community_comments
for each row execute function nestscout_private.route_device_push();
create trigger route_device_push after update of preferred_visit_at,cancelled_at on public.service_requests
for each row when (old.preferred_visit_at is distinct from new.preferred_visit_at or old.cancelled_at is distinct from new.cancelled_at) execute function nestscout_private.route_device_push();

create function nestscout_private.dispatch_devices(p_results jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  item jsonb;
  batch jsonb;
begin
  if p_results is not null then
    for item in select value from jsonb_array_elements(p_results) loop
      if item->>'outcome'='unregistered' then
        delete from public.push_tokens t using nestscout_private.device_push d
        where d.id=(item->>'id')::uuid and d.lease=(item->>'lease')::uuid and t.token=d.token
          and t.user_id=d.recipient and t.registered_at<=d.created_at;
      end if;
      update nestscout_private.device_push set lease=null, outcome=item->>'outcome',
        ticket=case when item->>'outcome'='resend' then null else coalesce(item->>'ticket',ticket) end,
        tries=case when item->>'outcome' in ('accepted','resend') then 0 else tries end,
        due=case when item->>'outcome'='accepted' then now()+interval '15 minutes'
          when item->>'outcome'='resend' and sends<5 then now()+interval '5 minutes'
          when item->>'outcome'='retry' and tries<5 then now()+interval '5 minutes' end
      where id=(item->>'id')::uuid and lease=(item->>'lease')::uuid;
    end loop;
    return '[]';
  end if;
  delete from nestscout_private.device_push where created_at<now()-interval '1 day';
  with picked as (
    select d.id,nestscout_private.push_enabled(d.recipient,d.destination)
      and (s.not_after is null or s.not_after>now()) and d.tries<5 and (d.ticket is not null or d.sends<5) as eligible
    from nestscout_private.device_push d join public.push_tokens t on t.token=d.token and t.user_id=d.recipient
    join auth.sessions s on s.id=t.auth_session and s.user_id=t.user_id
    where d.due<=now() order by d.due,d.id limit 100 for update of d skip locked
  ), leased as (
    update nestscout_private.device_push d set lease=gen_random_uuid(),tries=tries+1,
      sends=sends+case when ticket is null then 1 else 0 end,
      due=case when p.eligible then now()+interval '5 minutes' end
    from picked p where p.id=d.id returning d.*
  ) select coalesce(jsonb_agg(jsonb_build_object('id',id,'lease',lease,'token',token,'ticket',ticket,'destination',destination)),'[]')
    into batch from leased where due is not null;
  return batch;
end;
$$;

create function public.dispatch_devices(p_results jsonb) returns jsonb language sql security invoker set search_path=''
as $$ select nestscout_private.dispatch_devices(p_results) $$;
revoke execute on function nestscout_private.bind_push_session(),nestscout_private.push_enabled(uuid,text),
  nestscout_private.queue_device_push(uuid,text,text),nestscout_private.route_device_push(),
  nestscout_private.dispatch_devices(jsonb),public.dispatch_devices(jsonb) from public,anon,authenticated,service_role;
grant execute on function nestscout_private.dispatch_devices(jsonb),public.dispatch_devices(jsonb) to service_role;
