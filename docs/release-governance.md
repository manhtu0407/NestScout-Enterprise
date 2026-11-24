# Testing and release governance

The root policy applies to people, Codex and Claude Code. This procedure uses
the existing `.agents/skills` library and its Claude plugin adapter. Canary means
an isolated hosted pre-production acceptance environment, not a rollout to users.

## Audit snapshot: 2026-11-24

| Component | Observed state and gap | Risk and remediation |
| --- | --- | --- |
| Hosted backend | The app's hosted Preview and native release targets use the same production origin. A dedicated Free Canary was provisioned on 2026-11-25; application deployment remains pending. | High: do not use hosted Preview for synthetic tests. Verify an isolated project or branch and every side effect before use. |
| Local backend | Managed-stack tooling verifies worktree, branch, local Docker and loopback bindings. Local signup and SMS delivery are disabled by default. | Local tests cannot prove hosted isolation or OTP delivery. Add a scoped account lifecycle and exercise application login. |
| GitHub | Main branch API reported `protected: false`; detailed protection and ruleset APIs returned 403. No deployment environments were listed. Checked-in CI has test jobs, not a deploy job. | High: inspect external integrations and owner controls. A CI result or this procedure cannot enforce approval against direct credentials. |
| Skills | `.agents/skills` is canonical; Claude uses the existing plugin adapter. Static validation does not establish runtime discovery. | Exercise both agents in fresh sessions; no behavioral compatibility is inferred from files. |
| Kael | Legacy Edge and Rust durable paths have distinct tests and recovery behavior. PR #198 is open and has a narrowly scoped vision canary, not a separate environment. | Test each applicable runtime and provider honestly; preserve budgets and avoid overlapping changes. |
| Recovery | Existing runbooks describe source and runtime recovery; hosted database, Storage and native recovery drills remain unverified. | Establish and exercise separate environment-specific recovery before release approval. |

The Supabase connector returned access denied for the production project and listed
only an unrelated project. The separately authenticated CLI listed Production and
an inactive unrelated project, and returned an empty production branch inventory.
Organization plan, provider secrets, jobs and GitHub/Supabase integration settings
remain unverified.
The coding session can use an authenticated Supabase CLI to list Production and
the GitHub account has repository admin permission. This observation does not
prove the Supabase token's write scope, but it also does not establish a separate
Founder-only credential boundary. Do not treat local policy or a failed inspection
as technical isolation. A separate Founder-controlled execution identity and
credential store must be established and tested before claiming this gate passes.
No paid resource or Production change was made during this audit. The Founder
selected a dedicated `NestScout-Canary` project as the target architecture. Its
organization plan, available quota and final cost must be confirmed before any
billable provisioning. A branch is not the default and requires a separate decision.
The CLI lists one healthy NestScout project and one unrelated inactive project in
the observed organization. Supabase documents that paused Free projects do not
count toward its two-active-project limit, but the inactive project's precise state,
the account-wide quota and this organization's plan were not verified. The proposed
region is `ap-northeast-2`, matching Production; no project has been created.
See [billing](https://supabase.com/docs/guides/platform/billing-on-supabase) and
[pricing](https://supabase.com/pricing) for current charges and quotas.

## Boundaries and evidence

Local Supabase and `npm run preview:local` support development; their results are
not hosted Canary evidence. The existing `kael-hosted-preview` target points to
Production and must not be used for synthetic testing. The configured TestFlight
and App Store targets also point to Production. A distinct Edge name or feature
flag is not isolation. Until a hosted Canary is independently verified, its
deployment, accounts and acceptance gates are BLOCKED.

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
The run record remains after partial failure for retry. Runs expire after 24 hours
for provisioning, and at most ten run records are allowed per worktree. Cleanup of
expired records runs automatically before a new run is created, or manually via
`expire RUN_ID` or `sweep`. The sweep validates all run records before cleanup
and holds the local stack lock. It is not a background scheduler: expiry cleanup
requires a subsequent create or sweep invocation. Fixture cleanup and phone OTP
testing are not implemented. Existing access tokens may remain valid until their JWT expiry
after session deletion. Never use this command as a hosted Canary account manager.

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

Each evidence JSON must include `kind` matching its section, the same `commit`,
`environment` and `deployment`, and `status: PASS`. Automated evidence also
requires the command, times, counts with no failures or skips, and zero exit code.
Preview evidence must match the manifest's
agent, run ID and role and include tool, endpoint, expected and observed results,
and at least one screenshot reference. These structural checks cannot authenticate
the records, inspect screenshots or prove interactions; independent review remains
required. `npm run evidence:local -- ABSOLUTE_OUTPUT_PATH` executes the existing
local Supabase contract tests against a clean candidate and verified local stack,
records timestamps, counts, exit code and redacted output in a new file outside the
worktree, and prints its digest. Review and sanitize output before sharing it. This
is local execution evidence, not hosted Canary or independently signed provenance.
An interactive Preview collector and trusted provenance are not yet implemented.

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
Auth settings and isolated test OTP, Storage policies, Edge Functions, durable
runtime routing, provider budgets, outbound effects and actual Preview verification
remain mandatory before acceptance. Never copy Production user data or credentials.
