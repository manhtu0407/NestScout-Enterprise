# Financial Ecosystem V2 acceptance

The original A01–A25 gates apply. Founder Policy V2 supersedes the original
acquisition discount and aggregate reward budget. The closeout keeps the per-worker
1,000,000 VND monthly cap and the requirement for genuine priced work in Kael.

## Layer A · Genuine Kael integration

The 3 December 2026 ICT Canary journey used genuine research, Worker scope
agreement, Customer approval, dispatch, service acceptance and final signature.
The approved price of 150,000 VND produced a 127,515 VND synthetic QR receipt.
Quote and assignment evidence used `6e9e52f564e59931f687bf7df3efa539d014902d`.
Checkout and initial payout used `508dac88d43361bc48cdc1492ab4dbe22cc45a8c`.
The former delivery head was `d2fa46a4b4d620a56dcbaf616709ab79c921f2a8`.

The failed journeys are historical. Their recorded symptoms include pricing evidence
with no qualified overlap, a submitted survey without an approved price and a
Canary candidate HTTP 401 during confirmation after reauthentication. The
commercial pricing tests reproduce rejection at the attestation boundary. The
scheduled recovery tests verify the scoped reconciliation of an approved request
with eligible evidence. A sanitized trail establishes the 401 response. Causal
diagnosis of that historical request remains unverified. The closeout used zero
additional paid provider calls and left the Kael sources unchanged.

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
The final local database suite spans 75 files with 3,211 assertions.

| Gate | Implementation and local evidence | Canary Preview evidence | Remaining verification |
| --- | --- | --- | --- |
| A01 | Existing pricing guard, scheduled quote recovery and signing passed in the local regression suite. | Historical PASS on the genuine 150,000 VND journey. See Layer A for the other attempts. | Historical confirmation 401 root cause and an exact-head paid repeat remain unverified. |
| A02 | Exact independent confirmations post immutable settlement, commission and subsidy once. | PASS. Two fixture cash orders settled after Customer signing and both confirmations. The referred order posted 150,000 VND commission, 149,900 VND subsidy and a 100 VND Worker debit. | Genuine operation gated by Layer C. |
| A03 | Missing confirmation remains pending. Disagreement requires two new exact confirmations. Tests include an unrelated actor, replay and an interrupted transaction. | PASS. A wrong amount entered review. The first fresh confirmation left it pending, and the second settled it. | Multi-actor races on this specific correction route were tested only through local integrity checks. |
| A04 | Synthetic QR accepts matching final evidence. Posting identity and exact amount are covered locally. | PASS in the historical genuine Kael journey and separate fixture checkout and inviter journeys. | Genuine provider evidence is blocked by Layer C. |
| A05 | Replays, amount and finality mismatches, actor isolation and partial receipt review are covered locally. | PASS for the exact synthetic receipt and one posting. Denied evidence paths have local evidence. | Genuine provider callback verification is blocked by Layer C. |
| A06 | Active reservation is released at QR checkout. An exception preserves partial, late or uncertain collection evidence. Direct disagreements have a two-participant correction path. | Historical cash-to-QR evidence and current direct correction PASS. | An outstanding QR exception still needs a verified provider decision. Hosted late and conflicting QR receipts were not exercised. |
| A07 | Local separate maturities, oldest-first allocation, repayment replay and partial evidence were covered. | PASS for Worker QR repayment of 150,100 VND across two lots and resulting account history. | Different due dates and oldest-first ordering were exercised locally. Provider-backed repayment is in Layer C. |
| A08 | Local race admitted one commitment and routed the competitor to QR. | PASS. Customer reserved at projected exposure of 400,000 VND and 500,000 VND. The next order stayed eligible for QR. | Concurrent hosted reservation race and commercial rollout require separate evidence. |
| A09 | Atomic hold and verified beneficiary snapshot are covered locally. | Historical PASS for a 1 VND hold and the populated Admin Inbox. | Live bank evidence is in Layer C. |
| A10 | Local two-session race rejected a stale withdrawal basis. Distinct positive amounts do not share an artificial frequency limit. | Historical one-VND and larger synthetic hold evidence. | Concurrent Browser withdrawals remain unverified. |
| A11 | Only an independently authenticated Admin can close a matching transfer. | Historical PASS for a 1 VND synthetic reconciliation with zero extra fee. | Real payment statement matching is in Layer C. |
| A12 | Uncertain state retains the hold and suppresses a repeated transfer code. Replay preserves the outcome. | Historical PASS for uncertainty, held balance, suppressed code and same-actor denial. | Real bank recovery is in Layer C. |
| A13 | Worker-origin referral uses verified attribution and a paid signed job. Pre-signature checkout redacts the discount. | PASS. Worker code was entered in Preview, checkout displayed 14.99% only after signing, and settlement generated three scoped referral points. | Device acceptance remains unrun. |
| A14 | Rust reference vectors and SQL journal tests cover both methods. | PASS for 14.99% cash and QR, historical QR on a 150,000 VND quote and current 10% inviter QR. | Real receipt totals depend on Layer C. |
| A15 | Verified payment generates one entitlement, consumed once at signed checkout. | PASS. A distinct order redeemed the 10% benefit. The next signed checkout showed the full amount. | Native device acceptance remains unrun. |
| A16 | Local tests cover self-referral, duplicate claim, cycles and non-stacking. | PASS for same-account refusal and single redemption using distinct scoped actors. | Concurrent referral abuse, parity for role transitions and collusion scenarios remain unverified. |
| A17 | Verified identity and a settled in-app source qualify the referral. Device or household data does not automatically disqualify it. | PASS for a distinct synthetic Worker introduction. | A same-household/off-platform-client workflow was not verified separately. |
| A18 | Worker points and eligible order count are independent. Local replay and money caps passed. | PASS at 4/5, 24/25, 49/50, 99/100 and 100/101 using fixture postings and actual Worker and Admin Preview. | Exact-head genuine order volume is outside this fixture verification. |
| A19 | Local prior-cycle fixture preserves the signed balance and resets current progress. Per-worker cap held at 1,000,000 VND. | PASS for the 100-to-101 cap and Admin amounts. | A real hosted month transition and cross-Worker award race remain unverified. |
| A20 | Full unencumbered QR evidence posts one compensating entry. Partial and direct evidence is amount-bound and sent to manual review where allocation requires approval. Local replay and conflicting amount checks passed. | PASS for a 200,000 VND full QR compensating entry and manual 30,000 VND partial QR and 100,000 VND direct refunds. Historical withdrawn-funds refund remained in review. | Settlement of manual commercial allocations and multiple instalments for one refund order remain open. Live evidence is in Layer C. |
| A21 | Database grant tests cover private writes, authorized functions and unrelated participants. | PASS for separate synthetic identities, scoped Admin MFA and refusal of same-actor verification. | Additional cross-run and role-transition coverage remains open. |
| A22 | Cash reconciliation rollback, retry and independent ledger reconstruction passed locally. Journal, payments, debt repayment and adjustments are distinct. | PASS. Independent totals rebuilt 2,703,000 VND and 1,700,000 VND signed balances. Replaying the last two reward payments preserved the award total. | Hosted interrupted execution was not forced. |
| A23 | Admin totals read committed financial sources. Local amount, scope and payout checks passed. | PASS for live test-run receivables, refund queue, reward cost at every boundary and historical withdrawal notices. | External operational totals depend on Layer C. |
| A24 | Mobile tests and Admin type, lint and build require the existing application surfaces. | PASS for exercised mobile-sized Customer/Worker and desktop/mobile-sized Admin Preview. | Native device acceptance remains unrun. |
| A25 | Additive replay and repository verification preserve existing data and gates. | PASS for readback of the isolated migrations and scoped closure. | Exact-head Hosted CI is linked from the draft PR. |

## Layer C · Live banking

Real collection, repayment, refunds and payouts remain disabled. Enterprise
bank selection, provider selection and genuine operational payment, refund and
statement evidence are external dependencies. The closeout fixtures post only
synthetic V2 entries in their expiring Canary or local policy scope.

See the [financial contract](financial-ecosystem-v1.md),
[database cases](../supabase/tests/database/finance-founder-policy.test.sql),
[fixture setup](../scripts/fixtures/finance-preview-fixtures.mjs),
[authenticated batch settlement](../scripts/fixtures/finance-preview-settlements.mjs)
and [draft PR #239](https://github.com/manhtu0407/NestScout-Enterprise/pull/239).
