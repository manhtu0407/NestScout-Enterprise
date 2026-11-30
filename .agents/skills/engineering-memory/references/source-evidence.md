# Source evidence: engineering-memory

Reviewed 2026-11-29. Local version 1.0.1; adoption mode **ADAPTED** knowledge
curation principles. No upstream plugin or file is installed.

## Source identity and reviewed files

- Origin: [blader/napkin](https://github.com/blader/napkin) at commit
  `27fa60a895de4383b26a539136bc983155cb979c`. The repository had no release tags and
  the commit was unsigned.
- License: MIT, notice below.
- Complete tree inspected: `SKILL.md`, `README.md` and `LICENSE`. No scripts,
  hooks, dependencies, network calls or published advisories were found.

## Adaptation and risk

| Upstream principle | Decision |
| --- | --- |
| Curated runbook instead of a session log | Adopted |
| Explicit corrective action per item | Adopted as the Action field |
| Merge duplicates and remove stale entries | Adopted, plus retirement with a reason |
| Bounded size and inclusion filter | Adopted, plus a required evidence anchor |
| Activate every session and curate on every read | Rejected: unconditional trigger and churn |
| Apply silently without saying so | Rejected: use must be visible and verifiable |
| Store user directives and follow them exactly | Rejected: memory is not an authority channel |
| Agent-specific `.claude/napkin.md` | Rejected: would split memory between agents |
| Global installation into personal agent directories | Rejected |

The local format, validator, staleness report and tests are NestScout work.
Remaining risk: pattern checks miss paraphrased sensitive or authority-changing
text, and a plausible but wrong cause can pass them. Review stays necessary.
Version 1.0.1 adds a claim-by-claim evidence step after a 2026-11-30 revalidation:
one seeded lesson had no evidence another agent could reach and was removed, and
another stated a failure that a replay of the earlier code did not reproduce.

## Update and rollback

Re-read the upstream tree at a new immutable commit before adopting anything else.
This package, the lessons document, the checker and its tests changed across several
commits, so reverting only the first one conflicts. After delivery, revert the
delivery commit as a whole, with `git revert -m 1` for a merge commit. Before
delivery, revert every non-merge commit of the branch, newest first, and keep the
merge from `main`.

## Original legal notice

```text
MIT License

Copyright (c) 2026 blader

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
