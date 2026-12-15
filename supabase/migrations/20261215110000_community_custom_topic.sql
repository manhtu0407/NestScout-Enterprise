alter table public.community_posts drop constraint community_posts_topic_check;

alter table public.community_posts
  add constraint community_posts_topic_check check (topic in ('electric', 'water', 'aircon', 'cleaning', 'sofa-carpet', 'minor-repair', 'home-qa', 'other')),
  add column topic_label text,
  add constraint community_posts_topic_label_check check (
    (topic = 'other' and topic_label is not null and char_length(topic_label) between 2 and 40
      and topic_label !~ '[0-9@/:.+#_]' and topic_label !~* '(https?|www|zalo|facebook|telegram|messenger)')
    or (topic <> 'other' and topic_label is null)
  );

create or replace function nestscout_community.community_post_json(p_post public.community_posts)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_post.id,
    'topic', p_post.topic,
    'topic_label', p_post.topic_label,
    'body', p_post.body,
    'status', p_post.status,
    'reason_code', p_post.reason_code,
    'media_count', p_post.media_count,
    'media', coalesce((select jsonb_agg(m.path order by m.position) from public.community_post_media m where m.post_id = p_post.id), '[]'::jsonb),
    'helpful_count', p_post.helpful_count,
    'comment_count', p_post.comment_count,
    'viewer_helpful', exists (select 1 from public.community_reactions r
      where r.target_kind = 'post' and r.target_id = p_post.id and r.user_id = auth.uid()),
    'created_at', p_post.created_at,
    'published_at', p_post.published_at,
    'author', nestscout_community.community_author_card(p_post.author_id, p_post.author_role)
  );
$$;

drop function public.community_create_post(uuid, uuid, text, text, text[]);
drop function nestscout_community.community_create_post(uuid, uuid, text, text, text[]);

create function nestscout_community.community_create_post(p_post_id uuid, p_idempotency_key uuid, p_topic text, p_body text, p_media_paths text[] default '{}', p_topic_label text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_existing uuid;
  v_body text := btrim(p_body);
  v_hash text := nestscout_community.community_body_hash(p_body);
  v_media text[] := coalesce(p_media_paths, '{}');
  v_label text := case when p_topic = 'other' then btrim(coalesce(p_topic_label, '')) else null end;
  v_path text;
  v_i integer;
  v_limit integer;
  v_count integer;
  v_last timestamptz;
begin
  v_role := nestscout_community.community_write_role();
  select p.id into v_existing from public.community_posts p where p.author_id = v_uid and p.idempotency_key = p_idempotency_key;
  if found then
    return v_existing;
  end if;
  if p_topic not in ('electric', 'water', 'aircon', 'cleaning', 'sofa-carpet', 'minor-repair', 'home-qa', 'other')
    or char_length(v_body) not between 1 and 2000 or cardinality(v_media) > 4
    or (p_topic = 'other' and (char_length(v_label) not between 2 and 40
      or v_label ~ '[0-9@/:.+#_]' or v_label ~* '(https?|www|zalo|facebook|telegram|messenger)')) then
    raise exception using errcode = '22023', message = 'community_invalid';
  end if;
  select p.created_at into v_last from public.community_posts p where p.author_id = v_uid order by p.created_at desc limit 1;
  if v_last is not null and v_last > statement_timestamp() - interval '2 minutes' then
    raise exception using errcode = '53400', message = 'community_rate_limited';
  end if;
  v_limit := nestscout_community.community_daily_limit(v_uid, 3, 10);
  select count(*)::integer into v_count from public.community_posts p
    where p.author_id = v_uid and p.created_at > statement_timestamp() - interval '24 hours';
  if v_count >= v_limit then
    raise exception using errcode = '53400', message = 'community_rate_limited';
  end if;
  if exists (select 1 from public.community_posts p where p.author_id = v_uid and p.body_hash = v_hash
      and p.status in ('pending', 'published', 'held') and p.created_at > statement_timestamp() - interval '7 days') then
    raise exception using errcode = '23505', message = 'community_duplicate';
  end if;
  v_i := 0;
  foreach v_path in array v_media loop
    v_i := v_i + 1;
    if v_path !~ ('^' || v_uid::text || '/' || p_post_id::text || '/' || v_i::text || '\.(jpg|png|webp)$') then
      raise exception using errcode = '22023', message = 'community_invalid';
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'community-media' and o.name = v_path) then
      raise exception using errcode = '22023', message = 'community_invalid';
    end if;
  end loop;
  insert into public.community_posts (id, author_id, author_role, topic, topic_label, body, body_hash, media_count, idempotency_key)
    values (p_post_id, v_uid, v_role, p_topic, nullif(v_label, ''), v_body, v_hash, cardinality(v_media), p_idempotency_key);
  v_i := 0;
  foreach v_path in array v_media loop
    v_i := v_i + 1;
    insert into public.community_post_media (post_id, author_id, position, path)
      values (p_post_id, v_uid, v_i, v_path);
  end loop;
  return p_post_id;
end;
$$;
revoke all on function nestscout_community.community_create_post(uuid, uuid, text, text, text[], text) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_create_post(uuid, uuid, text, text, text[], text) to authenticated;

create function public.community_create_post(p_post_id uuid, p_idempotency_key uuid, p_topic text, p_body text, p_media_paths text[] default '{}', p_topic_label text default null)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select nestscout_community.community_create_post(p_post_id, p_idempotency_key, p_topic, p_body, p_media_paths, p_topic_label);
$$;
revoke all on function public.community_create_post(uuid,uuid,text,text,text[],text) from public, anon, authenticated, service_role;
grant execute on function public.community_create_post(uuid,uuid,text,text,text[],text) to authenticated;

create or replace function nestscout_community.community_feed(p_topic text default null, p_following_only boolean default false, p_before timestamptz default null, p_limit integer default 20)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_result jsonb;
begin
  perform nestscout_community.community_read_gate();
  if p_topic is not null and p_topic not in ('electric', 'water', 'aircon', 'cleaning', 'sofa-carpet', 'minor-repair', 'home-qa', 'other') then
    raise exception using errcode = '22023', message = 'community_invalid';
  end if;
  if p_following_only and v_uid is null then
    raise exception using errcode = '42501', message = 'community_unavailable';
  end if;
  select coalesce(jsonb_agg(item order by created_at desc), '[]'::jsonb) into v_result from (
    select nestscout_community.community_post_json(p) as item, p.created_at
    from public.community_posts p
    where p.status = 'published'
      and (p_topic is null or p.topic = p_topic)
      and (p_before is null or p.created_at < p_before)
      and (v_uid is null or not nestscout_community.community_hidden_between(v_uid, p.author_id))
      and (not p_following_only or exists (select 1 from public.community_follows f where f.follower_id = v_uid and f.followee_id = p.author_id))
      and (p.author_role = 'customer' or nestscout_private.worker_operationally_eligible(p.author_id))
    order by p.created_at desc
    limit v_limit
  ) feed;
  return v_result;
end;
$$;
