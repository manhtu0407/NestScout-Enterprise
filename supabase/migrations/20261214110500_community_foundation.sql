create table public.community_posts (
  id uuid primary key,
  author_id uuid not null references auth.users (id) on delete cascade,
  author_role text not null check (author_role in ('customer', 'worker')),
  topic text not null check (topic in ('electric', 'water', 'aircon', 'cleaning', 'sofa-carpet', 'minor-repair', 'home-qa')),
  body text not null check (body = btrim(body) and char_length(body) between 1 and 2000),
  body_hash text not null check (body_hash ~ '^[0-9a-f]{64}$'),
  media_count smallint not null default 0 check (media_count between 0 and 4),
  status text not null default 'pending' check (status in ('pending', 'published', 'rejected', 'held', 'removed')),
  reason_code text check (reason_code is null or reason_code in ('off_topic', 'contact_or_offplatform', 'scam', 'ad_spam', 'harassment', 'sexual', 'political', 'reports', 'media_review', 'review_timeout')),
  helpful_count integer not null default 0 check (helpful_count >= 0),
  comment_count integer not null default 0 check (comment_count >= 0),
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  unique (author_id, idempotency_key)
);
create index community_posts_feed_idx on public.community_posts (status, created_at desc);
create index community_posts_author_idx on public.community_posts (author_id, created_at desc);
create index community_posts_hash_idx on public.community_posts (author_id, body_hash, created_at desc);

create table public.community_post_media (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.community_posts (id) on delete cascade,
  author_id uuid not null references auth.users (id) on delete cascade,
  position smallint not null check (position between 1 and 4),
  path text not null unique check (path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[1-4]\.(jpg|png|webp)$'),
  created_at timestamptz not null default now(),
  unique (post_id, position)
);

create table public.community_comments (
  id uuid primary key,
  post_id uuid not null references public.community_posts (id) on delete cascade,
  parent_id uuid references public.community_comments (id) on delete cascade,
  author_id uuid not null references auth.users (id) on delete cascade,
  author_role text not null check (author_role in ('customer', 'worker')),
  body text not null check (body = btrim(body) and char_length(body) between 1 and 1000),
  body_hash text not null check (body_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'pending' check (status in ('pending', 'published', 'rejected', 'held', 'removed')),
  reason_code text check (reason_code is null or reason_code in ('off_topic', 'contact_or_offplatform', 'scam', 'ad_spam', 'harassment', 'sexual', 'political', 'reports', 'media_review', 'review_timeout')),
  helpful_count integer not null default 0 check (helpful_count >= 0),
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  unique (author_id, idempotency_key)
);
create index community_comments_post_idx on public.community_comments (post_id, created_at);
create index community_comments_hash_idx on public.community_comments (author_id, body_hash, created_at desc);

create function nestscout_private.community_comment_one_level()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.parent_id is not null and exists (select 1 from public.community_comments p
      where p.id = new.parent_id and (p.parent_id is not null or p.post_id <> new.post_id)) then
    raise exception using errcode = '22023', message = 'community_invalid';
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.community_comment_one_level() from public, anon, authenticated;
create trigger community_comments_one_level before insert on public.community_comments
  for each row execute function nestscout_private.community_comment_one_level();

create table public.community_reactions (
  target_kind text not null check (target_kind in ('post', 'comment')),
  target_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (target_kind, target_id, user_id)
);

create table public.community_follows (
  follower_id uuid not null references auth.users (id) on delete cascade,
  followee_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index community_follows_followee_idx on public.community_follows (followee_id);

create table public.community_blocks (
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index community_blocks_blocked_idx on public.community_blocks (blocked_id);

create table public.community_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users (id) on delete cascade,
  target_kind text not null check (target_kind in ('post', 'comment')),
  target_id uuid not null,
  reason text not null check (reason in ('off_topic', 'spam_ad', 'off_platform_or_scam', 'harassment', 'unsafe', 'other')),
  detail text not null default '' check (char_length(detail) <= 500),
  created_at timestamptz not null default now(),
  unique (reporter_id, target_kind, target_id)
);
create index community_reports_target_idx on public.community_reports (target_kind, target_id);

create table public.community_sanctions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('warning', 'mute_24h', 'mute_7d', 'mute_14d', 'ban')),
  scope text not null default 'all' check (scope in ('all', 'worker_role')),
  source text not null check (source in ('rule', 'ai', 'operator', 'system')),
  reason_code text not null check (char_length(reason_code) between 1 and 60),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check (kind <> 'ban' or (source = 'operator' and scope = 'all'))
);
create index community_sanctions_user_idx on public.community_sanctions (user_id, ends_at);

create table public.community_moderation_decisions (
  id uuid primary key default gen_random_uuid(),
  decision_key text not null unique check (char_length(decision_key) between 1 and 160),
  target_kind text not null check (target_kind in ('post', 'comment')),
  target_id uuid not null,
  verdict text not null check (verdict in ('publish', 'reject', 'held')),
  reason_code text,
  labels jsonb not null default '{}'::jsonb check (jsonb_typeof(labels) = 'object'),
  decided_by text not null check (decided_by in ('rule', 'ai', 'operator', 'system', 'timeout')),
  model_id text,
  latency_ms integer check (latency_ms is null or latency_ms >= 0),
  cost_micros bigint not null default 0 check (cost_micros >= 0),
  created_at timestamptz not null default now()
);
create index community_moderation_target_idx on public.community_moderation_decisions (target_kind, target_id, created_at desc);

create table public.community_worker_eligibility_events (
  seq bigint generated always as identity primary key,
  worker_id uuid not null references auth.users (id) on delete cascade,
  eligible boolean not null,
  created_at timestamptz not null default clock_timestamp()
);
create index community_eligibility_worker_idx on public.community_worker_eligibility_events (worker_id, seq desc);

alter table public.community_posts enable row level security;
alter table public.community_post_media enable row level security;
alter table public.community_comments enable row level security;
alter table public.community_reactions enable row level security;
alter table public.community_follows enable row level security;
alter table public.community_blocks enable row level security;
alter table public.community_reports enable row level security;
alter table public.community_sanctions enable row level security;
alter table public.community_moderation_decisions enable row level security;
alter table public.community_worker_eligibility_events enable row level security;

revoke all on public.community_posts, public.community_post_media, public.community_comments, public.community_reactions,
  public.community_follows, public.community_blocks, public.community_reports, public.community_sanctions,
  public.community_moderation_decisions, public.community_worker_eligibility_events from public, anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('community-media', 'community-media', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']);

create schema nestscout_community;
revoke all on schema nestscout_community from public;
grant usage on schema nestscout_community to anon, authenticated, service_role;

create function nestscout_community.community_access_state()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_worker boolean;
  v_role text;
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' or not nestscout_private.current_session_live() then
    return 'guest';
  end if;
  if not exists (select 1 from auth.users u where u.id = v_uid and u.phone_confirmed_at is not null) then
    return 'unverified';
  end if;
  v_worker := exists (select 1 from public.worker_access_grants g where g.user_id = v_uid and g.status = 'active');
  v_role := case when v_worker then 'worker' else 'customer' end;
  if exists (select 1 from public.community_sanctions s
      where s.user_id = v_uid and s.kind <> 'warning' and s.revoked_at is null
        and s.starts_at <= statement_timestamp() and s.ends_at > statement_timestamp()
        and (s.scope = 'all' or v_role = 'worker')) then
    return 'muted';
  end if;
  if v_worker and not nestscout_private.worker_operationally_eligible(v_uid) then
    return 'worker_incomplete';
  end if;
  return v_role;
end;
$$;
revoke all on function nestscout_community.community_access_state() from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_access_state() to authenticated;

create function nestscout_community.community_write_role()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_state text := nestscout_community.community_access_state();
begin
  if v_state in ('customer', 'worker') then
    return v_state;
  end if;
  raise exception using errcode = '42501', message = 'community_' || case when v_state = 'guest' then 'unavailable' else v_state end;
end;
$$;
revoke all on function nestscout_community.community_write_role() from public, anon, authenticated, service_role;

create function nestscout_community.community_read_gate()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if nestscout_community.community_access_state() = 'worker_incomplete' then
    raise exception using errcode = '42501', message = 'community_worker_incomplete';
  end if;
end;
$$;
revoke all on function nestscout_community.community_read_gate() from public, anon, authenticated, service_role;

create function nestscout_community.community_media_visible(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.community_post_media m
      join public.community_posts p on p.id = m.post_id
    where m.path = p_path and (p.status = 'published' or p.author_id = auth.uid()));
$$;
revoke all on function nestscout_community.community_media_visible(text) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_media_visible(text) to anon, authenticated;

create function nestscout_community.community_hidden_between(p_viewer uuid, p_author uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.community_blocks b
    where (b.blocker_id = p_viewer and b.blocked_id = p_author) or (b.blocker_id = p_author and b.blocked_id = p_viewer));
$$;
revoke all on function nestscout_community.community_hidden_between(uuid, uuid) from public, anon, authenticated, service_role;

create function nestscout_community.community_body_hash(p_body text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(lower(btrim(p_body)), 'UTF8')), 'hex');
$$;
revoke all on function nestscout_community.community_body_hash(text) from public, anon, authenticated, service_role;

create function nestscout_community.community_daily_limit(p_user uuid, p_new_limit integer, p_normal_limit integer)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case when u.created_at > statement_timestamp() - interval '24 hours' then p_new_limit else p_normal_limit end
  from auth.users u where u.id = p_user;
$$;
revoke all on function nestscout_community.community_daily_limit(uuid, integer, integer) from public, anon, authenticated, service_role;

create function nestscout_private.community_record_eligibility()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_worker uuid;
  v_now boolean;
  v_last boolean;
  v_flaps integer;
begin
  if tg_op = 'DELETE' then
    v_row := to_jsonb(old);
  else
    v_row := to_jsonb(new);
  end if;
  v_worker := coalesce((v_row ->> 'user_id')::uuid, (v_row ->> 'worker_id')::uuid);
  if v_worker is null or not exists (select 1 from auth.users u where u.id = v_worker) then
    return null;
  end if;
  v_now := nestscout_private.worker_operationally_eligible(v_worker);
  select e.eligible into v_last from public.community_worker_eligibility_events e
    where e.worker_id = v_worker order by e.seq desc limit 1;
  if v_last is not distinct from v_now then
    return null;
  end if;
  insert into public.community_worker_eligibility_events (worker_id, eligible) values (v_worker, v_now);
  if v_now is false then
    select count(*)::integer into v_flaps from public.community_worker_eligibility_events e
    where e.worker_id = v_worker and e.eligible = false and e.created_at > statement_timestamp() - interval '30 days'
      and exists (select 1 from public.community_worker_eligibility_events p
        where p.worker_id = v_worker and p.eligible = true and p.seq < e.seq);
    if v_flaps >= 2 and not exists (select 1 from public.community_sanctions s
        where s.user_id = v_worker and s.scope = 'worker_role' and s.kind = 'mute_14d' and s.revoked_at is null and s.ends_at > statement_timestamp()) then
      insert into public.community_sanctions (user_id, kind, scope, source, reason_code, ends_at)
        values (v_worker, 'mute_14d', 'worker_role', 'system', 'eligibility_flapping', statement_timestamp() + interval '14 days');
    end if;
  end if;
  return null;
end;
$$;
revoke all on function nestscout_private.community_record_eligibility() from public, anon, authenticated;

create trigger community_eligibility_grants after insert or update or delete on public.worker_access_grants
  for each row execute function nestscout_private.community_record_eligibility();
create trigger community_eligibility_profiles after insert or update or delete on public.worker_public_profiles
  for each row execute function nestscout_private.community_record_eligibility();
create trigger community_eligibility_documents after insert or update or delete on public.worker_documents
  for each row execute function nestscout_private.community_record_eligibility();
create trigger community_eligibility_qualifications after insert or update or delete on nestscout_private.worker_qualifications
  for each row execute function nestscout_private.community_record_eligibility();
create trigger community_eligibility_dispatch after insert or update or delete on nestscout_private.worker_dispatch_eligibility
  for each row execute function nestscout_private.community_record_eligibility();

create function nestscout_community.community_author_card(p_author uuid, p_role text)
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
    'verified', case when p_role = 'worker' then nestscout_private.worker_operationally_eligible(p_author) else false end
  );
$$;
revoke all on function nestscout_community.community_author_card(uuid, text) from public, anon, authenticated, service_role;

create function nestscout_community.community_post_json(p_post public.community_posts)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_post.id,
    'topic', p_post.topic,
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
revoke all on function nestscout_community.community_post_json(public.community_posts) from public, anon, authenticated, service_role;

create function nestscout_community.community_access()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('state', nestscout_community.community_access_state());
$$;
revoke all on function nestscout_community.community_access() from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_access() to anon, authenticated;


create function nestscout_community.community_create_post(p_post_id uuid, p_idempotency_key uuid, p_topic text, p_body text, p_media_paths text[] default '{}')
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
  if p_topic not in ('electric', 'water', 'aircon', 'cleaning', 'sofa-carpet', 'minor-repair', 'home-qa')
    or char_length(v_body) not between 1 and 2000 or cardinality(v_media) > 4 then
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
  insert into public.community_posts (id, author_id, author_role, topic, body, body_hash, media_count, idempotency_key)
    values (p_post_id, v_uid, v_role, p_topic, v_body, v_hash, cardinality(v_media), p_idempotency_key);
  v_i := 0;
  foreach v_path in array v_media loop
    v_i := v_i + 1;
    insert into public.community_post_media (post_id, author_id, position, path)
      values (p_post_id, v_uid, v_i, v_path);
  end loop;
  return p_post_id;
end;
$$;
revoke all on function nestscout_community.community_create_post(uuid, uuid, text, text, text[]) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_create_post(uuid, uuid, text, text, text[]) to authenticated;

create function nestscout_community.community_create_comment(p_comment_id uuid, p_idempotency_key uuid, p_post_id uuid, p_parent_id uuid, p_body text)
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
  if exists (select 1 from public.community_comments c where c.author_id = v_uid and c.body_hash = v_hash
      and c.status in ('pending', 'published', 'held') and c.created_at > statement_timestamp() - interval '7 days') then
    raise exception using errcode = '23505', message = 'community_duplicate';
  end if;
  insert into public.community_comments (id, post_id, parent_id, author_id, author_role, body, body_hash, idempotency_key)
    values (p_comment_id, p_post_id, p_parent_id, v_uid, v_role, v_body, v_hash, p_idempotency_key);
  return p_comment_id;
end;
$$;
revoke all on function nestscout_community.community_create_comment(uuid, uuid, uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_create_comment(uuid, uuid, uuid, uuid, text) to authenticated;

create function nestscout_community.community_set_helpful(p_kind text, p_target uuid, p_on boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_author uuid;
  v_inserted boolean := false;
  v_deleted boolean := false;
begin
  perform nestscout_community.community_write_role();
  if p_kind = 'post' then
    select p.author_id into v_author from public.community_posts p where p.id = p_target and p.status = 'published';
  elsif p_kind = 'comment' then
    select c.author_id into v_author from public.community_comments c
      join public.community_posts p on p.id = c.post_id
      where c.id = p_target and c.status = 'published' and p.status = 'published';
  else
    raise exception using errcode = '22023', message = 'community_invalid';
  end if;
  if v_author is null or nestscout_community.community_hidden_between(v_uid, v_author) then
    raise exception using errcode = '42501', message = 'community_unavailable';
  end if;
  if v_author = v_uid then
    raise exception using errcode = '22023', message = 'community_invalid';
  end if;
  if p_on then
    insert into public.community_reactions (target_kind, target_id, user_id) values (p_kind, p_target, v_uid)
      on conflict do nothing;
    v_inserted := found;
  else
    delete from public.community_reactions where target_kind = p_kind and target_id = p_target and user_id = v_uid;
    v_deleted := found;
  end if;
  if v_inserted then
    if p_kind = 'post' then
      update public.community_posts set helpful_count = helpful_count + 1 where id = p_target;
    else
      update public.community_comments set helpful_count = helpful_count + 1 where id = p_target;
    end if;
  elsif v_deleted then
    if p_kind = 'post' then
      update public.community_posts set helpful_count = greatest(helpful_count - 1, 0) where id = p_target;
    else
      update public.community_comments set helpful_count = greatest(helpful_count - 1, 0) where id = p_target;
    end if;
  end if;
  return p_on;
end;
$$;
revoke all on function nestscout_community.community_set_helpful(text, uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_set_helpful(text, uuid, boolean) to authenticated;

create function nestscout_community.community_set_follow(p_user uuid, p_on boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  perform nestscout_community.community_write_role();
  if p_user is null or p_user = v_uid or nestscout_community.community_hidden_between(v_uid, p_user) then
    raise exception using errcode = '22023', message = 'community_invalid';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= statement_timestamp())) then
    raise exception using errcode = '42501', message = 'community_unavailable';
  end if;
  if p_on then
    insert into public.community_follows (follower_id, followee_id) values (v_uid, p_user) on conflict do nothing;
  else
    delete from public.community_follows where follower_id = v_uid and followee_id = p_user;
  end if;
  return p_on;
end;
$$;
revoke all on function nestscout_community.community_set_follow(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_set_follow(uuid, boolean) to authenticated;

create function nestscout_community.community_set_block(p_user uuid, p_on boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' or not nestscout_private.current_session_live() then
    raise exception using errcode = '42501', message = 'community_unavailable';
  end if;
  if p_user is null or p_user = v_uid then
    raise exception using errcode = '22023', message = 'community_invalid';
  end if;
  if p_on then
    insert into public.community_blocks (blocker_id, blocked_id) values (v_uid, p_user) on conflict do nothing;
    delete from public.community_follows f
      where (f.follower_id = v_uid and f.followee_id = p_user) or (f.follower_id = p_user and f.followee_id = v_uid);
  else
    delete from public.community_blocks where blocker_id = v_uid and blocked_id = p_user;
  end if;
  return p_on;
end;
$$;
revoke all on function nestscout_community.community_set_block(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_set_block(uuid, boolean) to authenticated;

create function nestscout_community.community_report(p_kind text, p_target uuid, p_reason text, p_detail text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_author uuid;
  v_status text;
  v_reporters integer;
  v_scam_reporters integer;
  v_held boolean := false;
  v_detail text := coalesce(btrim(p_detail), '');
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' or not nestscout_private.current_session_live() then
    raise exception using errcode = '42501', message = 'community_unavailable';
  end if;
  if p_reason not in ('off_topic', 'spam_ad', 'off_platform_or_scam', 'harassment', 'unsafe', 'other') or char_length(v_detail) > 500 then
    raise exception using errcode = '22023', message = 'community_invalid';
  end if;
  if p_kind = 'post' then
    select p.author_id, p.status into v_author, v_status from public.community_posts p where p.id = p_target;
  elsif p_kind = 'comment' then
    select c.author_id, c.status into v_author, v_status from public.community_comments c where c.id = p_target;
  else
    raise exception using errcode = '22023', message = 'community_invalid';
  end if;
  if v_author is null or v_status not in ('published', 'held') or v_author = v_uid then
    raise exception using errcode = '42501', message = 'community_unavailable';
  end if;
  insert into public.community_reports (reporter_id, target_kind, target_id, reason, detail)
    values (v_uid, p_kind, p_target, p_reason, v_detail)
    on conflict (reporter_id, target_kind, target_id) do nothing;
  if not found then
    return jsonb_build_object('accepted', false, 'duplicate', true);
  end if;
  select count(distinct r.reporter_id)::integer, count(distinct r.reporter_id) filter (where r.reason = 'off_platform_or_scam')::integer
    into v_reporters, v_scam_reporters
    from public.community_reports r where r.target_kind = p_kind and r.target_id = p_target;
  if v_status = 'published' and (v_reporters >= 3 or v_scam_reporters >= 2) then
    if p_kind = 'post' then
      update public.community_posts set status = 'held', reason_code = 'reports' where id = p_target;
    else
      update public.community_comments set status = 'held', reason_code = 'reports' where id = p_target;
    end if;
    insert into public.community_moderation_decisions (decision_key, target_kind, target_id, verdict, reason_code, decided_by, labels)
      values ('report-hold:' || p_kind || ':' || p_target::text || ':' || gen_random_uuid()::text, p_kind, p_target, 'held', 'reports', 'system',
        jsonb_build_object('reporters', v_reporters, 'scam_reporters', v_scam_reporters));
    v_held := true;
  end if;
  return jsonb_build_object('accepted', true, 'duplicate', false, 'held', v_held);
end;
$$;
revoke all on function nestscout_community.community_report(text, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_report(text, uuid, text, text) to authenticated;

create function nestscout_community.community_apply_verdict(p_kind text, p_target uuid, p_verdict text, p_reason_code text, p_labels jsonb,
  p_model_id text, p_latency_ms integer, p_cost_micros bigint, p_decided_by text, p_decision_key text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_author uuid;
  v_status text;
  v_post uuid;
  v_strikes integer;
  v_has_key boolean;
begin
  if p_verdict not in ('publish', 'reject', 'held') or p_decided_by not in ('rule', 'ai', 'operator', 'system', 'timeout') then
    raise exception using errcode = '22023', message = 'community_invalid';
  end if;
  if p_kind = 'post' then
    select p.author_id, p.status into v_author, v_status from public.community_posts p where p.id = p_target for update;
    v_post := p_target;
  elsif p_kind = 'comment' then
    select c.author_id, c.status, c.post_id into v_author, v_status, v_post from public.community_comments c where c.id = p_target for update;
  else
    raise exception using errcode = '22023', message = 'community_invalid';
  end if;
  if v_author is null then
    raise exception using errcode = 'P0002', message = 'community_target_missing';
  end if;
  select exists (select 1 from public.community_moderation_decisions d where d.decision_key = p_decision_key) into v_has_key;
  if v_has_key then
    return false;
  end if;
  if v_status = 'pending' then
    if p_kind = 'post' then
      update public.community_posts set
        status = case p_verdict when 'publish' then 'published' when 'reject' then 'rejected' else 'held' end,
        reason_code = case when p_verdict = 'publish' then null else p_reason_code end,
        published_at = case when p_verdict = 'publish' then statement_timestamp() else published_at end
        where id = p_target;
    else
      update public.community_comments set
        status = case p_verdict when 'publish' then 'published' when 'reject' then 'rejected' else 'held' end,
        reason_code = case when p_verdict = 'publish' then null else p_reason_code end,
        published_at = case when p_verdict = 'publish' then statement_timestamp() else published_at end
        where id = p_target;
      if p_verdict = 'publish' then
        update public.community_posts set comment_count = comment_count + 1 where id = v_post;
      end if;
    end if;
  end if;
  insert into public.community_moderation_decisions (decision_key, target_kind, target_id, verdict, reason_code, labels, decided_by, model_id, latency_ms, cost_micros)
    values (p_decision_key, p_kind, p_target, p_verdict, p_reason_code, coalesce(p_labels, '{}'::jsonb), p_decided_by, p_model_id, p_latency_ms, coalesce(p_cost_micros, 0));
  if p_verdict = 'reject' and p_decided_by in ('rule', 'ai') and p_reason_code in ('contact_or_offplatform', 'scam') then
    select count(*)::integer into v_strikes from public.community_moderation_decisions d
      where d.verdict = 'reject' and d.decided_by in ('rule', 'ai') and d.reason_code in ('contact_or_offplatform', 'scam')
        and d.created_at > statement_timestamp() - interval '30 days'
        and ((d.target_kind = 'post' and d.target_id in (select p.id from public.community_posts p where p.author_id = v_author))
          or (d.target_kind = 'comment' and d.target_id in (select c.id from public.community_comments c where c.author_id = v_author)));
    if v_strikes >= 3 and not exists (select 1 from public.community_sanctions s
        where s.user_id = v_author and s.kind = 'mute_7d' and s.scope = 'all' and s.revoked_at is null and s.ends_at > statement_timestamp()) then
      insert into public.community_sanctions (user_id, kind, scope, source, reason_code, ends_at)
        values (v_author, 'mute_7d', 'all', 'rule', p_reason_code, statement_timestamp() + interval '7 days');
    end if;
  end if;
  return true;
end;
$$;
revoke all on function nestscout_community.community_apply_verdict(text, uuid, text, text, jsonb, text, integer, bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_apply_verdict(text, uuid, text, text, jsonb, text, integer, bigint, text, text) to service_role;

create function nestscout_community.community_feed(p_topic text default null, p_following_only boolean default false, p_before timestamptz default null, p_limit integer default 20)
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
  if p_topic is not null and p_topic not in ('electric', 'water', 'aircon', 'cleaning', 'sofa-carpet', 'minor-repair', 'home-qa') then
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
revoke all on function nestscout_community.community_feed(text, boolean, timestamptz, integer) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_feed(text, boolean, timestamptz, integer) to anon, authenticated;

create function nestscout_community.community_post_detail(p_post_id uuid)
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
  select * into v_post from public.community_posts p where p.id = p_post_id;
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
revoke all on function nestscout_community.community_post_detail(uuid) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_post_detail(uuid) to anon, authenticated;

create function nestscout_community.community_post_comments(p_post_id uuid, p_limit integer default 200)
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
  perform nestscout_community.community_read_gate();
  if not exists (select 1 from public.community_posts p where p.id = p_post_id and p.status = 'published') then
    return '[]'::jsonb;
  end if;
  select coalesce(jsonb_agg(item order by created_at), '[]'::jsonb) into v_result from (
    select jsonb_build_object(
      'id', c.id,
      'parent_id', c.parent_id,
      'body', c.body,
      'status', c.status,
      'helpful_count', c.helpful_count,
      'viewer_helpful', exists (select 1 from public.community_reactions r
        where r.target_kind = 'comment' and r.target_id = c.id and r.user_id = v_uid),
      'created_at', c.created_at,
      'author', nestscout_community.community_author_card(c.author_id, c.author_role)
    ) as item, c.created_at
    from public.community_comments c
    where c.post_id = p_post_id and c.status = 'published'
      and (v_uid is null or not nestscout_community.community_hidden_between(v_uid, c.author_id))
      and (c.author_role = 'customer' or nestscout_private.worker_operationally_eligible(c.author_id))
    order by c.created_at
    limit least(greatest(coalesce(p_limit, 200), 1), 500)
  ) thread;
  return v_result;
end;
$$;
revoke all on function nestscout_community.community_post_comments(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_post_comments(uuid, integer) to anon, authenticated;

create function nestscout_community.community_author_profile(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_card jsonb;
begin
  perform nestscout_community.community_read_gate();
  if not exists (select 1 from public.community_posts p where p.author_id = p_user and p.status = 'published') then
    return null;
  end if;
  select p.author_role into v_role from public.community_posts p
    where p.author_id = p_user and p.status = 'published' order by p.created_at desc limit 1;
  if v_uid is not null and nestscout_community.community_hidden_between(v_uid, p_user) then
    return null;
  end if;
  v_card := nestscout_community.community_author_card(p_user, v_role);
  return v_card || jsonb_build_object(
    'followers', (select count(*) from public.community_follows f where f.followee_id = p_user),
    'following', (select count(*) from public.community_follows f where f.follower_id = p_user),
    'post_count', (select count(*) from public.community_posts p where p.author_id = p_user and p.status = 'published'),
    'is_following', coalesce(exists (select 1 from public.community_follows f where f.follower_id = v_uid and f.followee_id = p_user), false),
    'is_self', p_user = v_uid
  );
end;
$$;
revoke all on function nestscout_community.community_author_profile(uuid) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_author_profile(uuid) to anon, authenticated;

create function nestscout_community.community_my_posts(p_limit integer default 50)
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
    from (select * from public.community_posts p where p.author_id = v_uid order by p.created_at desc
      limit least(greatest(coalesce(p_limit, 50), 1), 100)) p;
  return v_result;
end;
$$;
revoke all on function nestscout_community.community_my_posts(integer) from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_my_posts(integer) to authenticated;

create policy community_media_insert_owner on storage.objects
  for insert to authenticated
  with check (bucket_id = 'community-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and array_length(storage.foldername(name), 1) = 2
    and nestscout_community.community_access_state() in ('customer', 'worker'));

create policy community_media_select_visible on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'community-media' and nestscout_community.community_media_visible(name));

create function public.community_access()
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select nestscout_community.community_access();
$$;
revoke all on function public.community_access() from public, anon, authenticated, service_role;
grant execute on function public.community_access() to anon, authenticated;

create function public.community_create_post(p_post_id uuid, p_idempotency_key uuid, p_topic text, p_body text, p_media_paths text[] default '{}')
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select nestscout_community.community_create_post(p_post_id, p_idempotency_key, p_topic, p_body, p_media_paths);
$$;
revoke all on function public.community_create_post(uuid,uuid,text,text,text[]) from public, anon, authenticated, service_role;
grant execute on function public.community_create_post(uuid,uuid,text,text,text[]) to authenticated;

create function public.community_create_comment(p_comment_id uuid, p_idempotency_key uuid, p_post_id uuid, p_parent_id uuid, p_body text)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select nestscout_community.community_create_comment(p_comment_id, p_idempotency_key, p_post_id, p_parent_id, p_body);
$$;
revoke all on function public.community_create_comment(uuid,uuid,uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.community_create_comment(uuid,uuid,uuid,uuid,text) to authenticated;

create function public.community_set_helpful(p_kind text, p_target uuid, p_on boolean)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  select nestscout_community.community_set_helpful(p_kind, p_target, p_on);
$$;
revoke all on function public.community_set_helpful(text,uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function public.community_set_helpful(text,uuid,boolean) to authenticated;

create function public.community_set_follow(p_user uuid, p_on boolean)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  select nestscout_community.community_set_follow(p_user, p_on);
$$;
revoke all on function public.community_set_follow(uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function public.community_set_follow(uuid,boolean) to authenticated;

create function public.community_set_block(p_user uuid, p_on boolean)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  select nestscout_community.community_set_block(p_user, p_on);
$$;
revoke all on function public.community_set_block(uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function public.community_set_block(uuid,boolean) to authenticated;

create function public.community_report(p_kind text, p_target uuid, p_reason text, p_detail text default '')
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select nestscout_community.community_report(p_kind, p_target, p_reason, p_detail);
$$;
revoke all on function public.community_report(text,uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function public.community_report(text,uuid,text,text) to authenticated;

create function public.community_apply_verdict(p_kind text, p_target uuid, p_verdict text, p_reason_code text, p_labels jsonb, p_model_id text, p_latency_ms integer, p_cost_micros bigint, p_decided_by text, p_decision_key text)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  select nestscout_community.community_apply_verdict(p_kind, p_target, p_verdict, p_reason_code, p_labels, p_model_id, p_latency_ms, p_cost_micros, p_decided_by, p_decision_key);
$$;
revoke all on function public.community_apply_verdict(text,uuid,text,text,jsonb,text,integer,bigint,text,text) from public, anon, authenticated, service_role;
grant execute on function public.community_apply_verdict(text,uuid,text,text,jsonb,text,integer,bigint,text,text) to service_role;

create function public.community_feed(p_topic text default null, p_following_only boolean default false, p_before timestamptz default null, p_limit integer default 20)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select nestscout_community.community_feed(p_topic, p_following_only, p_before, p_limit);
$$;
revoke all on function public.community_feed(text,boolean,timestamptz,integer) from public, anon, authenticated, service_role;
grant execute on function public.community_feed(text,boolean,timestamptz,integer) to anon, authenticated;

create function public.community_post_detail(p_post_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select nestscout_community.community_post_detail(p_post_id);
$$;
revoke all on function public.community_post_detail(uuid) from public, anon, authenticated, service_role;
grant execute on function public.community_post_detail(uuid) to anon, authenticated;

create function public.community_post_comments(p_post_id uuid, p_limit integer default 200)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select nestscout_community.community_post_comments(p_post_id, p_limit);
$$;
revoke all on function public.community_post_comments(uuid,integer) from public, anon, authenticated, service_role;
grant execute on function public.community_post_comments(uuid,integer) to anon, authenticated;

create function public.community_author_profile(p_user uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select nestscout_community.community_author_profile(p_user);
$$;
revoke all on function public.community_author_profile(uuid) from public, anon, authenticated, service_role;
grant execute on function public.community_author_profile(uuid) to anon, authenticated;

create function public.community_my_posts(p_limit integer default 50)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select nestscout_community.community_my_posts(p_limit);
$$;
revoke all on function public.community_my_posts(integer) from public, anon, authenticated, service_role;
grant execute on function public.community_my_posts(integer) to authenticated;

