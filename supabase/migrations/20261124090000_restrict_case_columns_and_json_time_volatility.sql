revoke select on table public.service_cases from authenticated;
grant select (id, job_id, submission_id, kind, opened_by, operation_key, reason, created_at)
  on public.service_cases to authenticated;

alter function nestscout_private.kael_json_timestamptz(jsonb) stable;
