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
- Problem: Stale-version and lost-race conflicts surfaced as HTTP 500, and the
  hosted gateway held requests until a timeout. A first fix left ten wrappers
  untranslated.
- Cause: PostgREST does not map a raw 40001 to a conflict response, and wrappers
  written as plain SQL functions passed the private function error through.
- Action: In each client-callable wrapper, catch serialization_failure and raise
  sqlstate PGRST with nestscout_private.conflict_body and status 409. Keep the
  catalog-walking pgTAP guard so new wrappers are covered, not a hand list.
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
  without changing content, and report when that history cannot be read.
- Evidence: issue #144; commit f47506f
- Revision: 3e9109189d13627fd5c30ee6913bbc978e64fd1b
- Revalidate: When the migration naming or release procedure changes.
- Watch: supabase/migrations/20261118090000_add_job_stage_notification_kinds.sql

## LES-0003: Egress privacy filters must inspect nested encodings

- Status: active
- Domain: kael-security
- Scope: Private-data filtering of Kael web search queries in TypeScript and Rust.
- Problem: Private markers reached the search path through nested Base64 and
  Unicode compatibility encodings after single-layer filtering was added.
- Cause: The filter did not inspect every decoded and normalized variant of the
  query to a bounded depth.
- Action: Inspect decoded, normalized and stripped variants to a bounded depth
  without merging separate Base64 token boundaries. Keep ordinary public queries
  valid, keep TypeScript and Rust behavior aligned, and test with synthetic markers
  against a local sink.
- Evidence: issue #173; commit 8d72603; commit 2a98b76; test scripts/kael-core.test.mjs
- Revision: 3e9109189d13627fd5c30ee6913bbc978e64fd1b
- Revalidate: When either search egress filter or its encoding rules change.
- Watch: services/kael-core/src/perplexity.ts; services/kael-core/durable/src/tools.rs

## LES-0004: Safety rejection checks must prove they target the real destination

- Status: active
- Domain: qa-browser
- Scope: Checks that pass when a request to a forbidden destination is rejected.
- Problem: The browser smoke reported Production rejection while its probe URL did
  not address the Production host.
- Cause: The probe read a property that the hosted target configuration does not
  define, so it requested an invalid relative address that was rejected for an
  unrelated reason.
- Action: Build the probe from the canonical target configuration, assert the exact
  destination URL in a test, and pair a rejection assertion with proof of which
  address was attempted.
- Evidence: commit c0292148b2143c09a1d2a03223329ebc60c6a9ac;
  test scripts/playwright-guard.test.mjs; source apps/mobile/src/lib/environment-targets.ts
- Revision: c0292148b2143c09a1d2a03223329ebc60c6a9ac
- Revalidate: When hosted target fields or the smoke rejection probe change.
- Watch: scripts/playwright-canary-smoke.mjs; apps/mobile/src/lib/environment-targets.ts
