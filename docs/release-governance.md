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
The launcher rejects ports below 8086 and occupied ports. Under `preview:canary`,
Expo runs noninteractively on the requested port and cannot prompt for an automatic
fallback. `npm start` runs the same Preview for a person: in a terminal it also opens
the default browser, and it reloads on source changes. The launcher disables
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

A check of Customer chat wording alone needs one account, not a run. The Founder-approved
`npm run test:accounts:canary -- chat-preflight CUSTOMER_ID MAX_CALLS CAP_MICRO_USD`
verifies that one confirmed, consented, non-Admin Customer is signed in through a browser,
the candidate tree is clean and no window is open. `chat-preflight-attest` records an
attestation naming only that Customer, limited to 10 calls and 400000 micro USD. It is not
acceptance evidence for Worker, Admin, dispatch, pricing or order journeys.

`adopt-acceptance SERVICES CUSTOMER_EMAIL WORKER_EMAIL REPLACEMENT_EMAIL` (Canary only) lets
UI-registered, Admin-approved Synthetic accounts join a run in place of the fixture-provisioned
Customer and Workers. The Founder supplies the three exact lowercase addresses; there is no
wildcard, listing or bulk mode, and addresses in the `example.invalid` namespace are refused.
Adoption reads backend records and refuses unless every identity is a confirmed, non-anonymous,
email-only, untagged, non-Admin account with no finance rows and only client sessions (a browser
or native app; any scripted or HTTP-library user agent refuses). Each Worker must also have an
approved, reviewed qualification that the Worker submitted and the designated Admin approved at
the current profile version with no later adverse decision (a reinstated Worker is refused), an
active access grant, operational eligibility, a listed accepting profile covering the scenario
services, and no `worker_dispatch_eligibility` row of any basis. Creation through the interface
is established by the Founder's attestation of the three addresses plus these checks; the hosted
Auth audit log is empty, so a service-role-created account that later signs in with a browser
user agent cannot be told apart by this command.

Adoption then writes only the campaign isolation metadata (`test_run`, `test_role`) through the
Auth administration API and records the run with its evidence. It never creates or changes a
qualification, identity verification, access grant, dispatch eligibility, profile, budget or
preflight. It is idempotent for the same addresses and services while the run is live, resumes a
partially tagged run, and rolls membership back on failure (a run whose membership cannot be
released is kept for `cleanup`). `provision` creates only the Operator, `preflight` re-verifies
the same evidence for adopted runs and fails on any fixture row, and the fixture arm is
unchanged for runs created by `create-acceptance`. `cleanup` and `expire` revoke sessions, pause
the Workers, remove the campaign tag and delete only the Operator; adopted accounts and their
data are never deleted. While tagged, an account has no live finance policy unless someone creates a sandbox policy
for the run, and the finance identity guard refuses tag changes once finance rows or such a
policy exist, so adoption refuses accounts with finance rows and a sandbox policy must not be
created for an adopted run.
Adopted accounts count as genuine Account V2 acceptance; fixture Workers never do. The provider
ceilings, the window validator and the single-use, revision-bound attestation are unchanged.

A fifth argument, the run ID the three identities already carry, selects the Founder-approved
reused-tag exception for accounts the finance identity guard has made immutable. It changes no
tag. The command requires all three identities to carry exactly that tag with the matching
role, no other account to carry it, and no run record for it in the local run directory; it
waives only the untagged, fixture-row and finance-row conditions, and every Worker condition
and every other identity condition still applies. The run takes the tag as its ID and records
the waivers and the evidence. The finance identity guard also refuses any new account that
joins a tag with a finance policy, so the Operator of such a run is created without the run tag,
with only the `operator` test role, and is identified by its exact run-derived address. Such a
run cannot exercise finance-sandbox administrator actions as its Operator. `preflight` accepts
fixture eligibility for such a run, rejects an Operator that carries the tag, fails if any other
account carries the tag, and never treats the fixture row as qualification. Because the adopted accounts
keep the tag, `cleanup` without the run record never reports such a run absent; recover the run record first.
`cleanup` and `expire` deactivate the accounts and delete the Operator but leave the tag in
place, because it predates the campaign and the guard forbids removing it. The tag admits its
holders to the paid Kael route only while the `KAEL_SYNC_*` gate names it, so the gate must be
closed after the window. Evidence for such a run is labeled as carrying fixture eligibility.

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

## Product verification and local acceptance

Use the single `npm run verify:product -- COMMAND` interface in the existing guarded
Canary harness. The [Playwright procedure](tool-library/playwright.md) owns commands;
shared `qa-playwright` owns understand, launch, doctor, drive, explore, debug,
evidence, cleanup and helpers. Keep mission inputs, local approved references,
observed runtime, collector registry and all evidence outside the checkout.

Schema version 2 accepts task-defined bounded UI steps under the current human
mission. Derive expectations faithfully from that authority and actual documented
product behavior, then freeze the contract digest and required IDs in a separate
local reference. The candidate contract cannot change assertions, required steps or
scenarios against that unchanged reference. A hash is byte integrity, not a grant
of authority. Future missions may supply different authorized steps without source
edits or routine Founder signing. Changes in intent need real authority and a new
contract version with relevant reruns. Additional safe exploratory probes stay
separate from the required set.

The driver supports accessible controls, relative App navigation, bounded input,
Back/reload, viewports, screenshots and explicit observable assertions. It cannot
execute supplied scripts or inject App state. Synthetic sign-in uses existing owned
credentials only inside the guarded browser. Provider Functions and non-password
Auth submissions are blocked for these bounded pilots; no OTP, signup, provider or
payment campaign is authorized. API/DB readback corroborates required UI behavior.

Inspect the actual App at ordinary and narrow viewports, including feedback,
clipping, accessible labels, interaction recovery and relevant actor/business state.
Collected DOM/layout snapshots and sanitized console/network context support the
agent's concrete visual and exploratory judgments; deterministic checks do not
prove every qualitative observation. Reproduce confirmed scoped defects, trace the
responsible owner, repair and replay. If no suitable real defect is observed, an
authorized disposable fault in an isolated real App frontend can demonstrate the
feedback loop. Label its dirty revision/diff, retain the observed failure, restore
original source bytes and prove a clean passing replay. Never commit the fault.

Local collection signs its manifest with an ephemeral key and stores a receipt
outside the artifact directory. Validation checks that separate receipt, exact
candidate/runtime, real actor ownership, operation sequence, assertions, screenshot
content and cleanup. Separate context is independent execution with shared OS
privileges. Receipts and local reference files are ordinary workflow integrity,
not tamper-proof attestations against an administrator able to replace all inputs.

The Founder-approved autonomous amendment defers external privileged enforcement,
GitHub App/check publishing and live Claude discovery. They are explicitly
DEFERRED_BY_FOUNDER_SCOPE, never PASS; local version 2 acceptance is not blocked
solely by those deferred capabilities. Version 1 preserves the original approved
contract and stronger historical scope; its BLOCKED result is not retroactively
upgraded. A mission declares whether a fresh-context replay is required; the
amended final pilot requires one representative Codex replay and key negative.
Preserve the existing Claude adapter without invoking its quota-blocked live run.
Do not use the GitHub App or change settings, credentials, permissions or branch protection.
Release authorization remains NOT_GRANTED, PR review remains Founder-controlled,
and no merge or deployment follows from product or engineering success.

The functional map retains all eight domains and explicit unsupported surfaces.
These bounded web pilots do not accept native iOS, live Kael providers, finance,
all product domains or the original external security enforcement mission.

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
