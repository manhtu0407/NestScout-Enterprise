alter table nestscout_private.admin_read_grants
  drop constraint admin_read_grants_user_id_fkey,
  add constraint admin_read_grants_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade;

create or replace function nestscout_private.require_admin_read()
returns void
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_claims jsonb := auth.jwt();
  v_subject uuid := auth.uid();
begin
  if v_subject is null
    or v_claims ->> 'role' is distinct from 'authenticated'
    or v_claims ->> 'is_anonymous' is distinct from 'false'
    or v_claims ->> 'aal' is distinct from 'aal2'
    or not coalesce(v_claims -> 'amr' @> '[{"method":"totp"}]'::jsonb, false)
    or not exists (
      select 1
      from nestscout_private.admin_access_identity i
      join auth.users u on u.id = i.user_id
      join nestscout_private.admin_read_grants g on g.user_id = i.user_id
      where i.user_id = v_subject and lower(u.email) = i.email
        and u.email_confirmed_at is not null and not u.is_anonymous
        and (u.banned_until is null or u.banned_until <= statement_timestamp())
        and g.revoked_at is null and g.granted_at <= statement_timestamp()
    )
    or not exists (
      select 1 from auth.mfa_factors f
      where f.user_id = v_subject and f.factor_type = 'totp' and f.status = 'verified'
    )
    or not exists (
      select 1 from auth.sessions s
      where s.id = nullif(v_claims ->> 'session_id', '')::uuid and s.user_id = v_subject
        and s.created_at > statement_timestamp() - interval '12 hours'
        and (s.not_after is null or s.not_after > statement_timestamp())
    )
  then
    raise exception using errcode = '42501', message = 'admin access required';
  end if;
end;
$$;
