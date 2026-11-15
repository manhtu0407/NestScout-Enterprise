alter table nestscout_private.booking_merchant_policy
  add column sandbox boolean not null default false,
  add column refund_terms_version text check (char_length(refund_terms_version) between 1 and 60),
  add column refund_terms text check (char_length(refund_terms) between 1 and 2000);
alter table nestscout_private.booking_merchant_policy drop constraint booking_merchant_policy_check;
alter table nestscout_private.booking_merchant_policy add constraint booking_merchant_policy_complete check (
  not enabled or (deposit_rate_bps is not null and processor_contract_id is not null
    and verified_merchant_id is not null and refund_terms_version is not null and refund_terms is not null));

alter table public.service_deposit_intents drop constraint service_deposit_intents_status_check;
alter table public.service_deposit_intents
  add column sandbox boolean not null default false,
  add column refund_terms_version text,
  add column refund_terms text,
  add column consented_at timestamptz,
  add column confirmed_at timestamptz,
  add column confirmation_error text check (char_length(confirmation_error) <= 200),
  add constraint service_deposit_intents_status_check check (status in
    ('awaiting_provider', 'awaiting_payment', 'paid', 'expired', 'cancelled', 'late_received', 'unwound')),
  add constraint service_deposit_intents_confirmed_paid check (confirmed_at is null or status in ('paid', 'unwound')),
  add constraint service_deposit_intents_consent_order check (consented_at is null or status <> 'awaiting_provider');
revoke select on table public.service_deposit_intents from authenticated;
grant select (id, hold_id, request_id, quote_id, quote_version, amount_minor, currency, reference, status, expires_at, created_at,
  consented_at, confirmed_at, refund_terms_version)
  on table public.service_deposit_intents to authenticated;

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('quote_received', 'job_assigned', 'job_progress', 'work_submitted', 'job_completed', 'scope_proposed', 'job_offered', 'work_approved',
    'revision_requested', 'work_disputed', 'scope_approved', 'scope_rejected', 'resume_agreed', 'review_received', 'change_requested', 'change_decided',
    'job_auto_accepted', 'dispatch_exhausted', 'job_released', 'job_withdrawn', 'job_escalated', 'escalation_received', 'escalation_resolved',
    'job_en_route', 'job_arrived', 'job_working', 'job_paused', 'booking_hold_ended', 'refund_update'));

create table nestscout_private.deposit_consents (
  id uuid primary key default gen_random_uuid(),
  intent_id uuid not null unique references public.service_deposit_intents (id),
  owner_id uuid not null references auth.users (id),
  consent_key uuid not null,
  terms_hash text not null check (terms_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default clock_timestamp(),
  unique (owner_id, consent_key)
);
revoke all on table nestscout_private.deposit_consents from public, anon, authenticated;

create table nestscout_private.payment_evidence (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (char_length(provider) between 1 and 60),
  provider_event_id text not null check (char_length(provider_event_id) between 1 and 200),
  payload_hash text not null check (payload_hash ~ '^[0-9a-f]{64}$'),
  kind text not null check (kind in ('payment_received', 'payment_failed')),
  purpose text not null default 'deposit' check (purpose in ('deposit', 'balance')),
  processor_contract_id text not null check (char_length(processor_contract_id) between 1 and 120),
  merchant_id text not null check (char_length(merchant_id) between 1 and 120),
  reference uuid,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency = 'VND'),
  occurred_at timestamptz not null,
  received_at timestamptz not null default clock_timestamp(),
  sandbox boolean not null,
  intent_id uuid references public.service_deposit_intents (id),
  disposition text not null check (disposition in
    ('applied', 'excess', 'late', 'unconsented', 'unmatched', 'mismatch', 'failure_recorded')),
  unique (provider, provider_event_id),
  check (disposition <> 'unmatched' or (intent_id is null and reference is not null)),
  check (disposition = 'unmatched' or intent_id is not null)
);
create index payment_evidence_intent on nestscout_private.payment_evidence (intent_id) where intent_id is not null;
create index payment_evidence_open_exceptions on nestscout_private.payment_evidence (received_at)
  where disposition in ('unmatched', 'mismatch');
revoke all on table nestscout_private.payment_evidence from public, anon, authenticated;

create table nestscout_private.service_refunds (
  id uuid primary key default gen_random_uuid(),
  intent_id uuid not null references public.service_deposit_intents (id),
  evidence_id uuid references nestscout_private.payment_evidence (id),
  owner_id uuid not null references auth.users (id),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null default 'VND' check (currency = 'VND'),
  reason text not null check (reason in ('late_payment', 'unconsented_payment', 'excess_payment', 'hold_ended_after_payment',
    'booking_released', 'operator_decision')),
  cause_key text not null check (char_length(cause_key) between 1 and 200),
  status text not null default 'requested' check (status in ('requested', 'approved', 'processing', 'succeeded', 'failed', 'unknown')),
  approved_by uuid references auth.users (id),
  approved_at timestamptz,
  provider_refund_ref text check (char_length(provider_refund_ref) between 1 and 200),
  note text check (char_length(note) <= 500),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (intent_id, cause_key),
  check ((status = 'requested') = (approved_by is null and approved_at is null)),
  check (status <> 'succeeded' or provider_refund_ref is not null)
);
create unique index service_refunds_provider_ref on nestscout_private.service_refunds (provider_refund_ref) where provider_refund_ref is not null;
create index service_refunds_open on nestscout_private.service_refunds (created_at) where status in ('requested', 'approved', 'processing', 'unknown');
revoke all on table nestscout_private.service_refunds from public, anon, authenticated;

create table nestscout_private.refund_events (
  id uuid primary key default gen_random_uuid(),
  refund_id uuid not null references nestscout_private.service_refunds (id),
  provider text not null check (char_length(provider) between 1 and 60),
  provider_event_id text not null check (char_length(provider_event_id) between 1 and 200),
  payload_hash text not null check (payload_hash ~ '^[0-9a-f]{64}$'),
  outcome text not null check (outcome in ('succeeded', 'failed', 'unknown')),
  created_at timestamptz not null default clock_timestamp(),
  unique (provider, provider_event_id)
);
revoke all on table nestscout_private.refund_events from public, anon, authenticated;

create function nestscout_private.intent_collected_minor(p_intent_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(e.amount_minor), 0)::bigint from nestscout_private.payment_evidence e
  where e.intent_id = p_intent_id and e.kind = 'payment_received' and e.purpose = 'deposit'
    and e.disposition in ('applied', 'excess', 'late', 'unconsented');
$$;
revoke all on function nestscout_private.intent_collected_minor(uuid) from public, anon, authenticated;

create function nestscout_private.intent_committed_refund_minor(p_intent_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(r.amount_minor), 0)::bigint from nestscout_private.service_refunds r
  where r.intent_id = p_intent_id and r.status <> 'failed';
$$;
revoke all on function nestscout_private.intent_committed_refund_minor(uuid) from public, anon, authenticated;

create function nestscout_private.guard_refund_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_collected bigint;
  v_committed bigint;
begin
  if tg_op = 'INSERT' then
    perform 1 from public.service_deposit_intents i where i.id = new.intent_id for update;
    v_collected := nestscout_private.intent_collected_minor(new.intent_id);
    v_committed := nestscout_private.intent_committed_refund_minor(new.intent_id);
    if new.status <> 'requested' or v_committed + new.amount_minor > v_collected then
      raise exception using errcode = '22023', message = 'refund exceeds collected funds';
    end if;
    return new;
  end if;
  if new.intent_id is distinct from old.intent_id or new.amount_minor is distinct from old.amount_minor
    or new.owner_id is distinct from old.owner_id or new.cause_key is distinct from old.cause_key
    or new.reason is distinct from old.reason or new.evidence_id is distinct from old.evidence_id then
    raise exception using errcode = '22023', message = 'refund terms are immutable';
  end if;
  if new.status is distinct from old.status and not (
    (old.status = 'requested' and new.status = 'approved')
    or (old.status = 'approved' and new.status in ('processing', 'failed'))
    or (old.status = 'processing' and new.status in ('succeeded', 'failed', 'unknown'))
    or (old.status = 'unknown' and new.status in ('succeeded', 'failed'))) then
    raise exception using errcode = '22023', message = 'refund transition not allowed';
  end if;
  new.version := old.version + 1;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
revoke all on function nestscout_private.guard_refund_change() from public, anon, authenticated;
create trigger service_refunds_guard before insert or update on nestscout_private.service_refunds
  for each row execute function nestscout_private.guard_refund_change();

create function nestscout_private.request_booking_refund(p_intent_id uuid, p_evidence_id uuid, p_amount bigint, p_reason text, p_cause text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_id uuid;
  v_label text;
begin
  if p_amount is null or p_amount <= 0 then
    return null;
  end if;
  select r.id into v_id from nestscout_private.service_refunds r where r.intent_id = p_intent_id and r.cause_key = p_cause;
  if v_id is not null then
    return v_id;
  end if;
  select i.owner_id into v_owner from public.service_deposit_intents i where i.id = p_intent_id;
  insert into nestscout_private.service_refunds (intent_id, evidence_id, owner_id, amount_minor, reason, cause_key)
    values (p_intent_id, p_evidence_id, v_owner, p_amount, p_reason, p_cause) returning id into v_id;
  insert into public.notifications (recipient_id, kind, request_id, title, body)
    select v_owner, 'refund_update', i.request_id, 'Đã ghi nhận yêu cầu hoàn tiền',
      'Hệ thống đã nhận một khoản chuyển liên quan đến yêu cầu “' || coalesce(left(btrim(split_part(btrim(r.description), E'\n', 1)), 48), '')
      || '” nhưng không thể giữ lịch. Yêu cầu hoàn tiền đã được ghi nhận; đây chưa phải xác nhận đã hoàn tiền.'
    from public.service_deposit_intents i join public.service_requests r on r.id = i.request_id where i.id = p_intent_id;
  return v_id;
end;
$$;
revoke all on function nestscout_private.request_booking_refund(uuid, uuid, bigint, text, text) from public, anon, authenticated;

create or replace function nestscout_private.close_open_deposit_for_hold()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_intent public.service_deposit_intents%rowtype;
  v_remaining bigint;
begin
  if new.state not in ('released', 'expired') or old.state not in ('held', 'confirmed') then
    return new;
  end if;
  select * into v_intent from public.service_deposit_intents i where i.hold_id = new.id for update;
  if not found then
    return new;
  end if;
  if v_intent.status in ('awaiting_provider', 'awaiting_payment', 'paid') then
    update public.service_deposit_intents set status = case
      when old.state = 'confirmed' then 'unwound'
      when new.state = 'expired' then 'expired'
      else 'cancelled' end
      where id = v_intent.id;
  end if;
  v_remaining := nestscout_private.intent_collected_minor(v_intent.id) - nestscout_private.intent_committed_refund_minor(v_intent.id);
  if v_remaining > 0 then
    perform nestscout_private.request_booking_refund(v_intent.id, null, v_remaining,
      case when old.state = 'confirmed' then 'booking_released' else 'hold_ended_after_payment' end, 'hold:' || new.id::text);
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.close_open_deposit_for_hold() from public, anon, authenticated;

create function nestscout_private.unwind_booking_on_job_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.service_booking_holds set state = 'released', resolved_at = clock_timestamp()
    where request_id = old.request_id and invitation_id = old.invitation_id and state = 'confirmed';
  return old;
end;
$$;
revoke all on function nestscout_private.unwind_booking_on_job_delete() from public, anon, authenticated;
create trigger service_jobs_unwind_booking after delete on public.service_jobs
  for each row execute function nestscout_private.unwind_booking_on_job_delete();

create or replace function nestscout_private.worker_unavailable_reason(p_worker_id uuid, p_request_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_settings nestscout_private.auto_dispatch_settings%rowtype;
  v_visit timestamptz;
begin
  select * into v_settings from nestscout_private.auto_dispatch_settings;
  if (select count(*) from public.service_jobs j where j.worker_id = p_worker_id and j.stage not in ('submitted', 'completed'))
    + (select count(*) from public.service_booking_holds h where h.worker_id = p_worker_id and h.state = 'held'
        and h.expires_at > clock_timestamp() and h.request_id <> p_request_id)
    >= v_settings.max_active_jobs_per_worker then
    return 'capacity';
  end if;
  select r.preferred_visit_at into v_visit from public.service_requests r where r.id = p_request_id;
  if v_visit is not null and (exists (
    select 1 from public.service_jobs j
    join public.service_requests r2 on r2.id = j.request_id
    where j.worker_id = p_worker_id and j.stage not in ('submitted', 'completed') and j.request_id <> p_request_id
      and r2.preferred_visit_at is not null
      and abs(extract(epoch from (r2.preferred_visit_at - v_visit))) < v_settings.visit_conflict_minutes * 60)
    or exists (
    select 1 from public.service_booking_holds h
    join public.service_requests r3 on r3.id = h.request_id
    where h.worker_id = p_worker_id and h.state = 'held' and h.expires_at > clock_timestamp() and h.request_id <> p_request_id
      and r3.preferred_visit_at is not null
      and abs(extract(epoch from (r3.preferred_visit_at - v_visit))) < v_settings.visit_conflict_minutes * 60)) then
    return 'schedule_conflict';
  end if;
  return null;
end;
$$;
revoke all on function nestscout_private.worker_unavailable_reason(uuid, uuid) from public, anon, authenticated;

create function nestscout_private.deposit_terms_hash(p_intent_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select encode(sha256(convert_to(jsonb_build_object(
    'intent_id', i.id, 'hold_id', i.hold_id, 'quote_id', i.quote_id, 'quote_version', i.quote_version,
    'amount_minor', i.amount_minor, 'currency', i.currency, 'merchant_id', i.merchant_id,
    'processor_contract_id', i.processor_contract_id, 'expires_at', i.expires_at,
    'refund_terms_version', i.refund_terms_version, 'refund_terms', i.refund_terms)::text, 'UTF8')), 'hex')
  from public.service_deposit_intents i where i.id = p_intent_id;
$$;
revoke all on function nestscout_private.deposit_terms_hash(uuid) from public, anon, authenticated;

create or replace function nestscout_private.prepare_service_deposit(p_hold_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer uuid := auth.uid();
  v_request_id uuid;
  v_hold public.service_booking_holds%rowtype;
  v_quote public.service_quotes%rowtype;
  v_policy nestscout_private.booking_merchant_policy%rowtype;
  v_existing public.service_deposit_intents%rowtype;
  v_amount bigint;
begin
  if v_customer is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' or p_hold_id is null then
    raise exception using errcode = '42501', message = 'deposit unavailable';
  end if;
  select h.request_id into v_request_id from public.service_booking_holds h
    where h.id = p_hold_id and h.owner_id = v_customer;
  if v_request_id is null then raise exception using errcode = '42501', message = 'deposit unavailable'; end if;
  perform 1 from public.service_requests r where r.id = v_request_id and r.owner_id = v_customer and r.cancelled_at is null for update;
  if not found then raise exception using errcode = '22023', message = 'request unavailable'; end if;
  select * into v_hold from public.service_booking_holds h where h.id = p_hold_id for update;
  if v_hold.state <> 'held' or v_hold.expires_at <= clock_timestamp() then
    raise exception using errcode = '22023', message = 'hold unavailable';
  end if;
  select * into v_existing from public.service_deposit_intents i where i.hold_id = v_hold.id;
  if found then
    if v_existing.status in ('awaiting_provider', 'awaiting_payment') and v_existing.expires_at > clock_timestamp() then
      return nestscout_private.deposit_state_json(v_existing.id);
    end if;
    raise exception using errcode = '22023', message = 'deposit intent unavailable';
  end if;
  if not (select enabled from nestscout_private.booking_v3_settings where singleton) then
    raise exception using errcode = '22023', message = 'booking V3 unavailable';
  end if;
  select * into v_policy from nestscout_private.booking_merchant_policy where singleton;
  if not v_policy.enabled then
    raise exception using errcode = '22023', message = 'deposit provider not configured';
  end if;
  select * into v_quote from public.service_quotes q where q.id = v_hold.quote_id and q.request_id = v_hold.request_id
    and q.version = v_hold.quote_version and q.accepted_at is not null and q.rejected_at is null;
  if not found then raise exception using errcode = '40001', message = 'stale quote'; end if;
  v_amount := ceil(v_quote.amount_minor::numeric * v_policy.deposit_rate_bps / 10000)::bigint;
  if v_amount <= 0 or v_amount > v_quote.amount_minor then
    raise exception using errcode = '22023', message = 'invalid deposit terms';
  end if;
  insert into public.service_deposit_intents (hold_id, request_id, quote_id, quote_version, owner_id, worker_id,
    amount_minor, processor_contract_id, merchant_id, expires_at, sandbox, refund_terms_version, refund_terms)
    values (v_hold.id, v_hold.request_id, v_hold.quote_id, v_hold.quote_version, v_hold.owner_id, v_hold.worker_id,
      v_amount, v_policy.processor_contract_id, v_policy.verified_merchant_id, v_hold.expires_at, v_policy.sandbox,
      v_policy.refund_terms_version, v_policy.refund_terms)
    returning * into v_existing;
  return nestscout_private.deposit_state_json(v_existing.id);
end;
$$;
revoke all on function nestscout_private.prepare_service_deposit(uuid) from public, anon, authenticated;
grant execute on function nestscout_private.prepare_service_deposit(uuid) to authenticated;

create function nestscout_private.deposit_state_json(p_intent_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', i.id, 'status', i.status, 'amount_minor', i.amount_minor, 'currency', i.currency,
    'expires_at', i.expires_at, 'payable', false, 'consented', i.consented_at is not null,
    'refund_terms_version', i.refund_terms_version, 'refund_terms', i.refund_terms,
    'terms_hash', nestscout_private.deposit_terms_hash(i.id))
  from public.service_deposit_intents i where i.id = p_intent_id;
$$;
revoke all on function nestscout_private.deposit_state_json(uuid) from public, anon, authenticated;

create function nestscout_private.service_deposit_terms(p_intent_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_customer uuid := auth.uid();
begin
  if v_customer is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' or p_intent_id is null
    or not exists (select 1 from public.service_deposit_intents i where i.id = p_intent_id and i.owner_id = v_customer) then
    raise exception using errcode = '42501', message = 'deposit unavailable';
  end if;
  return nestscout_private.deposit_state_json(p_intent_id);
end;
$$;
revoke all on function nestscout_private.service_deposit_terms(uuid) from public, anon, authenticated;
grant execute on function nestscout_private.service_deposit_terms(uuid) to authenticated;
create function public.service_deposit_terms(p_intent_id uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select nestscout_private.service_deposit_terms(p_intent_id); $$;
revoke all on function public.service_deposit_terms(uuid) from public, anon, authenticated;
grant execute on function public.service_deposit_terms(uuid) to authenticated;

create function nestscout_private.consent_to_service_deposit(p_intent_id uuid, p_terms_hash text, p_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer uuid := auth.uid();
  v_request_id uuid;
  v_intent public.service_deposit_intents%rowtype;
  v_hold public.service_booking_holds%rowtype;
  v_consent nestscout_private.deposit_consents%rowtype;
begin
  if v_customer is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or p_intent_id is null or p_key is null or p_terms_hash is null or p_terms_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '42501', message = 'deposit unavailable';
  end if;
  select i.request_id into v_request_id from public.service_deposit_intents i where i.id = p_intent_id and i.owner_id = v_customer;
  if v_request_id is null then raise exception using errcode = '42501', message = 'deposit unavailable'; end if;
  perform 1 from public.service_requests r where r.id = v_request_id and r.owner_id = v_customer and r.cancelled_at is null for update;
  if not found then raise exception using errcode = '22023', message = 'request unavailable'; end if;
  select * into v_intent from public.service_deposit_intents i where i.id = p_intent_id for update;
  select * into v_hold from public.service_booking_holds h where h.id = v_intent.hold_id for update;
  select * into v_consent from nestscout_private.deposit_consents c where c.owner_id = v_customer and c.consent_key = p_key;
  if found then
    if v_consent.intent_id = p_intent_id and v_consent.terms_hash = p_terms_hash then
      return nestscout_private.deposit_state_json(p_intent_id);
    end if;
    raise exception using errcode = '22023', message = 'consent key conflict';
  end if;
  select * into v_consent from nestscout_private.deposit_consents c where c.intent_id = p_intent_id;
  if found then
    if v_consent.terms_hash = p_terms_hash then
      return nestscout_private.deposit_state_json(p_intent_id);
    end if;
    raise exception using errcode = '22023', message = 'consent key conflict';
  end if;
  if v_intent.status <> 'awaiting_provider' then
    raise exception using errcode = '22023', message = 'deposit intent unavailable';
  end if;
  if v_hold.state <> 'held' or v_hold.expires_at <= clock_timestamp() or v_intent.expires_at <= clock_timestamp() then
    raise exception using errcode = '22023', message = 'hold unavailable';
  end if;
  if not (select enabled from nestscout_private.booking_v3_settings where singleton)
    or not (select enabled from nestscout_private.booking_merchant_policy where singleton) then
    raise exception using errcode = '22023', message = 'booking V3 unavailable';
  end if;
  if p_terms_hash <> nestscout_private.deposit_terms_hash(v_intent.id) then
    raise exception using errcode = '40001', message = 'stale terms';
  end if;
  insert into nestscout_private.deposit_consents (intent_id, owner_id, consent_key, terms_hash)
    values (v_intent.id, v_customer, p_key, p_terms_hash);
  update public.service_deposit_intents set status = 'awaiting_payment', consented_at = clock_timestamp() where id = v_intent.id;
  return nestscout_private.deposit_state_json(v_intent.id);
end;
$$;
revoke all on function nestscout_private.consent_to_service_deposit(uuid, text, uuid) from public, anon, authenticated;
grant execute on function nestscout_private.consent_to_service_deposit(uuid, text, uuid) to authenticated;
create function public.consent_to_service_deposit(p_intent_id uuid, p_terms_hash text, p_key uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.consent_to_service_deposit(p_intent_id, p_terms_hash, p_key); $$;
revoke all on function public.consent_to_service_deposit(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.consent_to_service_deposit(uuid, text, uuid) to authenticated;

create function nestscout_private.confirm_booking_for_intent(p_intent_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_intent public.service_deposit_intents%rowtype;
  v_hold public.service_booking_holds%rowtype;
  v_invite public.service_invitations%rowtype;
  v_job uuid;
begin
  select * into v_intent from public.service_deposit_intents i where i.id = p_intent_id for update;
  if not found or v_intent.status <> 'paid'
    or nestscout_private.intent_collected_minor(v_intent.id) < v_intent.amount_minor then
    raise exception using errcode = '22023', message = 'deposit not verified';
  end if;
  select * into v_hold from public.service_booking_holds h where h.id = v_intent.hold_id for update;
  if v_hold.state <> 'held' or v_hold.expires_at <= clock_timestamp() then
    raise exception using errcode = '40001', message = 'hold unavailable';
  end if;
  select * into v_invite from public.service_invitations i where i.id = v_hold.invitation_id for update;
  if v_invite.state <> 'open' or v_invite.quote_id is distinct from v_hold.quote_id then
    raise exception using errcode = '40001', message = 'invitation unavailable';
  end if;
  if exists (select 1 from public.service_jobs j where j.request_id = v_hold.request_id)
    or exists (select 1 from public.service_requests r where r.id = v_hold.request_id and r.cancelled_at is not null) then
    raise exception using errcode = '40001', message = 'already assigned';
  end if;
  update public.service_booking_holds set state = 'confirmed', resolved_at = clock_timestamp() where id = v_hold.id;
  v_job := nestscout_private.assign_invitation(v_hold.invitation_id, v_hold.worker_id);
  update public.service_deposit_intents set confirmed_at = clock_timestamp(), confirmation_error = null where id = v_intent.id;
  update public.service_invitations set state = 'cancelled'
    where request_id = v_hold.request_id and id <> v_hold.invitation_id and state = 'open';
  return v_job;
end;
$$;
revoke all on function nestscout_private.confirm_booking_for_intent(uuid) from public, anon, authenticated;

create function nestscout_private.require_service_role()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'trusted server required';
  end if;
end;
$$;
revoke all on function nestscout_private.require_service_role() from public, anon, authenticated;

create function nestscout_private.payment_evidence_result(p_evidence_id uuid, p_duplicate boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('evidence_id', e.id, 'disposition', e.disposition, 'duplicate', p_duplicate,
    'intent_status', i.status, 'booking_confirmed', coalesce(i.confirmed_at is not null, false),
    'refund_id', (select r.id from nestscout_private.service_refunds r where r.evidence_id = e.id order by r.created_at limit 1))
  from nestscout_private.payment_evidence e left join public.service_deposit_intents i on i.id = e.intent_id
  where e.id = p_evidence_id;
$$;
revoke all on function nestscout_private.payment_evidence_result(uuid, boolean) from public, anon, authenticated;

create function nestscout_private.record_payment_evidence(
  p_provider text, p_event_id text, p_payload_hash text, p_kind text, p_purpose text, p_contract_id text, p_merchant_id text,
  p_reference uuid, p_amount_minor bigint, p_currency text, p_occurred_at timestamptz, p_sandbox boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing nestscout_private.payment_evidence%rowtype;
  v_intent public.service_deposit_intents%rowtype;
  v_hold public.service_booking_holds%rowtype;
  v_request public.service_requests%rowtype;
  v_evidence uuid;
  v_disposition text;
  v_before bigint;
  v_total bigint;
  v_excess bigint;
  v_open boolean;
  v_error text;
begin
  perform nestscout_private.require_service_role();
  if p_provider is null or p_event_id is null or p_payload_hash is null or p_payload_hash !~ '^[0-9a-f]{64}$'
    or p_kind not in ('payment_received', 'payment_failed') or p_purpose is distinct from 'deposit'
    or p_contract_id is null or p_merchant_id is null or p_reference is null or p_amount_minor is null or p_amount_minor <= 0
    or p_currency is distinct from 'VND' or p_occurred_at is null or p_sandbox is null
    or char_length(p_provider) not between 1 and 60 or char_length(p_event_id) not between 1 and 200
    or char_length(p_contract_id) not between 1 and 120 or char_length(p_merchant_id) not between 1 and 120 then
    raise exception using errcode = '22023', message = 'invalid payment evidence';
  end if;
  select * into v_intent from public.service_deposit_intents i where i.reference = p_reference;
  if found then
    perform 1 from public.service_requests r where r.id = v_intent.request_id for update;
  end if;
  select * into v_existing from nestscout_private.payment_evidence e where e.provider = p_provider and e.provider_event_id = p_event_id;
  if found then
    if v_existing.payload_hash <> p_payload_hash then
      raise exception using errcode = '40001', message = 'evidence event conflict';
    end if;
    return nestscout_private.payment_evidence_result(v_existing.id, true);
  end if;
  if v_intent.id is null then
    insert into nestscout_private.payment_evidence (provider, provider_event_id, payload_hash, kind, purpose, processor_contract_id,
      merchant_id, reference, amount_minor, currency, occurred_at, sandbox, intent_id, disposition)
      values (p_provider, p_event_id, p_payload_hash, p_kind, p_purpose, p_contract_id, p_merchant_id, p_reference, p_amount_minor,
        p_currency, p_occurred_at, p_sandbox, null, 'unmatched')
      on conflict (provider, provider_event_id) do nothing returning id into v_evidence;
    if v_evidence is null then
      select * into v_existing from nestscout_private.payment_evidence e where e.provider = p_provider and e.provider_event_id = p_event_id;
      if v_existing.payload_hash <> p_payload_hash then
        raise exception using errcode = '40001', message = 'evidence event conflict';
      end if;
      return nestscout_private.payment_evidence_result(v_existing.id, true);
    end if;
    return nestscout_private.payment_evidence_result(v_evidence, false);
  end if;
  select * into v_request from public.service_requests r where r.id = v_intent.request_id;
  select * into v_intent from public.service_deposit_intents i where i.id = v_intent.id for update;
  select * into v_hold from public.service_booking_holds h where h.id = v_intent.hold_id for update;
  if v_hold.state = 'held' and v_hold.expires_at <= clock_timestamp() then
    update public.service_booking_holds set state = 'expired', resolved_at = clock_timestamp() where id = v_hold.id;
    select * into v_hold from public.service_booking_holds h where h.id = v_hold.id;
    select * into v_intent from public.service_deposit_intents i where i.id = v_intent.id;
  end if;
  v_before := nestscout_private.intent_collected_minor(v_intent.id);
  v_open := v_intent.status in ('awaiting_payment', 'paid') and v_intent.confirmed_at is null
    and v_hold.state = 'held' and v_hold.expires_at > clock_timestamp() and v_request.cancelled_at is null
    and not exists (select 1 from public.service_jobs j where j.request_id = v_intent.request_id);
  if p_contract_id <> v_intent.processor_contract_id or p_merchant_id <> v_intent.merchant_id
    or p_currency <> v_intent.currency or p_sandbox <> v_intent.sandbox then
    v_disposition := 'mismatch';
  elsif p_kind = 'payment_failed' then
    v_disposition := 'failure_recorded';
  elsif v_intent.status = 'awaiting_provider' then
    v_disposition := 'unconsented';
  elsif v_open and v_before >= v_intent.amount_minor then
    v_disposition := 'excess';
  elsif v_open then
    v_disposition := 'applied';
  elsif v_intent.status = 'paid' and v_intent.confirmed_at is not null then
    v_disposition := 'excess';
  else
    v_disposition := 'late';
  end if;
  insert into nestscout_private.payment_evidence (provider, provider_event_id, payload_hash, kind, purpose, processor_contract_id,
    merchant_id, reference, amount_minor, currency, occurred_at, sandbox, intent_id, disposition)
    values (p_provider, p_event_id, p_payload_hash, p_kind, p_purpose, p_contract_id, p_merchant_id, p_reference, p_amount_minor,
      p_currency, p_occurred_at, p_sandbox, v_intent.id, v_disposition)
    returning id into v_evidence;
  if v_disposition = 'applied' then
    v_total := v_before + p_amount_minor;
    if v_total >= v_intent.amount_minor then
      update public.service_deposit_intents set status = 'paid' where id = v_intent.id;
      begin
        perform nestscout_private.confirm_booking_for_intent(v_intent.id);
      exception when others then
        get stacked diagnostics v_error = message_text;
        update public.service_deposit_intents set confirmation_error = left(sqlstate || ': ' || coalesce(v_error, ''), 200)
          where id = v_intent.id;
      end;
      v_excess := v_total - v_intent.amount_minor;
      if v_excess > 0 then
        perform nestscout_private.request_booking_refund(v_intent.id, v_evidence, v_excess, 'excess_payment', 'evidence:' || v_evidence::text);
      end if;
    end if;
  elsif v_disposition = 'excess' then
    perform nestscout_private.request_booking_refund(v_intent.id, v_evidence, p_amount_minor, 'excess_payment', 'evidence:' || v_evidence::text);
  elsif v_disposition = 'unconsented' then
    perform nestscout_private.request_booking_refund(v_intent.id, v_evidence, p_amount_minor, 'unconsented_payment', 'evidence:' || v_evidence::text);
  elsif v_disposition = 'late' then
    if v_intent.status in ('expired', 'cancelled') then
      update public.service_deposit_intents set status = 'late_received' where id = v_intent.id;
    end if;
    perform nestscout_private.request_booking_refund(v_intent.id, v_evidence, p_amount_minor, 'late_payment', 'evidence:' || v_evidence::text);
  end if;
  return nestscout_private.payment_evidence_result(v_evidence, false);
end;
$$;
revoke all on function nestscout_private.record_payment_evidence(text, text, text, text, text, text, text, uuid, bigint, text, timestamptz, boolean) from public, anon, authenticated;
grant execute on function nestscout_private.record_payment_evidence(text, text, text, text, text, text, text, uuid, bigint, text, timestamptz, boolean) to service_role;
create function public.record_payment_evidence(
  p_provider text, p_event_id text, p_payload_hash text, p_kind text, p_purpose text, p_contract_id text, p_merchant_id text,
  p_reference uuid, p_amount_minor bigint, p_currency text, p_occurred_at timestamptz, p_sandbox boolean)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.record_payment_evidence(p_provider, p_event_id, p_payload_hash, p_kind, p_purpose, p_contract_id,
  p_merchant_id, p_reference, p_amount_minor, p_currency, p_occurred_at, p_sandbox); $$;
revoke all on function public.record_payment_evidence(text, text, text, text, text, text, text, uuid, bigint, text, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.record_payment_evidence(text, text, text, text, text, text, text, uuid, bigint, text, timestamptz, boolean) to service_role;

create function nestscout_private.reconcile_deposit_intent(p_intent_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_intent public.service_deposit_intents%rowtype;
  v_hold public.service_booking_holds%rowtype;
  v_request_id uuid;
  v_collected bigint;
  v_committed bigint;
  v_confirmed boolean;
  v_error text;
  v_actions text[] := '{}';
begin
  perform nestscout_private.require_service_role();
  select i.request_id into v_request_id from public.service_deposit_intents i where i.id = p_intent_id;
  if v_request_id is null then
    raise exception using errcode = '22023', message = 'deposit intent unavailable';
  end if;
  perform 1 from public.service_requests r where r.id = v_request_id for update;
  select * into v_intent from public.service_deposit_intents i where i.id = p_intent_id for update;
  select * into v_hold from public.service_booking_holds h where h.id = v_intent.hold_id for update;
  if v_hold.state = 'held' and v_hold.expires_at <= clock_timestamp() then
    update public.service_booking_holds set state = 'expired', resolved_at = clock_timestamp() where id = v_hold.id;
    v_actions := array_append(v_actions, 'expired_hold');
    select * into v_hold from public.service_booking_holds h where h.id = v_hold.id;
  end if;
  select * into v_intent from public.service_deposit_intents i where i.id = p_intent_id;
  v_collected := nestscout_private.intent_collected_minor(v_intent.id);
  if v_hold.state = 'held' and v_intent.confirmed_at is null and v_collected >= v_intent.amount_minor then
    if v_intent.status <> 'paid' then
      update public.service_deposit_intents set status = 'paid' where id = v_intent.id;
    end if;
    begin
      perform nestscout_private.confirm_booking_for_intent(v_intent.id);
      v_actions := array_append(v_actions, 'confirmed_booking');
    exception when others then
      get stacked diagnostics v_error = message_text;
      update public.service_deposit_intents set confirmation_error = left(sqlstate || ': ' || coalesce(v_error, ''), 200)
        where id = v_intent.id;
      v_actions := array_append(v_actions, 'confirmation_failed');
    end;
  end if;
  select * into v_intent from public.service_deposit_intents i where i.id = p_intent_id;
  select * into v_hold from public.service_booking_holds h where h.id = v_intent.hold_id;
  v_committed := nestscout_private.intent_committed_refund_minor(v_intent.id);
  if v_hold.state in ('expired', 'released') and v_collected - v_committed > 0 then
    perform nestscout_private.request_booking_refund(v_intent.id, null, v_collected - v_committed,
      'hold_ended_after_payment', 'hold:' || v_hold.id::text);
    v_actions := array_append(v_actions, 'requested_refund');
  end if;
  v_confirmed := v_intent.confirmed_at is not null;
  return jsonb_build_object('intent_id', v_intent.id, 'status', v_intent.status, 'hold_state', v_hold.state,
    'booking_confirmed', v_confirmed, 'collected_minor', v_collected,
    'refund_committed_minor', nestscout_private.intent_committed_refund_minor(v_intent.id), 'actions', to_jsonb(v_actions));
end;
$$;
revoke all on function nestscout_private.reconcile_deposit_intent(uuid) from public, anon, authenticated;
grant execute on function nestscout_private.reconcile_deposit_intent(uuid) to service_role;
create function public.reconcile_deposit_intent(p_intent_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.reconcile_deposit_intent(p_intent_id); $$;
revoke all on function public.reconcile_deposit_intent(uuid) from public, anon, authenticated;
grant execute on function public.reconcile_deposit_intent(uuid) to service_role;

create function nestscout_private.approve_service_refund(p_refund_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_refund nestscout_private.service_refunds%rowtype;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.is_escalation_operator(v_actor) then
    raise exception using errcode = '42501', message = 'operator required';
  end if;
  select * into v_refund from nestscout_private.service_refunds r where r.id = p_refund_id for update;
  if not found then
    raise exception using errcode = '22023', message = 'refund unavailable';
  end if;
  if v_refund.status = 'requested' then
    update nestscout_private.service_refunds set status = 'approved', approved_by = v_actor, approved_at = clock_timestamp()
      where id = v_refund.id returning * into v_refund;
  end if;
  return jsonb_build_object('id', v_refund.id, 'status', v_refund.status, 'amount_minor', v_refund.amount_minor);
end;
$$;
revoke all on function nestscout_private.approve_service_refund(uuid) from public, anon, authenticated;
grant execute on function nestscout_private.approve_service_refund(uuid) to authenticated;
create function public.approve_service_refund(p_refund_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.approve_service_refund(p_refund_id); $$;
revoke all on function public.approve_service_refund(uuid) from public, anon, authenticated;
grant execute on function public.approve_service_refund(uuid) to authenticated;

create function nestscout_private.operator_request_service_refund(p_intent_id uuid, p_amount_minor bigint, p_key uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_request_id uuid;
  v_id uuid;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.is_escalation_operator(v_actor) then
    raise exception using errcode = '42501', message = 'operator required';
  end if;
  if p_intent_id is null or p_key is null or p_amount_minor is null or p_amount_minor <= 0
    or v_note is null or char_length(v_note) > 500 then
    raise exception using errcode = '22023', message = 'invalid refund request';
  end if;
  select i.request_id into v_request_id from public.service_deposit_intents i where i.id = p_intent_id;
  if v_request_id is null then
    raise exception using errcode = '22023', message = 'deposit intent unavailable';
  end if;
  perform 1 from public.service_requests r where r.id = v_request_id for update;
  v_id := nestscout_private.request_booking_refund(p_intent_id, null, p_amount_minor, 'operator_decision', 'operator:' || p_key::text);
  update nestscout_private.service_refunds set note = v_note where id = v_id and note is null;
  return jsonb_build_object('id', v_id, 'status', (select r.status from nestscout_private.service_refunds r where r.id = v_id));
end;
$$;
revoke all on function nestscout_private.operator_request_service_refund(uuid, bigint, uuid, text) from public, anon, authenticated;
grant execute on function nestscout_private.operator_request_service_refund(uuid, bigint, uuid, text) to authenticated;
create function public.operator_request_service_refund(p_intent_id uuid, p_amount_minor bigint, p_key uuid, p_note text)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.operator_request_service_refund(p_intent_id, p_amount_minor, p_key, p_note); $$;
revoke all on function public.operator_request_service_refund(uuid, bigint, uuid, text) from public, anon, authenticated;
grant execute on function public.operator_request_service_refund(uuid, bigint, uuid, text) to authenticated;

create function nestscout_private.begin_service_refund(p_refund_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refund nestscout_private.service_refunds%rowtype;
begin
  perform nestscout_private.require_service_role();
  select * into v_refund from nestscout_private.service_refunds r where r.id = p_refund_id for update;
  if not found or v_refund.status not in ('approved', 'processing') then
    raise exception using errcode = '22023', message = 'refund unavailable';
  end if;
  if v_refund.status = 'approved' then
    update nestscout_private.service_refunds set status = 'processing' where id = v_refund.id returning * into v_refund;
  end if;
  return jsonb_build_object('id', v_refund.id, 'status', v_refund.status, 'amount_minor', v_refund.amount_minor,
    'currency', v_refund.currency, 'intent_id', v_refund.intent_id);
end;
$$;
revoke all on function nestscout_private.begin_service_refund(uuid) from public, anon, authenticated;
grant execute on function nestscout_private.begin_service_refund(uuid) to service_role;
create function public.begin_service_refund(p_refund_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.begin_service_refund(p_refund_id); $$;
revoke all on function public.begin_service_refund(uuid) from public, anon, authenticated;
grant execute on function public.begin_service_refund(uuid) to service_role;

create function nestscout_private.record_service_refund_outcome(
  p_refund_id uuid, p_provider text, p_event_id text, p_payload_hash text, p_outcome text, p_provider_ref text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refund nestscout_private.service_refunds%rowtype;
  v_event nestscout_private.refund_events%rowtype;
begin
  perform nestscout_private.require_service_role();
  if p_refund_id is null or p_provider is null or p_event_id is null or p_payload_hash is null or p_payload_hash !~ '^[0-9a-f]{64}$'
    or p_outcome not in ('succeeded', 'failed', 'unknown') or (p_outcome = 'succeeded' and nullif(btrim(coalesce(p_provider_ref, '')), '') is null)
    or char_length(p_provider) not between 1 and 60 or char_length(p_event_id) not between 1 and 200 then
    raise exception using errcode = '22023', message = 'invalid refund evidence';
  end if;
  select * into v_refund from nestscout_private.service_refunds r where r.id = p_refund_id for update;
  if not found then
    raise exception using errcode = '22023', message = 'refund unavailable';
  end if;
  select * into v_event from nestscout_private.refund_events e where e.provider = p_provider and e.provider_event_id = p_event_id;
  if found then
    if v_event.payload_hash <> p_payload_hash or v_event.refund_id <> p_refund_id then
      raise exception using errcode = '40001', message = 'evidence event conflict';
    end if;
    return jsonb_build_object('id', v_refund.id, 'status', v_refund.status, 'duplicate', true);
  end if;
  if v_refund.status in ('succeeded', 'failed') then
    if v_refund.status <> p_outcome then
      raise exception using errcode = '40001', message = 'refund already final';
    end if;
    insert into nestscout_private.refund_events (refund_id, provider, provider_event_id, payload_hash, outcome)
      values (v_refund.id, p_provider, p_event_id, p_payload_hash, p_outcome);
    return jsonb_build_object('id', v_refund.id, 'status', v_refund.status, 'duplicate', true);
  end if;
  if v_refund.status not in ('processing', 'unknown') then
    raise exception using errcode = '22023', message = 'refund transition not allowed';
  end if;
  insert into nestscout_private.refund_events (refund_id, provider, provider_event_id, payload_hash, outcome)
    values (v_refund.id, p_provider, p_event_id, p_payload_hash, p_outcome);
  if v_refund.status <> p_outcome then
    update nestscout_private.service_refunds
      set status = p_outcome, provider_refund_ref = coalesce(nullif(btrim(p_provider_ref), ''), provider_refund_ref)
      where id = v_refund.id returning * into v_refund;
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      select v_refund.owner_id, 'refund_update', i.request_id,
        case p_outcome when 'succeeded' then 'Khoản hoàn tiền đã được xác nhận' when 'failed' then 'Hoàn tiền chưa thực hiện được' else 'Hoàn tiền đang được kiểm tra' end,
        case p_outcome when 'succeeded' then 'Nhà cung cấp thanh toán đã xác nhận hoàn tiền cho yêu cầu của bạn.'
          when 'failed' then 'Hoàn tiền chưa thực hiện được; chúng tôi sẽ xử lý lại, bạn chưa nhận lại tiền.'
          else 'Chưa xác định được kết quả hoàn tiền; chúng tôi đang đối soát trước khi báo lại.' end
      from public.service_deposit_intents i where i.id = v_refund.intent_id;
  end if;
  return jsonb_build_object('id', v_refund.id, 'status', v_refund.status, 'duplicate', false);
end;
$$;
revoke all on function nestscout_private.record_service_refund_outcome(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function nestscout_private.record_service_refund_outcome(uuid, text, text, text, text, text) to service_role;
create function public.record_service_refund_outcome(
  p_refund_id uuid, p_provider text, p_event_id text, p_payload_hash text, p_outcome text, p_provider_ref text)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.record_service_refund_outcome(p_refund_id, p_provider, p_event_id, p_payload_hash, p_outcome, p_provider_ref); $$;
revoke all on function public.record_service_refund_outcome(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_service_refund_outcome(uuid, text, text, text, text, text) to service_role;

create function nestscout_private.operator_finance_exceptions()
returns table (kind text, subject_id uuid, intent_id uuid, amount_minor bigint, status text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.is_escalation_operator(auth.uid()) then
    raise exception using errcode = '42501', message = 'operator required';
  end if;
  return query
    select 'unmatched_payment'::text, e.id, null::uuid, e.amount_minor, e.disposition, e.received_at
      from nestscout_private.payment_evidence e where e.disposition in ('unmatched', 'mismatch')
    union all
    select 'refund_' || r.status, r.id, r.intent_id, r.amount_minor, r.status, r.created_at
      from nestscout_private.service_refunds r where r.status in ('requested', 'approved', 'processing', 'unknown', 'failed')
    union all
    select 'paid_unconfirmed', i.id, i.id, i.amount_minor, i.status, i.created_at
      from public.service_deposit_intents i where i.status = 'paid' and i.confirmed_at is null
    order by 6, 1, 2
    limit 500;
end;
$$;
revoke all on function nestscout_private.operator_finance_exceptions() from public, anon, authenticated;
grant execute on function nestscout_private.operator_finance_exceptions() to authenticated;
create function public.operator_finance_exceptions()
returns table (kind text, subject_id uuid, intent_id uuid, amount_minor bigint, status text, created_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from nestscout_private.operator_finance_exceptions(); $$;
revoke all on function public.operator_finance_exceptions() from public, anon, authenticated;
grant execute on function public.operator_finance_exceptions() to authenticated;

create function nestscout_private.booking_phase(p_hold_state text, p_hold_live boolean, p_intent_status text, p_confirmed boolean)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_hold_state = 'confirmed' and p_confirmed then 'confirmed'
    when p_hold_state = 'confirmed' then 'confirming'
    when p_hold_state = 'released' and p_intent_status = 'unwound' then 'unwound'
    when p_hold_state = 'released' or (p_hold_state = 'held' and not p_hold_live and p_intent_status = 'cancelled') then 'hold_released'
    when p_hold_state = 'expired' or (p_hold_state = 'held' and not p_hold_live) then 'hold_expired'
    when p_intent_status is null then 'awaiting_deposit_terms'
    when p_intent_status = 'awaiting_provider' then 'awaiting_consent'
    when p_intent_status = 'awaiting_payment' then 'awaiting_payment'
    when p_intent_status = 'paid' then 'payment_unconfirmed'
    else 'hold_expired' end;
$$;
revoke all on function nestscout_private.booking_phase(text, boolean, text, boolean) from public, anon, authenticated;

create function nestscout_private.customer_booking_status()
returns table (request_id uuid, hold_id uuid, hold_state text, quote_id uuid, quote_version integer, amount_minor bigint, currency text,
  hold_expires_at timestamptz, intent_id uuid, intent_status text, deposit_minor bigint, consented_at timestamptz,
  collected_minor bigint, refund_requested_minor bigint, refund_succeeded_minor bigint, phase text, updated_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select h.request_id, h.id, h.state, h.quote_id, h.quote_version, q.amount_minor, q.currency, h.expires_at,
    i.id, i.status, i.amount_minor, i.consented_at,
    coalesce(nestscout_private.intent_collected_minor(i.id), 0),
    coalesce((select sum(r.amount_minor) from nestscout_private.service_refunds r where r.intent_id = i.id and r.status <> 'failed'), 0)::bigint,
    coalesce((select sum(r.amount_minor) from nestscout_private.service_refunds r where r.intent_id = i.id and r.status = 'succeeded'), 0)::bigint,
    nestscout_private.booking_phase(h.state, h.expires_at > clock_timestamp(), i.status, i.confirmed_at is not null),
    greatest(h.created_at, coalesce(h.resolved_at, h.created_at), coalesce(i.confirmed_at, h.created_at), coalesce(i.consented_at, h.created_at))
  from (select distinct on (x.request_id) x.* from public.service_booking_holds x
          where x.owner_id = auth.uid() order by x.request_id, x.created_at desc) h
  join public.service_quotes q on q.id = h.quote_id and q.request_id = h.request_id
  left join public.service_deposit_intents i on i.hold_id = h.id
  where coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'false'
  order by 17 desc
  limit 100;
$$;
revoke all on function nestscout_private.customer_booking_status() from public, anon, authenticated;
grant execute on function nestscout_private.customer_booking_status() to authenticated;
create function public.customer_booking_status()
returns table (request_id uuid, hold_id uuid, hold_state text, quote_id uuid, quote_version integer, amount_minor bigint, currency text,
  hold_expires_at timestamptz, intent_id uuid, intent_status text, deposit_minor bigint, consented_at timestamptz,
  collected_minor bigint, refund_requested_minor bigint, refund_succeeded_minor bigint, phase text, updated_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from nestscout_private.customer_booking_status(); $$;
revoke all on function public.customer_booking_status() from public, anon, authenticated;
grant execute on function public.customer_booking_status() to authenticated;

create function nestscout_private.worker_booking_status()
returns table (request_id uuid, invitation_id uuid, hold_id uuid, hold_state text, quote_id uuid, quote_version integer,
  amount_minor bigint, currency text, hold_expires_at timestamptz, phase text, updated_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select h.request_id, h.invitation_id, h.id, h.state, h.quote_id, h.quote_version, q.amount_minor, q.currency, h.expires_at,
    nestscout_private.booking_phase(h.state, h.expires_at > clock_timestamp(), i.status, i.confirmed_at is not null),
    greatest(h.created_at, coalesce(h.resolved_at, h.created_at))
  from (select distinct on (x.invitation_id) x.* from public.service_booking_holds x
          where x.worker_id = auth.uid() order by x.invitation_id, x.created_at desc) h
  join public.service_quotes q on q.id = h.quote_id and q.request_id = h.request_id
  left join public.service_deposit_intents i on i.hold_id = h.id
  where nestscout_private.current_worker_eligible()
  order by 11 desc
  limit 100;
$$;
revoke all on function nestscout_private.worker_booking_status() from public, anon, authenticated;
grant execute on function nestscout_private.worker_booking_status() to authenticated;
create function public.worker_booking_status()
returns table (request_id uuid, invitation_id uuid, hold_id uuid, hold_state text, quote_id uuid, quote_version integer,
  amount_minor bigint, currency text, hold_expires_at timestamptz, phase text, updated_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from nestscout_private.worker_booking_status(); $$;
revoke all on function public.worker_booking_status() from public, anon, authenticated;
grant execute on function public.worker_booking_status() to authenticated;

create function nestscout_private.accept_or_hold_outcome(p_invitation_id uuid, p_key uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_worker uuid := auth.uid();
  v_hold public.service_booking_holds%rowtype;
  v_job uuid;
begin
  if v_worker is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' or p_invitation_id is null or p_key is null then
    raise exception using errcode = '42501', message = 'worker unavailable';
  end if;
  select * into v_hold from public.service_booking_holds h
    where h.worker_id = v_worker and h.invitation_id = p_invitation_id and h.hold_key = p_key;
  if found then
    return jsonb_build_object('kind', 'hold', 'id', v_hold.id, 'hold_state', v_hold.state,
      'live', v_hold.state = 'held' and v_hold.expires_at > clock_timestamp(), 'expires_at', v_hold.expires_at);
  end if;
  select j.id into v_job from public.service_jobs j where j.invitation_id = p_invitation_id and j.worker_id = v_worker
    and not exists (select 1 from public.service_booking_holds h where h.request_id = j.request_id);
  if v_job is not null then
    return jsonb_build_object('kind', 'job', 'id', v_job);
  end if;
  return jsonb_build_object('kind', 'none');
end;
$$;
revoke all on function nestscout_private.accept_or_hold_outcome(uuid, uuid) from public, anon, authenticated;
grant execute on function nestscout_private.accept_or_hold_outcome(uuid, uuid) to authenticated;
create function public.accept_or_hold_outcome(p_invitation_id uuid, p_key uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select nestscout_private.accept_or_hold_outcome(p_invitation_id, p_key); $$;
revoke all on function public.accept_or_hold_outcome(uuid, uuid) from public, anon, authenticated;
grant execute on function public.accept_or_hold_outcome(uuid, uuid) to authenticated;
