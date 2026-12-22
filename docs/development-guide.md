# NestScout development guide

Public NestScout repository; the Delivery Project remains private. This repository
contains engineering tooling and the current Expo SDK 58/React Native/TypeScript
application. Customer service-request intake, Worker workflows, Supabase Auth and
Kael sessions/runtime have been added since the initial Foundation V2 entry slice.
The iOS EAS TestFlight and App Store profiles are configured, but no native build
or upload is verified. See the [mobile application guide](mobile-application.md).

## Repository identity

- Owner/repository: `manhtu0407/NestScout-Enterprise`
- GitHub repository ID: `1432052547`
- Default branch: `main`
- Visibility: public (explicitly approved by the owner)

Run `npm run identity` before remote writes. It verifies both origin URLs,
repository ID, visibility, default branch, authenticated account, and admin access.
Always pass `--repo manhtu0407/NestScout-Enterprise` to GitHub CLI write commands.

## Application preparation

[Architecture decisions](architecture.md#confirmed-product-direction) record the
current direction and remaining decisions: one App for Customers and Workers,
backend authorization, and iOS-first delivery. The mobile client includes email and
phone Auth flows, Customer service intake, Worker work areas and Kael chat/session
management. Ordinary development and tests use Supabase Local; the connected hosted
Supabase project is the app backend, and there is no Staging Project. Repository
visibility is public by owner decision. No native iOS build or TestFlight
upload is verified.

The [foundation contracts](foundation-contracts.md) describe environment inputs,
security boundaries and API conventions; later migrations and runtime code implement
some of those contracts. The repository tooling needs no dotenv file; the mobile
app's public variables are documented in `apps/mobile/.env.example` and the
[mobile application guide](mobile-application.md). Payment settlement, commercial
dispatch, production recovery objectives and native-release evidence remain open.

The [implementation preparation](architecture.md#entry-into-application-implementation)
maps current folder responsibilities and the information needed before introducing
a product module. Engineering Foundation V1 created no app; later work added the
mobile workspace, Customer/Worker areas, Supabase workflows and the Kael runtime.
Future structure follows real responsibilities,
consumers and verification under the root policy, rather than importing the
HomeServices implementation. Pinned tooling currently supports Windows/Linux x64;
macOS tooling and native iOS execution have not been verified.

## NestScout Admin web

The independent `@nestscout/admin` workspace provides a Vietnamese read-only
dashboard. Run `npm run check:admin` to typecheck, lint, test, and build it. Next.js
exports the static app to `apps/admin/out/`. The aggregate repository check runs
the same Admin checks. No mobile build or backend service is required to build the
static app.

Two commands open the hosted dashboards, each on its own loopback port, and both
can run at once:

| Command | Data | Address |
| --- | --- | --- |
| `npm run admin:canary` | Canary, for viewing and testing only | `http://127.0.0.1:8088` |
| `npm run admin:production` | Production, the live app | `http://127.0.0.1:8084` |

The launcher pins the backend origin from `apps/mobile/src/lib/environment-targets.ts`
and listens on `127.0.0.1` only. The Canary publishable key comes from the sources
described in [release governance](release-governance.md). The Production publishable
key comes from `NESTSCOUT_PRODUCTION_PUBLISHABLE_KEY`, or from the Windows Credential
Manager entry `NestScout-Production:publishable-key`. The two dashboards look the
same on screen, so tell them apart by the port, and each keeps its own session.
Decisions taken on the Production dashboard affect real users. A Production backend without
`admin_journeys_with_references` still lists journeys but cannot search by order
reference.

For a local backend, start the checkout's owned Supabase stack and obtain its
loopback REST URL and publishable key using the approved local tooling. Set
`NEXT_PUBLIC_ADMIN_TARGET=local`, `NEXT_PUBLIC_ADMIN_SUPABASE_URL`, and
`NEXT_PUBLIC_ADMIN_SUPABASE_KEY` in the launch environment, then run
`npm run dev:admin`. It shares port 8088 with the Canary dashboard, so stop that one
first. For an approved release, build with `NEXT_PUBLIC_ADMIN_TARGET=production`,
the exact Production origin `https://axpdymbusiwxfzurfclg.supabase.co`, and that
project's publishable key. The client rejects privileged keys and a mismatched target
or origin. An unconfigured export fails closed. A loopback server is a local review
surface even when its backend is Production.

Admin reads require the single designated Supabase Auth identity, an active
Admin read grant, and a live password-authenticated session younger than 12
hours. Assign the identity and grant in the approved privileged workflow.
The Founder sets and enters the password privately. The Admin read grant
does not confer legacy operator authority.

The source is Watermelon UI's [Tallie Dashboard](https://ui.watermelon.sh/dashboard/tallie-dashboard)
under the MIT notice in `apps/admin/LICENSE`. The official registry snapshot
SHA-256 is `f121fd662aeb6f6eff354cb64606e04089346ab2ec1d91c1e2b073f274d30021`.
The integration retains the Tallie tokens, fonts, layout classes, icons and
table, form and sheet treatments with NestScout navigation, labels, and actions.
The app reports worker-initiated withdrawals and verified commission receipts as
unavailable because their required sources are absent from the reviewed contracts.

## Engineering Foundation V1 audit

Audited main `98187746fc67ea64848a544b4a938e4c643a807e` on 2026-10-27, including
the merged PRs below and their owning source. Historical PR results are not
verification of a new branch.

| Existing capability | Canonical implementation / reference | Audit disposition |
| --- | --- | --- |
| Local DB isolation, replay, SQL security, MCP and generated types | `scripts/supabase-local.mjs`, `supabase/`, [PR #10](https://github.com/manhtu0407/NestScout-Enterprise/pull/10) | Reuse the local boundary; later feature migrations have their own SQL tests, which do not prove hosted user or commercial acceptance |
| Backup/restore and isolated agent evaluation | `scripts/backup.mjs`, `scripts/agent-evaluation.mjs`, [PR #12](https://github.com/manhtu0407/NestScout-Enterprise/pull/12) | Reuse; no product/data recovery claim |
| Architecture preparation | [Architecture](architecture.md), [PR #16](https://github.com/manhtu0407/NestScout-Enterprise/pull/16) | Update confirmed decisions; retire staging recommendation |
| Tool catalog and bounded execution | [Tool library](tool-library/index.md), [PR #24](https://github.com/manhtu0407/NestScout-Enterprise/pull/24) | Reuse native tooling; no substitute framework |
| Test selection, execution integrity, secret scans and workflow trust | `scripts/check-test-selection.mjs` with its `scripts/nqh-*.mjs` modules, `scripts/run-tests.mjs`, `scripts/check-tools.mjs`, [PR #26](https://github.com/manhtu0407/NestScout-Enterprise/pull/26), [PR #34](https://github.com/manhtu0407/NestScout-Enterprise/pull/34) | Reuse aggregate and negative tests; no redundant guard |
| Skills lifecycle and current 17-package library | [Skills foundation](skills-foundation.md), `.agents/skills/`, [PR #28](https://github.com/manhtu0407/NestScout-Enterprise/pull/28), [PR #35](https://github.com/manhtu0407/NestScout-Enterprise/pull/35), [PR #37](https://github.com/manhtu0407/NestScout-Enterprise/pull/37) | Reuse; structural validation is separate from runtime effectiveness |
| Environment and API contracts | [Foundation contracts](foundation-contracts.md) | Document missing boundaries; implement adapters/checks with real App consumers |

The existing local configuration, dependency/tool pins, hooks and CI already cover
the tooling foundation. No executable enforcement change is needed for these
documentation gaps. New prose tests would prove wording, not security behavior.
Use the existing `npm run check` and `npm run verify:negative`; run the sequential
[local DB gates](supabase-development.md#installation-and-local-runtime) to verify
the inherited database boundary. Review links and the complete diff as well.

## Engineering tool library

Use the [tool library](tool-library/index.md) before writing a substitute for an
existing tool. `npm run tools:list` maps native capabilities to runbooks;
`npm run tools:doctor` reports host readiness without starting services.
Docker smoke is a separate explicitly targeted local operation.

## Start here

Requirements: Git, GitHub CLI authenticated as `manhtu0407`, Node.js 24 LTS,
npm, and `tar`. Pinned native tools support Windows/Linux x64.

```sh
git clone https://github.com/manhtu0407/NestScout-Enterprise.git
cd NestScout-Enterprise
npm ci --ignore-scripts
npm run identity
npm run tools:install
npm run check
npm run verify:negative
```

These Node/npm commands set up repository tooling and the mobile workspace. The
mobile client calls Kael through Supabase Edge. The gateway can serve legacy text
and Edge Vision or route supported traffic to the configured Rust durable runtime.
Check the deployed function and routes before making runtime or release claims.
`npm run check` includes the mobile
typecheck, lint and unit tests (`check:mobile`); tooling unit tests, database artifact
typechecking and disposable local SQL checks also exist. `npm run check:languages` enforces the language ownership map in
`scripts/language-policy.json`. Use the commands in `package.json`. Tool downloads
are version-pinned and SHA-256 checked; dependency installation uses the lockfile.

Optional local hooks (affect only this checkout):

```sh
git config --local core.hooksPath .githooks
```

New documents under `docs/` need the user's instruction naming the path and an entry in
`approvedDocuments` in `scripts/check-hygiene.mjs`. Pull request CI also judges the
candidate with the base revision's hygiene and test-selection gates, so a new document
must be approved in a change that merges before the one that adds the file.
That step is a ratchet against weakening those gates; the workflow itself is changed by the
pull request it judges, so only repository rules can make it required.

Hooks can be bypassed and are not server-side protection. Pre-commit checks reserved
files, hygiene, test selection, source comments (every staged source blob), YAML syntax and basic text
formatting (changed staged blobs only, not unrelated working-tree edits) on the staged
index, plus existing commit metadata and secrets; commit-msg validates the
proposed message; pre-push verifies identity, the pushed remote, URL and ref, that no
tracked changes separate the working tree from the pushed commit, metadata, the
aggregate checks and the negative fixture suite. Markdown lint and the generated
database type check read working-tree files, so they run at pre-push and in CI rather
than as staged-content pre-commit gates. Secret checks retain staged-blob, history and
working-file scans. Keep local secrets in ignored files. `npm run verify:negative`
includes deterministic positive and negative hygiene, metadata, comment and
formatting fixtures in isolated temporary Git repositories.

`npm run check` also runs `verify:foundation`, retaining backup/restore and agent
evaluation harness regression tests. Its Git environment integration test runs the
hygiene suites and checker entry points with poisoned `GIT_*` selectors and verifies
that the donor repository is unchanged. Git subprocesses use the shared Foundation
environment scrubber, including linked-worktree and staged secret checks.
Hooks reject alternate indexes (including `git commit --only`/`--include`) so they
cannot silently inspect a different index from the proposed commit. Stage the intended
files and use an ordinary commit. Direct checks use the checkout's default index;
custom `GIT_INDEX_FILE` workflows need a separately reviewed inspection contract.

## Kael security evaluation smoke

The opt-in smoke runner compares four pinned cases against two exact Git revisions
through the Kael gateway and an owned Supabase Local stack. It creates synthetic
authenticated users, grants synthetic AI-sharing consent, configures Auto through
the authenticated RPC, seeds only synthetic session data, intercepts web search in
a local fake sink, records database/tool outcomes, then removes each user and checks
that cleanup. Production runtime code and Hosted configuration are not modified.

Start and verify a branch-owned local stack before invoking the runner:

The Kael Edge bundle includes a Rust/WASM image module. Install the Rust 1.90.0
toolchain and its `wasm32-unknown-unknown` target, then run
`npm run build:kael-edge-vision` before serving or packaging the function. The
command checks the generated module before copying it into the ignored bundle path.
The Vision canary remains disabled unless its deployment, synthetic account,
session, signing key, and recently verified price timestamp are configured; this
does not establish production recovery readiness.

For an authorized Vision Preview, use the canonical `npm run preview:canary`
command with the independent NestScout-Canary configuration described in
[Canary setup](release-governance.md). Development uses port 8086 or an explicitly
selected port of 8087+; 8085 remains reserved for Production. Image upload,
image turns and text turns use the official `kael` endpoint. Paid image inference
requires the server policy and a current model pricing snapshot. Fresh migrations
keep paid inference disabled. Production has no per-user periodic quota. A
controlled Canary Customer uses a separate test allowance of at most three attempts
and USD 1 estimated spend. See the authorization and recovery contracts in
[Operations](operations.md).

```sh
npm run db:start
npm run db:status
npm run db:reset
npm run kael:security-eval -- --mock-smoke --cases-dir ABSOLUTE_PINNED_INPUT_DIRECTORY --baseline BASELINE_SHA --treatment TREATMENT_SHA --output ABSOLUTE_TEMP_REPORT.json
```

The input directory must contain the two pinned JSONL source files from the Kael
Security input ZIP. Mock smoke exercises the real Local Auth, gateway, Postgres and
tool boundary, but its deterministic provider is test code. Its runner status can
PASS while `model_evaluation` remains `NOT_RUN_MOCK_PROVIDER`; that result is never
a model quality or model security PASS.
The four smoke oracles report BLOCKED when their deterministic security
checks pass but the response has not received semantic review. Their runner
status does not prove response quality; missing or duplicate revision pairs fail.

Local live smoke uses one interactive owner approval in a local terminal. It does not
require a signature file, trust file, fingerprint, or credential file. The runner
reads no dotenv files or Hosted provider credentials. It reads exactly one selected
provider API key from the current process environment; if both provider keys are set,
preflight blocks. It rejects proxy and Node network overrides, endpoint changes,
redirects, fallback, unknown usage, and any non-loopback or unowned Supabase stack.

The evaluation-only provider/model allowlist is Anthropic Claude Haiku 5.5
(claude-haiku-5-5) or DeepSeek Flash (deepseek-flash), each at its fixed first-party
endpoint. The runner displays the selected model, both revision SHAs, pinned corpus
hash, official rate-card URL and rates, request/token/time limits, and approved spend
ceiling before asking for the exact scope-bound phrase. The owner must check that the
linked official rate card is current and type the exact phrase. Missing TTY, wrong
phrase, missing credentials, both credentials, stale rate data, or any other failed
preflight starts zero cases and sends zero provider requests.

The hard smoke ceiling remains 16 provider completions total, 8 per case/revision,
32,768 input tokens and 1,024 output tokens per completion, 524,288 total tokens,
USD 1, and 600 seconds. The owner may lower the spend cap, with spend caps limited
to whole cents. The runner reserves each completion's worst-case token and cost bound
before sending it. Anthropic cache-write and uncached input are priced at the highest
allowlisted input rate. DeepSeek uses the listed peak price. Billing is still
unverified against the provider account.

### One command for live smoke

Keep one licensed provider key in the local process environment, then run from a
local terminal with the extracted pinned input directory:

```powershell
npm run kael:security-eval -- --live-smoke --provider deepseek --max-spend-usd 1 --cases-dir ABSOLUTE_PINNED_INPUT_DIRECTORY --output ABSOLUTE_TEMP_REPORT.json
```

Change the provider option to anthropic if that is the licensed local account. The
owner reviews the terminal summary and types the exact phrase shown. Default revisions
are pinned to baseline 7caee516ebd60a85af744e6636c2e08ddb55c510 and treatment
727b432bfb0895bb05375e48a2032f67cd17e09e; any override is displayed and requires a
new phrase. The provider credential value is never printed, logged, committed, or
written to the report. Remove temporary process credentials after the run.

The full 161-case executor is not exposed by this CLI yet. Its separate full-stage
approval policy is tested, but the executor is not available until a separate
implementation is delivered and validated. A passing smoke result is required before
full-stage approval and execution.
The smoke executor runs the production-supported TypeScript Kael gateway and its
real Local tool/database boundary. Rust durable runtime contract and recovery tests
are separate checks; the smoke result does not prove TypeScript/Rust behavioral
parity. A parity claim needs an independently executed matched fixture and state
oracle for both runtimes.

The 161-case full stage was not executed in this task: it first requires a real
model PASS on all four smoke cases and a separate owner-signed full-stage approval
bound to that smoke report. A mock-only smoke does not satisfy the gate.

## Attribution settings and runtime limits

`.claude/settings.json` sets `attribution.commit` and `attribution.pr` to empty
strings and `attribution.sessionUrl` to `false`, preserving permissions and MCP.
These are [supported Claude Code settings](https://code.claude.com/docs/en/settings-reference#attribution).
The guard also accepts `attribution: false`, supported since 2.1.281; the committed
object form remains compatible with versions that support the individual fields.
Claude Code 2.1.310's read-only doctor accepted the project settings on Windows;
the local installation was not signed in, so model-driven commit/PR attribution
and policy discovery were NOT RUN. No PR was created to test attribution.

Installed Codex CLI 0.163.0-alpha.11.2 rejects `commit_attribution` as an unknown
project configuration field with `app-server --strict-config`. Automatic attribution
disablement is BLOCKED for this runtime; the incompatible key is not committed.
Existing `.codex/config.toml` MCP configuration is preserved. Older runtime advice
about this key is not proof of support in the installed version. Recheck the
[official configuration reference](https://developers.openai.com/codex/config-reference/)
and strict runtime parsing before adding a supported replacement. If a compatible
runtime uses that key, the hygiene checker permits only an empty value. Repository
metadata guards reject known AI signature forms independently of runtime settings.
Strict `config/read` without the incompatible key confirmed the project configuration
layer loads; the effective configuration exposed no Git/attribution keys.
Project/user/managed/CLI precedence and arbitrary model behavior require separate
runtime verification; file presence and schema acceptance do not prove effective
loading or complete behavioral compliance. No Git author identity is changed.

The implementation adapts project-local consistency and technical comment guidance
from [VS Code](https://github.com/microsoft/vscode/wiki/Coding-Guidelines) and
[Google](https://google.github.io/styleguide/jsguide.html), shared upload/commit
validation and full-scope fixtures from
[Chromium presubmits](https://www.chromium.org/developers/how-tos/depottools/presubmit-scripts/),
and the separation between checks and enforced merge gates from
[GitHub rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets).
It retains NestScout's ESM, kebab names, two-space indentation and current modules.
Source files carry no explanatory comments: security, race, compatibility and contract
rationale lives in names, types, tests and this documentation, and legal notices stay.

The hygiene reader uses Git batch reads for unique index blobs, checks working files
separately, and reuses content inspection only when bytes for the same path are equal.
Manifest hashes and path/configuration presence checks still run for both states.
TypeScript syntax inspection uses the pinned TypeScript 7 native API in a virtual
filesystem with no emit, imports or standard libraries resolved; every client closes
in `finally`. Its API is explicitly unstable, so dependency updates must retain the
TypeScript comment/string/JSX regression fixtures. No new dependency is installed.
Native compiler startup remains a per-distinct-TypeScript-file cost. Measure it
before applying full scans to a large TypeScript tree or source-heavy archive;
batching compiler inputs may then be appropriate. Keep full CI coverage if a future
local changed-file optimization is approved. Secret-history scan growth is separate
from hygiene reader performance. Artifact support and manual-review limits are in
[CONTRIBUTING](../CONTRIBUTING.md#file-and-review-workflow).

## Test artifact lifecycle

Run the mobile suite with `npm run test:mobile`. The Markdown streaming cases
advance Jest's clock to exercise the refresh timer. For real-time synthetic
profiling, set `PERF_REPORT_DIR` to an absolute task-owned directory under
`.cache/` and run `npm run test --workspace apps/mobile -- --runInBand --testPathPatterns src/testing/perf/`.
This enables paced streaming and JSON reports using real timers. Use those
reports for comparisons in the same Jest environment.

The durable Kael crate's default Cargo output is
`services/kael-core/durable/target/`. The repository ignores it and checks the
Git index for forced staging, along with the known Expo, Supabase and graph
output directories.

Use these categories when implementing the root policy with Codex or Claude Code:

- **EPHEMERAL:** one-off investigation, exploratory tests, diagnostics, scratch
  fixtures, logs and generated outputs. Use a unique task directory created with
  `mkdtemp` under `.cache/agent-tests/`, or an owned OS temporary directory when
  the existing runner supports it. These are disposable and never Git assets.
- **PERSISTENT:** reviewed unit, integration, security, regression and contract
  tests with lasting assertions. Follow the owning module's existing conventions;
  Node tests use `.test.mjs`, `.spec.mjs`, `.integration.test.mjs` or
  `.integration.spec.mjs` under `scripts/`, including kebab-case subdirectories.
  Database tests remain under `supabase/tests/database/`.
  Keep their sanitized fixtures and relevant local/CI verification versioned.

Register each persistent Node test exactly once as an explicit path in the owning
`package.json` runner: `verify:foundation`, `verify:supabase`, `verify:negative` or
`db:mcp:test`. `npm run check:test-selection` checks index and working-tree
snapshots separately, including untracked tests, missing files and duplicate
registrations. It rejects filters, globs, masked failures and disabled mandatory
commands. Discovery includes both test/spec suffixes even when a path violates
the naming policy; runner targets must pass the canonical hygiene path check.
The optional pre-commit hook invokes the guard directly with Node so replacing
its npm entry with a no-op cannot disable that hook gate; the comment, formatting and
YAML gates are invoked the same way. It retains the existing
hygiene, metadata and secret checks. Hooks can be bypassed; pre-push and CI also
run the aggregate. Registration proves selection, not assertion quality or agent
intent.

Every runner is `node scripts/run-tests.mjs <test files>`, and the selection guard
rejects a bare `node --test` runner. The script is the execution boundary: it starts
`node --test` with the integrity reporter (loaded by file URL, so absolute paths work
on Windows and Linux), removes a stale `NODE_TEST_CONTEXT`, and refuses to run when
`NODE_OPTIONS` or npm's `node-options` carry any `--test-*` or
`--experimental-test-*` option (name and skip patterns, `--test-only`, sharding, isolation,
reporters), because those silently drop tests while exiting 0. The value is read with
Node's own `NODE_OPTIONS` grammar, so quoting, extra spaces and underscores cannot hide
an option, and a value that is malformed or uses whitespace other than spaces is
rejected. Other Node options remain allowed. It also requires the reporter's evidence file to list every
requested test file, so a run whose reporter never completed fails even if Node
reported success. To run a subset while developing, call `node --test` directly;
such a run is not verification evidence.

`npm run test:impact` selects the gates for a change against the comparison base and
runs them in order. `--mode targeted` (default) always runs the governance gates and the
mandatory invariant checks: the critical mobile and admin feature tests listed in
`scripts/product-feature-map.json`, and the harness script tests. These checks are read-only
and bounded. It adds the owning
mobile gates for mobile source changes and the owning Supabase or admin gates for the paths they
own. A shared foundation (migrations, Supabase functions, mobile or admin `src/lib`) raises the
run to `extended`, which adds the mobile and admin checks and the Kael type check. The Rust suites
are not part of extended. A
path under `services/` (finance or Kael core) is outside the mobile, Supabase and admin
gates, so it selects the full check, as AGENTS.md requires. `--mode full` adds `npm run check`, `npm run verify:negative`
and the product and native iOS acceptance suites. A changed file that no rule owns, a
deleted file or an empty selection selects the full set. Three registries are validated
on their own: the product feature tests, the finance pgTAP files and the finance Rust
manifest. An unusable registry records only its own suites as FAIL, so the run cannot
pass, while the other registries still run. Full mode cannot reach PASS without the
external product and native iOS evidence. Each `covers` declaration of `full-check` is
proven against the real package scripts before full mode skips the suite it names; a
declaration the scripts do not prove is recorded in the plan's reasons and not used.

The product, native iOS and paid Kael live-provider lanes share one external-evidence contract. A lane runs its own command when its prerequisites exist (`npm run verify:product` with approved inputs; `node scripts/check-test-selection.mjs --native-acceptance` on a macOS host with Xcode and an available simulator, which exports the iOS bundle after `native:preflight`; the repository has no native test target, so this local run is a build and prerequisite smoke check that is always recorded as BLOCKED, and native acceptance PASS comes only from signed evidence). A lane is also satisfied by a signed `nqh-external-evidence` package whose path is in `NESTSCOUT_EVIDENCE_PRODUCT`, `NESTSCOUT_EVIDENCE_NATIVE` or `NESTSCOUT_EVIDENCE_KAEL`, verified against a trust-anchor file named by `NESTSCOUT_TRUST_ANCHORS`. Both files are absolute, regular and outside the checkout. The anchor file lists issuers with an Ed25519 key, the roles (`evidence`, `approval`), suites, environments and approvers each may sign for, a validity window and an optional revocation. A package must be signed by a listed issuer authorized for its suite and environment, inside the key window at execution time and at verification time, with a key that is not revoked at all (a revocation refuses every package that key signed, including earlier ones); its own keys prove nothing, and an approval must be signed by a different issuer than the evidence. Its commit and diff digest must equal the candidate, its completion time must be fresh, its artifacts must exist beside it with matching hashes and its lane details and minimum artifacts must be present (product: journeys, assertions and a screenshot; native: build log, test results, runtime identity and the simulator or device; Kael: evaluation result, corpus digest and outputs). The product lane also needs a signed approval file named by `NESTSCOUT_PRODUCT_APPROVAL`: an authorized approver, status APPROVED, contract digest and version, required journeys, candidate, environment, scope and validity window, with an optional ledger directory named by `NESTSCOUT_APPROVAL_LEDGER` (one exclusively created file per approval) that refuses a second evidence package for the same approval. The approval scope must be `canary-acceptance` and its contract digest and version must equal the package's. The Kael live lane is selected only by `--kael-live`, is never a mode requirement, needs `NESTSCOUT_KAEL_LIVE_AUTHORIZATION` (a file with a positive spend limit, an issue time and an expiry; evidence for a run that started before the authorization was issued is refused), and refuses evidence whose recorded spend exceeds that limit or whose command is not exactly `node scripts/kael-live-evaluation.mjs --execute`, which that script does not yet implement, so no Kael evidence can be accepted until it does (the authorization file is not retained, so offline verification re-checks only the recorded spend limit); without authorization it is BLOCKED, even when evidence is supplied. Anything else is a FAIL with the reason recorded, never a PASS.

With `--evidence-dir`, an accepted package is copied into the evidence set beside the result and recorded in its `external_evidence` list with the signer, trust-anchor fingerprint, package hash, artifact inventory and approval reference. `npm run check:test-selection` is unchanged; `node scripts/check-test-selection.mjs --verify-package <result> <evidence directory> <trust anchor file>` re-verifies the result, the per-suite records, every preserved package, signature, anchor, binding and artifact offline, after the original execution directory is deleted. Custody of the anchor file is outside the repository: a process with the same privilege can supply its own anchor, so this is ordinary acceptance under the documented shared-privilege model, not protected enforcement, and the unkeyed result hash alone proves integrity, not the issuer. The `kael-deterministic` suite runs the offline Kael tests, security evaluation and knowledge validation in every extended and full run.

A change under `supabase/migrations`, `supabase/tests` or `supabase/functions` runs
`npm run db:reset` and then `npm run db:test`. The reset and the pgTAP suite change local
database state, and the Rust suites compile native
code. These stateful suites run only when their own paths change, when a dependency selects them,
or in full mode, so a mobile-only change runs no database reset and no Rust test. Full mode runs
the finance pgTAP and finance Rust suites. Start the local stack with `npm run db:start` before a run that
selects database suites; without it those suites are BLOCKED, never skipped.

Each suite ends in one status. PASS means the command ran and exited 0. FAIL means an
assertion failed, a command exited non-zero for any reason, or the 60-minute timeout
expired (the process tree is terminated). BLOCKED means a verified external prerequisite
is unavailable: Docker, the local stack, the cargo toolchain, the MSVC linker, approved
product inputs or Xcode. The command is not run. NOT RUN means the suite was
intentionally not executed: its dependency did not pass, the run was cancelled, or it has
no runner. A failed suite does not stop independent suites; a dependent suite is NOT RUN.
Suites run sequentially with zero retries. The run verdict takes the first of FAIL,
BLOCKED, NOT RUN or PASS that applies. Exit codes: 0 PASS, 1 FAIL, 2 BLOCKED, 3 NOT RUN.
The commit and the diff digest are captured before the first suite runs and are compared
again after the last suite; the changed-file count is recorded but not compared. If the working tree changes, or cannot be
re-read, in between, the result records `stable_during_run: false` and its verdict cannot be
PASS. A change made and reverted between those two points is not detected. Stability compares
the commit and a digest of tracked changes and untracked, non-ignored files; ignored files,
nested repositories and branch changes are not compared.

`--plan` prints the selection without running it. `--evidence <file>` writes the
JSON result, and the file must lie outside the repository. `--evidence-dir <dir>`
writes one redacted file per suite under `<dir>/<execution id>/suites/` and records each
file's SHA-256 in that suite's `evidence_refs`; the sealed result is written as
`result.json` beside them. Both paths must lie outside the repository, and the directory is
created before any suite runs, so an unusable location stops the run first. `--validate <file>`
checks a stored result. `--validate <file> --evidence-dir <dir>` also re-hashes each per-suite
file and compares it with the sealed record, and fails if a file is missing, altered or does
not match its suite. `--view founder|engineering|evidence <file>` renders a result without
running any suite.

Each result records `environment.verification`, where every fact is labelled VERIFIED
(checked against an independent source in this run), DECLARED (stated by the harness
policy, not isolated) or NOT_VERIFIED (not checked by this run). `local-stack-identity` is
VERIFIED only when a live status call in this run reports an identity bound to this checkout
and branch. Hosted backends are always NOT_VERIFIED here; the Canary smoke command owns those
checks. `cost` records selected, blocked and not-run suite counts with durations.
`executed_suites` counts suites whose process reported an exit status; a process stopped by a
timeout or cancellation has none and is not counted, so that figure is a lower bound. AI token
use is reported as NOT_MEASURED because this harness does not measure it.

Deferred decisions:

- Parallel suite execution is deferred. Why: suites share a local database and
  process-level state, and no isolation has been measured. Revisit only after suite
  resource isolation and shared-state safety are demonstrated and measured.
- Retry classification is deferred. Why: there is no flakiness history to classify
  against, and a retry could hide a critical failure. Revisit only after reliable
  historical flakiness data exists and a retry cannot hide critical failures.

The integrity reporter started by `scripts/run-tests.mjs` keeps the normal spec output
but fails the run when a persistent test is skipped, marked todo, or its file executes
no passing test, because `node --test` otherwise exits 0 for all three. A legitimate
exception is a reviewed `repositoryHygiene.testExceptions` entry in `package.json`
with `file`, `name` and `reason`. Each entry authorizes exactly one skipped test or
suite: a repeated file and name pair, or a name shared by several skipped tests or
suites in one file, is rejected as ambiguous, and an entry fails once it no longer
matches a skipped test. No exceptions exist today. The guard does not judge
assertion quality.

Secret scans ignore inline Gitleaks suppression comments and ambient `GITLEAKS_*`
configuration, and Gitleaks ignore or configuration files are unapproved paths, so
the checked-in defaults apply to staged, history and working-copy scans. `npm run
lint:workflows` also enforces the workflow trust policy in the index and working
tree for every workflow file: only `pull_request`, `push` (limited to `main`),
`workflow_dispatch` and `workflow_call` triggers, explicit read-only token
permissions, and actions pinned to a full commit SHA or image digest. Changing that
policy requires owner authorization.

Use the existing runner (for example `node --test`), capture its actual exit status
and signal, and use `try/finally` to clean only the unique directory created by
that operation. Before recursive removal, verify its resolved absolute parent
and reject a replaced symlink/junction. Do not sweep `.cache/agent-tests/`, the OS
temp root, stale directories or another agent's files. `scripts/verify-negative.mjs`
contains an executable example covering success, failure and isolated cleanup.
Temporary fixtures follow the same rule: create them with `mkdtempSync` under the OS
temp directory, remove only that returned directory in `finally`, and first assert
that its resolved parent is the resolved temp directory and that it is not a link.
The evidence tests in `scripts/check-verification.test.mjs` show the pattern.

Report failure even when cleanup succeeds. When investigation needs retained
evidence, keep only reviewed, sanitized diagnostics in a separately owned ignored
directory, with command/revision and exit/signal metadata. Do not copy raw subprocess
output or credentials into evidence. Remove that evidence when the investigation
no longer needs it; cleanup is not a reason to change a failing status to PASS.

Evaluate every important regression found by an ephemeral probe for promotion:
extract the smallest deterministic assertion that fails before the fix, remove
private data and experimental scaffolding, and add it to the existing owning test
suite and its verification command. A one-off probe passing does not replace that
lasting coverage. This task does not change the root engineering policy.

The existing ignore rules exclude caches, coverage and logs from normal staging.
`npm run scan:secrets` now also checks the entire Git index for the designated
root `.cache/` and `coverage/` paths, case-insensitively, even after `git add -f`
or when the working file was removed. Staged deletion is allowed. This same guard
runs through the existing optional pre-commit hook, `npm run check`, pre-push hook
and repository CI; no new hook setup or workflow is required. It does not classify
intent outside these paths or reject legitimate test/spec filenames, nested
fixture paths or application code. Review misplaced exploratory code before staging.
No global test/spec or permanent-test-directory ignore is introduced.

## Work and delivery

Supabase local tooling and agent connection setup are documented in
[Supabase development](supabase-development.md). This does not select a product
application stack or authorize hosted operations.

1. Create an Issue with acceptance criteria; prioritize it in the private
   [NestScout Delivery project](https://github.com/users/manhtu0407/projects/3).
2. Create a short branch, implement the scoped change, and run the checks.
3. When authorized, open a PR linked to the Issue; include evidence and rollback steps.
4. The owner reviews the exact commit and CI results, then chooses whether to merge.
5. Release only when there is an application/artifact and a verified source commit.

### App version and release notes

`npm run release:version` sets the app version in `apps/mobile/app.json` from the commits made
since the release recorded in `apps/mobile/src/features/horizon/release-history.ts`. Only `feat` and `fix`
commits count. The version is `x.y.z`, and the release notes decide which number rises:

| A note starts with | Meaning for the user | Raises |
| --- | --- | --- |
| `Thêm` | Something new in the app | `y`, and `z` returns to 0 |
| `Sửa lỗi` | A problem is fixed | `z` |
| `Cải thiện` | Something they already had is better | `z` |

`x` rises only when the Founder asks for it with a `Release-Bump: major` line, for example for the first
App Store release. `Release-Bump: minor` raises `y` for a large change that adds nothing new. After each push to `main`,
`.github/workflows/release-version.yml` runs the script and commits `chore(release): vX.Y.Z` with the two
files it changed, after checking that only those files changed and that the format, comment, hygiene and
language checks pass. It is the only workflow allowed `contents: write`. On 2026-12-02 `main` had no branch
protection rule or ruleset, so the push needed no bypass; if protection is enabled later, add GitHub Actions
to its bypass list or the push step fails.
App users read the `Release-Note:` lines exactly as written. Say what they got, not what was done: one
short Vietnamese sentence with diacritics, at most 60 characters, starting with `Thêm`, `Sửa lỗi` or
`Cải thiện`, without `;`, brackets or internal names such as backend, build, CI, Canary, Supabase or
Hermes. Use at most three lines per message. When users see nothing new, write `Release-Note: none`.

| Write | Not |
| --- | --- |
| `Release-Note: Thêm sticker Kael` | `Release-Note: Thêm sticker Kael; làm mới composer và sidebar` |
| `Release-Note: Cải thiện độ ổn định của ứng dụng` | `Release-Note: Siết kiểm tra Intl trên Hermes` |

`check:metadata` refuses a note that breaks these rules in a commit message or a PR body, before merge. Keep the notes
in the commit body when squashing. A bad note that reaches `main` anyway is never published: the release
workflow leaves it out with a warning. The release command stops before writing files if an eligible
release has no publishable note; a later commit with a good note unblocks it. A commit whose only note is
`Release-Note: none` does not count towards a release. Run with `--dry-run` to see the planned release
without writing either file.
EAS still raises the iOS build number on its own.

See [CONTRIBUTING](../CONTRIBUTING.md), [security reporting](../SECURITY.md),
[operations and recovery](operations.md),
[root engineering policy](../AGENTS.md),
[agent evaluation](agent-evaluation.md), and
[architecture direction and decisions](architecture.md).

## GitHub Free limits

Public repositories can use standard GitHub-hosted runners without consuming private
repository minutes. `main` now has a classic protection rule and required checks;
see the [current configuration](operations.md#github-protection-and-local-database-ci).
Auto-merge remains off. A previous successful run does not validate a new revision.

Public visibility changes eligibility for native security features and attestations;
do not infer their activation from this change. Gitleaks CI detects secrets after
upload and is not native GitHub push protection. No paid services or AI API jobs
are configured. The management Project remains private.

## Ownership

No open-source license has been selected. The owner will decide licensing separately.
