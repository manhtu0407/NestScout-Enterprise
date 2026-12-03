# Financial Ecosystem V2 acceptance

This matrix uses the original A01–A25 gate IDs. Founder Policy V2 replaces
the original fixed acquisition discount and the aggregate reward budget.
The final local database suite exercised 3,187 assertions. Its Founder Policy V2
scenarios include 101 distinct signed and verified synthetic orders in one
month. That is local fixture evidence. The Canary exercise used ordinary
authenticated Preview interactions for market research, Worker scope
agreement, Customer approval, dispatch, completion, signature, QR and
withdrawal. Its test identities, verified phone prerequisites and payout
destination were scoped synthetic setup.

| Gate | Implementation | Local verification | Canary Preview | External verification or remaining work |
| --- | --- | --- | --- | --- |
| A01 | Existing Kael workflow serves the approved quote and completion. | Workflow and legacy sign-off suites passed. | PASS for one complete 150,000 VND Kael journey. Three other journeys produced no additional attested quote. One submitted a survey request and another reproduced a confirmation session error. | The additional journeys still need an eligible approved quote. |
| A02 | Dual exact confirmations post the commission once after signing. | PASS for signed cash fixture with 100 VND net debit and 850,000 VND earnings. | PARTIAL. Cash exposure reserved before work. No verified cash settlement in Preview. | Live operation is disabled. |
| A03 | Cash stays pending or enters review on missing or differing confirmations. | Cash disagreement and single-confirmation scenarios passed. | NOT RUN | Denied-path Preview still required. |
| A04 | Synthetic QR posts only exact, matched final evidence. | PASS for signed fixture and one QR posting. | PASS. A 127,515 VND receipt credited 127,500 VND to the Worker. | BLOCKED for real collection on enterprise bank and provider. |
| A05 | Evidence derives from an authenticated adapter. The event fingerprint includes finality. | Exact replay, changed finality, wrong actor and partial receipt covered. | PARTIAL. One exact receipt and one journal entry verified. | Genuine provider authentication and remaining mismatch cases need evidence. |
| A06 | Each job has one payment method. Partial, uncertain and late evidence is retained for review. | Cash-to-QR method conflict and partial receipt tested. | PARTIAL. Reserved cash exposure released when the Customer chose QR. | Exception resolution and live late receipts pending. |
| A07 | Separate debt lots, oldest-first order credits and an isolated standalone repayment intent. | Two distinct maturities, oldest-first recovery, a verified two-lot standalone receipt, replay and partial evidence covered. | NOT RUN | Standalone repayment Preview needs an eligible Worker with debt. Provider-backed repayment needs genuine operational evidence. |
| A08 | Active cash reservation and an under-lock exposure check. | Idempotent reservation and the 400,000/500,000 VND thresholds checked locally. Two concurrent commitments yielded one cash reservation and one QR-only eligibility result. | PARTIAL. Cash reserved against genuine assigned work before completion. | Concurrent hosted acceptance remains pending. |
| A09 | Available balance, immutable beneficiary snapshot, atomic hold and Admin inbox. | V2 one-VND hold and legacy verified beneficiary tests passed. | PASS. A 1 VND hold dropped available balance to 127,499 VND and appeared in the Admin inbox. | Live bank rails remain disconnected. |
| A10 | Worker lock, idempotency key and current available-balance recheck. | Two separate 1 VND holds, stale basis, replay and overspend covered. A separate local race admitted one of two competing withdrawals. | PARTIAL. One actual Worker request posted one hold. | Concurrent V2 browser acceptance remains. |
| A11 | Two MFA operators can reconcile an isolated synthetic withdrawal. | Synthetic separation and exact evidence tests passed. | PASS. Reconciliation required a second operator and debited 1 VND once. | BLOCKED on genuine bank and verified operational statement. |
| A12 | Uncertain transfer retains the hold and hides its transfer QR. | Uncertainty, re-entry and immutable evidence covered. | PASS for uncertain hold, suppressed QR and same-actor denial. | Live bank failure/restart acceptance pending. |
| A13 | Discount is revealed to the Customer after service completion and signature. | Pre-signature redaction and the 1,499-basis-point final offer passed. | PASS for viewer timing and amounts. | A Worker-origin referral journey remains separate. |
| A14 | Fixed V2 arithmetic for both methods and subsidies. | Rust reference vectors and SQL journal checks passed. | PARTIAL. QR showed 22,485 VND discount on 150,000 VND gross. | Cash and inviter redemption Preview remain. |
| A15 | One inviter entitlement is issued after the introduced Customer pays. | Issuance and 10% redemption tested. | PARTIAL. Authoritative readback showed one entitlement with no redemption. | The inviter needs a valid subsequent attested order. |
| A16 | Verified identity, single attribution, cycle guard and non-stacking selection. | Self, cycle and serial immutable-reservation checks passed. | PARTIAL. One attributed Customer produced one entitlement. | Concurrent referrals, role changes and broader abuse cases need evidence. |
| A17 | Single-level referral qualification uses verified identity and a paid event. | Device or household similarity is not used as a hard exclusion. | NOT RUN | Offline-client and same-household scenarios remain. |
| A18 | Separate Worker referral events and exactly-once monthly increments. | All four monetary increments and the order-101 cap passed. | PARTIAL. Worker progress showed one verified order. | Worker referral qualification and all four Canary milestones remain. |
| A19 | V2 retains the 1,000,000 VND worker monthly cap without an aggregate accrual ceiling. | Increment, cap and local timezone boundary tested. | PARTIAL. Worker progress and reward liability fields rendered. | Cross-cycle liabilities and high-volume concurrency need evidence. |
| A20 | Full synthetic QR refunds use independent evidence, an append-only compensating entry and manual review when prior money or benefits were used. | Wrong evidence and same-actor denial, exact compensation, replay, preserved original entries and manual review passed. | PARTIAL. Two scoped Admin sessions verified the original QR refund. The first operator was denied and independent verification sent it to manual review. | Canary compensating posting on a fresh eligible order, partial and direct refunds, and operational bank evidence remain open. |
| A21 | Private finance grants and run-scoped Admin MFA check actor authority. | Private grant, unrelated Customer and Finance Admin authorization checked. | PASS for scoped Admin sign-in, isolation of roles and denial of same-actor payout reconciliation. | Further cross-run and role-transition tests remain. |
| A22 | Journal exposes fee, subsidy, cash and signed balance separately, with a distinct refund adjustment. | Integer arithmetic, repayment and exact compensating postings passed. | PARTIAL. One matched QR plus one paid withdrawal rebuilt the 127,499 VND balance exactly. | Crash recovery and hosted adjustment reconstruction remain. |
| A23 | Admin reads the ledger, pending holds, rewards, referral count and overdue debt. | Query totals and authority covered. | PASS for populated dashboard, 1 VND inbox item, QR and reconciliation. | Real banking metrics remain disabled. |
| A24 | Current Customer and Worker surfaces and the existing Admin Dashboard are used. | Type, lint and relevant component tests passed. | PASS for the exercised mobile-sized and desktop web flows. | Native acceptance and outstanding journeys remain. |
| A25 | Additive migrations, legacy compatibility and a synthetic-only V2 gate. | Local replay, schema lint and types passed. | PASS for Canary migration and Edge readback. | Exact-head Hosted CI is tracked in the PR verification record. |

## Canary evidence

The 3 December 2026 ICT run used NestScout-Canary. Kael quote and assignment
evidence used `6e9e52f564e59931f687bf7df3efa539d014902d`.
Signed checkout, QR and initial withdrawal evidence used
`508dac88d43361bc48cdc1492ab4dbe22cc45a8c`. The later mobile withdrawal update
has separate component coverage for the refreshed available amount and the
zero-balance state. The standalone debt repayment migration and updated
finance Edge were deployed from `1050ffc1fe87b6c06fa35a44cdf30ee8fa1b603d`.
The scoped Admin refund journey used `de5d61b8194c60586edbe0c8f6c5384427882606`.

Screenshots include the pre-payment signature, labeled QR and receipt,
Worker hold, Admin notification and transfer code, uncertain hold, second
operator reconciliation, refund review and populated finance summary. The evidence
packet and independent readback are held privately. The PR records
Hosted CI and the exact delivery head.

[v2-tests]: ../supabase/tests/database/finance-founder-policy.test.sql
[checkout-tests]: ../supabase/tests/database/finance-checkout.test.sql
[withdrawal-tests]: ../supabase/tests/database/finance-withdrawal.test.sql
[pr]: https://github.com/manhtu0407/NestScout-Enterprise/pull/239

See [V2 tests][v2-tests], the [checkout regression][checkout-tests],
the [withdrawal regression][withdrawal-tests] and the [PR verification record][pr].
