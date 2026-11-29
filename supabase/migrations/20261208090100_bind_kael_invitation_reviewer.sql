create function nestscout_private.bind_kael_invitation_reviewer()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.service_quotes q where q.id=new.quote_id and q.basis='kael_evidence')
    and not exists (
      select 1 from public.service_quotes q where q.id=new.quote_id and q.request_id=new.request_id
        and q.accepted_at is not null and nestscout_private.kael_quote_attested(q.id,new.worker_id,true)
    ) then
    raise exception using errcode='42501', message='invitation does not match the agreed quote reviewer';
  end if;
  return new;
end;
$$;

revoke all on function nestscout_private.bind_kael_invitation_reviewer() from public, anon, authenticated, service_role;

create trigger service_invitations_bind_kael_reviewer
  before insert or update of worker_id,request_id,quote_id on public.service_invitations
  for each row execute function nestscout_private.bind_kael_invitation_reviewer();
