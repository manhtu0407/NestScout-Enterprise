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

## Verification contracts and protected acceptance

The single entry point is `npm run verify:product -- COMMAND`. The existing Canary
browser harness owns implementation; no additional browser or governance service
is installed. `contract`, `map`, `runtime`, `doctor`, `run`, `evidence`, `validate`
and `cleanup` are described in the [Playwright procedure](tool-library/playwright.md).
Keep approved contracts, source approval references, runtime observations, collector
registry and all run artifacts outside the checkout. A digest binds bytes; approval
must come from Founder-controlled input. Future contracts require human authority.
The governance V1 package supplied by the Founder authorizes its faithful mapping;
it does not approve arbitrary contracts or a trusted verifier release.

The feature map is functional configuration in `scripts/product-feature-map.json`.
It covers AUTH, ROLE, QUAL, KAEL, QUOTE, ORDER, FIN and ADMIN. Unsupported runners
are explicit. M07–M09 exercise Guest, synthetic Customer and Guest operator denial;
they do not establish native, paid AI, financial or designated Admin acceptance.

The collector creates a fresh run/nonce, signs the completed observation manifest
with an ephemeral key and registers the receipt outside the artifact directory.
The validator checks that independently supplied receipt, contract and current
candidate/runtime, verifies content and computes assertions. The key is discarded.
This prevents artifact-only replay and casual manifest edits; the local registry,
code and approval are still writable by the same OS identity. Separate contexts
are useful independent execution, but these receipts are not security attestations
against that identity. A copied registry or candidate-authored public key is not
an independently established trust anchor. Full validation remains BLOCKED until
active enforcement is established, even if the local functional gate passes.

Bootstrap requires the Founder to review and approve an exact verifier commit and
contract digest, then place that implementation, approval and collector registry
under independently controlled write access. Run the verifier from that reference;
never import candidate verification code or execute it with a privileged token.
Provision accounts through the existing isolated authorized lifecycle. Candidate
browsers receive only owned least-privilege roles; provisioning credentials never
enter Preview. The trusted gate must publish a unique exact-head check from a
source the candidate cannot impersonate. Existing Actions workflows are editable
by candidates and cannot provide that boundary alone.

Protection activation is a separate Founder-authorized operation. Inspect main's
rulesets, classic protection, permissions and supported plan first. Preserve stronger
rules and owner recovery. Require PRs, current candidate/base, rejection of direct
protected writes and force/deletion, and the available trusted check with its
expected source. The trusted publisher must report non-PASS as failure, including
blocked, stale, missing, skipped and neutral outcomes. Do not install an unavailable
required check or treat a draft PR as enforcement evidence. Confirm read-only
configuration and safe draft/test-ref mergeability behavior before claiming active
protection. Roll back only the newly authorized rule if validation fails, preserving
previous restrictions. No settings activation, new App/service or new credentials
is implied by implementing this workflow. Merge and deployment remain separate.

## Kael sovereignty runtime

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
