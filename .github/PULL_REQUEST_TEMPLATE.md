# Pull request

## Problem and resulting behavior

Describe the problem, who it affects, and the behavior after this change.

Closes #<!-- issue number -->

## Release note

For a `feat` or `fix`, put one line per user-visible change in the squash commit body, or
`Release-Note: none` when app users see nothing new. The line is shown in the app as written:
`Release-Note: Thêm …`, `Sửa lỗi …` or `Cải thiện …`, at most 60 characters. See the
[rules](../docs/development-guide.md#app-version-and-release-notes).

## Verification

- [ ] Repository identity verified; target is `manhtu0407/NestScout-Enterprise`.
- [ ] `npm run check` completed; evidence or exact blocker is included below.
- [ ] `npm run verify:negative` completed for tooling/workflow changes.
- [ ] Relevant application tests ran, or WAITING FOR STACK is explained.
- [ ] No credentials, signing files, private logs, or unrelated changes are included.

Record the tested commit, commands, results, and any unverified behavior.

For each applicable gate, record PASS, FAIL, BLOCKED, or NOT RUN with evidence.
Include the exact tested head and current main comparison. For hosted evidence,
include the environment, serving endpoint, deployed runtime identity, and
artifact digest where applicable. Refresh evidence after relevant changes.

| Gate | Status and evidence |
| --- | --- |
| Local engineering verification | |
| Hosted CI on the tested head | |
| Hosted runtime verification | |
| Guarded browser automation | |
| Direct interactive Preview | |
| Founder acceptance | |
| Native TestFlight | |
| Synthetic resource cleanup | |

List open mandatory scenarios and blockers. A passing CI run or an evidence
manifest cannot establish direct interaction, Founder acceptance, or native
acceptance. Record merge approval and Production release approval separately
when the Founder supplies them.

## Risk and rollback

Describe the material risk, compatibility/migration impact, and revert procedure.
For repository settings, record before/after values and how to restore them.

## Review

- [ ] Owner reviewed the latest diff and check results before deciding to merge.

This checklist alone does not enforce review or status checks; branch rules must be
configured separately. Public repository visibility does not enable those rules automatically.
