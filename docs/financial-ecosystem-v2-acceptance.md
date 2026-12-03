# Financial Ecosystem V2 acceptance

This matrix takes the original Financial Ecosystem A01–A25 gate IDs.
Founder Policy V2 replaces the fixed acquisition promotion and the platform
reward budget gates. The issued policy is version 2 and can apply only to
an expiring synthetic run. The monetary warning and ceiling are Canary
values. The SQL test environment is the isolated local stack. Seeded
financial fixtures in tests do not establish a Kael or Preview journey.

| Gate | Implementation | Local verification | Canary Preview | External verification or remaining work |
| --- | --- | --- | --- | --- |
| A01 | Existing Kael routes and legacy settlement kept. V2 adds a signature at final checkout. | Existing workflow and signature suites. | NOT RUN | Genuine end-to-end Kael journey still required. |
| A02 | Dual exact confirmations post the net commission once after signature. | PASS for signed fixture, 100 VND debit and 850,000 VND earnings. | NOT RUN | Live operation is disabled. |
| A03 | Pending and review states hold unmatched or single-sided cash confirmation. | Cash disagreement and single-confirmation SQL cases. | NOT RUN | Live operation is disabled. |
| A04 | Synthetic QR can settle and attach matched evidence. | PASS for signed fixture with 900,000 VND synthetic receipt. | NOT RUN | BLOCKED on enterprise bank and provider. |
| A05 | Journal requires exact final evidence. Replay fingerprint includes finality. | Exact replay, changed finality, wrong actor and partial amount covered. | NOT RUN | Genuine provider signature, late and other mismatch scenarios still need evidence. |
| A06 | A job holds one method. Partial and uncertain evidence remain in review. | Cash-to-QR conflict and partial receipt tested. | NOT RUN | Operator resolution and live late receipt evidence pending. |
| A07 | Per-obligation debt and same-worker credit allocation. | One QR receipt recovers the preceding debt lot. | NOT RUN | Independent multi-lot maturity and standalone debt repayment pending. |
| A08 | Active cash reservation and under-lock exposure check. | Idempotent reservation tested. | NOT RUN | Full threshold and concurrent V2 evidence pending. |
| A09 | Verified beneficiary snapshot and atomic hold with a finance inbox. | V1 regression and V2 authority cases. | NOT RUN | Bank rails remain disconnected. |
| A10 | Worker lock, idempotency key and available-balance recheck. | Stale basis, replay and overspend checked. | NOT RUN | Concurrent V2 withdrawal evidence pending. |
| A11 | Two MFA operators can reconcile a synthetic withdrawal. | Synthetic and legacy evidence cases. | NOT RUN | BLOCKED on enterprise bank and verified real statement. |
| A12 | Uncertain transfer retains the hold and suppresses repeat QR. | Legacy uncertainty and immutable evidence checked. | NOT RUN | Live bank failure or uncertain-transfer evidence pending. |
| A13 | V2 offer revealed to customer after completion signature and selection. | PASS for redacted pre-signature state and 1,499-basis-point final offer. | NOT RUN | Worker referral journey still needs Preview. |
| A14 | Fixed V2 arithmetic for both methods and both subsidies. | Rust reference vectors and SQL journal checks. | NOT RUN | Live collection is disabled. |
| A15 | Customer inviter receives one entitlement only after payment. | PASS for paid generation and 10% redemption. | NOT RUN | Synthetic Preview required. |
| A16 | Verified phone, one attribution, cycle guard, unique reservations and non-stacking selection. | Self and cycle guards plus serial immutable reservations. | NOT RUN | Concurrent referrals and role transition still need direct evidence. |
| A17 | Phone identity and paid event qualify a single-level referral. | Partial. Household similarity is not used to reject an identity. | NOT RUN | Dedicated offline-client and household cases still required. |
| A18 | Separate events, configurable worker points and automatically released monthly awards. | Monthly award increments and order-101 cap covered. | NOT RUN | Worker-referral progress still needs complete acceptance. |
| A19 | V2 removes the platform funding cap gate and retains the worker monthly cap. | Four cumulative thresholds, cap and timezone boundary tested. | NOT RUN | Cross-cycle liability and high-volume concurrency still need evidence. |
| A20 | New orders exclude existing deposits and unresolved cases. | Legacy case suites. | NOT RUN | BLOCKED on repository implementation of compensating entries and refund reconciliation. |
| A21 | Client denies raw finance writes and unrelated reads. Separate run-scoped MFA authority. | Private grants, unrelated customer and Admin authority cases. | NOT RUN | Cross-role UI coverage still required. |
| A22 | Per-order journal stores cash, worker delta, fee and subsidy separately. | Exact integer arithmetic and fixture reconstruction. | NOT RUN | Full journal reconstruction with adjustments and crash/retry still pending. |
| A23 | Admin reports stored ledger, holds, reward liability, referrals and overdue debt. | Database-backed query and authorization exercised. | NOT RUN | Populated Preview and independent hosted readback required. |
| A24 | Existing Customer, Worker and Admin surfaces extended. | Type, lint and application suites. | NOT RUN | Mobile viewport, desktop and native evidence separate. |
| A25 | Additive migration, existing V1 policy compatibility and synthetic-only V2 gate. | Local fresh migration replay and database suite. | NOT RUN | Exact reviewed PR head, hosted CI and Canary readback tracked on PR #239. |

Local SQL evidence is in [V2 scenarios][v2-tests],
[checkout regression][checkout-tests] and [withdrawal regression][withdrawal-tests].
Candidate hashes and environment-specific evidence belong in the
[PR verification record][pr].

[v2-tests]: ../supabase/tests/database/finance-founder-policy.test.sql
[checkout-tests]: ../supabase/tests/database/finance-checkout.test.sql
[withdrawal-tests]: ../supabase/tests/database/finance-withdrawal.test.sql
[pr]: https://github.com/manhtu0407/NestScout-Enterprise/pull/239
