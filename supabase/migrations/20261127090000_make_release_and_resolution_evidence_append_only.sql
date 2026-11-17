create function nestscout_private.forbid_evidence_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = '42501', message = 'evidence is append-only';
end;
$$;
revoke all on function nestscout_private.forbid_evidence_change() from public, anon, authenticated;

create trigger service_job_releases_immutable before update or delete on public.service_job_releases
  for each row execute function nestscout_private.forbid_evidence_change();
create trigger service_job_releases_no_truncate before truncate on public.service_job_releases
  for each statement execute function nestscout_private.forbid_evidence_change();

create trigger service_job_release_history_immutable before update or delete on nestscout_private.service_job_release_history
  for each row execute function nestscout_private.forbid_evidence_change();
create trigger service_job_release_history_no_truncate before truncate on nestscout_private.service_job_release_history
  for each statement execute function nestscout_private.forbid_evidence_change();

create trigger service_case_resolutions_immutable before update or delete on nestscout_private.service_case_resolutions
  for each row execute function nestscout_private.forbid_evidence_change();
create trigger service_case_resolutions_no_truncate before truncate on nestscout_private.service_case_resolutions
  for each statement execute function nestscout_private.forbid_evidence_change();
