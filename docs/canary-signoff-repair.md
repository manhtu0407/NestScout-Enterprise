# Canary Completion Signoff migration provenance

Hosted Canary applied Completion Signoff during synchronization on 2 December
2026. The earlier standalone repair candidate was superseded. The repository
source is [the canonical signoff migration][signoff], introduced in
`292bb01c3dc7dc990f9bb610afaf40064f14049f` (PR #219).

| Environment | Recorded version | Recorded statements | History digest (MD5) |
| --- | --- | ---: | --- |
| Hosted Production | `20261201152653_add_job_completion_signoff` | 1 | `693279cc51d8cd4563a01a801acd8dec` |
| Hosted Canary | `20261211090000_add_job_completion_signoff` | 29 | `bf0d2275a0ba4688c7aee7a471a0a9f6` |

The history digest hashes the recorded statements joined with a single newline.
Production's recorded statement matched the canonical repository SQL during
the synchronization comparison. The Canary execution artifact began with that
canonical SQL and appended the erasure-function correction that preserves
Canary's finite Auth ban (`9999-12-31 23:59:59+00`). The reviewed artifact was
archived as `sync-atomic-canonical-plus-correction.sql` with SHA-256
`9d1b0d5c53ed619db39da5fbbda98d12a3566c3f292a34965f1bc8d15a9605b5`.

The supported Supabase CLI recorded the actual combined payload as one
migration in the isolated Canary-native workspace, using the fetched Canary
history to select the single intended version. Local verification covered
atomic rollback with an injected failure, finite-ban preservation, the recorded
history, a subsequent migration run with no replay, and 73 signoff assertions.
Hosted readback confirmed the signoff table, public RPCs, settlement triggers,
signature notification kind, authenticated-only signoff RPC access, and
signature handling during export and erasure. The follow-up Canary-native dry
run reported no pending migrations. The signoff and export behavior matched
the sampled Production definitions. The erasure function intentionally retains
the respective Auth ban semantics.

The canonical repository migration and both Hosted history records are immutable
provenance. For any future authorized Hosted operation, use the target's own
fetched migration history, verify the statement digest, and check the exact
pending sequence. Replaying the canonical file on Canary would overwrite the
finite-ban correction. Production's recorded version also differs from the
repository filename and requires an independently qualified deployment sequence.

The later [scheduled quote recovery migration][quote] is separate. Canary
recorded it as `20261211100000_recover_kael_evidence_quote_after_scheduled_submit`
with history digest `478e3d9642cbb33b2bdb8af108e6d8e0`. Completion Signoff still
opens only on a closed settlement. The synthetic acceptance verified work
completion and aftercare while the financial prerequisites remained disabled.

[signoff]: ../supabase/migrations/20261211090000_add_job_completion_signoff.sql
[quote]: ../supabase/migrations/20261211100000_recover_kael_evidence_quote_after_scheduled_submit.sql
