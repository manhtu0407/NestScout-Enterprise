# Financial Ecosystem V1

## Founder policy, revision 3

Use the customer-approved booked quote and the latest mutually approved scope
change. An approved work event, given by the customer or by the 48-hour
automatic acceptance, and the completed job state establish completion.
Kael intake, research, pricing, approval, dispatch and booking use their
existing entry points.

| Policy | Revision 3 rule |
| --- | --- |
| Commission | 1,500 basis points of approved labour. VND amounts use integer arithmetic and half-up rounding. Materials carry no commission. |
| Materials | Itemised and approved by the customer before use. From 200,000 VND in total each item needs a receipt photo; the part without one counts as labour. |
| First referred order | 1,499 basis points of labour, taken out of the commission on that order. There is no separate budget. |
| Customer inviter | One 1,000-basis-point entitlement of labour per verified qualifying introduction, also taken out of commission. First-order discounts take precedence. At most one discount per order. |
| Worker inviter | An eligible worker's verified single-level introduction may earn configurable referral points. Referral points do not count as milestone orders. |
| Monthly milestone | 5 orders earn 100,000 VND, 25 earn 300,000, 50 earn 500,000 and 100 earn 1,000,000 cumulatively, per worker per Vietnamese calendar month. An order counts from 150,000 VND of labour, at most two per customer. An aftercare case removes an order only when an operator finds the worker at fault. |
| Commission debt | Separate lots have a 30-calendar-day due date in Asia/Ho_Chi_Minh. Notices at 400,000 VND and at the 500,000 VND limit. The limit warns and lists the worker for Admin; it never blocks new work or cash. |
| Refund | Commission is returned in proportion to the refunded labour. Refunded orders do not count towards milestones. |
| Payment document | Each settled order shows an in-app payment receipt. It is not a tax invoice. |
| Business QR | The payee record exists and stays disabled until the enterprise account is approved. |
| Withdrawal | Positive VND up to verified available balance. The inherited VietQR amount field has 13 digits. The request holds funds and snapshots the verified beneficiary. |

For an approved 1,000,000 VND order with 600,000 VND of labour and 400,000 VND
of evidenced materials:

| Case | Commission | Discount | Customer pays | Worker owes |
| --- | --- | --- | --- | --- |
| No promotion | 90,000 | 0 | 1,000,000 | 90,000 |
| First referred order | 90,000 | 89,940 | 910,060 | 60 |
| Inviter entitlement | 90,000 | 60,000 | 940,000 | 30,000 |
| Materials without receipt photos | 150,000 | 0 | 1,000,000 | 150,000 |

No migration activates revision 3. After the Founder authorizes a target, the
owner inserts one version with that approval as its reference:

```sql
insert into nestscout_private.finance_policy_versions
  (policy_revision, direct_debt_limit, direct_debt_warning_minor, referral_enabled, approval_reference)
values (3, 500000, 400000, true, '<approval reference>');
```

Orders keep the version they were priced with. Revision 2 remains only for
expiring synthetic runs. It charges commission on the approved gross and
requires a cash reservation above the debt limit; it cannot serve real accounts.

## Engineering and operations

Rust calculates cash and QR terms in WebAssembly. The finance Edge function
checks the signed-in user with Auth and sends the policy, terms and amounts
to restricted persistence operations. PostgreSQL binds them to approved order
terms, locks the job and worker account and serializes referral selection.
Cash requires two matching confirmations. The QR adapter uses an opaque
synthetic intent and verifies run, reference, amount, currency and finality.
Ambiguous evidence is retained for review. Duplicate evidence preserves the
first result and method changes cannot post a second settlement.
Scoped Finance Admins review synthetic receipt evidence independently. One
exact, final receipt may settle a signed order after expiry when no competing
positive receipt exists. Partial and conflicting receipts remain pending
after the Admins record their review. The retained evidence never advances the
journal. Expired runs cannot submit or reconcile fresh synthetic evidence.

Workers with outstanding commission in an active synthetic run can open a
separate repayment QR for the exact outstanding amount. The repayment uses
the Worker account lock shared by settlements and withdrawals. The adapter
matches final evidence to the Worker, run, intent, amount and currency.
The transaction posts one receipt and allocates it to the open debt lots.
Duplicate evidence returns the recorded result. The Admin Dashboard lists the
reference, matching status and amounts for recent exceptions. Repayment reduces
receivables and updates the signed balance and cash receipts without adding
gross order value, commission accrual or Worker earnings.

Customers can reserve cash exposure against approved active work. On
checkout, a valid reservation covers the terms it reserved. A later approved
scope change requires a new exposure decision, and QR remains available to
the scoped synthetic customer. Revision 3 needs no reservation. A sign-off window binds the approved terms.
Orders with existing deposit intents or legacy settlements use their existing
workflow.

Worker account screens show earnings, signed and available balances, holds,
debt due dates, monthly progression and withdrawals. The Admin Dashboard
shows database-backed amounts. Synthetic Finance Admins need a current
password session, an explicit grant to the test run and MFA. They see that
run's finance pages. Synthetic withdrawal evidence matches the snapshotted
beneficiary, amount and memo and requires a separate reconciler. Its QR is
labeled and carries no bank transfer instructions. The design has no
automatic outbound payment.

Full synthetic QR refunds require a recorded reason and independently matched
evidence. If the funds remain available and the refund has no paid or redeemed
dependencies, the ledger adds an exact compensating entry. When money has
already been withdrawn, held or used, an entitlement has been reserved, a
reward has accrued, or order proceeds repaid debt, the verified case stays in
manual review. Paid benefits and original postings remain in the audit history.
Refunded orders stop contributing to future milestone progress. A synthetic
refund review binds one immutable amount to the original payment reference.
When a partial QR or direct refund is independently verified, Admin records
an explicit approval reference, rationale, and balanced allocation against
the original settlement. A different Finance Admin reconciles the same
proposal. The accounting entry and reconciliation commit together. Positive
Worker reversals cannot debit held or reserved funds. Adjustments to amounts
already applied to commission debt remain pending if the proposed Worker
reversal touches that debt. A proposing Admin can cancel an unposted
allocation with an audited reason and record a fresh approval. The original
refund evidence and any prior decision remain available in the audit trail.
The review supports one amount per order and a second instalment fails closed.

A direct payment in review accepts fresh exact confirmations from the original
Customer and Worker under an active V2 synthetic policy. The signed order
terms and original evidence stay in place. The order lock serializes the fresh
confirmations, and the second confirmation posts one original-price settlement.
Retrying after a commit returns the recorded state. Rolling back the second
confirmation also rolls back any resulting settlement and reward.
Both original participants must remain in the order's active synthetic run to
confirm cash or post money. An expired run retains its original audit records
and releases its effect on Worker availability.

Provider-backed collections, repayments and refunds and genuine statement
ingestion remain open.

## Founder decisions and V1 limitations

- NestScout has no enterprise bank account yet. Commercial banking stays disabled.
  The QR provider is chosen after the account exists, for compatibility with the
  selected bank. Genuine collection, repayment, refund, payout and statement
  reconciliation are verified later.
- V1 supports one verified refund amount per order. Additional instalments fail
  closed. Independent review, authorized allocation and compensating postings stay.
- Authorized Finance Admins handle insufficient, partial, late or conflicting
  evidence manually. Unresolved evidence stays pending without posting. A signed
  order posts once, only from independently reconciled, unambiguous evidence.
- Native iOS acceptance is the Founder's, through TestFlight after merge.
- Monthly rollover is verified deterministically and locally: the cap holds and
  earned liabilities are preserved. A hosted month boundary is not observed.
- Admin MFA on a shared synthetic identity invalidates sessions across clients; that
  is orchestration of the shared identity, not a Mobile or Kael authentication defect.
- Rust WebAssembly calculates checkout terms and proposes guarded commands.
  PostgreSQL rechecks the supplied basis and bounds against locked state and owns
  journal posting, one-time allocation and monthly accrual. Rust contract vectors
  and pgTAP tests cover the policy values. The Founder manifest governs changes.

## Canary rollout and recovery

1. Record the candidate commit and verify the repository identity before
   remote writes. Replay migrations locally, run database and repository
   verification, and build the locked Rust finance WebAssembly artifact.
2. Check that the target is NestScout-Canary on the Free plan and dry-run the
   exact additive migration list. When the finance Edge source changes, deploy
   it with its WebAssembly from the same source revision and verify registration.
3. Use isolated approved fixture identities and an expiring V2 policy. Record
   what was seeded and verify user interactions independently against the
   journal, evidence and holds. Use sanitized screenshots with the candidate
   SHA and environment.
4. Suspend a run by expiring its V2 policies, revoking Finance Admin grants
   and revoking test sessions. Retain settled and uncertain records. If
   a deployment fails after migration, roll forward with the corrected
   Edge bundle from a verified revision. An Edge rollback must prevent new
   V2 orders and preserve any pending V2 receipts for reconciliation.
   Avoid removing schema or rewriting a posted entry.

## Fixture acceptance

Use `scripts/fixtures/finance-preview-fixtures.mjs` with `local` or
`hosted-canary`, an owned test run ID and a named scenario. Provision the
identities using the repository's test-account lifecycle and activate an
expiring run-scoped finance policy first. Record referral attribution through
the app before seeding referral orders. The harness labels every order and
leaves signature, payment and award records to application commands.

For the milestone scenario, `scripts/fixtures/finance-preview-settlements.mjs`
takes the owned Canary run and inclusive fixture ordinals. It signs with the
synthetic Customer and uses authenticated synthetic QR checkout. Check the
actual Worker and Admin views at each boundary. Fixture-derived work stages
and scripted payments support financial evidence. The genuine Kael journey needs
its own independent application evidence.

See the [policy manifest](../scripts/financial-policy.json) and
[Canary release governance](release-governance.md). Provider implementation
references include the [Supabase API security guide][supabase-api] and
[Supabase TOTP guidance][supabase-mfa].

[supabase-api]: https://supabase.com/docs/guides/api/securing-your-api
[supabase-mfa]: https://supabase.com/docs/guides/auth/auth-mfa/totp
