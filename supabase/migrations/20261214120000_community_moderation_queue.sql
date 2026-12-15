create function nestscout_community.community_pending_for_moderation(p_limit integer default 20)
returns table (kind text, id uuid, author_id uuid, created_at timestamptz, age_seconds integer)
language sql
stable
set search_path = ''
as $$
  select x.kind, x.id, x.author_id, x.created_at,
    greatest(0, floor(extract(epoch from (clock_timestamp() - x.created_at))))::integer as age_seconds
  from (
    (select 'post'::text as kind, p.id, p.author_id, p.created_at
       from public.community_posts p
       where p.status = 'pending'
       order by p.created_at, p.id
       limit greatest(1, least(coalesce(p_limit, 20), 100)))
    union all
    (select 'comment'::text as kind, c.id, c.author_id, c.created_at
       from public.community_comments c
       where c.status = 'pending'
       order by c.created_at, c.id
       limit greatest(1, least(coalesce(p_limit, 20), 100)))
  ) x
  order by x.created_at, x.id
  limit greatest(1, least(coalesce(p_limit, 20), 100));
$$;

revoke all on function nestscout_community.community_pending_for_moderation(integer) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_pending_for_moderation(integer) to service_role;

create function public.community_pending_for_moderation(p_limit integer default 20)
returns table (kind text, id uuid, author_id uuid, created_at timestamptz, age_seconds integer)
language sql
stable
security invoker
set search_path = ''
as $$
  select q.kind, q.id, q.author_id, q.created_at, q.age_seconds from nestscout_community.community_pending_for_moderation(p_limit) q;
$$;

revoke all on function public.community_pending_for_moderation(integer) from public, anon, authenticated, service_role;
grant execute on function public.community_pending_for_moderation(integer) to service_role;
