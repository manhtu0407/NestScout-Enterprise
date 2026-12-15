create or replace function nestscout_community.community_author_card(p_author uuid, p_role text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_author,
    'role', p_role,
    'display_name', coalesce(
      case when p_role = 'worker' then (select wp.display_name from public.worker_public_profiles wp where wp.worker_id = p_author) end,
      (select cp.display_name from public.customer_profiles cp where cp.user_id = p_author),
      'Người dùng'),
    'trade', case when p_role = 'worker' then (select wp.trade from public.worker_public_profiles wp where wp.worker_id = p_author) end,
    'area', case when p_role = 'worker' then (select wp.area from public.worker_public_profiles wp where wp.worker_id = p_author) end,
    'verified', case when p_role = 'worker' then nestscout_private.worker_operationally_eligible(p_author) else false end,
    'avatar_path', (select cp.avatar_path from public.customer_profiles cp where cp.user_id = p_author and cp.avatar_path <> ''),
    'avatar_version', (select cp.updated_at from public.customer_profiles cp where cp.user_id = p_author and cp.avatar_path <> '')
  );
$$;

create function nestscout_community.community_avatar_visible(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.customer_profiles cp
    where cp.avatar_path = p_path
      and cp.avatar_path <> ''
      and (
        exists (select 1 from public.community_posts p where p.author_id = cp.user_id and p.status = 'published')
        or exists (select 1 from public.community_comments c where c.author_id = cp.user_id and c.status = 'published')
      )
      and not nestscout_community.community_hidden_between(auth.uid(), cp.user_id)
  );
$$;
revoke all on function nestscout_community.community_avatar_visible(text) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_avatar_visible(text) to authenticated;

create policy avatars_select_community_author on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and nestscout_community.community_avatar_visible(name)
    and coalesce((select auth.jwt()) ->> 'is_anonymous', 'false') = 'false');
