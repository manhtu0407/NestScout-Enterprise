# Source evidence: thermo-nuclear-code-quality-review

Base rubric reviewed 2026-10-26; local limits updated 2026-11-29. Local version
1.1.0; adoption mode **ADAPTED**.

## Source identity and reviewed files

- Origin: Cursor, `cursor/plugins`, `cursor-team-kit`.
- Immutable revision: `99b609a72323b70204eab407c622f436e858e112`.
- Original source:
  [SKILL.md](https://github.com/cursor/plugins/blob/99b609a72323b70204eab407c622f436e858e112/cursor-team-kit/skills/thermo-nuclear-code-quality-review/SKILL.md).
- License:
  [cursor-team-kit/LICENSE](https://github.com/cursor/plugins/blob/99b609a72323b70204eab407c622f436e858e112/cursor-team-kit/LICENSE), MIT.
- Source's latest selected-file edit reviewed: 2026-05-28, commit
  `6e3d2ea56d7d446b955eaae6ac4c8eef8bf504cf`.
- Full upstream scope inspected: the selected `SKILL.md` and
  `cursor-team-kit/LICENSE`. The upstream plugin's other agents, rules,
  scripts and commands are **not** installed.

## Adaptation and risk

Preserve the upstream maintainability rubric and recommendations. Add only a
NestScout-specific review boundary, task-scoped activation, and portable NESL
metadata. Remove the upstream Cursor-specific frontmatter field
`disable-model-invocation: true` because the local shared-skills validator
rejects runtime extensions. This means the upstream's explicit-only runtime
mechanism is **not** claimed; selection and non-trigger require live testing.

The skill has no scripts, binaries, hooks, hidden network requests, credential
requirements or code execution by itself. It may recommend sweeping refactors;
these remain suggestions, never independent permission to make changes.
Root `AGENTS.md` and owner authorization govern actions. Cursor supports
native project discovery from `.agents/skills/`; no skill copy, symlink or
additional plugin installation is required. The project's
`.cursor/mcp.json` is MCP configuration, not a Cursor Plugin manifest.

Runtime checks for Codex, Claude Code and Cursor (explicit activation, ordinary
task non-trigger and actual review quality) are not established by source
inspection. Recheck on each target runtime before claiming compatibility.
Retain this immutable upstream pin and the prior local revision for updates
and rollback.

## Selective knowledge from Ponytail

- Origin: [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail),
  v5.3.3, commit `7801d061243d7b753bad0e0b3c057cd250b11755`, MIT, notice below.
- Reviewed for knowledge: `skills/ponytail/SKILL.md`,
  `skills/ponytail-review/SKILL.md` and `LICENSE`. The hooks and packaging were
  inspected for the rejection decision. Nothing is installed and no upstream file is
  copied; the three local limits are NestScout wording of the principles.

| Upstream principle | Existing coverage | Remaining gap | Decision |
| --- | --- | --- | --- |
| Skip what nobody asked for; no speculative abstraction | AGENTS.md Simplicity | None | No change |
| Reuse repository code; no needless wrappers | AGENTS.md and rubric rules 4 and 6 | None | No change |
| Prefer standard library, platform or installed dependency | Not stated | Yes | Adopted with a repository-convention limit |
| Read callers; fix the cause in shared code | AGENTS.md investigation steps | None | No change |
| Readability over line count | AGENTS.md Simplicity | None | No change |
| Never cut validation, data safety, security, accessibility | AGENTS.md preserves invariants; the rubric's deletion push did not name them | Yes | Adopted and extended |
| Confirm code is unused before reporting | Not stated for deletion findings | Yes | Adopted and extended |
| Concrete failing case per finding | Scope section already requires a concrete reason | None | No change |
| Small check for non-trivial logic | AGENTS.md verification rules | None | No change |

Rejected: the full plugin; session, subagent and prompt hooks; the detached mode
tracker and personal configuration writes; the cost ledger and optional webhook;
Lite, Full and Ultra modes; always-on activation; automatic rewriting; separate
instruction files and agents; `shortcut:` source comments, which the zero-comment
policy forbids; and a removed-line-count score. Upstream text grants no authority.
To roll back this section, restore version 1.0.0 of this package from Git.

```text
MIT License

Copyright (c) 2026 DietrichGebert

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

## Original legal notice

```text
MIT License

Copyright (c) 2026 Cursor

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
