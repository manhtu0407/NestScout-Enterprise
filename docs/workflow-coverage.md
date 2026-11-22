# Workflow coverage and historical scope

## Current navigation — 2026-11-11

Classic main protection and both required checks are enabled; the earlier coverage
register is historical. The current repository includes the Expo mobile app and a
connected Supabase backend; implementation status is in [architecture](architecture.md),
[mobile application](mobile-application.md) and [Supabase development](supabase-development.md).
Current procedures live in [operations](operations.md), agent behavior methodology
in [agent evaluation](agent-evaluation.md), and remaining product choices in [architecture decisions](architecture.md). The
[hardening evidence](setup-evidence.md#foundation-hardening-2026-10-25) records fresh
checks separately from earlier setup runs. These references add no task authority.

## Governance consolidation — 2026-10-24

The root [AGENTS.md](../AGENTS.md) is the sole repository-wide engineering policy
for Codex and Claude Code. This record maps earlier rules to their current owners;
it does not grant standing authorization or create another agent policy. The
foundation coverage register below is a historical snapshot, not fresh validation.
The consolidation PR records revision-specific local and hosted verification.

### Instruction migration audit

Source labels below identify the removed AI guide and Copilot instructions as
historical inputs; they are not links to active instruction files.

| Former source clause | Decision | Retained owner or reason |
| --- | --- | --- |
| AI guide: custom filename, explicit task reference and guide discovery | REMOVE | Obsolete now that root AGENTS.md supplies policy; loading is tested per runtime |
| Both: reserved-name permission and original README preservation | KEEP | Root authority rules; reserved-file guard protects structure and original README |
| AI guide: earlier public transition and private planning Project | HISTORICAL | Setup evidence and human development/operations references |
| Both: exact repository/account/origin identity before remote writes | KEEP | Root authority and identity script; technical details in development guide |
| Both: approved scope, preserve unrelated work/repositories | KEEP | Root authority and Git safety |
| Both: no unauthorized merge/release/deploy, data/history/access/visibility/billing changes | KEEP | Root authorization; ordinary in-scope file edits/deletions distinguished from destructive operations |
| AI guide: routine approved Git and setting operations | KEEP | Task authority controls each action; no blanket standing permission |
| AI guide: read contribution, development, security and task acceptance criteria | MOVE | Root navigation; human procedures retain detailed steps |
| Both: short focused branches and linked Issue/PR workflow | MOVE | CONTRIBUTING and PR template, referenced by root Git rules |
| AI guide: bootstrap scope in coverage record | HISTORICAL | Original approved foundation recorded below, not a new task grant |
| Both: no invented stack, server, metrics, suite or results | KEEP | Root architecture, investigation and evidence rules |
| Both: Node 24, locked npm setup and verified native tools | KEEP | Root setup summary; manifest, tool pins and development guide remain technical owners |
| Both: actual checks, no suppression to obtain green CI | KEEP | Root verification and executable CI/check scripts |
| Both: protect credentials in prompts, logs, fixtures and public output | KEEP | Root security rules; SECURITY retains incident procedures |
| AI guide: report revision, checks, limits and recovery | KEEP | Root completion/evidence and risk analysis; operations recovery procedure |
| AI guide: status labels and Free-plan blocker language | MOVE | Root uses evidence-based PASS/FAIL/BLOCKED/NOT RUN; obsolete plan observations remain historical |
| Both: static/browser evidence does not prove native behavior | KEEP | Root verification |
| Both: self-review is not independent human approval | KEEP | Root Git review and human contribution procedure |
| AI guide: tooling-only package, pinned dependencies and hashes | KEEP | Root architecture/security, manifest and tools.json |
| AI guide: pinned Actions, read-only token, timeout and superseded-run cancellation | MOVE | CI configuration and operations reference; root preserves security/cost controls |
| Both: no paid runners, AI workflows, production secrets, trials or paid usage by inference | KEEP | Root security/cost/authorization rules |
| Copilot: follow the former AI guide | REMOVE | Competing instruction chain removed; no loader shim or replacement policy |

## Approved foundation (historical)

The owner approved a private GitHub Free foundation for the new
`manhtu0407/NestScout-Enterprise` project, including GitHub and AI workflows.
That task covered repo settings and scoped branch/commit/push/Issue/Project/PR work,
with the agent stopping before merge and preserving other repositories, billing,
and owner. The owner later
explicitly approved making this exact repository public to run standard hosted CI;
the planning Project remained private. That scope excluded further visibility changes,
importing HomeServices, choosing an application stack, or connecting Production.
An earlier follow-up reserved `AGENTS.md` and `README.md`, so custom documentation
names were used during bootstrap. The root policy is now explicitly approved;
original README protection remains intact.

## Foundation coverage register (historical)

| Process | Implementation or trigger | Status |
| --- | --- | --- |
| Repo identity and authentication | `npm run identity`, explicit repo arguments; CLI and connector evidence | PASS |
| Local setup and conventions | Development guide, editor/line-ending rules, ignored secret/build files | PASS |
| Intake and acceptance criteria | Bug/feature/task Issue Forms visibly available after owner merged bootstrap PR | PASS |
| Planning and prioritization | Private Delivery Project, Status/Priority/Size used on Issues | PASS |
| Development branches/commits | CONTRIBUTING and optional local hooks | PASS |
| PR review and merge procedure | Template on main, squash preference, owner reviews exact commit | PASS |
| Mandatory PR/check enforcement | Now eligible after public transition; no ruleset configured | NOT CONFIGURED |
| Documentation/YAML/workflow checks | Markdownlint, YAML parser, actionlint; real negative fixtures | PASS local and hosted Linux CI after public transition |
| Secret detection | Redacted index/history/working-file scans; staged regression | PASS local and hosted Linux CI after public transition |
| Pre-push rejection of secrets | Optional local hooks only; bypassable | PASS locally; no native enforcement |
| Dependency updates | Dependabot active after bootstrap merge; initial Actions update PRs observed | PASS; application ecosystems wait for stack |
| Native Code scanning/Secret Protection | Public eligibility changed; active state needs separate verification | NOT CONFIGURED BY THIS TASK |
| Application lint/type/unit/build/e2e | Add when stack and first executable code are approved | WAITING FOR STACK |
| Environment onboarding | Sanitized names/example plus secret-store setup when stack exists | WAITING FOR STACK |
| AI coding/review guidance | Custom AI guide, Copilot instructions, exact-repo connector | PASS setup; Copilot response UNVERIFIED |
| Versions/changelog/releases | Documented SemVer and exact-SHA draft release procedure | PASS procedure; WAITING FOR STACK execution |
| Deploy/preview/Packages/SBOM | Add only for a selected service/artifact | WAITING FOR STACK |
| Incidents/hotfix/conflicts/revert | CONTRIBUTING, SECURITY, operations runbook | PASS procedure |
| Git backup and restore | Bundle + verify + clean restore proof with matching SHA | PASS |
| GitHub metadata backup | Accessible settings/Issues/PRs exported; Projects captured via UI | PASS partial; restricted API exports UNVERIFIED |
| Monitoring/alerts/data recovery | Define with real services and data | WAITING FOR STACK |
| Access/account hygiene | Repo/app identity checked; 2FA observed disabled | PASS audit; OWNER ACTION for 2FA |
| Quota/spend management | Existing $0 Actions budget observed; no billing changes | PASS observation; recheck before new usage |
| Ongoing maintenance | Milestone/release checklist in operations runbook | PASS procedure |
| Open-source license/public community | Public repository authorized; no license selected; owner decides licensing | WAITING FOR OWNER DECISION |
| Native merge queue/attestation | Personal repo merge queue not configured; public attestation waits for artifacts | NOT APPLICABLE YET |

In this historical register, PASS procedure meant operating instructions existed,
not that a production incident/release had occurred. WAITING FOR MERGE described
the review state at that time. Subsequent owner merges and current governance are
identified above; settings and current checks require their own fresh evidence.

## Agentic V3 current coverage — 2026-11-22

This register describes the source paths and automated evidence reviewed for
Issue #191. A source file or test name alone is not end-to-end proof: each row
records the runtime/backend gate and its current limitation. Automated local
coverage does not establish Hosted deployment parity or native-device behavior.
The only intentionally unreleased user interface is the QR deposit scan,
generation, and payment flow. Booking and payment status, settlement, Worker
earnings/payout status, Operator finance exceptions, and refund/payout review
remain visible to authorized roles; execution remains governed by their
backend prerequisites and authorities.

| Workflow | Role | Entry point | UI | Runtime | Backend contract | Gate | Failure state | Test evidence | Final status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Service intake and requirement clarification | Customer | Horizon requests section; Kael conversation | `apps/mobile/src/features/horizon/requests-screen.tsx`, `kael-home-screen.tsx` | Customer data hook and Kael ask mode; submit is a confirmed action | `service-request-repository.ts`; Kael `service_request_submit`; database request RPC | Verified customer identity, validated draft, explicit confirmation | Failed or uncertain submission is shown as unavailable/retry; no success inferred | `requests-screen.test.tsx`, `customer-sections.test.tsx`, `kael-core.test.mjs` | Locally covered; Hosted execution pending |
| Request preparation and confirmation | Customer | Request draft/summary | `requests-screen.tsx`, `request-summary.tsx` | Draft state, validation and explicit submit confirmation | Customer request repository and request submission RPC | Required service/scope/location fields and backend authorization | Validation or RPC failure preserves an unsubmitted request | `requests-screen.test.tsx`, `customer-sections.test.tsx` | Locally covered; Hosted execution pending |
| Quote review and decision | Customer | Quotes section and request activity | `quotes-screen.tsx`, `customer-job-activity.tsx` | `useCustomerData`; Kael quote planner/executor | Quote decision RPC and Kael `service_quote_decision`; commercial guard migration | Review/reject allowed; UI and planners require explicit verified production pricing; the database has no production pricing contract and blocks acceptance | Missing/unverified pricing disables acceptance with prerequisite copy; reject remains available | `service-requests.test.tsx`, customer activity tests, `kael-core.test.mjs`, `commercial-pricing-guards.test.sql` | Fail-closed locally; production pricing contract absent |
| Worker matching and assignment | Customer / Operator | Request detail and dispatch status | `request-dispatch-panel.tsx`, request summary | Customer data / dispatch flow; Kael redispatch planner | Dispatch repository and dispatch RPCs | Quote and dispatch state, authorized confirmation; invitations are not presented as assignment | No candidate/failed dispatch shown as such; retry/escalate gated by backend | `requests-screen.test.tsx`, dispatch and request tests | Locally covered; Hosted state pending |
| Scheduling and booking status | Customer | Request activity | `customer-job-activity.tsx`, `booking-panel.tsx` | Customer hook; booking view state | Booking repository and deposit/booking RPCs | Terms consent, hold expiry and server payment verification; no client-side payment success | Awaiting consent/payment/verification or failed payment is rendered explicitly; QR transaction UI remains Coming Soon | `booking-repository.test.ts`, `booking-views.test.ts`, `booking-panel.test.tsx` | Status UI available; live payment path not authorized/verified |
| Job progress | Customer | Request activity | `customer-job-activity.tsx` | Customer activity reads job stage and events | Service job/activity read contracts; job state RPCs | Authenticated owner and backend stage/version authority | Unavailable detail disables consequential actions and offers retry | `customer-job-activity-integration.test.tsx`, `customer-sections.test.tsx` | Locally covered; Hosted/device pending |
| Rescheduling and cancellation | Customer | Request activity | `customer-job-activity.tsx`, `request-dispatch-panel.tsx` | Customer hook and job-change API; Kael cancel/redispatch planners | Job-change and cancel/dispatch RPCs | State/version checks and explicit confirmation; only eligible statuses | Stale/invalid transition returns workflow error; state refresh follows command | customer activity integration, request and Kael tests | Locally covered; Hosted pending |
| Scope-change review and decision | Customer | Job activity / pending scope proposal | `customer-job-activity.tsx`, scope review panel | Customer hook and Kael `scope_change_decision` | Scope decision RPC plus commercial guard migration | Reject remains available; approval requires exact verified production pricing basis at UI, both runtimes and DB authority | Unverified, malformed or fixture pricing refuses approval; proposal remains pending for review | `scope-changes.test.ts`, `kael-agreed-change-effects.test.sql`, `commercial-pricing-guards.test.sql`, Kael tests | Fail-closed locally; production pricing contract absent |
| Pause and resume consent | Customer | Job activity | `customer-job-activity.tsx` | Customer activity state and job-change API | Pause/resume consent RPCs with job version | Customer consent and current job version; safety pause cannot be overridden by Kael | Stale consent refuses and refreshes; safety concern stays escalated/paused | customer activity integration and job-change tests | Locally covered; Hosted/device pending |
| Work acceptance and revision | Customer | Job activity / submitted-work card | `customer-job-activity.tsx` | Customer submission decision; Kael `work_submission_decision` | Submission decision RPC and job version | Customer-only authority, explicit approve/revision decision, valid current submission | Error retains pending state; backend rejects stale or invalid decision | `customer-job-activity-integration.test.tsx`, Kael tests | Locally covered; Hosted pending |
| Settlement and payment status | Customer | Request activity / booking panel | `booking-panel.tsx`, request activity | Customer read model and booking views | Booking/settlement read repositories; payment status RPC/read models | Read-only verified values; payment transitions require backend verification | Missing status is labelled unavailable; QR payment controls remain Coming Soon | `booking-panel.test.tsx`, booking and customer data repository tests | Status interface available; real payment path unverified |
| Disputes, warranty and aftercare | Customer | Job activity | `customer-job-activity.tsx` | Customer request actions; Kael dispute/aftercare planners only open cases | Case RPC/repository; Operator case workflow owns outcomes | Customer may open eligible case; Kael cannot resolve, refund, or decide warranty | Failed case creation remains openable by retry; outcome is not implied | customer activity integration, operator case and Kael tests | Locally covered; Operator outcome requires authorized human |
| Worker profile, coverage and availability | Worker | Worker profile section | `worker-profile-screen.tsx`, `worker-readiness-card.tsx` | Worker data hook/profile command | Worker profile repository and role-scoped RPCs | Verified Worker identity; document verification gates customer visibility and readiness | Invalid/unverified data is withheld with status and retry | `worker-profile-screen.test.tsx`, `worker-profile-repository.test.ts` | Locally covered; Hosted/device pending |
| Job invitations and decisions | Worker | Worker job sections | `worker-jobs-screen.tsx` | Worker snapshot and `worker_offer_decision` planner | Invitation accept/decline RPC; quote identity/version | Accept requires matching verified production pricing; decline remains available; hold semantics are explicit | Unverified price blocks acceptance; stale/expired offer refuses and refreshes | `worker-jobs-screen.test.tsx`, `worker-repository.test.ts`, `commercial-pricing-guards.test.sql` | Fail-closed locally; production pricing contract absent |
| Booking and hold status | Worker | Invited/held job cards | `worker-jobs-screen.tsx`, `worker-views.ts` | Worker snapshot and booking view | Invitation hold/accept/release RPCs | Authenticated Worker, valid offer identity/version and server hold status | Expired hold or invalid assignment is unavailable; Customer payment verification remains server-owned | worker job screen, repository and booking tests | Status covered; QR payment UI remains Coming Soon |
| Job assignment | Worker | Accepted jobs | `worker-jobs-screen.tsx` | Worker snapshot and offer decision | `accept_or_hold_service_invitation` and assignment contracts | Backend validates role, quote id/version, availability and idempotency | Stale or invalid assignment is surfaced as failure; no local assignment fabricated | `worker-repository.test.ts`, `worker-jobs-screen.test.tsx` | Locally covered; Hosted pending |
| Arrival, work progress, pause and resume | Worker | Stage-specific Worker jobs | `worker-jobs-screen.tsx` | Worker command hook; `worker_job_advance` | Advance/pause/resume RPCs carry current job version | Valid state transition and current version; safety pause blocks continuation | Stale command fails and refreshes; safety pause gives explicit stop state | `worker-repository.test.ts`, worker job view/screen tests | Locally covered; Hosted/device pending |
| Scope-change proposal | Worker | Active job command | `worker-jobs-screen.tsx`, scope proposal panel | Worker command/repository | Scope proposal RPC with current job version and rationale | The backend refuses new unverified proposals; existing proposals retain their versioned Customer decision path | Pricing prerequisite is visible; denied creation leaves the job and scope unchanged | `commercial-pricing-guards.test.sql`, `supabase-mcp.integration.test.mjs`, Worker screen tests | Production pricing contract absent |
| Work submission and correction | Worker | Active/completed job view | `worker-jobs-screen.tsx`, `worker-review-panel.tsx` | Worker command and correction projections | Work submit/report RPCs; Customer submission decision RPC | Current job version; evidence validated; only Customer decides acceptance/revision | Failure does not imply completion; correction details fail closed if invalid | worker repository, review panel and customer activity integration tests | Locally covered; Hosted pending |
| Completion, earnings, settlement and payout status | Worker | Earnings and payout sections | `worker-earnings-screen.tsx`, `worker-settlements.tsx`, `worker-payout-section.tsx` | Independent earnings/payout/settlement reads | Earnings, settlement and payout repositories/RPCs | Read-only verified values; payout account and eligibility validated server-side; QR source display is separate from deposit QR | Source unavailable or payout ineligible is shown as status; transfer is not implied | worker earnings/settlement screen tests and repository tests | Status interfaces available; payout execution retains backend gate |
| Escalation and incident management | Operator | Account Operator entry / escalations | `operator-escalations-screen.tsx`, `operator-case-desk.tsx` | Operator case repositories | Escalation and case claim/resolve RPCs | Operator role, claim ownership/lease, note and allowed resolution | Stale lease or invalid outcome refuses; case remains open for recovery | operator escalation/case screen and repository tests | Locally covered; Hosted pending |
| Case assignment and resolution | Operator | Case desk | `operator-case-desk.tsx` | Operator case read/action flow | Claim/release/resolve RPCs and audit trail | Operator authority and active claim; outcome constrained by case kind | Duplicate/stale resolution does not imply success; refresh/reconciliation available | `operator-case-desk.test.tsx`, `operator-case-repository.test.ts` | Locally covered; Hosted pending |
| Dispute and aftercare outcomes | Operator | Case desk | `operator-case-desk.tsx` | Operator case resolution | Case resolution RPC; audit record | Human Operator authority; Kael only opens eligible Customer cases | Unavailable or conflicting case remains unresolved | operator case tests and Kael authority tests | Locally covered; Hosted pending |
| Safety-related workflows | Operator / Worker / Customer | Worker job report and Operator escalation | Worker job screen, operator escalation/case desk | Worker report and Operator resolution | Job report, escalation and safety-state RPCs | Safety pause is terminal to Worker continuation; Operator authority needed to close case | Unverified clearance is not generated; unresolved case remains escalated | worker repository and operator case/escalation tests | Locally covered; physical safety workflow needs owner acceptance |
| Financial exceptions, settlement, refund and payout status | Operator | Operator finance desk | `operator-finance-desk.tsx` | Finance exception/read models and explicit operator actions | Finance repository for exceptions, payable settlements, refund/payout approvals | Operator-only; refund and payout approval authority; verified amounts and eligibility required | Missing/mismatched amounts fail parsing; no funds moved by status display | `operator-finance-desk.test.tsx`, `operator-finance-repository.test.ts` | Status UI available; live financial actions not authorized or exercised |
| Audit and reconciliation | Operator | Finance/case desk | Finance and case screens | Audit reads and idempotent command responses | Operator audit and keyed finance/case RPC contracts | Role, exact subject ids, keys and database authority | Duplicate/reconciliation state stays explicit; no inferred success | operator finance/case repository tests | Local contract covered; Hosted records unverified |
| Ask mode and Auto mode | Customer / Worker | Kael route from Horizon | `kael-home-screen.tsx`, Kael navigation | Conversation/session hook; runtime mode policy | Kael edge/runtime gateway and session APIs | Role/mode capabilities from tool registry; Auto still constrained to eligible effects | Runtime unavailable or policy refusal is rendered with retry/human handoff | Kael home, autonomy, session and runtime repository tests | Code paths covered; Hosted routing and effect availability unverified |
| Action preparation and payload validation | Customer / Worker / Kael | Conversation tool call | Kael confirmation panels | TS planner and Rust durable planner | Typed approval creation via Kael gateway | Role, effect, state, identifiers, payload schema, basis and version checks | Malformed/stale payload produces no executable approval | `scripts/kael-core.test.mjs`, durable Rust tests | TS local coverage; Rust compilation delegated to CI |
| Approval presentation, fingerprint and confirmation | Customer / Worker / Kael | Pending approval card | `kael-run-panels.tsx`, `slide-to-confirm.tsx` | Approval store, fingerprint and sequence contracts | Durable approval RPCs | Explicit user confirmation, valid fingerprint, version/sequence and expiry | Cancel/reject/stale cards do not execute; retry is a new reviewed action | Kael panel tests, approval/runtime tests, confirmation gesture tests | Code and Jest coverage; native device blocked |
| Execution, cancellation, rejection and reconciliation | Customer / Worker / Kael | Confirmed card / run status | Kael run panels and status UI | Durable Rust executor; TS compatibility boundary | Effect-specific RPCs and idempotency keys; DB authority and audit trail | Effect allowlist and role; financial, dispute, warranty, refund, payout, Operator and safety authority stay outside Kael | Failure is explicit; replay is deduplicated; cancellation/rejection creates no effect | Kael core tests, runtime repository tests, DB Kael effect tests | Locally covered; Hosted runtime parity pending |

## Kael consequential effect register

All twelve approved effect identifiers are registered in the compatibility
tool configuration and the Rust durable policy. Both runtimes require explicit
approval for consequential execution; `supabase/migrations/20261201090000_guard_unverified_commercial_execution.sql`
adds a database-side commercial-pricing refusal where no verified production
pricing contract exists. The rows below report the source/test boundary, not
Hosted deployment membership. Common limitations: Hosted effect membership,
JWT configuration, migration application and durable-runtime routing were not
confirmed; Rust tests require the CI toolchain; device acceptance is
`DEVICE_VALIDATION_BLOCKED`.

| Workflow | Role | Entry point | UI | Runtime | Backend contract | Gate | Failure state | Test evidence | Final status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `service_request_submit` | Customer | Ask/Auto request preparation | Kael approval panel | TS planner/executor; Rust `durable/src/tools.rs` and `approval.rs` | Request submission RPC via gateway | Customer role, validated request, explicit confirmation and approval fingerprint | Invalid/stale submission refuses; runtime failure keeps request unconfirmed | `kael-core.test.mjs`; durable planner/executor tests | Registered in source; Hosted availability unverified |
| `service_quote_decision` | Customer | Quote review | Kael approval panel | TS/Rust planners and executor | Quote decision RPC | Customer role; reject allowed; accept requires verified production pricing basis and current quote identity/version | Fixture/missing/malformed/unverified price blocks accept; reject path remains | Kael tests, mobile quote tests, commercial guard pgTAP | Registered; affirmative execution intentionally fail-closed pending pricing contract |
| `work_submission_decision` | Customer | Submitted work review | Kael approval panel | TS/Rust planners and executor | Submission decision RPC | Customer authority, valid submission state/version and explicit approval | Invalid/stale decision refuses; no assumed completion | Kael and customer activity integration tests | Registered in source; Hosted availability unverified |
| `worker_offer_decision` | Worker | Worker invitation review | Kael approval panel | TS/Rust planners and executor | Accept/decline invitation RPC | Worker role and current offer/quote identity/version; accept requires verified production pricing; decline allowed | Invalid/expired offer or unverified price blocks acceptance; decline remains available | Kael tests, worker repository/screen tests, commercial guard pgTAP | Registered; affirmative execution intentionally fail-closed pending pricing contract |
| `worker_job_advance` | Worker | Job stage update | Kael approval panel | TS/Rust planners and executor | Versioned job advance RPC | Worker authority, legal next state and current version | Stale or illegal transition refuses | Kael tests and worker repository tests | Registered in source; Hosted availability unverified |
| `service_request_redispatch` | Customer | Dispatch recovery | Kael approval panel | TS/Rust planners and executor | Redispatch/dispatch RPC | Customer role, eligible request state, explicit confirmation | Dispatch failure is not reported as assignment; retry/reconciliation stays explicit | Kael core and request/dispatch tests | Registered in source; Hosted availability unverified |
| `service_request_cancel` | Customer | Request cancellation | Kael approval panel | TS/Rust planners and executor | Cancel request RPC | Customer role and cancellable request state | Stale or ineligible cancellation refuses | Kael core and customer request/activity tests | Registered in source; Hosted availability unverified |
| `job_change_request` | Customer / Worker | Scheduling/change proposal | Kael approval panel | TS/Rust planners and executor | Job-change request RPC | Participant role, valid schedule/change payload, current job | Malformed/stale proposal refuses; proposal does not imply acceptance | Kael tests and job-change API/repository tests | Registered in source; Hosted availability unverified |
| `job_change_decision` | Customer / Worker | Counterparty change review | Kael approval panel | TS/Rust planners and executor | Job-change decision RPC | Authorized counterparty, pending proposal and current version | Invalid transition refuses; proposal remains pending | Kael tests and job-change tests | Registered in source; Hosted availability unverified |
| `scope_change_decision` | Customer | Scope review | Kael approval panel | TS/Rust strict pricing-basis planners and executors | Scope decision RPC plus DB commercial guard | Customer only; rejection allowed; approval requires exact verified production basis | Missing, malformed, fixture or unverified basis refuses approval before RPC and at DB boundary | TS/Rust regression tests, scope tests, Kael DB tests, commercial guard pgTAP | Registered; affirmative execution intentionally fail-closed pending pricing contract |
| `service_dispute_open` | Customer | Job dispute opening | Kael approval panel | TS/Rust planners and executor | Dispute case-open RPC | Customer role and eligible submitted/completed job; Kael cannot decide outcome | Invalid state refuses; opened case requires human Operator outcome | Kael tests and case repository tests | Registered in source; Hosted availability unverified |
| `service_aftercare_open` | Customer | Warranty/aftercare request | Kael approval panel | TS/Rust planners and executor | Aftercare case-open RPC | Customer role and eligible completed job; Kael cannot decide warranty/refund | Invalid state refuses; no warranty/refund outcome implied | Kael tests and case repository tests | Registered in source; Hosted availability unverified |

## Worker activity reads and readiness

The Worker route uses separate reads for job-card summaries and for the snapshot
used by actions. Both use the current Worker session. A completed read can show
a summary while the other is pending or unavailable. While either is incomplete,
the route shows its status and omits action controls and verified empty states.
The sidebar counts and Kael progress banner use the completed snapshot.

| Read | Consistency and authorization |
| --- | --- |
| Offers | `worker_offers` scopes to the eligible Worker. Before and after reads compare invitation, quote ID, quote version, terms and expiry. The client omits expired invitations and checks expiry again when the Worker acts. |
| Jobs | `worker_jobs` scopes by assignment and Worker eligibility. Before and after reads compare job ID, version, stage and terms. |
| Scope and reports | `service_scope_changes` and `service_job_reports` read only the captured job IDs through participant RLS. Both must settle before the final versions are checked. A result at the API row limit is treated as possibly incomplete. |
| Corrections | `worker_corrections` returns the Worker's matching jobs. Each record must be unique per job, carry a nonempty note and reference an earlier submission version. |
| Safety pauses | `worker_pauses` returns open pauses. A paused job needs one matching pause from an earlier version with consistent category, clearance and resume fields. |
| Display cards | `worker_job_cards` scopes to the eligible Worker. The route uses its titles for a read-only preview. Cards supply no authority, job stage, invitation version or action IDs to the command path. |

`apps/mobile/src/features/shared/worker-repository.ts` checks the combined
snapshot. `use-worker-data.ts` in Horizon accepts results only for the current
read generation, aborts superseded reads and clears activity on authorization
failure. Its command entry point checks the current snapshot and rejects a
duplicate in-flight command. Repository commands retain the backend's version,
ownership and idempotency contract.

In the deterministic render scenario in `worker-sections.test.tsx`, a card
arrives at 100 ms and the combined snapshot completes at 1,000 ms. The baseline
first showed the card at 1,000 ms. The revised route showed its read-only card
at 100 ms and offered actions at 1,000 ms. These are observed Jest clock times
for the same inputs. Device and network latency were not measured.

## External verification and device acceptance

`DEVICE_VALIDATION_BLOCKED`: this environment has no available physical iPhone
acceptance. Jest covers gesture registration and restoration, sub-threshold
reset, duplicate confirmation prevention, and route scope; it cannot establish
native iOS edge-swipe, scrolling, VoiceOver, or Reduced Motion behavior on the
owner's device. No TestFlight upload was made.

`HOSTED_VALIDATION_BLOCKED`: authorized access to the existing Hosted Supabase
project was not available through the configured Supabase connection or local
credentials during this work. Consequently migration history, Edge Function
version/JWT configuration, runtime routing, deployed effect membership and
business gate values remain unverified. The migration and source checks below
are local evidence only. No Hosted deployment/configuration mutation or real
financial transaction was performed.
