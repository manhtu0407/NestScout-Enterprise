create or replace function nestscout_private.finance_referral_identity()
returns uuid
language plpgsql stable set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not exists (select 1 from auth.users u where u.id = v_actor and not u.is_anonymous
      and (u.banned_until is null or u.banned_until <= statement_timestamp())) then
    raise exception using errcode = '42501', message = 'signed-in account required';
  end if;
  return v_actor;
end;
$$;

create or replace function nestscout_private.finance_referral(p_code text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.finance_referral_identity();
  v_policy nestscout_private.finance_policy_versions%rowtype;
  v_own text;
  v_inviter uuid;
  v_claimed boolean;
  v_can_claim boolean;
  v_now timestamptz := statement_timestamp();
begin
  select * into v_policy from nestscout_private.finance_policy_for_actor(v_actor, null);
  if not coalesce(v_policy.referral_enabled, false) then
    return jsonb_build_object('state', 'unavailable');
  end if;

  if p_code is not null then
    perform pg_advisory_xact_lock(9731104);
  end if;
  select exists (select 1 from nestscout_private.finance_referral_attributions where customer_id = v_actor) into v_claimed;
  v_can_claim := not v_claimed and not exists (
    select 1 from public.service_requests r where r.owner_id = v_actor and (
      exists (select 1 from public.service_jobs j where j.request_id = r.id)
      or exists (select 1 from public.service_deposit_intents d where d.request_id = r.id and d.confirmed_at is not null)
    )
  );

  if p_code is not null then
    if not v_can_claim then return jsonb_build_object('state', 'ineligible'); end if;
    insert into nestscout_private.finance_referral_limits as l (user_id, starts_at, attempts) values (v_actor, v_now, 1)
      on conflict (user_id) do update
      set attempts = case when l.starts_at <= v_now - interval '1 hour' then 1 else l.attempts + 1 end,
        starts_at = case when l.starts_at <= v_now - interval '1 hour' then v_now else l.starts_at end
      where l.attempts < 5 or l.starts_at <= v_now - interval '1 hour';
    if not found then return jsonb_build_object('state', 'rate_limited'); end if;
    if char_length(p_code) > 24 then return jsonb_build_object('state', 'invalid'); end if;
    select c.owner_id into v_inviter
    from nestscout_private.finance_referral_codes c
    join auth.users inviter on inviter.id = c.owner_id
    join auth.users claimant on claimant.id = v_actor
    where c.code = upper(btrim(p_code)) and c.owner_id <> v_actor
      and (inviter.phone is null or claimant.phone is null
        or regexp_replace(inviter.phone, '[^0-9]', '', 'g') <> regexp_replace(claimant.phone, '[^0-9]', '', 'g'))
      and nullif(inviter.raw_app_meta_data ->> 'test_run', '') is not distinct from v_policy.test_run
      and (inviter.banned_until is null or inviter.banned_until <= v_now);
    if not found or exists (
      with recursive ancestors(user_id) as (
        select v_inviter
        union
        select a.inviter_id from ancestors x join nestscout_private.finance_referral_attributions a on a.customer_id = x.user_id
      )
      select 1 from ancestors where user_id = v_actor
    ) then return jsonb_build_object('state', 'invalid'); end if;
    insert into nestscout_private.finance_referral_attributions (customer_id, inviter_id) values (v_actor, v_inviter);
    v_claimed := true;
    v_can_claim := false;
  end if;

  insert into nestscout_private.finance_referral_codes (owner_id) values (v_actor) on conflict (owner_id) do nothing;
  select code into v_own from nestscout_private.finance_referral_codes where owner_id = v_actor;
  return jsonb_build_object('state', 'ready', 'code', v_own, 'claimed', v_claimed, 'can_claim', v_can_claim);
end;
$$;
