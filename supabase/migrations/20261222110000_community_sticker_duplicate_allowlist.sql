create or replace function nestscout_community.community_create_comment(p_comment_id uuid, p_idempotency_key uuid, p_post_id uuid, p_parent_id uuid, p_body text)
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
  v_post public.community_posts;
  v_limit integer;
  v_count integer;
begin
  v_role := nestscout_community.community_write_role();
  select c.id into v_existing from public.community_comments c where c.author_id = v_uid and c.idempotency_key = p_idempotency_key;
  if found then
    return v_existing;
  end if;
  if char_length(v_body) not between 1 and 1000 then
    raise exception using errcode = '22023', message = 'community_invalid';
  end if;
  select * into v_post from public.community_posts p where p.id = p_post_id and p.status = 'published';
  if not found or nestscout_community.community_hidden_between(v_uid, v_post.author_id) then
    raise exception using errcode = '42501', message = 'community_unavailable';
  end if;
  if p_parent_id is not null and not exists (select 1 from public.community_comments c
      where c.id = p_parent_id and c.post_id = p_post_id and c.parent_id is null and c.status = 'published') then
    raise exception using errcode = '22023', message = 'community_invalid';
  end if;
  v_limit := nestscout_community.community_daily_limit(v_uid, 20, 100);
  select count(*)::integer into v_count from public.community_comments c
    where c.author_id = v_uid and c.created_at > statement_timestamp() - interval '24 hours';
  if v_count >= v_limit then
    raise exception using errcode = '53400', message = 'community_rate_limited';
  end if;
  if v_body !~ '^\[kael:(hello|happy|laugh|wink|love|send-heart|shy|wow|surprised|thinking|question|sleepy|sad|cry|angry|sorry|nervous|dizzy|cool|calm|idea|done|no|celebrate|music|wait|notify|secure|gift|rating|quote|payment|plumbing|electric|cleaning|aircon|photo)\]$' and exists (select 1 from public.community_comments c where c.author_id = v_uid and c.body_hash = v_hash
      and c.status in ('pending', 'published', 'held') and c.created_at > statement_timestamp() - interval '7 days') then
    raise exception using errcode = '23505', message = 'community_duplicate';
  end if;
  insert into public.community_comments (id, post_id, parent_id, author_id, author_role, body, body_hash, idempotency_key)
    values (p_comment_id, p_post_id, p_parent_id, v_uid, v_role, v_body, v_hash, p_idempotency_key);
  return p_comment_id;
end;
$$;
