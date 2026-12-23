create extension if not exists vector with schema extensions;
create extension if not exists pg_trgm with schema extensions;

create table nestscout_private.kael_memory_releases (
  id bigint generated always as identity primary key,
  model text not null check (model in ('pplx-embed-v2-context-0.6b', 'pplx-embed-v2-context-9b')),
  state text not null default 'preparing' check (state in ('preparing', 'active', 'retired')),
  meaning_weight real not null default 0.6 check (meaning_weight between 0 and 1),
  keyword_weight real not null default 0.25 check (keyword_weight between 0 and 1),
  trust_weight real not null default 0.1 check (trust_weight between 0 and 1),
  freshness_weight real not null default 0.05 check (freshness_weight between 0 and 1),
  min_score real not null default 0.45 check (min_score between 0 and 1),
  practice_score real check (practice_score between 0 and 1),
  created_at timestamptz not null default clock_timestamp(),
  activated_at timestamptz,
  check (abs(meaning_weight + keyword_weight + trust_weight + freshness_weight - 1) < 0.001),
  check (state = 'preparing' or (practice_score is not null and activated_at is not null))
);
create unique index kael_memory_one_active on nestscout_private.kael_memory_releases (state) where state = 'active';

create table nestscout_private.kael_knowledge_vectors (
  release_id bigint not null references nestscout_private.kael_memory_releases (id) on delete cascade,
  source_id text not null,
  revision integer not null,
  part smallint not null check (part between 0 and 15),
  text_hash text not null check (text_hash ~ '^[0-9a-f]{64}$'),
  embedding extensions.vector(1024) not null,
  primary key (release_id, source_id, revision, part),
  foreign key (source_id, revision) references public.kael_knowledge_sources (source_id, revision)
);
create index kael_knowledge_vectors_source on nestscout_private.kael_knowledge_vectors (source_id, revision);

create table nestscout_private.kael_reading_examples (
  release_id bigint not null references nestscout_private.kael_memory_releases (id) on delete cascade,
  example_id text not null check (example_id ~ '^P-[a-z-]+-[0-9]{2,3}$'),
  message text not null check (char_length(message) between 1 and 600),
  reading jsonb not null check (jsonb_typeof(reading) = 'object' and pg_column_size(reading) <= 2000),
  text_hash text not null check (text_hash ~ '^[0-9a-f]{64}$'),
  embedding extensions.vector(1024) not null,
  primary key (release_id, example_id)
);

create table nestscout_private.kael_embedding_attempts (
  run_id uuid primary key references public.kael_runs (id) on delete cascade,
  actor_id uuid not null references auth.users (id) on delete cascade,
  used smallint not null default 1 check (used between 1 and 3)
);
create index kael_embedding_attempts_actor on nestscout_private.kael_embedding_attempts (actor_id);

alter table nestscout_private.kael_memory_releases enable row level security;
alter table nestscout_private.kael_knowledge_vectors enable row level security;
alter table nestscout_private.kael_reading_examples enable row level security;
alter table nestscout_private.kael_embedding_attempts enable row level security;
revoke all on nestscout_private.kael_memory_releases, nestscout_private.kael_knowledge_vectors,
  nestscout_private.kael_reading_examples, nestscout_private.kael_embedding_attempts from public, anon, authenticated, service_role;

create function nestscout_private.kael_memory_draft(p_release bigint, p_model text)
returns void language plpgsql set search_path = ''
as $$
begin
  perform 1 from nestscout_private.kael_memory_releases where id = p_release and state = 'preparing' and model = p_model for share;
  if not found then raise exception using errcode = '22023', message = 'memory release is not being prepared with this model'; end if;
end;
$$;

create function nestscout_private.kael_memory_add_source(p_release bigint, p_model text, p_source_id text, p_revision integer, p_part integer, p_text_hash text, p_embedding text)
returns void language plpgsql set search_path = ''
as $$
begin
  perform nestscout_private.kael_memory_draft(p_release, p_model);
  if not exists (select 1 from public.kael_knowledge_sources s where s.source_id = p_source_id and s.revision = p_revision
    and s.is_current and s.publication = 'published' and s.visibility = 'public') then
    raise exception using errcode = '22023', message = 'only published public knowledge can be learned';
  end if;
  insert into nestscout_private.kael_knowledge_vectors (release_id, source_id, revision, part, text_hash, embedding)
    values (p_release, p_source_id, p_revision, p_part, p_text_hash, p_embedding::extensions.vector(1024));
end;
$$;

create function nestscout_private.kael_memory_add_example(p_release bigint, p_model text, p_example_id text, p_message text, p_reading jsonb, p_text_hash text, p_embedding text)
returns void language plpgsql set search_path = ''
as $$
begin
  perform nestscout_private.kael_memory_draft(p_release, p_model);
  insert into nestscout_private.kael_reading_examples (release_id, example_id, message, reading, text_hash, embedding)
    values (p_release, p_example_id, p_message, p_reading, p_text_hash, p_embedding::extensions.vector(1024));
end;
$$;

create function nestscout_private.kael_memory_activate(p_release bigint, p_model text, p_practice_score real)
returns void language plpgsql set search_path = ''
as $$
declare
  v_current nestscout_private.kael_memory_releases;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael-memory-release', 0));
  perform nestscout_private.kael_memory_draft(p_release, p_model);
  if exists (select 1 from public.kael_knowledge_sources s where s.is_current and s.publication = 'published' and s.visibility = 'public'
    and (s.expires_at is null or s.expires_at > clock_timestamp())
    and not exists (select 1 from nestscout_private.kael_knowledge_vectors v where v.release_id = p_release and v.source_id = s.source_id and v.revision = s.revision)) then
    raise exception using errcode = '22023', message = 'memory release is missing knowledge';
  end if;
  select * into v_current from nestscout_private.kael_memory_releases where state = 'active' for update;
  if p_practice_score is null or p_practice_score < coalesce(v_current.practice_score, 0) then
    raise exception using errcode = '22023', message = 'memory release scores below the active one';
  end if;
  update nestscout_private.kael_memory_releases set state = 'retired' where id = v_current.id;
  update nestscout_private.kael_memory_releases set state = 'active', practice_score = p_practice_score, activated_at = clock_timestamp()
    where id = p_release;
end;
$$;

create function nestscout_private.kael_memory_restore(p_release bigint)
returns void language plpgsql set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael-memory-release', 0));
  perform 1 from nestscout_private.kael_memory_releases where id = p_release and state = 'retired' for update;
  if not found then raise exception using errcode = '22023', message = 'only a retired memory release can be restored'; end if;
  update nestscout_private.kael_memory_releases set state = 'retired' where state = 'active';
  update nestscout_private.kael_memory_releases set state = 'active', activated_at = clock_timestamp() where id = p_release;
end;
$$;

revoke all on function nestscout_private.kael_memory_draft(bigint, text) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_memory_add_source(bigint, text, text, integer, integer, text, text) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_memory_add_example(bigint, text, text, text, jsonb, text, text) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_memory_activate(bigint, text, real) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_memory_restore(bigint) from public, anon, authenticated, service_role;

create function nestscout_private.kael_memory_run(p_actor uuid, p_run_id uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
begin
  if not nestscout_private.kael_lease_ok(p_run_id) or not nestscout_private.has_consent(v_actor, 'ai_sharing')
    or not exists (select 1 from public.kael_runs r join nestscout_private.kael_durable_runs d on d.run_id = r.id
      where r.id = p_run_id and r.owner_id = v_actor and r.status = 'running' and d.lease_expires_at > clock_timestamp()) then
    return null;
  end if;
  return v_actor;
end;
$$;

create function nestscout_private.kael_memory_open(p_actor uuid, p_run_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_memory_run(p_actor, p_run_id);
  v_release nestscout_private.kael_memory_releases;
begin
  if v_actor is null then return null; end if;
  select * into v_release from nestscout_private.kael_memory_releases where state = 'active';
  if not found then return null; end if;
  insert into nestscout_private.kael_embedding_attempts as a (run_id, actor_id) values (p_run_id, v_actor)
    on conflict (run_id) do update set used = a.used + 1 where a.used < 3;
  return jsonb_build_object('release', v_release.id, 'model', v_release.model, 'embed', found);
end;
$$;

create function nestscout_private.kael_memory_find(p_release bigint, p_model text, p_query text, p_embedding text)
returns jsonb language plpgsql stable set search_path = ''
as $$
declare
  v_vector extensions.vector(1024) := p_embedding::extensions.vector(1024);
  v_release nestscout_private.kael_memory_releases;
  v_normalized text;
  v_terms text[];
  v_marked text[];
  v_items jsonb;
  v_examples jsonb;
begin
  select * into v_release from nestscout_private.kael_memory_releases where id = p_release and model = p_model;
  if not found then return null; end if;
  if p_query is null or char_length(p_query) not between 1 and 1000 then
    raise exception using errcode = '22023', message = 'invalid memory query';
  end if;
  v_normalized := trim(regexp_replace(lower(translate(regexp_replace(normalize(p_query, NFD), U&'[\0300-\036f]', '', 'g'), 'đĐ', 'dd')), '[^a-z0-9]+', ' ', 'g'));
  select coalesce(array_agg(term), array[]::text[]) into v_terms from (
    select distinct term from unnest(string_to_array(v_normalized, ' ')) term where char_length(term) > 1
      and term <> all(string_to_array('toi minh ban nha bi la va cua cho co khong mot cac can giup voi nay thi khi nhu da dang hay ve o muon xin lam sao the nao duoc bao nhieu gia tien', ' '))
    limit 24) terms;
  select coalesce(array_agg(distinct term), array[]::text[]) into v_marked
    from regexp_split_to_table(lower(normalize(p_query, NFC)), '[^[:alnum:]]+') term where term ~ '[^a-z0-9]';
  with eligible as materialized (
    select s.source_id, s.revision, s.source_kind, s.provenance, s.locale, s.public_source as source, s.content_hash, s.corpus_version, s.effective_at,
      (select max(1 - (v.embedding operator(extensions.<=>) v_vector)) from nestscout_private.kael_knowledge_vectors v
        where v.release_id = p_release and v.source_id = s.source_id and v.revision = s.revision) as meaning,
      (select count(*)::real from unnest(v_terms) t where s.search_vector @@ plainto_tsquery('simple', t)) / greatest(cardinality(v_terms), 1) as coverage,
      extensions.word_similarity(v_normalized, array_to_string(s.normalized_aliases, ' ')) as spelling,
      case when cardinality(v_marked) = 0 then null else
        (select count(*)::real from unnest(v_marked) t where position(t in lower(normalize(concat(s.public_source ->> 'title', ' ', s.public_source ->> 'content'), NFC))) > 0) / cardinality(v_marked) end as marked,
      exists (select 1 from unnest(s.normalized_aliases) a where (' ' || v_normalized || ' ') like ('% ' || a || ' %')) as named
    from public.kael_knowledge_sources s
    where s.is_current and s.publication = 'published' and s.visibility = 'public' and s.locale = 'vi-VN' and s.region = 'Ho Chi Minh City'
      and s.effective_at <= clock_timestamp() and (s.expires_at is null or s.expires_at > clock_timestamp())
  ), placed as (
    select *, row_number() over (partition by source_kind = 'synthetic_case' order by meaning desc nulls last, source_id) as by_meaning,
      row_number() over (partition by source_kind = 'synthetic_case' order by named desc, greatest(coverage, spelling) desc, source_id) as by_words from eligible
  ), chosen as (
    select * from placed where (by_meaning <= 5 and meaning is not null) or (by_words <= 5 and (named or greatest(coverage, spelling) > 0.2))
  )
  select coalesce(jsonb_agg(jsonb_build_object('item', jsonb_build_object(
    'source_id', source_id, 'source_revision', revision, 'source_kind', source_kind,
    'title', source ->> 'title', 'excerpt', left(source ->> 'content', 1600),
    'locale', locale, 'trust_tier', case provenance when 'repository_contract' then 'repository_verified' when 'public_source' then 'owner_approved' else 'provisional' end,
    'provenance', provenance, 'source_uri', source -> 'source_uri', 'content_hash', content_hash, 'corpus_version', corpus_version,
    'citation_ref', 'kael:' || source_id || '@' || revision || '#' || content_hash,
    'valid_as_of', effective_at, 'case_data', source -> 'case_data'),
    'signals', jsonb_build_object('meaning', meaning, 'coverage', coverage, 'spelling', spelling, 'marked', marked, 'named', named,
      'age_days', floor(extract(epoch from clock_timestamp() - effective_at) / 86400))) order by source_id), '[]'::jsonb) into v_items from chosen;
  select coalesce(jsonb_agg(jsonb_build_object('id', example_id, 'message', message, 'reading', reading, 'closeness', closeness) order by closeness desc, example_id), '[]'::jsonb)
    into v_examples from (
      select e.example_id, e.message, e.reading, coalesce(1 - (e.embedding operator(extensions.<=>) v_vector), extensions.similarity(p_query, e.message)) as closeness
      from nestscout_private.kael_reading_examples e where e.release_id = p_release order by closeness desc, e.example_id limit 16) nearest;
  return jsonb_build_object('items', v_items, 'examples', v_examples, 'weights', jsonb_build_object('meaning', v_release.meaning_weight,
    'keyword', v_release.keyword_weight, 'trust', v_release.trust_weight, 'freshness', v_release.freshness_weight, 'minimum', v_release.min_score));
end;
$$;

create function nestscout_private.kael_memory_search(p_actor uuid, p_run_id uuid, p_release bigint, p_model text, p_query text, p_embedding text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if nestscout_private.kael_memory_run(p_actor, p_run_id) is null
    or not exists (select 1 from nestscout_private.kael_memory_releases where id = p_release and state <> 'preparing') then return null; end if;
  return nestscout_private.kael_memory_find(p_release, p_model, p_query, p_embedding);
end;
$$;

create function public.kael_memory_open(p_actor uuid, p_run_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_memory_open(p_actor, p_run_id); $$;

create function public.kael_memory_search(p_actor uuid, p_run_id uuid, p_release bigint, p_model text, p_query text, p_embedding text default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_memory_search(p_actor, p_run_id, p_release, p_model, p_query, p_embedding); $$;

revoke all on function nestscout_private.kael_memory_run(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_memory_open(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_memory_find(bigint, text, text, text) from public, anon, authenticated, service_role;
revoke all on function nestscout_private.kael_memory_search(uuid, uuid, bigint, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.kael_memory_open(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.kael_memory_search(uuid, uuid, bigint, text, text, text) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.kael_memory_open(uuid, uuid) to service_role;
grant execute on function nestscout_private.kael_memory_search(uuid, uuid, bigint, text, text, text) to service_role;
grant execute on function public.kael_memory_open(uuid, uuid) to service_role;
grant execute on function public.kael_memory_search(uuid, uuid, bigint, text, text, text) to service_role;
