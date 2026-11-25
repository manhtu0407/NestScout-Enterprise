# Testing and release governance

The root policy applies to people, Codex and Claude Code. This procedure uses
the existing `.agents/skills` library and its Claude plugin adapter. Canary means
an isolated hosted pre-production acceptance environment, not a rollout to users.

## PR #201 acceptance scope

The Founder excludes Phone OTP implementation, Phone OTP acceptance, SMS delivery,
SMS provider setup and Claude runtime acceptance from this PR. These are
NOT APPLICABLE gates for Issue #200; synthetic account authentication, revocation,
environment isolation and Codex interactive Canary acceptance remain mandatory.
Existing Phone OTP behavior and Production authentication must be preserved.
Claude setup uses the canonical sources without requiring a runtime exercise:
`claude --append-system-prompt-file AGENTS.md --plugin-dir ./.agents`.
The installed CLI accepts these arguments and validates the skills directory.
No second policy or skills tree is introduced.

## Audit snapshot: 2026-11-24

| Component | Observed state and gap | Risk and remediation |
| --- | --- | --- |
| Hosted backend | The app's hosted Preview and native release targets use the same production origin. A dedicated Free Canary was provisioned on 2026-11-25; application deployment remains pending. | High: do not use hosted Preview for synthetic tests. Verify an isolated project or branch and every side effect before use. |
| Local backend | Managed-stack tooling verifies worktree, branch, local Docker and loopback bindings. Local signup and SMS delivery are disabled by default. | Local tests cannot prove hosted isolation or OTP delivery. Add a scoped account lifecycle and exercise application login. |
| GitHub | Main branch API reported `protected: false`; detailed protection and ruleset APIs returned 403. No deployment environments were listed. Checked-in CI has test jobs, not a deploy job. | High: inspect external integrations and owner controls. A CI result or this procedure cannot enforce approval against direct credentials. |
| Skills | `.agents/skills` is canonical; Claude uses the existing plugin adapter. Static validation does not establish runtime discovery. | Validate shared setup; Claude runtime acceptance is excluded by the Founder for this PR. Codex must operate Canary Preview. |
| Kael | Legacy Edge and Rust durable paths have distinct tests and recovery behavior. PR #198 is open and has a narrowly scoped vision canary, not a separate environment. | Test each applicable runtime and provider honestly; preserve budgets and avoid overlapping changes. |
| Recovery | Existing runbooks describe source and runtime recovery; hosted database, Storage and native recovery drills remain unverified. | Establish and exercise separate environment-specific recovery before release approval. |

The audit found two different authorization contexts: the Supabase connector did
not expose NestScout, while the separately authenticated owner CLI could discover
its organization. On 2026-11-25 the owner context verified the Free plan and created
the dedicated Canary described below. Neither the connector denial nor filtered
child-process credentials establishes independent Production protection. The
current Windows identity can read the owner's management credential vault and the
GitHub account has repository administration rights. A separate standard coding
identity, restricted to Canary and without Production credentials or administration,
is required before that acceptance gate can pass. No Production mutation was made.

## Boundaries and evidence

Local Supabase and `npm run preview:local` support development; their results are
not hosted Canary evidence. The existing `kael-hosted-preview` target points to
Production and must not be used for synthetic testing. The configured TestFlight
and App Store targets also point to Production. A distinct Edge name or feature
flag is not isolation. Canary acceptance requires its own runtime and candidate-bound observations;
Production access separation remains a separate mandatory gate.

Start the verified local stack with `npm run db:start`, then use `npm run
preview:local`. When its default port 8085 is occupied, `npm run preview:local --
8086` selects an available local port; invalid ports fail before launch. The local
development build displays `LOCAL TEST ENVIRONMENT`; the label is not an identity
check and is absent in Production builds. Confirm the actual stack with `npm run
db:status` and never treat an arbitrary label as proof of the backend target.

For each candidate record repository, full commit and tree, artifact and deployment
identity, scope, environment and runtime. Record commands, exit codes, counts,
skips and sanitized output for automated tests. Record the implementing agent,
tool, endpoint, test-run identity, roles, expected and observed journeys, errors,
screenshots and traces for direct Preview interaction. Include negative, loading,
empty, retry, persistence, permission and responsive cases when relevant. Assess
security, privacy, migrations, external effects, performance, recovery and native
requirements. Distinguish mocked, simulated, local, Canary, actual provider and
native results. Store sensitive or large evidence in controlled storage, never Git.

Use synthetic, uniquely scoped identities. Provision, role assignment and cleanup
must verify the actual owned target and must not affect another run. Preserve JWT,
RLS and the application's authentication contract. An admin-created user does not
prove login. Diagnose failures at their boundary, repair the root cause, add an
appropriate regression, rebuild and repeat affected tests and user journeys.

For local email test accounts, start the owned stack and run `npm run test:accounts
-- create`, then `npm run test:accounts -- provision RUN_ID`. The command records
three generated identities in a private local file and grants Worker or Operator
access through server-side local mechanisms. `runs` lists known run IDs and expiry;
`list RUN_ID` reports presence without
printing credentials. `authenticate RUN_ID` exercises email/password Auth and
logout through the local API without printing tokens; it does not replace app UI
authentication. `cleanup RUN_ID` revokes stored sessions and deletes only
matching run-owned identities; cleanup fails if dependent data prevents deletion.
The run record remains after partial failure for retry. Runs expire after 24 hours,
with at most ten run records per worktree. `fixtures RUN_ID` creates a synthetic
Customer request and avatar, a Worker profile and an authorized Operator case-list
read through existing RPCs. Cleanup verifies administrative run/role ownership,
revokes stored sessions, deletes owned media through Storage and removes known
fixtures. Unknown dependencies stop cleanup for recovery. Sign-out also verifies
that its refresh token is rejected. Existing access JWTs can remain valid until
expiry; session revocation does not make a signed access JWT instantly invalid.

Expired runs are swept before create or via `expire RUN_ID`/`sweep`. The separate
Windows `schedule` adapter below enables automatic cleanup while its user is logged
on. The same manager serves Local and the explicitly pinned Canary. Production is
rejected before discovery. Phone OTP is excluded from this PR, with existing
application behavior preserved.

`npm run release:readiness -- <manifest.json>` checks a sanitized local evidence
manifest against the current clean commit and tree and hashes the referenced files.
The command is an evidence completeness check, not proof that a journey happened,
not Founder approval, and not a deployment authorization. The manifest and its
evidence must be reviewed independently. It deliberately refuses to report an
authorized release. See the example schema below; all paths are relative to the
manifest directory, regular files and must not escape that directory.

```json
{
  "repository": "manhtu0407/NestScout-Enterprise",
  "commit": "FULL_COMMIT_SHA",
  "tree": "FULL_TREE_SHA",
  "environment": "hosted-canary",
  "deployment": "immutable deployment identity",
  "artifact": "immutable artifact identity",
  "scope": "reviewable change scope",
  "automated": { "exitCode": 0, "evidence": "automated.json", "sha256": "SHA256" },
  "preview": { "status": "PASS", "agent": "agent identity", "journey": "observed journey", "runId": "run ID", "role": "customer", "evidence": "preview.json", "sha256": "SHA256" },
  "readiness": { "evidence": "readiness.json", "sha256": "SHA256" }
}
```

Every evidence JSON binds the clean candidate commit and tree, its kind, status,
start/end timestamps and provenance. Local automated evidence remains labeled
`local`, independently from hosted Canary Preview/readiness. The readiness checker
requires all eight mandatory commands in order with successful execution logs,
zero failures/skips and observed test counts. Preview records require the pinned
Canary project/backend, all three role observations, cleanup observations and
hashed PNG or JPEG files stored beside the evidence. Operator uses its existing incident queue and complaint/warranty case screens,
with authorized operational RPC checks as additional backend evidence. Readiness requires isolation, Production protection,
account lifecycle, recovery and exact-candidate CI checks to pass.

`npm run evidence:local -- ABSOLUTE_OUTPUT_PATH` executes `check`,
`verify:negative`, `db:history`, `db:test`, `db:mcp:test`, `db:lint`, `db:drift` and
`db:types:check` against a clean candidate and verified local stack. It records
child-process output, timestamps, counts and exit codes outside the worktree.
Sanitize and review before sharing. Digests detect changed files; they do not prove
that an author performed a journey. Browser-tool captures and exact-SHA GitHub CI
must be cross-checked independently. No self-authored PASS, image signature or local
manifest grants approval. A blocked independent-control gate rejects readiness.

Missing or stale evidence is not acceptance. An independently controlled Founder
must approve the exact candidate, artifact, manifest, scope and evidence before a
separate production operation. Recheck source-tree equivalence after squash merges.
Never infer approval from a self-declared status. The present repository does not
establish platform-enforced promotion protection; production remains locked.
After an authorized deployment use only non-destructive production smoke checks.

## Recovery

Reproduce failures in the owned environment and retain sanitized correlation data.
Use the existing recovery procedures in [operations](operations.md), including
separate database, Storage, runtime and mobile considerations. Reverting code is
not a data restore. Test rollback or forward recovery in Canary before approval;
do not perform a Production drill without separate authorization.

## Dedicated Canary provisioning record

On 2026-11-25, the authenticated CLI account and Management API identified
organization `bmpiuchmqpcopzlvvuum` as `free`. It had one healthy Production
project and the unrelated HomeServices project marked `INACTIVE`. A create request
explicitly specifying `plan: free`, no high availability and no paid add-ons
created `NestScout-Canary`, ref `enrnsldktcgccgsqewqv`, in `ap-northeast-2`.
The API returned `ACTIVE_HEALTHY`. The generated database password is stored in
Windows Credential Manager under `NestScout-Canary:database-password`; no password
or management token is in this repository. This vault uses the same Windows
account and does not establish independent Production credential isolation.

The [Free plan](https://supabase.com/pricing) costs USD 0 per month within its
limits. [Billing documentation](https://supabase.com/docs/guides/platform/billing-on-supabase)
allows two active Free projects across owned/administered organizations and
excludes paused projects. The successful Free create request establishes that
quota allowed this project; no unrelated project was changed. Free projects may
pause after inactivity. No subscription upgrade or paid add-on is authorized.

Provisioning does not establish application isolation or acceptance. Schema replay,
Synthetic Auth settings, Storage policies, Edge Functions, durable
runtime routing, provider budgets, outbound effects and actual Preview verification
remain mandatory before acceptance. Never copy Production user data or credentials.

## Canary development commands

The pinned Canary is `enrnsldktcgccgsqewqv`. The shared target definitions live in
`apps/mobile/src/lib/environment-targets.ts`. `scripts/canary-environment.mjs`
checks the live project name, ref, organization, region, state and database host.
Canary app configuration rejects Production and lookalike origins and privileged
keys. `node scripts/preview-web.mjs hosted-canary 8087` launches the real application
with only the Canary public key, a filtered process environment and a visible
Canary indicator plus its compiled commit/tree/backend identity. Run
`npm run canary:bootstrap` only in the owner setup context; it verifies live project
metadata and stores only Canary keys plus their identity digests in the Windows
vault. Routine Preview/account/SQL commands read those scoped targets and do not
invoke management discovery. The owner bootstrap remains separate from tests.
This Windows account can still read the shared management vault, so independent
Production credential isolation remains BLOCKED.

Use the existing account manager with the `hosted-canary` prefix:
`node scripts/local-test-accounts.mjs hosted-canary create`, then `provision`,
`fixtures`, `authenticate`, `list` and `cleanup` with the run ID. The same lifecycle
implementation serves Local and Canary. Fixtures use authenticated production
RPC contracts: Customer request, Worker profile and an Operator case-list read.
`acceptance` runs the shared controlled-interruption, concurrent-run, idempotency,
fixtures, sign-out/revocation and cleanup verification against a clean candidate.
It prints sanitized JSON and makes no browser or scheduler-execution claim.
Run records are private, retain recovery data after failure and bind the exact
worktree, branch and environment. A bounded lock wait serializes calls within each environment;
Canary uses a separate lock namespace from the Local stack;
it never removes an interrupted lock. Unknown dependent data stops cleanup safely.

`node scripts/local-test-accounts.mjs hosted-canary schedule` registers a narrowly
named current-user Windows task to run `sweep` every 30 minutes. This adapter
requires the user to be logged on and the worktree/branch to remain available.
The action launches a separate hidden native process, waits for its actual exit code
and captures stdout/stderr separately. This avoids the native PowerShell pipeline
used by an earlier interrupted adapter. Migration accepts only the exact previous
action owned by the same user and checkout; an unrelated action is rejected.
Registration alone is not proof of execution; inspect its actual run result and
verify an expired run is removed. Opportunistic sweep before `create` remains
separate from this scheduler. Local scheduling uses the same command without the
`hosted-canary` prefix and requires its verified stack to be running.

Canary SQL uses its own database password in Windows Credential Manager, the
verified project-specific pooler username, TLS hostname verification and Supabase's
published CA. The public CA is pinned in `scripts/fixtures/supabase-root-2021.json`;
its source URL is the one used by the official Supabase Dashboard. The SQL child
receives no management access token. This credential filtering does not prevent a
process running as the same Windows user from reading the owner's credential vault.

`npm run canary:schema:test` runs the existing transaction-rolled-back pgTAP schema
suite using only the pinned Canary database connection and verified CA. An optional
safe test basename selects one existing file. It never links the worktree to a
hosted project or changes the Local migration lock. The independent Local migration
replay/history, Auth/REST integration and schema checks remain mandatory.
