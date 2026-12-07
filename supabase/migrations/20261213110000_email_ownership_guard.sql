create table nestscout_private.email_ownership_proofs (
  user_id uuid not null references auth.users (id) on delete cascade,
  email text not null check (email <> '' and email = lower(email)),
  method text not null check (method in ('backfill', 'recovery')),
  proven_at timestamptz not null default now(),
  primary key (user_id, email)
);
alter table nestscout_private.email_ownership_proofs enable row level security;
revoke all on table nestscout_private.email_ownership_proofs from public, anon, authenticated, service_role;

insert into nestscout_private.email_ownership_proofs (user_id, email, method)
select u.id, lower(u.email), 'backfill'
from auth.users u
where u.email is not null and u.email <> '' and u.email_confirmed_at is not null and not coalesce(u.is_anonymous, false)
on conflict do nothing;

create function nestscout_private.guard_identity_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(coalesce(new.identity_data ->> 'email', ''));
begin
  if new.provider in ('email', 'phone') or v_email = '' then
    return new;
  end if;
  if exists (select 1 from auth.identities i where i.user_id = new.user_id and i.provider = 'email')
    and exists (select 1 from auth.users u where u.id = new.user_id and lower(u.email) = v_email)
    and not exists (select 1 from nestscout_private.email_ownership_proofs p where p.user_id = new.user_id and p.email = v_email) then
    raise exception using errcode = '42501', message = 'email ownership unproven';
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.guard_identity_link() from public, anon, authenticated, service_role;

create trigger nestscout_guard_identity_link
  before insert on auth.identities
  for each row execute function nestscout_private.guard_identity_link();

create function nestscout_private.record_recovery_proof()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(old.recovery_token, '') <> '' and coalesce(new.recovery_token, '') = ''
    and new.email is not null and new.email <> '' and not coalesce(new.is_anonymous, false) then
    insert into nestscout_private.email_ownership_proofs (user_id, email, method)
    values (new.id, lower(new.email), 'recovery') on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.record_recovery_proof() from public, anon, authenticated, service_role;

create trigger nestscout_record_recovery_proof
  before update of recovery_token on auth.users
  for each row execute function nestscout_private.record_recovery_proof();
