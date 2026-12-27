alter table nestscout_private.released_arrivals drop constraint released_arrivals_job_id_fkey;

create function nestscout_private.require_arrival_release() returns trigger
language plpgsql set search_path='' as $$
begin
  if not exists(select from public.service_job_releases where job_id=new.job_id) then
    raise exception using errcode='23503',message='arrival requires a released job';
  end if;
  return new;
end;
$$;
revoke execute on function nestscout_private.require_arrival_release() from public,anon,authenticated,service_role;
create trigger released_arrivals_parent before insert on nestscout_private.released_arrivals
  for each row execute function nestscout_private.require_arrival_release();
create trigger released_arrivals_immutable before update or delete on nestscout_private.released_arrivals
  for each row execute function nestscout_private.forbid_evidence_change();
create trigger released_arrivals_no_truncate before truncate on nestscout_private.released_arrivals
  for each statement execute function nestscout_private.forbid_evidence_change();
