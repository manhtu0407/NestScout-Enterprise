# Testing and release governance

The root policy applies to people, Codex and Claude Code. This procedure uses
the existing `.agents/skills` library and its Claude plugin adapter. Canary means
an isolated hosted pre-production acceptance environment, not a rollout to users.

## Audit snapshot: 2026-11-24

| Component | Observed state and gap | Risk and remediation |
| --- | --- | --- |
| Hosted backend | The app's hosted Preview and native release targets use the same production origin. A separate Canary was not accessible to this session. | High: do not use hosted Preview for synthetic tests. Verify an isolated project or branch and every side effect before use. |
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
No paid resource or Production change was made during this audit. A dedicated
project or persistent development branch is a candidate, not an architecture
decision until access, isolation, external effects, cost and quotas are verified.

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
  "preview": { "agent": "agent identity", "journey": "observed journey", "evidence": "preview.json", "sha256": "SHA256" },
  "readiness": { "evidence": "readiness.json", "sha256": "SHA256" }
}
```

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
