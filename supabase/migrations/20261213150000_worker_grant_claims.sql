create table nestscout_private.worker_grant_claims (
  user_id uuid primary key references auth.users (id) on delete cascade,
  revoked boolean not null default false,
  issued boolean not null default false
);
alter table nestscout_private.worker_grant_claims enable row level security;
revoke all on nestscout_private.worker_grant_claims from public, anon, authenticated, service_role;

insert into nestscout_private.worker_grant_claims (user_id, revoked, issued)
select g.user_id, coalesce(q.grant_revoked, false), true
from public.worker_access_grants g
left join nestscout_private.worker_qualifications q on q.user_id = g.user_id
on conflict (user_id) do nothing;

drop trigger worker_access_grants_release_qualification_claim on public.worker_access_grants;
drop function nestscout_private.release_qualification_grant_claim();
alter table nestscout_private.worker_qualifications drop column grant_revoked;

create function nestscout_private.release_qualification_grant_claim()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('nestscout.qualification_grant', true), '') <> 'on'
    and exists (select 1 from auth.users u where u.id = old.user_id) then
    insert into nestscout_private.worker_grant_claims (user_id, revoked, issued)
    values (old.user_id, false, true)
    on conflict (user_id) do update set revoked = false, issued = true;
  end if;
  return null;
end;
$$;
revoke all on function nestscout_private.release_qualification_grant_claim() from public, anon, authenticated, service_role;

create trigger worker_access_grants_release_qualification_claim
after update or delete on public.worker_access_grants
for each row execute function nestscout_private.release_qualification_grant_claim();

create or replace function nestscout_private.revoke_worker_grant_for_qualification(p_worker uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('nestscout.qualification_grant', 'on', true);
  update public.worker_access_grants set status = 'revoked', revoked_at = now() where user_id = p_worker and status = 'active';
  if found then
    insert into nestscout_private.worker_grant_claims (user_id, revoked, issued)
    values (p_worker, true, true)
    on conflict (user_id) do update set revoked = true, issued = true;
  end if;
  perform set_config('nestscout.qualification_grant', 'off', true);
end;
$$;
revoke all on function nestscout_private.revoke_worker_grant_for_qualification(uuid) from public, anon, authenticated, service_role;

create or replace function nestscout_private.restore_worker_grant_for_qualification(p_worker uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_grant boolean;
  v_claim nestscout_private.worker_grant_claims;
begin
  select true into v_grant from public.worker_access_grants g where g.user_id = p_worker for update;
  select * into v_claim from nestscout_private.worker_grant_claims c where c.user_id = p_worker for update;
  perform set_config('nestscout.qualification_grant', 'on', true);
  if coalesce(v_claim.revoked, false) then
    update public.worker_access_grants set status = 'active', granted_at = now(), revoked_at = null where user_id = p_worker and status = 'revoked';
    update nestscout_private.worker_grant_claims set revoked = false where user_id = p_worker;
  elsif not coalesce(v_grant, false) and not coalesce(v_claim.issued, false) then
    insert into public.worker_access_grants (user_id, status) values (p_worker, 'active') on conflict (user_id) do nothing;
    insert into nestscout_private.worker_grant_claims (user_id, revoked, issued)
    values (p_worker, false, true)
    on conflict (user_id) do update set issued = true;
  end if;
  perform set_config('nestscout.qualification_grant', 'off', true);
end;
$$;
revoke all on function nestscout_private.restore_worker_grant_for_qualification(uuid) from public, anon, authenticated, service_role;
