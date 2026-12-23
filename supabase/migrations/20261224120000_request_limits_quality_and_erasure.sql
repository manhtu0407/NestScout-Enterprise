create function nestscout_private.limit_service_requests()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_today timestamptz := date_trunc('day', clock_timestamp() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh';
begin
  if auth.uid() is null then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('request_limit:' || new.owner_id::text, 0));
  if exists (select 1 from public.service_requests r where r.owner_id = new.owner_id and r.submission_key = new.submission_key) then
    return new;
  end if;
  if (select count(*) from public.service_requests r where r.owner_id = new.owner_id and r.cancelled_at is null
    and not exists (select 1 from public.service_jobs j where j.request_id = r.id and j.stage = 'completed')) >= 5 then
    raise exception using errcode = '22023', message = 'open request limit';
  end if;
  if (select count(*) from public.service_requests r where r.owner_id = new.owner_id and r.created_at >= v_today) >= 10 then
    raise exception using errcode = '22023', message = 'daily request limit';
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.limit_service_requests() from public;
create trigger service_requests_limit before insert on public.service_requests
  for each row execute function nestscout_private.limit_service_requests();

create function nestscout_private.admin_quality_review()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
begin
  perform nestscout_private.require_admin_qualification();
  return jsonb_build_object(
    'appeals', coalesce((select jsonb_agg(jsonb_build_object('event_id', a.id, 'worker_id', a.user_id, 'display_name', a.display_name,
        'kind', a.kind, 'points', a.points, 'occurred_at', a.occurred_at, 'note', a.appeal_note, 'appealed_at', a.appealed_at) order by a.appealed_at, a.id)
      from (select e.*, p.display_name from nestscout_private.conduct_events e
        left join public.worker_public_profiles p on p.worker_id = e.user_id
        where e.appealed_at is not null and e.decision is null order by e.appealed_at, e.id limit 50) a), '[]'::jsonb),
    'workers', coalesce((select jsonb_agg(jsonb_build_object('worker_id', w.user_id, 'display_name', p.display_name, 'points', w.points,
        'paused_until', nestscout_private.worker_paused_until(w.user_id), 'review_required', w.points >= 5,
        'events', (select jsonb_agg(jsonb_build_object('event_id', e.id, 'kind', e.kind, 'points', e.points, 'occurred_at', e.occurred_at,
            'state', nestscout_private.conduct_state(e)) order by e.occurred_at desc, e.id)
          from nestscout_private.conduct_events e where e.user_id = w.user_id and e.role = 'worker' and e.occurred_at > v_now - interval '30 days'))
        order by w.points desc, w.user_id)
      from (select e.user_id, sum(e.points)::integer as points from nestscout_private.conduct_events e
        where e.role = 'worker' and e.decision is distinct from 'voided' and e.occurred_at > v_now - interval '30 days'
        group by e.user_id order by 2 desc, 1 limit 50) w
      left join public.worker_public_profiles p on p.worker_id = w.user_id), '[]'::jsonb),
    'low_ratings', coalesce((select jsonb_agg(jsonb_build_object('worker_id', l.worker_id, 'display_name', l.display_name,
        'average', l.average, 'reviews', l.reviews) order by l.average, l.worker_id)
      from (select p.worker_id, p.display_name, round(avg(v.rating), 2) as average, count(*)::integer as reviews
        from public.worker_reviews v join public.worker_public_profiles p on p.id = v.profile_id
        where v.basis = 'customer_submitted' group by p.worker_id, p.display_name
        having count(*) >= 10 and avg(v.rating) < 3.5 order by avg(v.rating), p.worker_id limit 50) l), '[]'::jsonb),
    'customers', coalesce((select jsonb_agg(jsonb_build_object('customer_id', c.user_id, 'display_name', f.display_name,
        'late_cancels', c.late_cancels, 'no_shows', c.no_shows) order by c.late_cancels + c.no_shows desc, c.user_id)
      from (select e.user_id, count(*) filter (where e.kind = 'late_cancel')::integer as late_cancels,
          count(*) filter (where e.kind = 'no_show')::integer as no_shows
        from nestscout_private.conduct_events e where e.role = 'customer' and e.occurred_at > v_now - interval '30 days'
        group by e.user_id order by count(*) desc, e.user_id limit 50) c
      left join public.customer_profiles f on f.user_id = c.user_id), '[]'::jsonb),
    'months', (select jsonb_agg(jsonb_build_object('month', to_char(m.month, 'YYYY-MM'),
        'worker_late_withdrawals', (select count(*) from nestscout_private.conduct_events e where e.role = 'worker' and e.kind = 'late_withdrawal'
          and date_trunc('month', e.occurred_at at time zone 'Asia/Ho_Chi_Minh') = m.month),
        'worker_no_shows', (select count(*) from nestscout_private.conduct_events e where e.role = 'worker' and e.kind = 'no_show'
          and date_trunc('month', e.occurred_at at time zone 'Asia/Ho_Chi_Minh') = m.month),
        'customer_late_cancels', (select count(*) from nestscout_private.conduct_events e where e.role = 'customer' and e.kind = 'late_cancel'
          and date_trunc('month', e.occurred_at at time zone 'Asia/Ho_Chi_Minh') = m.month),
        'customer_no_shows', (select count(*) from nestscout_private.conduct_events e where e.role = 'customer' and e.kind = 'no_show'
          and date_trunc('month', e.occurred_at at time zone 'Asia/Ho_Chi_Minh') = m.month)) order by m.month desc)
      from (select date_trunc('month', v_now at time zone 'Asia/Ho_Chi_Minh') - make_interval(months => n) as month from generate_series(0, 5) n) m),
    'unsettled', coalesce((select jsonb_agg(jsonb_build_object('job_id', u.id, 'reference', u.order_reference, 'worker_id', u.worker_id,
        'display_name', u.display_name, 'completed_at', u.completed_at, 'state', u.state, 'auto_accepted', u.auto_accepted) order by u.completed_at, u.id)
      from (select j.id, j.order_reference, j.worker_id, p.display_name, d.completed_at, coalesce(o.status, 'not_opened') as state,
          nestscout_private.job_auto_accepted(j.id) as auto_accepted
        from public.service_jobs j
        join lateral (select max(e.created_at) as completed_at from public.service_job_events e
          where e.job_id = j.id and e.event in ('accepted', 'auto_accepted')) d on d.completed_at < v_now - interval '3 days'
        left join nestscout_private.finance_orders o on o.job_id = j.id
        left join public.worker_public_profiles p on p.worker_id = j.worker_id
        where j.stage = 'completed' and o.status is distinct from 'settled'
          and not exists (select 1 from nestscout_private.job_settlements s where s.job_id = j.id)
          and exists (select 1 from nestscout_private.finance_policy_versions v where v.policy_revision = 3 and v.test_run is null and v.recorded_at <= d.completed_at)
        order by d.completed_at, j.id limit 50) u), '[]'::jsonb)
  );
end;
$$;
revoke all on function nestscout_private.admin_quality_review() from public;
grant execute on function nestscout_private.admin_quality_review() to authenticated;
create function public.admin_quality_review() returns jsonb language sql stable set search_path = ''
as $$ select nestscout_private.admin_quality_review(); $$;
revoke all on function public.admin_quality_review() from public, anon, authenticated, service_role;
grant execute on function public.admin_quality_review() to authenticated;

create function nestscout_private.account_erasure_blocked(p_user uuid)
returns boolean
language sql stable set search_path = ''
as $$
  select exists (
    select 1 from public.service_jobs j join public.service_requests r on r.id = j.request_id
    left join nestscout_private.finance_orders o on o.job_id = j.id
    where p_user in (r.owner_id, j.worker_id) and (j.stage <> 'completed' or o.status = 'review' or exists (
      select 1 from public.service_cases c where c.job_id = j.id
        and not exists (select 1 from nestscout_private.service_case_resolutions x where x.case_id = c.id)
    ))
  );
$$;
revoke all on function nestscout_private.account_erasure_blocked(uuid) from public;

create or replace function nestscout_private.erase_due_accounts(p_grace interval)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_request public.account_deletion_requests;
  v_done integer := 0;
begin
  if p_grace is null or p_grace < interval '0 seconds' then
    raise exception using errcode = '22023', message = 'invalid grace period';
  end if;
  for v_request in
    select r.* from public.account_deletion_requests r
    where r.processed_at is null and r.requested_at <= clock_timestamp() - p_grace
      and (r.erasure_started_at is null or not exists (select 1 from public.kael_media m where m.owner_id = r.user_id))
      and (r.erasure_started_at is not null or not nestscout_private.account_erasure_blocked(r.user_id))
    order by r.requested_at for update skip locked
  loop
    if v_request.erasure_started_at is null then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael:' || v_request.user_id::text, 0));
      perform nestscout_private.erase_account_data(v_request.user_id);
      update public.kael_media set state = 'deleting', deleting_at = clock_timestamp(), message_id = null
        where owner_id = v_request.user_id and state <> 'deleting';
      update public.account_deletion_requests set erasure_started_at = clock_timestamp() where user_id = v_request.user_id;
    end if;
    if not exists (select 1 from public.kael_media m where m.owner_id = v_request.user_id) then
      update public.account_deletion_requests set processed_at = clock_timestamp() where user_id = v_request.user_id;
      v_done := v_done + 1;
    end if;
  end loop;
  return v_done;
end;
$$;

create or replace function nestscout_private.erase_account_data(p_user uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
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
  update auth.users set banned_until = 'infinity'::timestamptz where id = p_user;
end;
$$;

create or replace function nestscout_private.export_my_data()
returns jsonb
language plpgsql stable security definer set search_path = ''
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
    'conduct_events', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'points', e.points, 'occurred_at', e.occurred_at,
        'appeal_note', e.appeal_note, 'decision', e.decision, 'decision_note', e.decision_note) order by e.occurred_at)
      from nestscout_private.conduct_events e where e.user_id = v_owner), '[]'::jsonb),
    'account_deletion_request', (select to_jsonb(d) from public.account_deletion_requests d where d.user_id = v_owner)
  );
end;
$$;
