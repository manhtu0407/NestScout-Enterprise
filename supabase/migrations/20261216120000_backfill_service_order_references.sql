create or replace function nestscout_private.backfill_order_references()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.service_jobs j
    set order_reference = nestscout_private.reserve_order_reference(j.request_id)
    where j.order_reference is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function nestscout_private.backfill_order_references() from public, anon, authenticated, service_role;

select nestscout_private.backfill_order_references();
