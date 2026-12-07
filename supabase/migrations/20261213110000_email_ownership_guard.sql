create table nestscout_private.email_ownership_proofs (
  user_id uuid not null references auth.users (id) on delete cascade,
  email text not null check (email <> '' and email = lower(email)),
  method text not null check (method in ('backfill', 'confirmation', 'provider', 'recovery')),
  proven_at timestamptz not null default now(),
  primary key (user_id, email)
);
alter table nestscout_private.email_ownership_proofs enable row level security;
revoke all on table nestscout_private.email_ownership_proofs from public, anon, authenticated, service_role;

insert into nestscout_private.email_ownership_proofs (user_id, email, method)
select u.id, lower(u.email), 'backfill'
from auth.users u
where u.email is not null and u.email <> '' and not coalesce(u.is_anonymous, false) and u.email_confirmed_at is not null
  and (
    (u.confirmation_sent_at is not null and u.email_confirmed_at >= u.confirmation_sent_at)
    or exists (select 1 from auth.identities i
      where i.user_id = u.id and i.provider not in ('email', 'phone')
        and lower(i.identity_data ->> 'email') = lower(u.email) and i.identity_data ->> 'email_verified' = 'true'))
on conflict do nothing;

create function nestscout_private.reset_unproven_account(p_user uuid, p_keep_identity uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from auth.sessions where user_id = p_user;
  delete from auth.mfa_factors where user_id = p_user;
  delete from auth.one_time_tokens where user_id = p_user;
  delete from auth.identities where user_id = p_user and provider <> 'email' and id is distinct from p_keep_identity;
  perform nestscout_private.invalidate_worker_qualification(p_user, 'Account ownership was re-established; submit again for review');
end;
$$;
revoke all on function nestscout_private.reset_unproven_account(uuid, uuid) from public, anon, authenticated, service_role;

create function nestscout_private.guard_identity_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(coalesce(new.identity_data ->> 'email', ''));
  v_verified boolean := coalesce(new.identity_data ->> 'email_verified', '') = 'true';
begin
  if new.provider in ('email', 'phone') or v_email = '' then
    return new;
  end if;
  if not exists (select 1 from auth.users u where u.id = new.user_id and lower(u.email) = v_email)
    or exists (select 1 from nestscout_private.email_ownership_proofs p where p.user_id = new.user_id and p.email = v_email) then
    return new;
  end if;
  if not exists (select 1 from auth.identities i where i.user_id = new.user_id)
    and not exists (select 1 from auth.sessions s where s.user_id = new.user_id)
    and not exists (select 1 from auth.users u where u.id = new.user_id and (u.encrypted_password is not null or u.phone is not null)) then
    if v_verified then
      insert into nestscout_private.email_ownership_proofs (user_id, email, method)
      values (new.user_id, v_email, 'provider') on conflict do nothing;
    end if;
    return new;
  end if;
  if not v_verified then
    raise exception using errcode = '42501', message = 'email ownership unproven';
  end if;
  update auth.users set encrypted_password = null, phone = null, phone_confirmed_at = null, confirmation_token = '', email_change = '',
    email_change_token_new = '', email_change_token_current = '', phone_change = '', phone_change_token = '', reauthentication_token = ''
  where id = new.user_id;
  perform nestscout_private.reset_unproven_account(new.user_id, new.id);
  insert into nestscout_private.email_ownership_proofs (user_id, email, method)
  values (new.user_id, v_email, 'provider') on conflict do nothing;
  return new;
end;
$$;
revoke all on function nestscout_private.guard_identity_link() from public, anon, authenticated, service_role;

create trigger nestscout_guard_identity_link
  before insert on auth.identities
  for each row execute function nestscout_private.guard_identity_link();

create function nestscout_private.record_email_round_trip()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(coalesce(new.email, ''));
begin
  if v_email = '' or coalesce(new.is_anonymous, false)
    or exists (select 1 from nestscout_private.email_ownership_proofs p where p.user_id = new.id and p.email = v_email) then
    return new;
  end if;
  if coalesce(old.recovery_token, '') <> '' and coalesce(new.recovery_token, '') = '' then
    new.encrypted_password := null;
    new.phone := null;
    new.phone_confirmed_at := null;
    new.confirmation_token := '';
    new.email_change := '';
    new.email_change_token_new := '';
    new.email_change_token_current := '';
    new.phone_change := '';
    new.phone_change_token := '';
    new.reauthentication_token := '';
    perform nestscout_private.reset_unproven_account(new.id, null);
    insert into nestscout_private.email_ownership_proofs (user_id, email, method)
    values (new.id, v_email, 'recovery') on conflict do nothing;
  elsif (old.email_confirmed_at is null and new.email_confirmed_at is not null and coalesce(old.confirmation_token, '') <> '')
    or (old.email is distinct from new.email and coalesce(old.email_change_token_new, '') <> '' and coalesce(new.email_change_token_new, '') = '') then
    insert into nestscout_private.email_ownership_proofs (user_id, email, method)
    values (new.id, v_email, 'confirmation') on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.record_email_round_trip() from public, anon, authenticated, service_role;

create trigger nestscout_record_email_round_trip
  before update of recovery_token, email_confirmed_at, email, email_change_token_new on auth.users
  for each row execute function nestscout_private.record_email_round_trip();
