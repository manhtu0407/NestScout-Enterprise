create function nestscout_community.community_my_post_history(p_post_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_post public.community_posts;
  v_decisions jsonb;
begin
  if v_uid is null then
    raise exception using errcode = '42501', message = 'community_unavailable';
  end if;
  select * into v_post from public.community_posts p where p.id = p_post_id and p.author_id = v_uid;
  if not found then
    return null;
  end if;
  select coalesce(jsonb_agg(item order by created_at), '[]'::jsonb) into v_decisions from (
    select jsonb_build_object(
      'verdict', d.verdict,
      'reason_code', d.reason_code,
      'decided_by', d.decided_by,
      'created_at', d.created_at
    ) as item, d.created_at
    from public.community_moderation_decisions d
    where d.target_kind = 'post' and d.target_id = p_post_id
  ) history;
  return jsonb_build_object(
    'post', nestscout_community.community_post_json(v_post),
    'decisions', v_decisions
  );
end;
$$;
revoke all on function nestscout_community.community_my_post_history(uuid) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_my_post_history(uuid) to authenticated;

create function public.community_my_post_history(p_post_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select nestscout_community.community_my_post_history(p_post_id);
$$;
revoke all on function public.community_my_post_history(uuid) from public, anon, authenticated, service_role;
grant execute on function public.community_my_post_history(uuid) to authenticated;
