create function nestscout_private.finance_checkout_preview(p_job uuid, p_actor uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('revision', p.policy_revision, 'gross', s.gross_minor::text,
    'materials', s.materials_minor::text, 'evidenced', s.evidenced_minor::text,
    'promotion', nestscout_private.finance_v2_promotion(p_job, s.customer_id, p.version) -> 'promotion')
  from nestscout_private.finance_source(p_job) s
  cross join lateral nestscout_private.finance_policy_for_actor(s.customer_id, s.worker_id) p
  where s.customer_id = p_actor and p.policy_revision = 3 and p.direct_debt_limit is not null
    and exists (select 1 from public.service_jobs j join public.service_requests r on r.id = j.request_id
      where j.id = p_job and r.owner_id = p_actor)
    and not exists (select 1 from nestscout_private.finance_orders o where o.job_id = p_job)
    and nestscout_private.finance_v2_signature_present(p_job, s.customer_id);
$$;

create function public.finance_checkout_preview(p_job uuid, p_actor uuid)
returns jsonb
language sql stable set search_path = ''
as $$ select nestscout_private.finance_checkout_preview(p_job, p_actor); $$;

revoke all on function nestscout_private.finance_checkout_preview(uuid, uuid), public.finance_checkout_preview(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function nestscout_private.finance_checkout_preview(uuid, uuid), public.finance_checkout_preview(uuid, uuid)
  to service_role;
