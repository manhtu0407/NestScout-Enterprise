# Financial Ecosystem V2 acceptance

Founder Policy V2 keeps the 1,000,000 VND monthly cap per Worker and genuine
priced work in Kael. The final Founder directive settles the A01–A25
acceptance boundaries below. Earlier evidence retains its original
environment and source revision.

## Final Founder decisions

| Decision | Classification | Accepted scope |
| --- | --- | --- |
| D01 | EXTERNAL COMMERCIAL ACTIVATION DEPENDENCY | NestScout does not yet have an enterprise bank account. Commercial banking stays disabled. |
| D02 | EXTERNAL COMMERCIAL ACTIVATION DEPENDENCY | Select the QR provider after the enterprise account is established, based on compatibility with the selected bank. |
| D03 | EXTERNAL COMMERCIAL ACTIVATION DEPENDENCY | Genuine collection, repayment, refund, payout and statement reconciliation are for later verification. Existing synthetic evidence remains attributable to Canary and local runs. |
| D04 | VERIFIED | Deterministic local rollover, monthly cap and preservation of previously earned liabilities meet the approved requirement. Observation of a hosted month boundary is outside the mission. |
| D05 | FOUNDER-APPROVED DEFERRAL | The Founder will personally verify native iOS through TestFlight after merge and availability of a suitable build. Native acceptance remains unrun. |
| D06 | FOUNDER-APPROVED V1 LIMITATION | V1 supports one verified refund amount per order. Additional instalments fail closed. Independent review, authorized allocation and compensating postings are retained. |
| D07 | VERIFIED | Targeted historical and local investigation reproduced cross-session invalidation during Admin MFA on a shared synthetic identity. The comparative review found no regression in the Mobile and Kael authentication path. |
| D08 | FOUNDER-APPROVED V1 LIMITATION | Authorized Finance Admins manually handle insufficient, partial, late or conflicting evidence. Unresolved evidence stays pending without posting. A signed order requires independently reconciled, unambiguous evidence to post once. |

## Final code review remediation

Reviewed candidate `3e6c582439f7004bf5941c23d061419ea644f932`. The
regressions below use local test data. Historical Canary evidence keeps its
original revision. The branch adds no production policy, activation or
deployment configuration.

| Finding | Disposition | Correction and targeted evidence |
| --- | --- | --- |
| F01 | Confirmed · RESOLVED | Worker and Customer route parents previously mounted finance children from identity alone. A backend capability now requires an active V2 synthetic policy and an eligible actor. Worker payout integration covers Production-compatible legacy UI with zero finance calls, missing RPC, disabled and expired capability, an unexpected error, authorized Canary and a role switch. Customer request integration retains both active and completed legacy job panels with zero finance calls. |
| F02 | Confirmed · RESOLVED | Both regular Admin finance routes use the intentional unavailable state. Scoped MFA Admin uses synthetic-only summary, withdrawal list, detail and update RPCs. The local Admin browser exercised legacy routes with absent or inactive finance, a scoped synthetic QR and summary, revoked or expired access, MFA step-up and an unexpected network failure. Database tests verify authorization independently of the browser responses. |
| F03 | Confirmed · RESOLVED | Earned service income is original Worker earnings minus the signed Worker journal reversal minus direct cash physically returned. Reference cases produce 765,000 VND, 750,000 VND and zero after a full 200,000 VND QR refund. The SQL tests distinguish pending and posted allocations, show that payouts and debt repayment do not change earnings, and retain discounted orders, partial refunds, duplicate evidence and recovered-debt controls. |
| F04 | Confirmed · RESOLVED | The reviewed Worker position exposed 19,334,399 VND from expired Run A after local reassignment to Run B and accepted an 850,000 VND synthetic withdrawal. The additive migration validates existing provenance and binds finance identity to its run. Tests deny reassignment, synthetic-to-commercial conversion and a new withdrawal after expiration, retain the signed position and cover monthly liability carryover. |
| F05 | DOCUMENTED TECHNICAL DEBT | Rust WASM calculates checkout terms and proposes guarded commands. PostgreSQL rechecks supplied basis and bounds against locked state and owns journal posting, one-time allocation and V2 monthly accrual. Rust contract vectors and pgTAP tests cover policy values. The unchanged Founder manifest governs future changes. |

F01 wiring is in [WorkerSection](../apps/mobile/src/features/horizon/worker-sections.tsx#L44),
[CustomerSection](../apps/mobile/src/features/horizon/customer-sections.tsx#L52)
and the [capability hook](../apps/mobile/src/features/horizon/use-finance-capability.ts#L9).
F02 is in the [Admin route](../apps/admin/src/components/admin.tsx#L100),
[access check](../apps/admin/src/lib/admin-access.ts#L5) and the
[scoped Admin RPCs](../supabase/migrations/20261212090000_finance_review_compatibility.sql#L26).
The additive migration owns the [earned income projection](../supabase/migrations/20261212090000_finance_review_compatibility.sql#L157)
and [run provenance and binding](../supabase/migrations/20261212090000_finance_review_compatibility.sql#L90).
The reference scenarios and denial checks live in the
[financial database suite](../supabase/tests/database/finance-founder-policy.test.sql#L650).

The V2 [Founder policy manifest](../scripts/financial-policy-v2.json) specifies
1,500 basis points commission, 1,499 and 1,000 basis points for the two
promotions, half-up integer VND rounding, 500,000 VND Canary debt exposure and
withdrawal bounded by the verified available balance. The
[Rust vectors](../services/finance/src/lib.rs#L165) and
[SQL settlement and accrual](../supabase/migrations/20261211210000_finance_founder_policy_v2.sql#L635)
agree on 5, 25, 50 and 100 orders, incremental credits of 100,000, 200,000,
200,000 and 500,000 VND, and a 1,000,000 VND cumulative cap. The Rust
`monthly_reward_target` is a tested reference for V2. The Edge reward command
uses the existing funded-increment calculation for legacy policy. Future
policy changes must update the manifest, serving calculation, transactional
assertions and parity vectors together.

## Layer A · Genuine Kael integration

The 3 December 2026 ICT Canary journey used genuine research, Worker scope
agreement, Customer approval, dispatch, service acceptance and final signature.
The approved price of 150,000 VND produced a 127,515 VND synthetic QR receipt.
Quote and assignment evidence used `6e9e52f564e59931f687bf7df3efa539d014902d`.
Checkout and initial payout used `508dac88d43361bc48cdc1492ab4dbe22cc45a8c`.
The former delivery head was `d2fa46a4b4d620a56dcbaf616709ab79c921f2a8`.

The historical failed journeys included insufficient pricing evidence and
a submitted survey without an approved price. Existing local pricing and
scheduled recovery tests verify the attestation and reconciliation gates.

All four confirmation failures used two password-only sessions on one
Canary fixture that acted as both Customer and Finance Admin. In the
historical logs, the two Customer sessions were issued at 21:31:31 and
21:41:19 ICT. Admin MFA on the same identity recorded token revocation at
21:38:13 and 21:43:50, respectively. The first rejected confirmations for
those sessions followed at 21:38:39 and 21:44:05. The other two failures
reused the second session. The logged local sign-outs used different
session identifiers. Supabase Auth invalidates the user's lower-assurance
sessions during TOTP verification. A disposable local Auth stack reproduced
the failure on initial enrollment and on a fresh password session after
verification of the existing factor. The Admin session and a different
Worker identity stayed valid. Refreshing the revoked Customer session
returned `refresh_token_not_found`. [Supabase Auth TOTP verification][mfa-source]

The history and the controlled reproduction support attributing the
failure to the test run reusing one identity across the two roles. The
Mobile session persistence, refresh and sign-out modules, Kael confirmation
handler, and committed account lifecycle script match main at
`3cf2ec1512d47c9a22c05708bc4a3a86d9d41e54`. Seventy-seven focused
Mobile auth tests passed. Finance Admin MFA is gated to Canary, and
the Finance migrations do not revoke Auth sessions. The follow-up in
[#238][issue] keeps Customer and Finance Admin fixture identities
separate. The investigation used zero paid provider calls.

## Layer B · Isolated financial fixtures and Preview

The fixture harness uses the existing guarded local stack identity and the pinned
Canary account identity. It requires an owned, expiring test run, verified scoped
actor metadata, an active V2 test policy and an eligible synthetic Worker. It
seeds `local_fixture` orders with explicit Vietnamese test labels. It introduces
no SQL fixture endpoint or commercial approval route. For reward workloads the
companion uses authenticated Customer RPCs and the synthetic QR adapter. The actual
Worker and Admin Preview screens were checked at the milestone boundaries. Batched
fixture signing and settlement are API evidence. Customer and Worker cash,
referral, checkout, signatures, debt repayment and refund review used their
normal rendered controls for the listed scenarios.

The cash and referral paths used the existing Mobile Preview with the reviewed
fixture and refund candidate `663f05d3521c57480d9fa0dc2a69c7c472676e42`.
The independently authenticated refund and cash reconfirmation runs used the
follow-up schema and Preview at `887854d64826cbead0b1035e5955f9b86a4b56d8`.
Later closeout changes bind the fixture catalog and local tests to the report.
The PR records the exact delivery head and Hosted CI result. The private evidence
packet contains screenshots, scenario provenance and database readback.
Stabilization added independent synthetic QR evidence review, an explicitly
approved refund allocation with independent reconciliation, and audited
cancellation of unposted allocations. Fresh Admin Preview exercised those
controls in two independently authenticated contexts. Canary race calls used
separate authenticated sessions and were checked against committed state.
The local database suite spans 75 files with 3,251 assertions.

| Gate | Implementation and local evidence | Canary Preview evidence | Closeout boundary |
| --- | --- | --- | --- |
| A01 | Existing pricing guard, scheduled quote recovery and signing passed in the local regression suite. | Historical PASS on the genuine 150,000 VND journey. | VERIFIED. D07 attributes the reproduced failure to shared synthetic identity orchestration. |
| A02 | Exact independent confirmations post immutable settlement, commission and subsidy once. | PASS. Two fixture cash orders settled after Customer signing and both confirmations. The referred order posted 150,000 VND commission, 149,900 VND subsidy and a 100 VND Worker debit. | Genuine operation gated by Layer C. |
| A03 | Missing confirmation remains pending. Disagreement requires two new exact confirmations. Tests include an unrelated actor, replay and an interrupted transaction. | PASS. A wrong amount entered review. The first fresh confirmation left it pending, and the second settled it. | Multi-actor races on this specific correction route were tested only through local integrity checks. |
| A04 | Synthetic QR accepts matching final evidence. Posting identity and exact amount are covered locally. | PASS in the historical genuine Kael journey and separate fixture checkout and inviter journeys. | Genuine provider evidence is blocked by Layer C. |
| A05 | Replays, amount and finality mismatches, actor isolation and partial receipt review are covered locally. | PASS for the exact synthetic receipt and one posting. Denied evidence paths have local evidence. | Genuine provider callback verification is blocked by Layer C. |
| A06 | Active reservation is released at QR checkout. QR and cash review each require independent verification. One unambiguous final receipt can settle a signed order. | PASS for two Finance Admins settling one exact late synthetic receipt and retaining partial and currency-conflicting receipts without posting. Historical cash correction remains recorded. | FOUNDER-APPROVED V1 LIMITATION. D08 retains manual disposition and fail-closed handling for ambiguous evidence. |
| A07 | Local separate maturities, oldest-first allocation, repayment replay and partial evidence were covered. | PASS for Worker QR repayment of 150,100 VND across two lots and resulting account history. | Different due dates and oldest-first ordering were exercised locally. Provider-backed repayment is in Layer C. |
| A08 | Local race admitted one commitment and routed the competitor to QR. | PASS. Prior Preview crossed 400,000 and 500,000 VND. Two new Canary requests returned one reservation and one QR option with a single committed row. | Commercial activation needs Founder approval. |
| A09 | Atomic hold and verified beneficiary snapshot are covered locally. | Historical PASS for a 1 VND hold and the populated Admin Inbox. | Live bank evidence is in Layer C. |
| A10 | Local two-session race rejected a stale withdrawal basis. Distinct positive amounts do not share an artificial frequency limit. | PASS for the Canary API race. Two 425,001 VND attempts against 850,000 VND created one hold and a conflict. The original Preview history remains historical. | The concurrent submissions used authenticated APIs. |
| A11 | Only an independently authenticated Admin can close a matching transfer. | Historical PASS for a 1 VND synthetic reconciliation with zero extra fee. | Real payment statement matching is in Layer C. |
| A12 | Uncertain state retains the hold and suppresses a repeated transfer code. Replay preserves the outcome. | Historical PASS for uncertainty, held balance, suppressed code and same-actor denial. | Real bank recovery is in Layer C. |
| A13 | Worker-origin referral uses verified attribution and a paid signed job. Pre-signature checkout redacts the discount. | PASS. Worker code was entered in Preview, checkout displayed 14.99% only after signing, and settlement generated three scoped referral points. | VERIFIED in Preview. Native device acceptance is deferred under D05. |
| A14 | Rust reference vectors and SQL journal tests cover both methods. | PASS for 14.99% cash and QR, historical QR on a 150,000 VND quote and current 10% inviter QR. | Real receipt totals depend on Layer C. |
| A15 | Verified payment generates one entitlement, consumed once at signed checkout. | PASS. A distinct order redeemed the 10% benefit. The next signed checkout showed the full amount. | VERIFIED in Preview. Native device acceptance is deferred under D05. |
| A16 | Local tests cover self-referral, duplicate claim, cycles and non-stacking. | PASS for the prior Preview self-referral rejection. Two concurrent Canary attribution calls created one row. Competing signed checkouts reserved exactly one inviter discount. | Broader collusion scenarios remain unverified. |
| A17 | Verified identity and a settled in-app source qualify the referral. Device or household data does not automatically disqualify it. | Prior Worker introduction PASS. Two separate legitimate fixture accounts used the same service location and qualified through the synthetic financial API. | Same-location evidence uses the app's represented location. Off-platform activity cannot supply a qualifying settlement. |
| A18 | Worker points and eligible order count are independent. Local replay and money caps passed. | PASS at 4/5, 24/25, 49/50, 99/100 and 100/101 using fixture postings and actual Worker and Admin Preview. | Exact-head genuine order volume is outside this fixture verification. |
| A19 | Local prior-cycle fixture preserves the signed balance and resets current progress. Per-worker cap held at 1,000,000 VND. | PASS for the 100-to-101 cap and Admin amounts. | VERIFIED. D04 accepts deterministic local evidence and removes the hosted rollover observation. |
| A20 | Full unencumbered QR evidence posts one compensation. Complex cases require immutable evidence, explicit allocation, and independent reconciliation. Cancellation of an unposted proposal is audited. | PASS for a 100,000 VND direct adjustment and a 30,000 VND partial QR adjustment. Admin rejected a reversal that touched previously recovered debt, cancelled that pending proposal, and independently posted a replacement while preserving the debt. The 200,000 VND full QR and withdrawn-funds cases are historical. | FOUNDER-APPROVED V1 LIMITATION. D06 accepts one refund amount per order. Live banking evidence is in Layer C. |
| A21 | Database grant tests cover private writes, authorized functions, unrelated participants, and stale or expired run scope on a live session. Confirmations and postings retain the original policy scope. Expired reservations stop consuming Worker availability. | PASS for scoped MFA and denial of same-actor verification. A Customer run change and policy expiry both denied a second cash confirmation. Readback retained one confirmation and zero postings. | VERIFIED for the exercised authorization boundaries. Native role-switch acceptance is deferred under D05. |
| A22 | Cash reconciliation rollback, retry and independent ledger reconstruction passed locally. Journal, payments, debt repayment and adjustments are distinct. | PASS. Independent totals rebuilt 2,703,000 VND and 1,700,000 VND signed balances. Replaying the last two reward payments preserved the award total. | Hosted interrupted execution was not forced. |
| A23 | Admin totals read committed financial sources. Local amount, scope and payout checks passed. | PASS for live test-run receivables, refund queue, reward cost at every boundary and historical withdrawal notices. | External operational totals depend on Layer C. |
| A24 | Mobile tests and Admin type, lint and build cover the existing application surfaces. | PASS for exercised mobile-sized Customer/Worker and desktop/mobile-sized Admin Preview. | FOUNDER-APPROVED DEFERRAL. D05 assigns native iOS acceptance to the Founder through TestFlight. |
| A25 | Additive replay and repository verification preserve existing data and gates. | PASS for readback of the isolated migrations and scoped closure. | Exact-head Hosted CI is linked from the draft PR. |

## Layer C · Live banking

Real collection, repayment, refunds and payouts remain disabled. D01–D03
record the enterprise account, compatible provider and later genuine
reconciliation as commercial activation dependencies. The closeout fixtures
posted only synthetic V2 entries under expiring Canary or local policies.

The final read-only release review found the finance schema absent in
Production. Canary had zero commercial V2 policies and zero active test
policies. The applicable repository workflows have no deployment step.
Supabase Production is connected to GitHub with deploy-to-production
switched off. The Admin Cloudflare Pages and Expo projects have no connected
Git repository. No repository EAS workflow configures a deployment on merge.

See the [financial contract](financial-ecosystem-v1.md),
[database cases](../supabase/tests/database/finance-founder-policy.test.sql),
[fixture setup](../scripts/fixtures/finance-preview-fixtures.mjs),
[authenticated batch settlement](../scripts/fixtures/finance-preview-settlements.mjs)
and [draft PR #239](https://github.com/manhtu0407/NestScout-Enterprise/pull/239).

[mfa-source]: https://github.com/supabase/auth/blob/master/internal/api/mfa.go
[issue]: https://github.com/manhtu0407/NestScout-Enterprise/issues/238
