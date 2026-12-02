# Canary completion signoff candidate

Review candidate only. Do not execute without separate authorization, fresh Hosted preconditions, approved migration-history handling and a tested recovery plan. The preflight binds this to the audited Canary function definitions and rejects existing signoff objects. This does not record migration history. The applied main migration remains unchanged; Canary finite Auth ban is preserved.

```sql
begin;
do $$
begin
  if to_regclass('nestscout_private.job_signoffs') is not null
    or to_regprocedure('public.customer_job_signoffs()') is not null
    or to_regprocedure('public.sign_job_completion(uuid,jsonb)') is not null then
    raise exception 'signoff objects already exist';
  end if;
  if (select md5(pg_get_functiondef(to_regprocedure('nestscout_private.erase_account_data(uuid)')))) is distinct from '49792275eb58af9e5a11961c371543a1'
    or (select md5(pg_get_functiondef(to_regprocedure('nestscout_private.export_my_data()')))) is distinct from 'abaed34053608a9290a7b166384c8fe0'
    or (select md5(pg_get_constraintdef(oid)) from pg_constraint where conrelid = 'public.notifications'::regclass and conname = 'notifications_kind_check') is distinct from '81b40d37262852563b762fc779487850' then
    raise exception 'Canary signoff repair precondition failed';
  end if;
  if exists (select 1 from supabase_migrations.schema_migrations where version in ('20261201152653', '20261211090000') or name = 'add_job_completion_signoff') then
    raise exception 'signoff migration history already present';
  end if;
end;
$$;
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('quote_received', 'job_assigned', 'job_progress', 'work_submitted', 'job_completed', 'scope_proposed', 'job_offered', 'work_approved',
    'revision_requested', 'work_disputed', 'scope_approved', 'scope_rejected', 'resume_agreed', 'review_received', 'change_requested', 'change_decided',
    'job_auto_accepted', 'dispatch_exhausted', 'job_released', 'job_withdrawn', 'job_escalated', 'escalation_received', 'escalation_resolved',
    'job_en_route', 'job_arrived', 'job_working', 'job_paused', 'booking_hold_ended', 'refund_update', 'balance_due', 'case_resolved', 'payout_update',
    'signature_requested'));

create table nestscout_private.job_signoffs (
  job_id uuid primary key references public.service_jobs (id),
  settlement_id uuid not null unique references nestscout_private.job_settlements (id),
  owner_id uuid not null references auth.users (id),
  opened_at timestamptz not null,
  expires_at timestamptz not null,
  signed_at timestamptz,
  strokes jsonb,
  check (expires_at > opened_at),
  check ((signed_at is null) = (strokes is null)),
  check (signed_at is null or (signed_at >= opened_at and signed_at < expires_at))
);
create index job_signoffs_owner on nestscout_private.job_signoffs (owner_id, opened_at desc);
revoke all on table nestscout_private.job_signoffs from public, anon, authenticated, service_role;

create function nestscout_private.guard_job_signoff_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.signed_at is not null or new.signed_at is null
    or (new.job_id, new.settlement_id, new.owner_id, new.opened_at, new.expires_at)
      is distinct from (old.job_id, old.settlement_id, old.owner_id, old.opened_at, old.expires_at) then
    raise exception using errcode = '22023', message = 'signature record is immutable';
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.guard_job_signoff_change() from public, anon, authenticated, service_role;
create trigger job_signoffs_guard before update on nestscout_private.job_signoffs
  for each row execute function nestscout_private.guard_job_signoff_change();

create function nestscout_private.open_job_signoff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_opened timestamptz := clock_timestamp();
begin
  insert into nestscout_private.job_signoffs (job_id, settlement_id, owner_id, opened_at, expires_at)
    values (new.job_id, new.id, new.owner_id, v_opened, v_opened + interval '10 minutes')
    on conflict (job_id) do nothing;
  if found then
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      values (new.owner_id, 'signature_requested', new.request_id, 'Kael mời bạn ký xác nhận hoàn tất',
        'Công việc đã được thanh toán đủ. Mở ứng dụng để ký trong vòng 10 phút.');
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.open_job_signoff() from public, anon, authenticated, service_role;
create trigger job_settlements_open_signoff_when_created_closed after insert on nestscout_private.job_settlements
  for each row when (new.status = 'closed') execute function nestscout_private.open_job_signoff();
create trigger job_settlements_open_signoff_on_close after update of status on nestscout_private.job_settlements
  for each row when (new.status = 'closed' and old.status is distinct from 'closed') execute function nestscout_private.open_job_signoff();

create function nestscout_private.valid_signature_strokes(p_strokes jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_stroke jsonb;
  v_point jsonb;
  v_axis jsonb;
  v_points integer := 0;
  v_moved boolean := false;
begin
  if p_strokes is null or jsonb_typeof(p_strokes) <> 'array' then
    return false;
  end if;
  if octet_length(p_strokes::text) > 32768 or jsonb_array_length(p_strokes) not between 1 and 64 then
    return false;
  end if;
  for v_stroke in select s.value from jsonb_array_elements(p_strokes) s loop
    if jsonb_typeof(v_stroke) <> 'array' then
      return false;
    end if;
    v_points := v_points + jsonb_array_length(v_stroke);
    if jsonb_array_length(v_stroke) = 0 or v_points > 2000 then
      return false;
    end if;
    for v_point in select p.value from jsonb_array_elements(v_stroke) p loop
      if jsonb_typeof(v_point) <> 'array' then
        return false;
      end if;
      if jsonb_array_length(v_point) <> 2 then
        return false;
      end if;
      for v_axis in select a.value from jsonb_array_elements(v_point) a loop
        if jsonb_typeof(v_axis) <> 'number' then
          return false;
        end if;
        if (v_axis #>> '{}')::numeric not between 0 and 1000 or (v_axis #>> '{}')::numeric % 1 <> 0 then
          return false;
        end if;
      end loop;
      v_moved := v_moved or v_point <> v_stroke -> 0;
    end loop;
  end loop;
  return v_moved;
end;
$$;
revoke all on function nestscout_private.valid_signature_strokes(jsonb) from public, anon, authenticated, service_role;

create function nestscout_private.customer_job_signoffs()
returns table (job_id uuid, request_id uuid, request_summary text, state text, opened_at timestamptz, expires_at timestamptz,
  signed_at timestamptz, server_now timestamptz)
language sql
volatile
security definer
set search_path = ''
as $$
  select g.job_id, t.request_id, r.description,
    case when g.signed_at is not null then 'signed' when c.moment >= g.expires_at then 'expired' else 'awaiting' end,
    g.opened_at, g.expires_at, g.signed_at, c.moment
  from nestscout_private.job_signoffs g
  join nestscout_private.job_settlements t on t.id = g.settlement_id
  join public.service_requests r on r.id = t.request_id and r.owner_id = g.owner_id
  cross join (select clock_timestamp() as moment) c
  where g.owner_id = auth.uid() and coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'false'
  order by g.opened_at desc, g.job_id
  limit 20;
$$;
revoke all on function nestscout_private.customer_job_signoffs() from public, anon, authenticated, service_role;
grant execute on function nestscout_private.customer_job_signoffs() to authenticated;
create function public.customer_job_signoffs()
returns table (job_id uuid, request_id uuid, request_summary text, state text, opened_at timestamptz, expires_at timestamptz,
  signed_at timestamptz, server_now timestamptz)
language sql volatile security invoker set search_path = ''
as $$ select * from nestscout_private.customer_job_signoffs(); $$;
revoke all on function public.customer_job_signoffs() from public, anon, authenticated, service_role;
grant execute on function public.customer_job_signoffs() to authenticated;

create function nestscout_private.sign_job_completion(p_job_id uuid, p_strokes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_signoff nestscout_private.job_signoffs%rowtype;
  v_signed timestamptz;
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'signature unavailable';
  end if;
  select g.* into v_signoff from nestscout_private.job_signoffs g
    join nestscout_private.job_settlements t on t.id = g.settlement_id and t.status = 'closed'
    where g.job_id = p_job_id and g.owner_id = auth.uid()
    for update of g;
  if not found then
    raise exception using errcode = '42501', message = 'signature unavailable';
  end if;
  if v_signoff.signed_at is not null then
    raise exception using errcode = '22023', message = 'already signed';
  end if;
  v_signed := clock_timestamp();
  if v_signed >= v_signoff.expires_at then
    raise exception using errcode = '22023', message = 'signature expired';
  end if;
  if not nestscout_private.valid_signature_strokes(p_strokes) then
    raise exception using errcode = '22023', message = 'invalid signature';
  end if;
  update nestscout_private.job_signoffs g set signed_at = v_signed, strokes = p_strokes where g.job_id = v_signoff.job_id;
  return jsonb_build_object('job_id', v_signoff.job_id, 'state', 'signed', 'signed_at', v_signed);
end;
$$;
revoke all on function nestscout_private.sign_job_completion(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.sign_job_completion(uuid, jsonb) to authenticated;
create function public.sign_job_completion(p_job_id uuid, p_strokes jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.sign_job_completion(p_job_id, p_strokes); $$;
revoke all on function public.sign_job_completion(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.sign_job_completion(uuid, jsonb) to authenticated;

create or replace function nestscout_private.erase_account_data(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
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
  delete from nestscout_private.job_signoffs where owner_id = p_user;
  update auth.users set banned_until = '9999-12-31 23:59:59+00'::timestamptz where id = p_user;
end;
$$;

create or replace function nestscout_private.export_my_data()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
    'account_deletion_request', (select to_jsonb(d) from public.account_deletion_requests d where d.user_id = v_owner)
  );
end;
$$;

commit;

```
