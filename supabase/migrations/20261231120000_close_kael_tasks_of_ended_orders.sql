create function nestscout_private.close_order_tasks(p_job uuid, p_request uuid, p_worker uuid, p_reference text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task record;
begin
  for v_task in
    select t.id, t.owner_id, t.status, t.version
    from public.kael_tasks t
    left join lateral (
      select a.tool, a.args, a.status, a.outcome from nestscout_private.kael_approvals a
      where a.task_id = t.id order by a.created_at desc limit 1
    ) card on true
    where t.kind = 'workflow_action' and t.status in ('waiting_for_approval', 'waiting_for_input', 'paused')
      and t.owner_id in (p_worker, (select r.owner_id from public.service_requests r where r.id = p_request))
      and card.tool is distinct from 'service_aftercare_open'
      and not (card.status is not distinct from 'consumed' and coalesce(card.outcome, 'uncertain') = 'uncertain')
      and (coalesce(
          nestscout_private.kael_json_uuid(card.args -> 'job_id'),
          (select s.job_id from public.service_submissions s where s.id = nestscout_private.kael_json_uuid(card.args -> 'submission_id')),
          (select c.job_id from public.service_scope_changes c where c.id = nestscout_private.kael_json_uuid(card.args -> 'proposal_id'))
        ) = p_job
        or position(p_reference in t.title) > 0)
    order by t.id
    for update of t
  loop
    update nestscout_private.kael_approvals set status = 'superseded' where task_id = v_task.id and status = 'pending';
    update public.kael_tasks set status = 'cancelled', version = version + 1,
      summary = 'Đơn đã kết thúc nên việc này không cần làm nữa.' where id = v_task.id;
    insert into public.kael_task_events (task_id, owner_id, event, from_status, to_status, version)
    values (v_task.id, v_task.owner_id, 'order_ended', v_task.status, 'cancelled', v_task.version + 1);
  end loop;
end;
$$;
revoke all on function nestscout_private.close_order_tasks(uuid, uuid, uuid, text) from public, anon, authenticated, service_role;

create function nestscout_private.close_ended_order_tasks()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform nestscout_private.close_order_tasks(old.id, old.request_id, old.worker_id, case when tg_op = 'UPDATE' then old.order_reference end);
  return null;
end;
$$;
revoke all on function nestscout_private.close_ended_order_tasks() from public, anon, authenticated, service_role;

create trigger service_jobs_close_finished_tasks after update of stage on public.service_jobs
for each row when (new.stage = 'completed' and old.stage is distinct from 'completed') execute function nestscout_private.close_ended_order_tasks();
create trigger service_jobs_close_released_tasks after delete on public.service_jobs
for each row execute function nestscout_private.close_ended_order_tasks();

select nestscout_private.close_order_tasks(j.id, j.request_id, j.worker_id, null) from public.service_jobs j where j.stage = 'completed';
