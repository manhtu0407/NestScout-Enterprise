# Canary development environment

The canonical shared rules for Codex and Claude Code are in root [AGENTS.md](../AGENTS.md).
The workflow is Develop → Canary Preview → Founder Review → Approved Production Deployment.

| Application port | Environment | Supabase project |
| --- | --- | --- |
| 8085 | Official Production | `axpdymbusiwxfzurfclg` |
| 8086 | Canary development | `enrnsldktcgccgsqewqv` (NestScout-Canary) |
| 8087+ | Additional Canary sessions | Same NestScout-Canary project |

Preserve the existing owner environment on 8085, including authentication,
database, Storage and runtime settings. Never use synthetic accounts, test data
or destructive development tests there. TestFlight and App Store configuration
remain unchanged. Production deployment requires separate explicit Founder approval;
merging code does not authorize deployment.

## Preview configuration

Project identities are defined once in `apps/mobile/src/lib/environment-targets.ts`.
The app validates the selected target and exact backend origin. Browser configuration
rejects Canary on 8085 and Production or Local backends on 8086+. Canary is a web
development target; native Production build targets retain their existing admission.
There are no environment banners, badges or replacement indicators.

Run `npm run preview:canary` for port 8086, or `npm run preview:canary -- 8087`
for another available port. `preview:local` is a compatibility alias for Canary;
local database tooling remains available for isolated command-line tests.
The launcher rejects ports below 8086 and occupied ports. Expo runs noninteractively
on the requested port and cannot prompt for an automatic fallback. It disables
dotenv loading, supplies only the selected Canary configuration and checks Canary
Auth readiness with its public key before launching. Authentication, database,
Storage and Functions use the app's existing client with that validated origin.
Port numbers alone do not provide isolation; the selected target and backend identity
must agree. Configuration validation does not establish independent credential isolation.

For portable setup, provide both `NESTSCOUT_CANARY_URL` (the exact
`https://enrnsldktcgccgsqewqv.supabase.co` origin) and
`NESTSCOUT_CANARY_PUBLISHABLE_KEY` through the local process environment.
Missing, mismatched or privileged configuration fails startup.
The existing owner Windows Credential Manager entries remain supported when neither
variable is supplied: `NestScout-Canary:publishable-key` and
`NestScout-Canary:identity`. The stored identity and public-key digest are checked.
No new account, permission broker, project or credential-isolation system is required.
Never put privileged credentials in public Expo variables or source control.

## Basic synthetic accounts

Use `npm run test:accounts:canary -- create`, then `provision RUN_ID`.
This creates separate synthetic Customer, Worker and Operator identities.
Credentials are stored in a private ignored `.cache/canary-test-runs/` record;
commands report its path without printing passwords or tokens. Existing role grants
are used; no application authorization mechanism is replaced.
Use `runs`, `list RUN_ID`, `authenticate RUN_ID`, and `cleanup RUN_ID`
as needed. Cleanup revokes stored sessions and removes only owned accounts and known
resources. Unknown dependencies fail safely and leave the record for recovery.
Signed access tokens can remain valid until expiry after session revocation.
Runs expire after 24 hours; `sweep` performs explicit cleanup and creation sweeps
expired records. There is no scheduled task or acceptance/lifecycle automation.

Account administration additionally needs Canary-only credentials:
`NESTSCOUT_CANARY_SERVICE_ROLE_KEY` (a Canary service-role JWT) and
`NESTSCOUT_CANARY_DATABASE_PASSWORD`, or the existing owner vault entries
`NestScout-Canary:service-role` and `NestScout-Canary:database-password`.
The vault's existing key digests and project identity remain validated. The admin
JWT must name the Canary project. SQL uses the pinned Canary pooler username and
TLS hostname verification with the pinned public CA. These credentials never enter
Preview. The local account command remains available for an owned local CLI stack.
Clean up each run after use; do not copy Production data or credentials.

## Acceptance preflight

Use `create-acceptance SERVICES` (for example `aircon,water`) to create a run with a
Customer, a primary Worker, a replacement Worker and an Operator. Both Workers are
provisioned with the scenario services, a listed profile, accepting jobs and the
`local_fixture` qualification; the Founder's personal Worker profile is never used or
modified. Before any paid provider window, run
`npm run test:accounts:canary -- preflight RUN_ID BOOKINGS MAX_CALLS SEARCHES CAP_MICRO_USD`.
It verifies every role, session, consent, Worker qualification and service coverage, the
reviewer selection path for the primary and replacement Workers, Operator access beyond
the window, a clean candidate working tree with the candidate database functions, and no
other open window. `preflight-attest` records a passing result in the Canary database;
the database refuses to enable or widen a Canary provider window without one fresh,
unconsumed attestation covering the actors and limits, and each attestation is single use.
The deployed Edge Function identity remains operator-attested.

## Shared agent setup and verification

Codex reads root `AGENTS.md` and the canonical `.agents/skills/` library.
Claude Code uses the existing adapter:
`claude --append-system-prompt-file AGENTS.md --plugin-dir ./.agents`.
Automatic loading of the root policy depends on the Claude Code version; see the
dated observations in [skills foundation](skills-foundation.md). The flag stays the
explicit form when a version's behavior has not been observed.
Do not add a second policy, skill tree or platform-specific execution identity.

For this environment-only change, inspect the full diff, run targeted configuration,
type and lint checks, and let existing mandatory GitHub CI execute its normal suites.
Do not duplicate broad database, role-journey or provider campaigns locally.
No AI provider, Kael Vision, Phone OTP, SMS, Claude runtime, independent credential
isolation or release-evidence framework is an acceptance requirement for PR #201.
Existing product functionality and repository checks remain intact.

## Kael sovereignty candidate

Use the same reviewed source for the existing Durable runtime, official Edge
function and Edge Vision WASM. Set `KAEL_SOVEREIGNTY=enabled` in both backends
only after confirming the selected Canary configuration and existing provider
limits. With the switch enabled, the Edge text route requires the Durable
sovereignty entry point and treats the legacy fallback as unavailable. Official
Vision retains its existing per-payload reservation and private media path.
The scoped image turn buffers the Vision reply before a single bounded text-model
review. Budget that review alongside the existing Vision call.

Perplexity remains behind `KAEL_WEB_SEARCH=enabled` and its server key.
The scoped Rust estimator issues at most one public search per run, from a
fixed service-and-locality query. It returns a preliminary labor range only
when dated comparable sources from independent publishers agree on scope and
unit. These controls do not authorize spending or activate financial effects.

Check the actual gateway and Rust routes before accepting the candidate.
Exercise both signed-in roles in Canary. Verify persisted provider evidence,
source attribution, application behavior and guard rejections against the
same deployed source. Preserve the current pricing and booking authorities.

## Kael commercial component acceptance

Hosted Canary uses the synthetic campaign adapter for Kael evidence quotes
and pricing recovery. Standard Production Edge can admit ordinary-account
market research under its own metering policy. That research is nonbinding.
The approved Production pricing gates remain closed.

For acceptance of the Canary commercial changes, fetch `origin/main` and
run `npm run health:review-diff -- --require-acceptance --reviewer <tag> --acceptance-evidence <directory> --run check --run verify:negative`
with the existing independent signed review. The signed acceptance metadata
binds the head, main, Canary runtime version and WASM digest, test evidence,
direct Preview evidence, cleanup and all mandatory component criteria.
The verifier checks the signature, fingerprints of the four evidence reports,
the recorded environment and runtime identities, and the timestamps.
The evidence directory contains `local.json`, `hosted_ci.json`,
`direct_preview.json` and `cleanup.json`.
The reviewer still verifies actual evidence and provenance, including
whether screenshots came from direct interactive Preview and which agent
and browser captured them.
