alter table public.service_scope_changes
  add column labour_minor bigint check (labour_minor between 0 and 9007199254740991),
  drop constraint service_scope_changes_basis_check,
  add constraint service_scope_changes_basis_check check (basis in ('local_fixture', 'worker_itemized')),
  add constraint service_scope_changes_itemized check (
    (basis = 'worker_itemized') = (labour_minor is not null) and labour_minor <= new_amount_minor
  );

create table public.service_scope_materials (
  scope_change_id uuid not null references public.service_scope_changes (id) on delete cascade,
  position smallint not null check (position between 1 and 30),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 120),
  quantity integer not null check (quantity between 1 and 9999),
  unit_price_minor bigint not null check (unit_price_minor between 1 and 1000000000),
  amount_minor bigint generated always as (quantity * unit_price_minor) stored,
  receipt_path text,
  receipt_attached_at timestamptz,
  primary key (scope_change_id, position),
  check ((receipt_path is null) = (receipt_attached_at is null))
);
create index service_scope_materials_receipt on public.service_scope_materials (receipt_path) where receipt_path is not null;
grant select (labour_minor) on public.service_scope_changes to authenticated;
alter table public.service_scope_materials enable row level security;
revoke all on table public.service_scope_materials from public, anon, authenticated;
grant select on table public.service_scope_materials to authenticated;
create policy service_scope_materials_select_participant on public.service_scope_materials
  for select to authenticated
  using (exists (select 1 from public.service_scope_changes s where s.id = scope_change_id));

create function nestscout_private.scope_materials_total(p_scope_change uuid)
returns bigint
language sql stable set search_path = ''
as $$
  select coalesce(sum(m.amount_minor), 0)::bigint from public.service_scope_materials m where m.scope_change_id = p_scope_change;
$$;
revoke all on function nestscout_private.scope_materials_total(uuid) from public;

create function nestscout_private.require_itemized_scope_terms()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    if new.decision = 'pending' and new.proposed_by = v_actor and exists (
      select 1 from public.service_jobs j
      where j.id = new.job_id and j.worker_id = v_actor and j.stage in ('arrived', 'working')
    ) then return new; end if;
  elsif (new.id, new.job_id, new.proposed_by, new.basis, new.labour_minor, new.new_amount_minor, new.new_scope)
    is not distinct from (old.id, old.job_id, old.proposed_by, old.basis, old.labour_minor, old.new_amount_minor, old.new_scope)
    and old.decision = 'pending' and new.decided_by = v_actor and exists (
      select 1 from public.service_jobs j join public.service_requests r on r.id = j.request_id
      where j.id = new.job_id and j.worker_id = new.proposed_by and r.owner_id = v_actor
    ) and (new.decision = 'rejected'
      or new.new_amount_minor = new.labour_minor + nestscout_private.scope_materials_total(new.id)) then
    return new;
  end if;
  raise exception using errcode = '22023', message = 'itemized scope unavailable';
end;
$$;
revoke all on function nestscout_private.require_itemized_scope_terms() from public;

drop trigger service_scope_changes_block_unverified_pricing on public.service_scope_changes;
create trigger service_scope_changes_block_unverified_pricing before insert or update of decision on public.service_scope_changes
  for each row when (new.basis <> 'worker_itemized') execute function nestscout_private.block_unverified_commercial_execution();
create trigger service_scope_changes_require_itemized_terms before insert or update of decision on public.service_scope_changes
  for each row when (new.basis = 'worker_itemized') execute function nestscout_private.require_itemized_scope_terms();

create function nestscout_private.propose_itemized_scope(p_job_id uuid, p_version integer, p_key uuid, p_scope text,
  p_labour bigint, p_materials jsonb, p_rationale text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_worker uuid := nestscout_private.lock_current_worker();
  v_job public.service_jobs%rowtype;
  v_previous public.service_scope_changes%rowtype;
  v_materials jsonb;
  v_amount numeric;
  v_scope text;
  v_old_amount bigint;
  v_sequence integer;
  v_proposal uuid;
begin
  if p_key is null or p_scope is null or char_length(btrim(p_scope)) not between 1 and 4000
    or p_rationale is null or char_length(btrim(p_rationale)) not between 1 and 4000
    or p_labour is null or p_labour not between 0 and 1000000000
    or p_materials is null or jsonb_typeof(p_materials) <> 'array' or jsonb_array_length(p_materials) > 30
    or exists (
      select 1 from jsonb_array_elements(p_materials) m
      where jsonb_typeof(m) <> 'object' or jsonb_typeof(m -> 'name') is distinct from 'string'
        or char_length(btrim(m ->> 'name')) not between 1 and 120
        or coalesce(m ->> 'quantity', '') !~ '^[1-9][0-9]{0,3}$' or coalesce(m ->> 'unit_price', '') !~ '^[1-9][0-9]{0,8}$'
    ) then
    raise exception using errcode = '22023', message = 'invalid proposal';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', btrim(m.value ->> 'name'), 'quantity', (m.value ->> 'quantity')::integer,
      'unit_price', (m.value ->> 'unit_price')::bigint) order by m.ordinality), '[]'::jsonb),
    p_labour + coalesce(sum((m.value ->> 'quantity')::numeric * (m.value ->> 'unit_price')::numeric), 0)
    into v_materials, v_amount
    from jsonb_array_elements(p_materials) with ordinality m;
  if v_amount not between 1 and 1000000000 then
    raise exception using errcode = '22023', message = 'invalid proposal';
  end if;
  select * into v_job from public.service_jobs j where j.id = p_job_id and j.worker_id = v_worker for update;
  if not found then raise exception using errcode = '42501', message = 'job unavailable'; end if;
  select * into v_previous from public.service_scope_changes s where s.proposed_by = v_worker and s.proposal_key = p_key;
  if found then
    if (v_previous.job_id, v_previous.proposed_from_version, v_previous.new_scope, v_previous.new_amount_minor,
        v_previous.labour_minor, v_previous.rationale)
      is distinct from (p_job_id, p_version, btrim(p_scope), v_amount::bigint, p_labour, btrim(p_rationale))
      or v_materials <> (
        select coalesce(jsonb_agg(jsonb_build_object('name', m.name, 'quantity', m.quantity, 'unit_price', m.unit_price_minor)
          order by m.position), '[]'::jsonb)
        from public.service_scope_materials m where m.scope_change_id = v_previous.id
      ) then
      raise exception using errcode = '22023', message = 'proposal key conflict';
    end if;
    return v_previous.id;
  end if;
  if v_job.version is distinct from p_version then raise exception using errcode = '40001', message = 'stale job'; end if;
  if v_job.stage not in ('arrived', 'working')
    or exists (select 1 from public.service_scope_changes s where s.job_id = p_job_id and s.decision = 'pending') then
    raise exception using errcode = '22023', message = 'invalid transition';
  end if;
  select s.new_scope, s.new_amount_minor into v_scope, v_old_amount from public.service_scope_changes s
    where s.job_id = p_job_id and s.decision = 'approved' order by s.sequence desc limit 1;
  if not found then
    select q.scope, q.amount_minor into v_scope, v_old_amount from public.service_quotes q where q.id = v_job.quote_id;
  end if;
  select coalesce(max(s.sequence), 0) + 1 into v_sequence from public.service_scope_changes s where s.job_id = p_job_id;
  insert into public.service_scope_changes (job_id, proposed_by, proposal_key, proposed_from_version, sequence,
    old_scope, old_amount_minor, new_scope, new_amount_minor, labour_minor, currency, rationale, basis)
    values (p_job_id, v_worker, p_key, p_version, v_sequence, v_scope, v_old_amount, btrim(p_scope), v_amount::bigint,
      p_labour, 'VND', btrim(p_rationale), 'worker_itemized')
    returning id into v_proposal;
  insert into public.service_scope_materials (scope_change_id, position, name, quantity, unit_price_minor)
    select v_proposal, m.ordinality, m.value ->> 'name', (m.value ->> 'quantity')::integer, (m.value ->> 'unit_price')::bigint
    from jsonb_array_elements(v_materials) with ordinality m;
  update public.service_jobs set version = version + 1 where id = p_job_id;
  insert into public.service_job_events (job_id, actor_id, event, version)
    values (p_job_id, v_worker, 'scope_proposed', v_job.version + 1);
  return v_proposal;
end;
$$;
revoke all on function nestscout_private.propose_itemized_scope(uuid, integer, uuid, text, bigint, jsonb, text) from public;
grant execute on function nestscout_private.propose_itemized_scope(uuid, integer, uuid, text, bigint, jsonb, text) to authenticated;

create function public.propose_itemized_scope(p_job_id uuid, p_version integer, p_key uuid, p_scope text,
  p_labour bigint, p_materials jsonb, p_rationale text)
returns uuid
language plpgsql security invoker set search_path = ''
as $$
begin
  return nestscout_private.propose_itemized_scope(p_job_id, p_version, p_key, p_scope, p_labour, p_materials, p_rationale);
exception when serialization_failure then
  raise sqlstate 'PGRST' using message = nestscout_private.conflict_body(sqlerrm), detail = '{"status":409,"headers":{}}';
end;
$$;
revoke all on function public.propose_itemized_scope(uuid, integer, uuid, text, bigint, jsonb, text) from public, anon, authenticated, service_role;
grant execute on function public.propose_itemized_scope(uuid, integer, uuid, text, bigint, jsonb, text) to authenticated;

create or replace function nestscout_private.decide_service_scope(p_proposal_id uuid, p_job_version integer, p_sequence integer, p_decision text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_proposal public.service_scope_changes%rowtype;
  v_job public.service_jobs%rowtype;
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'proposal unavailable';
  end if;
  if p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception using errcode = '22023', message = 'invalid decision';
  end if;
  select s.* into v_proposal from public.service_scope_changes s
    join public.service_jobs j on j.id = s.job_id join public.service_requests r on r.id = j.request_id
    where s.id = p_proposal_id and r.owner_id = v_owner;
  if not found then raise exception using errcode = '42501', message = 'proposal unavailable'; end if;
  select * into v_job from public.service_jobs j where j.id = v_proposal.job_id for update;
  if not found or not exists (select 1 from public.service_requests r where r.id = v_job.request_id and r.owner_id = v_owner) then
    raise exception using errcode = '42501', message = 'proposal unavailable';
  end if;
  select * into v_proposal from public.service_scope_changes s where s.id = p_proposal_id and s.job_id = v_job.id for update;
  if not found then raise exception using errcode = '42501', message = 'proposal unavailable'; end if;
  if v_proposal.sequence is distinct from p_sequence then raise exception using errcode = '40001', message = 'stale proposal'; end if;
  if v_proposal.decision = p_decision and v_proposal.decided_by = v_owner and v_proposal.decided_from_version = p_job_version then
    return v_proposal.id;
  end if;
  if v_job.version is distinct from p_job_version then raise exception using errcode = '40001', message = 'stale job'; end if;
  if v_proposal.decision <> 'pending' or not (v_job.stage in ('working', 'paused')
    or (v_job.stage = 'arrived' and v_proposal.basis = 'worker_itemized')) then
    raise exception using errcode = '22023', message = 'invalid transition';
  end if;
  update public.service_scope_changes set decision = p_decision, decided_by = v_owner,
    decided_from_version = p_job_version, decided_at = clock_timestamp() where id = p_proposal_id;
  update public.service_jobs set version = version + 1 where id = v_job.id;
  insert into public.service_job_events (job_id, actor_id, event, version)
    values (v_job.id, v_owner, case p_decision when 'approved' then 'scope_approved' else 'scope_rejected' end, v_job.version + 1);
  return p_proposal_id;
end;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('material-receipts', 'material-receipts', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']);

create function nestscout_private.material_receipt_access(p_path text)
returns text
language sql stable security definer set search_path = ''
as $$
  select case
    when auth.uid() is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then 'none'
    when s.proposed_by = auth.uid() and (storage.foldername(p_path))[1] = auth.uid()::text then
      case when s.decision = 'approved' and nestscout_private.current_worker_eligible()
        and not exists (select 1 from nestscout_private.finance_orders o where o.job_id = s.job_id) then 'write' else 'read' end
    when exists (select 1 from public.service_scope_materials m where m.scope_change_id = s.id and m.receipt_path = p_path)
      and (r.owner_id = auth.uid() or nestscout_private.is_escalation_operator(auth.uid())) then 'read'
    else 'none' end
  from public.service_scope_changes s
  join public.service_jobs j on j.id = s.job_id
  join public.service_requests r on r.id = j.request_id
  where s.basis = 'worker_itemized' and s.id::text = (storage.foldername(p_path))[2]
    and array_length(storage.foldername(p_path), 1) = 2;
$$;
revoke all on function nestscout_private.material_receipt_access(text) from public;
grant execute on function nestscout_private.material_receipt_access(text) to authenticated;

create policy material_receipts_select_participant on storage.objects
  for select to authenticated
  using (bucket_id = 'material-receipts' and nestscout_private.material_receipt_access(name) in ('read', 'write'));
create policy material_receipts_insert_worker on storage.objects
  for insert to authenticated
  with check (bucket_id = 'material-receipts' and nestscout_private.material_receipt_access(name) = 'write');

create function nestscout_private.attach_material_receipt(p_scope_change uuid, p_positions smallint[], p_path text)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_worker uuid := nestscout_private.lock_current_worker();
  v_job uuid;
  v_attached integer;
begin
  select s.job_id into v_job from public.service_scope_changes s
    where s.id = p_scope_change and s.proposed_by = v_worker and s.basis = 'worker_itemized' and s.decision = 'approved';
  if not found then raise exception using errcode = '42501', message = 'receipt unavailable'; end if;
  perform 1 from public.service_jobs j where j.id = v_job and j.worker_id = v_worker for update;
  if not found then raise exception using errcode = '42501', message = 'receipt unavailable'; end if;
  if exists (select 1 from nestscout_private.finance_orders o where o.job_id = v_job) then
    raise exception using errcode = '22023', message = 'checkout already opened';
  end if;
  if p_path is null or p_positions is null or cardinality(p_positions) not between 1 and 30
    or p_path not like v_worker::text || '/' || p_scope_change::text || '/%' or array_length(storage.foldername(p_path), 1) <> 2
    or not exists (select 1 from storage.objects o where o.bucket_id = 'material-receipts' and o.name = p_path) then
    raise exception using errcode = '22023', message = 'invalid receipt';
  end if;
  update public.service_scope_materials m set receipt_path = p_path, receipt_attached_at = clock_timestamp()
    where m.scope_change_id = p_scope_change and m.position = any (p_positions);
  get diagnostics v_attached = row_count;
  if v_attached <> (select count(distinct x) from unnest(p_positions) x) then
    raise exception using errcode = '22023', message = 'invalid receipt';
  end if;
  return v_attached;
end;
$$;
revoke all on function nestscout_private.attach_material_receipt(uuid, smallint[], text) from public;
grant execute on function nestscout_private.attach_material_receipt(uuid, smallint[], text) to authenticated;

create function public.attach_material_receipt(p_scope_change uuid, p_positions smallint[], p_path text)
returns integer language sql security invoker set search_path = ''
as $$ select nestscout_private.attach_material_receipt(p_scope_change, p_positions, p_path); $$;
revoke all on function public.attach_material_receipt(uuid, smallint[], text) from public, anon, authenticated, service_role;
grant execute on function public.attach_material_receipt(uuid, smallint[], text) to authenticated;
