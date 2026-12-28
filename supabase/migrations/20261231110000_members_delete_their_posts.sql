alter table public.community_posts drop constraint community_posts_status_check;
alter table public.community_posts add constraint community_posts_status_check
  check (status in ('pending', 'published', 'rejected', 'held', 'removed', 'deleted'));

create function nestscout_community.community_keep_deleted()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.status := old.status;
  return new;
end;
$$;
revoke all on function nestscout_community.community_keep_deleted() from public, anon, authenticated, service_role;
create trigger community_keep_deleted before update of status on public.community_posts
for each row when (old.status = 'deleted') execute function nestscout_community.community_keep_deleted();

create function nestscout_community.community_delete_post(p_post_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' or not nestscout_private.current_session_live()
    or not exists (select 1 from public.community_posts p where p.id = p_post_id and p.author_id = v_uid) then
    raise exception using errcode = '42501', message = 'community_unavailable';
  end if;
  update public.community_comments set status = 'removed' where post_id = p_post_id and status = 'pending';
  update public.community_posts set status = 'deleted' where id = p_post_id and author_id = v_uid and status <> 'deleted';
  return true;
end;
$$;
revoke all on function nestscout_community.community_delete_post(uuid) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_delete_post(uuid) to authenticated;

create function public.community_delete_post(p_post_id uuid)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  select nestscout_community.community_delete_post(p_post_id);
$$;
revoke all on function public.community_delete_post(uuid) from public, anon, authenticated, service_role;
grant execute on function public.community_delete_post(uuid) to authenticated;

create or replace function nestscout_community.community_media_visible(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.community_post_media m
      join public.community_posts p on p.id = m.post_id
    where m.path = p_path and (p.status = 'published' or (p.author_id = auth.uid() and p.status <> 'deleted')));
$$;

create or replace function nestscout_community.community_post_detail(p_post_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_post public.community_posts;
begin
  perform nestscout_community.community_read_gate();
  select * into v_post from public.community_posts p where p.id = p_post_id and p.status <> 'deleted';
  if not found then
    return null;
  end if;
  if v_post.author_id = v_uid then
    return nestscout_community.community_post_json(v_post);
  end if;
  if v_post.status <> 'published' or (v_uid is not null and nestscout_community.community_hidden_between(v_uid, v_post.author_id)) then
    return null;
  end if;
  if v_post.author_role = 'worker' and not nestscout_private.worker_operationally_eligible(v_post.author_id) then
    return null;
  end if;
  return nestscout_community.community_post_json(v_post);
end;
$$;

create or replace function nestscout_community.community_my_posts(p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    raise exception using errcode = '42501', message = 'community_unavailable';
  end if;
  select coalesce(jsonb_agg(nestscout_community.community_post_json(p) order by p.created_at desc), '[]'::jsonb) into v_result
    from (select * from public.community_posts p where p.author_id = v_uid and p.status <> 'deleted' order by p.created_at desc
      limit least(greatest(coalesce(p_limit, 50), 1), 100)) p;
  return v_result;
end;
$$;

create or replace function nestscout_community.community_my_post_history(p_post_id uuid)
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
  select * into v_post from public.community_posts p where p.id = p_post_id and p.author_id = v_uid and p.status <> 'deleted';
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
