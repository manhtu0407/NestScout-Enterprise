# Engineering lessons

Shared, evidence-backed engineering memory for NestScout. It records verified
technical findings. It is not an instruction hierarchy and grants no policy,
approval or operation authority: root [AGENTS.md](../AGENTS.md), the current human
request and current source always win. Verify a lesson against the current code
before relying on it.

The [engineering-memory skill](../.agents/skills/engineering-memory/SKILL.md)
defines retrieval, contribution, curation and retirement. Run
`npm run check:lessons` after any change. Do not keep a second lesson store.
Record no secrets, personal or customer data, transcripts, directives or
unverified assumptions. Each evidence entry cites the history it came from; citing
a test does not mean it was run again when the lesson was written.

## LES-0001: PostgREST version conflicts need an explicit HTTP 409 translation

- Status: active
- Domain: supabase
- Scope: Client-callable public RPC wrappers that can reach SQLSTATE 40001.
- Problem: Issue 141 reports stale-version conflicts surfacing as HTTP 500 and
  hosted requests held until a 504. Issue 183 reports ten wrappers still
  untranslated after the first fix.
- Cause: A raw 40001 did not become a conflict response through PostgREST, and
  the ten wrappers were plain SQL functions that passed it through. The cited
  evidence does not establish why the hosted gateway held requests.
- Action: In each client-callable wrapper, catch serialization_failure and raise
  sqlstate PGRST with nestscout_private.conflict_body and status 409. Keep the
  catalog-walking pgTAP guard instead of a hand list. It finds raisers through
  schema-qualified function names in function source, so check other call forms.
- Evidence: issue #141; issue #183; commit 614ff38; commit 5719d84;
  test supabase/tests/database/version-conflict-translation.test.sql
- Revision: 3e9109189d13627fd5c30ee6913bbc978e64fd1b
- Revalidate: When the guard, the conflict helper or the PostgREST version changes.
- Watch: supabase/tests/database/version-conflict-translation.test.sql;
  supabase/migrations/20261117095000_translate_version_conflicts_for_rest.sql

## LES-0002: Check hosted migration history before choosing a migration version

- Status: active
- Domain: database-migrations
- Scope: New or renumbered files under supabase/migrations.
- Problem: A new migration shared its version number with a different migration
  already recorded by the hosted project.
- Cause: The hosted project had recorded that version from an unmerged branch, so
  main alone did not show that the number was taken.
- Action: Compare the proposed version with unmerged migration branches and the
  recorded history of the target environment using authorized read access. Renumber
  a colliding file without changing its content, after confirming under which
  version the target recorded it, and report when that history cannot be read.
- Evidence: issue #144; commit f47506f
- Revision: 3e9109189d13627fd5c30ee6913bbc978e64fd1b
- Revalidate: When the migration naming or release procedure changes.
- Watch: supabase/migrations/20261118090000_add_job_stage_notification_kinds.sql

## LES-0003: Egress privacy filters must inspect nested encodings

- Status: active
- Domain: kael-security
- Scope: Private-data filtering of Kael web search queries in TypeScript and Rust.
- Problem: At commit 8d72603 the TypeScript filter sent synthetic private data
  to a local sink when double Base64 encoded, with U+FFFD inside a marker, or
  Base64 encoded after a zero-width character; commit 2a98b76 blocks all three.
  Replayed 2026-11-30. Compatibility letters were already blocked, and Rust
  behavior before the fix was not replayed.
- Cause: The filter did not inspect every decoded, normalized and stripped
  variant of the query to a bounded depth.
- Action: Inspect decoded, normalized and stripped variants to a bounded depth
  without merging separate Base64 token boundaries. Keep ordinary public queries
  valid, keep TypeScript and Rust behavior aligned, and test with synthetic markers
  against a local sink.
- Evidence: issue #173; commit 8d72603; commit 2a98b76; test scripts/kael-core.test.mjs
- Revision: 3e9109189d13627fd5c30ee6913bbc978e64fd1b
- Revalidate: When either search egress filter or its encoding rules change.
- Watch: services/kael-core/src/perplexity.ts; services/kael-core/durable/src/tools.rs

## LES-0005: Browser request routing does not stop redirect hops

- Status: active
- Domain: qa-browser
- Scope: Playwright Chromium guards that restrict which destinations a page reaches.
- Problem: With only localhost and Canary resolvable and every request routed
  through an allowlist, redirects from the Preview origin still reached a second
  loopback port, by fetch and by navigation.
- Cause: Context request routing did not intercept redirect hops, while request
  events reported them. The resolver rule excluded every loopback port.
- Action: Enforce destinations in the browser resolver rule, naming only the
  allowed loopback port and host, and record disallowed redirected requests from
  request events. Test with a second loopback server that must receive nothing.
  This constrains that Chromium only and is not a sandbox.
- Evidence: commit 627d717; source scripts/playwright-guard.mjs;
  source scripts/playwright-tool.mjs
- Revision: 715c977dd212830ddc57d86b38aae47811d46a54
- Revalidate: When the locked Playwright or Chromium version or the guard changes.
- Watch: scripts/playwright-guard.mjs; scripts/playwright-tool.mjs; package-lock.json
