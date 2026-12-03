# Financial Ecosystem V1

## Existing boundaries

The completion event and the persisted `completed` job stage jointly establish
service acceptance. The booked, customer-accepted quote and the latest approved
scope change provide the immutable price source. The existing sign-off prompt
opens after a deposit-backed settlement closes. Its signature remains in that
workflow. For the new prepayment-free path, final checkout opens after service
acceptance and records separate customer and worker payment confirmations.
Orders with existing deposit intents or legacy settlements stay with the
legacy payment and sign-off flow.

The new path uses an integer VND snapshot per job and request. The Rust core
computes half-up 15% commission from the authoritative gross, checks direct debt
exposure and withdrawal availability, and computes incremental funded reward
awards. Supabase Edge executes this core through WebAssembly and verifies the
bearer token with Auth. Service-role RPCs receive the decision basis. PostgreSQL
locks the job, worker account and relevant shared budget before committing,
revalidates the basis and enforces the financial constraints.

## Policy and financial reconciliation

| Policy | Delivery state |
| --- | --- |
| Commission and promotion timing | 15% fixed. Discounts appear only after service acceptance and an atomic reservation. |
| Direct exposure | A versioned ceiling is required. Checkout stays unavailable without an applicable policy. |
| Enterprise QR | Provider, merchant account, callback contract and bank verification await selection. The enterprise method has no live ingress. |
| Referral promotion | Fixed offer, minimum, budget and expiry require a policy version. One attribution and one reservation per customer. |
| Worker rewards | Cycle, eligible order minimum, point rules, tiers, per-worker cap, total budget and share of collected commission require a policy. |
| Customer inviter benefit | Future service-benefit amount, eligibility and expiry await Founder approval and implementation. |
| Withdrawal | Verified beneficiary, approved bank BIN, limits and designated finance authority are required. Paid reconciliation needs statement evidence and an MFA session. Existing independent reconciliation policy still applies. |
| Refunds, late adjustments and legal terms | Provider reconciliation, compensating entries, consumer terms and tax treatment require further policy and implementation. |

For a 400,000 VND approved job with a 20,000 VND test promotion, the
customer pays 380,000 VND and the worker earns 340,000 VND. The direct ledger
records 60,000 VND commission and 20,000 VND subsidy. The worker balance drops
40,000 VND and the enterprise cash entry is zero. The debt is a receivable.
A completed payout subtracts the held amount once and clears the hold.
An uncertain transfer keeps the hold and the payout inbox suppresses another
transfer QR.

Synthetic policy versions match the test-run identity stored by Auth and expire
at a specified time. Synthetic financial data is separately labeled in
checkout and the Canary Admin reporting view. The migrations seed zero policy
versions, funding, bank identifiers, or transactions.

## Rollout and recovery

Build the finance WebAssembly binary from the locked Rust toolchain with the
command in Repository CI. Package it as the Edge Function's static file. Apply
the additive migrations in version order after confirming the target and the
exact migration list. Run local replay, RLS, ownership and tests before Canary.
Keep live policy rows absent until approved rollout. Retain financial history.
To suspend a synthetic run, let its scoped policy expire and revoke its test
sessions. Keep auditable records of completed or uncertain financial effects.
Suspend new live activity with a new disabled policy version under an approved
rollout. Reconcile any existing payment or withdrawal separately.

The mobile changes use the completed-job detail, account settings, and worker
earnings and payout screens. The Admin Dashboard uses its existing commission
and withdrawal sections. Statement entry and the transfer QR stay behind
existing designated Admin, finance operator, finance policy and MFA checks.

Technical sources include the [Supabase API security guide][supabase-api],
[Supabase RLS guide][supabase-rls], and the
[NAPAS QR switching specification][napas-qr].

[supabase-api]: https://supabase.com/docs/guides/api/securing-your-api
[supabase-rls]: https://supabase.com/docs/guides/database/postgres/row-level-security
[napas-qr]: https://www.kiemtrabank.com/documents/QR_Format_T%26C_v1.5.2_EN_102022.pdf
