begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role, phone_confirmed_at) values
  ('00000000-0000-4000-8000-0000000000c1', 'authenticated', 'authenticated', now()),
  ('00000000-0000-4000-8000-0000000000c2', 'authenticated', 'authenticated', now()),
  ('00000000-0000-4000-8000-0000000000c3', 'authenticated', 'authenticated', now()),
  ('00000000-0000-4000-8000-0000000000c4', 'authenticated', 'authenticated', now()),
  ('00000000-0000-4000-8000-0000000000d1', 'authenticated', 'authenticated', null),
  ('00000000-0000-4000-8000-0000000000e1', 'authenticated', 'authenticated', now()),
  ('00000000-0000-4000-8000-0000000000e2', 'authenticated', 'authenticated', now()),
  ('00000000-0000-4000-8000-0000000000e3', 'authenticated', 'authenticated', now());

insert into public.worker_access_grants (user_id) values
  ('00000000-0000-4000-8000-0000000000e1'),
  ('00000000-0000-4000-8000-0000000000e2'),
  ('00000000-0000-4000-8000-0000000000e3');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values
  ('00000000-0000-4000-8000-0000000000e1', 'local_fixture', true),
  ('00000000-0000-4000-8000-0000000000e3', 'local_fixture', true);
insert into public.worker_public_profiles (worker_id, display_name, trade, area, experience_years) values
  ('00000000-0000-4000-8000-0000000000e1', 'Thợ Điện An', 'Thợ điện', 'Quận 1', 5),
  ('00000000-0000-4000-8000-0000000000e2', 'Thợ Ẩn', 'Thợ nước', 'Quận 2', 2),
  ('00000000-0000-4000-8000-0000000000e3', 'Thợ Lật', 'Thợ điện', 'Quận 3', 3);

select ok((select relrowsecurity from pg_class where oid = 'public.community_posts'::regclass), 'Community posts use row security');
select ok((select relrowsecurity from pg_class where oid = 'public.community_comments'::regclass), 'Community comments use row security');
select ok((select relrowsecurity from pg_class where oid = 'public.community_reports'::regclass), 'Community reports use row security');
select ok(not has_table_privilege('authenticated', 'public.community_posts', 'select')
  and not has_table_privilege('anon', 'public.community_posts', 'select'), 'Clients cannot read community posts directly');
select ok(not has_table_privilege('authenticated', 'public.community_sanctions', 'select')
  and not has_table_privilege('authenticated', 'public.community_moderation_decisions', 'select'), 'Clients cannot read sanctions or moderation decisions');
select ok(not has_function_privilege('anon', 'public.community_create_post(uuid,uuid,text,text,text[],text)', 'execute'), 'Anonymous role cannot create a post');
select ok(not has_function_privilege('authenticated', 'public.community_apply_verdict(text,uuid,text,text,jsonb,text,integer,bigint,text,text)', 'execute'), 'Clients cannot apply a moderation verdict');
select ok(has_function_privilege('service_role', 'public.community_apply_verdict(text,uuid,text,text,jsonb,text,integer,bigint,text,text)', 'execute'), 'Only the moderation service applies verdicts');
select ok(not has_function_privilege('anon', 'public.community_my_post_history(uuid)', 'execute'), 'Anonymous visitors cannot read post history');

select set_config('request.jwt.claims', '', true);
set local role anon;
select is((select public.community_access() ->> 'state'), 'guest', 'An anonymous visitor is a guest');
select is((select jsonb_array_length(public.community_feed())), 0, 'A guest sees an empty feed before anything is published');
reset role;

select is((select public.community_access() ->> 'state' from (select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c4","role":"authenticated","is_anonymous":true}', true)) s), 'guest', 'An anonymous session is a guest even with a confirmed phone');
select set_config('request.jwt.claims', '', true);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
select is((select public.community_access() ->> 'state'), 'customer', 'A verified customer can participate');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d1","role":"authenticated"}', true);
select is((select public.community_access() ->> 'state'), 'customer', 'An account without a confirmed phone joins as a customer');
select lives_ok($$select public.community_create_post('90000000-0000-4000-8000-0000000000d1', '91000000-0000-4000-8000-0000000000d1', 'electric', 'Ổ cắm nóng')$$, 'An account without a confirmed phone can post');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e2","role":"authenticated"}', true);
select is((select public.community_access() ->> 'state'), 'worker_incomplete', 'An ineligible worker is worker_incomplete');
select throws_ok($$select public.community_feed()$$, '42501', 'community_worker_incomplete', 'An ineligible worker cannot read the community');
select throws_ok($$select public.community_create_post('90000000-0000-4000-8000-0000000000e2', '91000000-0000-4000-8000-0000000000e2', 'water', 'Vòi nước chảy')$$, '42501', 'community_worker_incomplete', 'An ineligible worker cannot post');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e1","role":"authenticated"}', true);
select is((select public.community_access() ->> 'state'), 'worker', 'An eligible worker can participate as a worker');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
select is(public.community_create_post('90000000-0000-4000-8000-0000000000a1', '91000000-0000-4000-8000-0000000000a1', 'electric', 'Ổ cắm bị nóng khi bật máy lạnh'), '90000000-0000-4000-8000-0000000000a1'::uuid, 'A customer creates a pending post');
select is(public.community_create_post('90000000-0000-4000-8000-0000000000a1', '91000000-0000-4000-8000-0000000000a1', 'electric', 'Ổ cắm bị nóng khi bật máy lạnh'), '90000000-0000-4000-8000-0000000000a1'::uuid, 'Retrying the same key returns the same post');
select throws_ok($$select public.community_create_post('90000000-0000-4000-8000-0000000000a2', '91000000-0000-4000-8000-0000000000a2', 'water', 'Vòi nước ở bếp rò rỉ')$$, '53400', 'community_rate_limited', 'A second post within two minutes is rate limited');
reset role;

update public.community_posts set created_at = now() - interval '3 minutes' where id = '90000000-0000-4000-8000-0000000000a1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
select throws_ok($$select public.community_create_post('90000000-0000-4000-8000-0000000000a3', '91000000-0000-4000-8000-0000000000a3', 'electric', 'ổ cắm bị nóng khi bật máy lạnh')$$, '23505', 'community_duplicate', 'The same body within seven days is rejected as a duplicate');
reset role;

insert into storage.objects (bucket_id, name) values ('community-media', '00000000-0000-4000-8000-0000000000c1/90000000-0000-4000-8000-0000000000a4/1.jpg');
update public.community_posts set created_at = now() - interval '3 minutes' where id = '90000000-0000-4000-8000-0000000000a1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
select throws_ok($$select public.community_create_post('90000000-0000-4000-8000-0000000000a4', '91000000-0000-4000-8000-0000000000a4', 'water', 'Vòi nước rò rỉ có ảnh', array['00000000-0000-4000-8000-0000000000c1/90000000-0000-4000-8000-0000000000a9/1.jpg'])$$, '22023', 'community_invalid', 'A photo path must belong to the post being created');
select is(public.community_create_post('90000000-0000-4000-8000-0000000000a4', '91000000-0000-4000-8000-0000000000a4', 'water', 'Vòi nước rò rỉ có ảnh', array['00000000-0000-4000-8000-0000000000c1/90000000-0000-4000-8000-0000000000a4/1.jpg']), '90000000-0000-4000-8000-0000000000a4'::uuid, 'A post can attach its own uploaded photo');
select ok(nestscout_community.community_media_visible('00000000-0000-4000-8000-0000000000c1/90000000-0000-4000-8000-0000000000a4/1.jpg'), 'The author can see a pending photo');
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","role":"authenticated"}', true);
select ok(not nestscout_community.community_media_visible('00000000-0000-4000-8000-0000000000c1/90000000-0000-4000-8000-0000000000a4/1.jpg'), 'Nobody else can see a pending photo');

set local role service_role;
select is(public.community_apply_verdict('post', '90000000-0000-4000-8000-0000000000a1', 'publish', null, '{}', 'deepseek-v4-flash', 120, 300, 'ai', 'verdict:a1:1'), true, 'The moderation service publishes a clean post');
select is(public.community_apply_verdict('post', '90000000-0000-4000-8000-0000000000a1', 'publish', null, '{}', 'deepseek-v4-flash', 120, 300, 'ai', 'verdict:a1:1'), false, 'Replaying the same verdict changes nothing');
select is(public.community_apply_verdict('post', '90000000-0000-4000-8000-0000000000a4', 'reject', 'off_topic', '{}', 'deepseek-v4-flash', 90, 200, 'ai', 'verdict:a4:1'), true, 'The moderation service rejects an off-topic post');
reset role;
select is((select status from public.community_posts where id = '90000000-0000-4000-8000-0000000000a1'), 'published', 'A published verdict makes the post public');
select is((select reason_code from public.community_posts where id = '90000000-0000-4000-8000-0000000000a4'), 'off_topic', 'A rejected post keeps its reason');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
select throws_ok($$select public.community_apply_verdict('post', '90000000-0000-4000-8000-0000000000a1', 'publish', null, '{}', null, null, 0, 'ai', 'forged')$$, '42501', null, 'A client cannot forge a verdict');
select is((select jsonb_array_length(public.community_my_posts())), 2, 'The author sees every own post including rejected ones');
select is((select jsonb_array_length(public.community_my_post_history('90000000-0000-4000-8000-0000000000a4')->'decisions')), 1, 'The author sees the moderation decision on an own rejected post');
select is((select public.community_my_post_history('90000000-0000-4000-8000-0000000000a4')->'decisions'->0->>'reason_code'), 'off_topic', 'The author sees why an own post was not published');
select ok(not ((public.community_my_post_history('90000000-0000-4000-8000-0000000000a4')->'decisions'->0) ? 'model_id'), 'Post history omits model details');
select is(public.community_my_post_history('90000000-0000-4000-8000-000000000fff'), null::jsonb, 'Post history for a missing post is empty');
reset role;

select set_config('request.jwt.claims', '', true);
set local role anon;
select is((select jsonb_array_length(public.community_feed())), 1, 'A guest sees only published posts');
select is(public.community_post_detail('90000000-0000-4000-8000-0000000000a4'), null::jsonb, 'A guest cannot open a rejected post');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","role":"authenticated"}', true);
select is(public.community_my_post_history('90000000-0000-4000-8000-0000000000a4'), null::jsonb, 'Another customer cannot read someone else post history');
select is(public.community_set_follow('00000000-0000-4000-8000-0000000000c1', true), true, 'A customer follows another customer');
select is(public.community_set_helpful('post', '90000000-0000-4000-8000-0000000000a1', true), true, 'A customer marks a post helpful');
select is(public.community_set_helpful('post', '90000000-0000-4000-8000-0000000000a1', true), true, 'Marking the same post helpful again is harmless');
select is(public.community_set_block('00000000-0000-4000-8000-0000000000c1', true), true, 'A customer blocks the author');
select is((select jsonb_array_length(public.community_feed())), 0, 'A blocked author disappears from the blocker feed');
select throws_ok($$select public.community_set_follow('00000000-0000-4000-8000-0000000000c1', true)$$, '22023', 'community_invalid', 'A blocked author cannot be followed');
select is(public.community_set_block('00000000-0000-4000-8000-0000000000c1', false), false, 'Unblocking restores visibility');
reset role;
select is((select count(*)::integer from public.community_follows where follower_id = '00000000-0000-4000-8000-0000000000c2'), 0, 'Blocking removes the follow');
select is((select helpful_count from public.community_posts where id = '90000000-0000-4000-8000-0000000000a1'), 1, 'The helpful counter stays exact');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
select throws_ok($$select public.community_set_helpful('post', '90000000-0000-4000-8000-0000000000a1', true)$$, '22023', 'community_invalid', 'An author cannot mark their own post helpful');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","role":"authenticated"}', true);
select is(public.community_create_comment('92000000-0000-4000-8000-0000000000b1', '93000000-0000-4000-8000-0000000000b1', '90000000-0000-4000-8000-0000000000a1', null, 'Cảm ơn bạn đã chia sẻ'), '92000000-0000-4000-8000-0000000000b1'::uuid, 'A customer comments on a published post');
select is((select jsonb_array_length(public.community_post_comments('90000000-0000-4000-8000-0000000000a1'))), 0, 'A pending comment stays hidden');
reset role;
set local role service_role;
select is(public.community_apply_verdict('comment', '92000000-0000-4000-8000-0000000000b1', 'publish', null, '{}', null, null, 0, 'ai', 'verdict:b1:1'), true, 'The moderation service publishes a comment');
reset role;
select is((select comment_count from public.community_posts where id = '90000000-0000-4000-8000-0000000000a1'), 1, 'A published comment counts on its post');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
select is(public.community_create_comment('92000000-0000-4000-8000-0000000000b2', '93000000-0000-4000-8000-0000000000b2', '90000000-0000-4000-8000-0000000000a1', '92000000-0000-4000-8000-0000000000b1', 'Đúng rồi'), '92000000-0000-4000-8000-0000000000b2'::uuid, 'The author replies to a comment');
reset role;
set local role service_role;
select is(public.community_apply_verdict('comment', '92000000-0000-4000-8000-0000000000b2', 'publish', null, '{}', null, null, 0, 'ai', 'verdict:b2:1'), true, 'The moderation service publishes the reply');
reset role;
select throws_ok($$insert into public.community_comments (id, post_id, parent_id, author_id, author_role, body, body_hash, idempotency_key)
  values ('92000000-0000-4000-8000-0000000000b3', '90000000-0000-4000-8000-0000000000a1', '92000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000c2', 'customer', 'Trả lời lồng', repeat('a', 64), '93000000-0000-4000-8000-0000000000b3')$$,
  '22023', 'community_invalid', 'Replies stay one level deep');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","role":"authenticated"}', true);
select is(public.community_create_comment('92000000-0000-4000-8000-0000000000b8', '93000000-0000-4000-8000-0000000000b8', '90000000-0000-4000-8000-0000000000a1', null, '[kael:love]'), '92000000-0000-4000-8000-0000000000b8'::uuid, 'A sticker is accepted as a comment');
select is(public.community_create_comment('92000000-0000-4000-8000-0000000000b9', '93000000-0000-4000-8000-0000000000b9', '90000000-0000-4000-8000-0000000000a1', null, '[kael:love]'), '92000000-0000-4000-8000-0000000000b9'::uuid, 'The same sticker may be sent again');
select public.community_create_comment('92000000-0000-4000-8000-0000000000ba', '93000000-0000-4000-8000-0000000000ba', '90000000-0000-4000-8000-0000000000a1', null, '[kael:zalo]');
select throws_ok($$select public.community_create_comment('92000000-0000-4000-8000-0000000000bb', '93000000-0000-4000-8000-0000000000bb', '90000000-0000-4000-8000-0000000000a1', null, '[kael:zalo]')$$, '23505', 'community_duplicate', 'An unknown sticker token is still held to the duplicate rule');
reset role;
delete from public.community_comments where id in ('92000000-0000-4000-8000-0000000000b8', '92000000-0000-4000-8000-0000000000b9', '92000000-0000-4000-8000-0000000000ba');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","role":"authenticated"}', true);
select throws_ok($$select public.community_create_comment('92000000-0000-4000-8000-0000000000b4', '93000000-0000-4000-8000-0000000000b4', '90000000-0000-4000-8000-0000000000a1', '92000000-0000-4000-8000-0000000000b2', 'Trả lời lồng sâu')$$, '22023', 'community_invalid', 'A reply to a reply is refused');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","role":"authenticated"}', true);
select is(public.community_report('post', '90000000-0000-4000-8000-0000000000a1', 'spam_ad', ''), '{"accepted": true, "duplicate": false, "held": false}'::jsonb, 'A reader reports a post');
select is(public.community_report('post', '90000000-0000-4000-8000-0000000000a1', 'spam_ad', ''), '{"accepted": false, "duplicate": true}'::jsonb, 'The same reader cannot report twice');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c3","role":"authenticated"}', true);
select is((public.community_report('post', '90000000-0000-4000-8000-0000000000a1', 'harassment', '') ->> 'held')::boolean, false, 'A second report alone does not hold the post');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c4","role":"authenticated"}', true);
select is((public.community_report('post', '90000000-0000-4000-8000-0000000000a1', 'unsafe', '') ->> 'held')::boolean, true, 'Three distinct reporters hold the post');
reset role;
select is((select status from public.community_posts where id = '90000000-0000-4000-8000-0000000000a1'), 'held', 'A held post leaves the public feed');

update nestscout_private.worker_dispatch_eligibility set active = true where user_id = '00000000-0000-4000-8000-0000000000e3';
update nestscout_private.worker_dispatch_eligibility set active = false where user_id = '00000000-0000-4000-8000-0000000000e3';
update nestscout_private.worker_dispatch_eligibility set active = true where user_id = '00000000-0000-4000-8000-0000000000e3';
update nestscout_private.worker_dispatch_eligibility set active = false where user_id = '00000000-0000-4000-8000-0000000000e3';
select is((select count(*)::integer from public.community_sanctions where user_id = '00000000-0000-4000-8000-0000000000e3' and kind = 'mute_14d' and scope = 'worker_role'), 1, 'Two eligibility losses in thirty days mute the worker role');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e3","role":"authenticated"}', true);
select throws_ok($$select public.community_create_post('90000000-0000-4000-8000-0000000000e3', '91000000-0000-4000-8000-0000000000e3', 'electric', 'Đèn bị chớp')$$, '42501', 'community_muted', 'A muted worker cannot post');
reset role;

insert into public.community_posts (id, author_id, author_role, topic, body, body_hash, status, idempotency_key, published_at)
  values ('90000000-0000-4000-8000-0000000000e4', '00000000-0000-4000-8000-0000000000e1', 'worker', 'electric', 'Kiểm tra ổ cắm an toàn', repeat('b', 64), 'published', '93000000-0000-4000-8000-0000000000e4', now());
select set_config('request.jwt.claims', '', true);
set local role anon;
select is((select count(*)::integer from jsonb_array_elements(public.community_feed()) item where item ->> 'id' = '90000000-0000-4000-8000-0000000000e4'), 1, 'An eligible worker post is visible to guests');
reset role;
update nestscout_private.worker_dispatch_eligibility set active = false where user_id = '00000000-0000-4000-8000-0000000000e1';
select set_config('request.jwt.claims', '', true);
set local role anon;
select is((select count(*)::integer from jsonb_array_elements(public.community_feed()) item where item ->> 'id' = '90000000-0000-4000-8000-0000000000e4'), 0, 'A post by a worker who lost eligibility is hidden');
reset role;

insert into public.community_posts (id, author_id, author_role, topic, body, body_hash, status, idempotency_key, published_at)
  values ('90000000-0000-4000-8000-0000000000c4', '00000000-0000-4000-8000-0000000000c4', 'customer', 'home-qa', 'Có nên thay bóng đèn LED không', repeat('c', 64), 'pending', '93000000-0000-4000-8000-0000000000c4', null);
set local role service_role;
select is(public.community_apply_verdict('post', '90000000-0000-4000-8000-0000000000c4', 'reject', 'contact_or_offplatform', '{}', 'deepseek-v4-flash', 80, 100, 'ai', 'strike:1'), true, 'The first off-platform rejection is recorded');
reset role;
select is((select count(*)::integer from public.community_sanctions where user_id = '00000000-0000-4000-8000-0000000000c4'), 0, 'One strike does not mute');
insert into public.community_posts (id, author_id, author_role, topic, body, body_hash, status, idempotency_key)
  values ('90000000-0000-4000-8000-0000000000c5', '00000000-0000-4000-8000-0000000000c4', 'customer', 'home-qa', 'Gọi zalo cho tôi', repeat('d', 64), 'pending', '93000000-0000-4000-8000-0000000000c5'),
         ('90000000-0000-4000-8000-0000000000c6', '00000000-0000-4000-8000-0000000000c4', 'customer', 'home-qa', 'Chuyển khoản trực tiếp', repeat('e', 64), 'pending', '93000000-0000-4000-8000-0000000000c6');
set local role service_role;
select is(public.community_apply_verdict('post', '90000000-0000-4000-8000-0000000000c5', 'reject', 'contact_or_offplatform', '{}', 'deepseek-v4-flash', 80, 100, 'ai', 'strike:2'), true, 'The second off-platform rejection is recorded');
select is(public.community_apply_verdict('post', '90000000-0000-4000-8000-0000000000c6', 'reject', 'scam', '{}', 'deepseek-v4-flash', 80, 100, 'ai', 'strike:3'), true, 'The third rejection is recorded');
reset role;
select is((select count(*)::integer from public.community_sanctions where user_id = '00000000-0000-4000-8000-0000000000c4' and kind = 'mute_7d' and scope = 'all' and source = 'rule'), 1, 'Three strikes in thirty days mute the author for seven days');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c4","role":"authenticated"}', true);
select throws_ok($$select public.community_create_post('90000000-0000-4000-8000-0000000000c7', '91000000-0000-4000-8000-0000000000c7', 'home-qa', 'Hỏi về bảo hành')$$, '42501', 'community_muted', 'A muted customer cannot post');
reset role;

select throws_ok($$insert into public.community_sanctions (user_id, kind, scope, source, reason_code, ends_at)
  values ('00000000-0000-4000-8000-0000000000c1', 'ban', 'all', 'rule', 'scam', now() + interval '30 days')$$, '23514', null, 'A rule can never ban an account');

insert into public.community_posts (id, author_id, author_role, topic, body, body_hash, status, idempotency_key)
  values ('90000000-0000-4000-8000-0000000000c8', '00000000-0000-4000-8000-0000000000c1', 'customer', 'home-qa', 'Cách thông bồn rửa chén', repeat('f', 64), 'pending', '93000000-0000-4000-8000-0000000000c8');
set local role service_role;
select is((select count(*)::integer from public.community_pending_for_moderation(50) q where q.id = '90000000-0000-4000-8000-0000000000c8' and q.kind = 'post'), 1, 'The moderation queue lists a pending post for the service role');
select is((select count(*)::integer from public.community_pending_for_moderation(50) q where q.id = '90000000-0000-4000-8000-0000000000a1'), 0, 'The moderation queue does not list published posts');
reset role;
set local role authenticated;
select throws_ok($$select * from public.community_pending_for_moderation(5)$$, '42501', null, 'Clients cannot read the moderation queue');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
select throws_ok($$select public.community_create_post('90000000-0000-4000-8000-0000000000f1', '91000000-0000-4000-8000-0000000000f1', 'other', 'Thuê nhà', array[]::text[], null)$$, '22023', 'community_invalid', 'A custom topic needs a name');
select throws_ok($$select public.community_create_post('90000000-0000-4000-8000-0000000000f2', '91000000-0000-4000-8000-0000000000f2', 'other', 'Hỏi về bảo hành', array[]::text[], 'Gọi 0909123456')$$, '22023', 'community_invalid', 'A custom topic cannot carry a phone number');
select throws_ok($$select public.community_create_post('90000000-0000-4000-8000-0000000000f3', '91000000-0000-4000-8000-0000000000f3', 'other', 'Hỏi về bảo hành', array[]::text[], 'Zalo việc làm')$$, '22023', 'community_invalid', 'A custom topic cannot carry a contact channel');
select throws_ok($$select public.community_create_post('90000000-0000-4000-8000-0000000000f4', '91000000-0000-4000-8000-0000000000f4', 'other', 'Hỏi về bảo hành', array[]::text[], 'Chủ đề dài hơn bốn mươi ký tự để kiểm tra giới hạn')$$, '22023', 'community_invalid', 'A custom topic stays within forty characters');
select throws_ok($$select public.community_create_post('90000000-0000-4000-8000-0000000000f5', '91000000-0000-4000-8000-0000000000f5', 'crypto', 'Tiền ảo có lợi không', array[]::text[], 'Tiền ảo')$$, '22023', 'community_invalid', 'A topic outside the catalog is still refused');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c3","role":"authenticated"}', true);
select is(public.community_create_post('90000000-0000-4000-8000-0000000000f6', '91000000-0000-4000-8000-0000000000f6', 'other', 'Thuê nhà trọ có ban công', array[]::text[], 'Thuê nhà trọ'), '90000000-0000-4000-8000-0000000000f6'::uuid, 'A customer posts under a typed topic');
select is((select item ->> 'topic_label' from jsonb_array_elements(public.community_my_posts()) item where item ->> 'id' = '90000000-0000-4000-8000-0000000000f6'), 'Thuê nhà trọ', 'The author sees the typed topic name');
reset role;
select throws_ok($$insert into public.community_posts (id, author_id, author_role, topic, topic_label, body, body_hash, idempotency_key)
  values ('90000000-0000-4000-8000-0000000000f7', '00000000-0000-4000-8000-0000000000c1', 'customer', 'electric', 'Điện', 'Ổ cắm bị nóng', repeat('b', 64), '91000000-0000-4000-8000-0000000000f7')$$,
  '23514', null, 'A typed topic name is stored only with the other topic');
set local role service_role;
select is(public.community_apply_verdict('post', '90000000-0000-4000-8000-0000000000f6', 'publish', null, '{}', null, null, 0, 'ai', 'verdict:f6:1'), true, 'The moderation service publishes the typed-topic post');
reset role;
set local role anon;
select is((select jsonb_array_length(public.community_feed('other'))), 1, 'The custom topic filter returns only custom topic posts');
select is((select item ->> 'topic_label' from jsonb_array_elements(public.community_feed('other')) item where item ->> 'id' = '90000000-0000-4000-8000-0000000000f6'), 'Thuê nhà trọ', 'The public feed shows the typed topic name');
select throws_ok($$select public.community_feed('crypto')$$, '22023', 'community_invalid', 'The feed refuses topics outside the catalog');
reset role;

insert into auth.sessions (id, user_id, created_at) values
  ('00000000-0000-4000-8000-00000000c1c1', '00000000-0000-4000-8000-0000000000c1', now()),
  ('00000000-0000-4000-8000-00000000c2c2', '00000000-0000-4000-8000-0000000000c2', now());
insert into public.customer_profiles (user_id, display_name, avatar_path) values
  ('00000000-0000-4000-8000-0000000000c1', 'Cư dân Một', '00000000-0000-4000-8000-0000000000c1/avatar'),
  ('00000000-0000-4000-8000-0000000000c2', 'Cư dân Hai', '00000000-0000-4000-8000-0000000000c2/avatar'),
  ('00000000-0000-4000-8000-0000000000c3', 'Cư dân Ba', '00000000-0000-4000-8000-0000000000c3/avatar'),
  ('00000000-0000-4000-8000-0000000000c4', 'Cư dân Bốn', '00000000-0000-4000-8000-0000000000c4/avatar')
on conflict (user_id) do update set display_name = excluded.display_name, avatar_path = excluded.avatar_path;
insert into storage.objects (bucket_id, name) values
  ('avatars', '00000000-0000-4000-8000-0000000000c1/avatar'),
  ('avatars', '00000000-0000-4000-8000-0000000000c2/avatar'),
  ('avatars', '00000000-0000-4000-8000-0000000000c3/avatar'),
  ('avatars', '00000000-0000-4000-8000-0000000000c4/avatar');
select is(nestscout_community.community_author_card('00000000-0000-4000-8000-0000000000e3', 'worker') ->> 'avatar_path', null, 'An author without a photo carries no avatar path');
select is(nestscout_community.community_author_card('00000000-0000-4000-8000-0000000000c1', 'customer') ->> 'avatar_path', '00000000-0000-4000-8000-0000000000c1/avatar', 'The author card carries the avatar path that the profile stores');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","session_id":"00000000-0000-4000-8000-00000000c2c2","role":"authenticated"}', true);
select is((select item -> 'author' ->> 'avatar_path' from jsonb_array_elements(public.community_feed()) item where item -> 'author' ->> 'id' = '00000000-0000-4000-8000-0000000000c3' limit 1), '00000000-0000-4000-8000-0000000000c3/avatar', 'The feed carries the author''s avatar path');
select ok((select item -> 'author' ->> 'avatar_version' from jsonb_array_elements(public.community_feed()) item where item -> 'author' ->> 'id' = '00000000-0000-4000-8000-0000000000c3' limit 1) is not null, 'The feed carries a version so changed photos reload');
select is((select count(*)::integer from storage.objects where bucket_id = 'avatars' and name = '00000000-0000-4000-8000-0000000000c3/avatar'), 1, 'A signed-in customer reads the avatar of an author with a published post');
select is((select count(*)::integer from storage.objects where bucket_id = 'avatars' and name = '00000000-0000-4000-8000-0000000000c4/avatar'), 0, 'A signed-in customer cannot read the avatar of an author with no published content');
reset role;
select ok(not has_function_privilege('anon', 'nestscout_community.community_avatar_visible(text)', 'execute'), 'Anonymous visitors cannot run the avatar visibility check');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","session_id":"00000000-0000-4000-8000-00000000c1c1","role":"authenticated"}', true);
select is((select count(*)::integer from storage.objects where bucket_id = 'avatars' and name = '00000000-0000-4000-8000-0000000000c2/avatar'), 1, 'A signed-in customer reads the avatar of an author with a published comment');
reset role;

insert into public.community_blocks (blocker_id, blocked_id) values ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000c1');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","session_id":"00000000-0000-4000-8000-00000000c2c2","role":"authenticated"}', true);
select is((select count(*)::integer from storage.objects where bucket_id = 'avatars' and name = '00000000-0000-4000-8000-0000000000c1/avatar'), 0, 'A blocker cannot read the avatar of the author they blocked');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","session_id":"00000000-0000-4000-8000-00000000c1c1","role":"authenticated"}', true);
select is((select count(*)::integer from storage.objects where bucket_id = 'avatars' and name = '00000000-0000-4000-8000-0000000000c2/avatar'), 0, 'A user blocked by another cannot read that avatar either');
reset role;
delete from public.community_blocks where blocker_id = '00000000-0000-4000-8000-0000000000c2' and blocked_id = '00000000-0000-4000-8000-0000000000c1';

update public.customer_profiles set avatar_path = '' where user_id = '00000000-0000-4000-8000-0000000000c3';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","session_id":"00000000-0000-4000-8000-00000000c2c2","role":"authenticated"}', true);
select is((select count(*)::integer from storage.objects where bucket_id = 'avatars' and name = '00000000-0000-4000-8000-0000000000c3/avatar'), 0, 'A removed avatar is no longer readable by others');
reset role;
update public.customer_profiles set avatar_path = '00000000-0000-4000-8000-0000000000c3/avatar' where user_id = '00000000-0000-4000-8000-0000000000c3';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","session_id":"00000000-0000-4000-8000-00000000c2c2","role":"authenticated","is_anonymous":true}', true);
select is((select count(*)::integer from storage.objects where bucket_id = 'avatars' and name = '00000000-0000-4000-8000-0000000000c3/avatar'), 0, 'An anonymous session cannot read author avatars');
reset role;

insert into auth.sessions (id, user_id, created_at) values ('00000000-0000-4000-8000-00000000c3c3', '00000000-0000-4000-8000-0000000000c3', now());
insert into public.community_post_media (post_id, author_id, position, path) values
  ('90000000-0000-4000-8000-0000000000f6', '00000000-0000-4000-8000-0000000000c3', 1, '00000000-0000-4000-8000-0000000000c3/90000000-0000-4000-8000-0000000000f6/1.jpg');
insert into public.community_comments (id, post_id, author_id, author_role, body, body_hash, idempotency_key) values
  ('92000000-0000-4000-8000-0000000000f6', '90000000-0000-4000-8000-0000000000f6', '00000000-0000-4000-8000-0000000000c2', 'customer', 'Phòng còn trống không', repeat('c', 64), '93000000-0000-4000-8000-0000000000f6');
select ok(not has_function_privilege('anon', 'public.community_delete_post(uuid)', 'execute'), 'Anonymous visitors cannot delete a post');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","session_id":"00000000-0000-4000-8000-00000000c2c2","role":"authenticated"}', true);
select throws_ok($$select public.community_delete_post('90000000-0000-4000-8000-0000000000f6')$$, '42501', 'community_unavailable', 'A member cannot delete the post of someone else');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c3","session_id":"00000000-0000-4000-8000-00000000c3c3","role":"authenticated","is_anonymous":true}', true);
select throws_ok($$select public.community_delete_post('90000000-0000-4000-8000-0000000000f6')$$, '42501', 'community_unavailable', 'An anonymous session cannot delete a post');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c3","session_id":"00000000-0000-4000-8000-00000000c3c3","role":"authenticated"}', true);
select ok(nestscout_community.community_media_visible('00000000-0000-4000-8000-0000000000c3/90000000-0000-4000-8000-0000000000f6/1.jpg'), 'The photo of a published post is readable');
select is(public.community_delete_post('90000000-0000-4000-8000-0000000000f6'), true, 'The author deletes their own post');
select is(public.community_delete_post('90000000-0000-4000-8000-0000000000f6'), true, 'Deleting the same post again succeeds without a second effect');
select is((select count(*)::integer from jsonb_array_elements(public.community_my_posts()) item where item ->> 'id' = '90000000-0000-4000-8000-0000000000f6'), 0, 'A deleted post leaves the list of the author');
select is(public.community_post_detail('90000000-0000-4000-8000-0000000000f6'), null, 'A deleted post no longer opens for its author');
select is(public.community_my_post_history('90000000-0000-4000-8000-0000000000f6'), null, 'A deleted post no longer has a history page');
select ok(not nestscout_community.community_media_visible('00000000-0000-4000-8000-0000000000c3/90000000-0000-4000-8000-0000000000f6/1.jpg'), 'The photo of a deleted post is readable by nobody, its author included');
select throws_ok($$select public.community_create_post('90000000-0000-4000-8000-0000000000f8', '91000000-0000-4000-8000-0000000000f8', 'water', 'Vòi nước trong bếp nhỏ giọt cả đêm')$$, '53400', 'community_rate_limited', 'Deleting a post does not reset the posting limit');
reset role;
set local role anon;
select is((select jsonb_array_length(public.community_feed('other'))), 0, 'A deleted post leaves the public feed');
reset role;
select is((select status from public.community_comments where id = '92000000-0000-4000-8000-0000000000f6'), 'removed', 'A comment still in review is not published under a deleted post');
set local role service_role;
select is(public.community_apply_verdict('post', '90000000-0000-4000-8000-0000000000f6', 'publish', null, '{}', null, null, 0, 'ai', 'verdict:f6:late'), true, 'A late verdict on a deleted post is still recorded');
reset role;
update public.community_posts set status = 'held', reason_code = 'reports' where id = '90000000-0000-4000-8000-0000000000f6';
select is((select status from public.community_posts where id = '90000000-0000-4000-8000-0000000000f6'), 'deleted', 'Neither a late verdict nor a report brings a deleted post back');

select * from finish();
rollback;
