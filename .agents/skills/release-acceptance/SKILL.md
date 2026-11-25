---
name: release-acceptance
description: Prepare and assess a NestScout candidate using automated tests, direct Preview journeys, candidate-bound evidence and Founder release governance. Use for implementation acceptance and production-readiness review; exclude routine standalone questions.
metadata:
  library: nestscout-engineering-skills
  domain: shared-qa
  specialty: candidate-acceptance
  consumer: codex,claude-code
  version: "1.0.0"
---

# Candidate acceptance

Follow root `AGENTS.md` and `docs/release-governance.md` as the canonical policy
and procedure. Identify the exact source, artifact, scope and verified environment.
Select risk-based automated tests and run them; record commands, counts, failures,
skips and exit codes. Independently operate the application yourself for affected
roles and journeys, observe the results, and capture sanitized evidence. A script,
API response or another agent's review does not replace this interaction.

Use only synthetic accounts in a verified isolated test environment. Check loading,
errors, permissions, persistence and recovery as applicable. Browser evidence is
not native iOS evidence. Separate local results from hosted Canary, mocked from
genuine provider results, and each runtime from its fallback. If any necessary
environment or journey is unavailable, mark that gate BLOCKED or NOT VERIFIED.
For local email accounts, use `npm run test:accounts -- create`, then `provision`
with the returned run ID. Follow the documented cleanup and expiry limits. This
same implementation supports Canary with the `hosted-canary` prefix. Phone OTP,
SMS and Claude runtime acceptance are excluded from PR #201 by the Founder;
synthetic authentication and Codex Canary interaction remain required.

Investigate failures using `qa-error-prevention`, fix the cause and rerun affected
checks and journeys. Assemble and hash candidate-bound evidence using the documented
readiness command. It checks completeness only. Founder approval is independent,
specific to the release and never granted by the implementing agent. Do not deploy
to Production without it. Stop at a blocked gate rather than inventing evidence.

Before delivery, validate the exact proposed commit message with
`node scripts/check-metadata.mjs --commit-msg <message-file>`, commit using that
file, then run `npm run check:metadata` over the complete candidate range before
pushing. Inspect hook activation; absent optional hooks do not waive these checks.
