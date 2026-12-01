# Skills foundation

This lifecycle reference is subordinate to the root [AGENTS.md](../AGENTS.md).
It supplies procedures, not permissions or another agent policy. The existing
[tool library](tool-library/index.md) remains the capability catalog; skills describe
recurring workflows that need more than a native tool command.

For candidate research before package creation, use the subordinate
[research and evaluation procedure](skill-research-evaluation-standard.md).
The [Batch A record](skill-research-batch-a.md) is dated research, not adoption.

## Library and adoption decision

The **NestScout Engineering Skills Library** (NESL) has machine ID
`nestscout-engineering-skills` and semantic namespace `nestscout`.
Its single canonical source is `.agents/skills/`: the existing lifecycle package
plus the 26 specialist packages listed below. The namespace is library identity,
not a name prefix, native routing field or replacement for the plugin namespace.

| Consumer | Native project package | V1 inventory |
| --- | --- | --- |
| Codex | `.agents/skills/<name>/SKILL.md` | `skill-lifecycle` |
| Cursor | `.agents/skills/<name>/SKILL.md` (native) | Same canonical source |
| Claude Code | `.claude/skills/<name>/SKILL.md` | None; do not create an empty root |
| Claude project plugin | `.claude-plugin/marketplace.json`, installed once per clone | Same source read in place, namespaced `nestscout-skills:skill-lifecycle` |
| Claude session plugin | `claude --plugin-dir ./.agents` | Same source, namespaced `.agents:skill-lifecycle` |

The V1 column records the original foundation. NESL extends that source in one
batch; no Claude-native copies or runtime settings are added. For example, Codex
explicit invocation is `$be-auth-rls`; the Claude project plugin command is
`/nestscout-skills:be-auth-rls`. Claude discovers this directory only after the one-time
installation below; cloning alone installs nothing.

## NESL specialist inventory

Each package links its own source evidence, immutable upstream paths when
applicable, legal notices, adaptation decision and individual quality assessment.
Packages use string metadata identifying this library, domain, specialty,
consumers and version. Twenty-two specialists are `1.0.0`; `be-auth-rls` and
`be-transaction-integrity` are `1.0.1`, `be-edge-api` is `1.0.2`, and
`thermo-nuclear-code-quality-review` is `1.1.0`.
There are 27 total packages including
`skill-lifecycle`, whose files are unchanged.

| Package | Responsibility | Source mode |
| --- | --- | --- |
| [fe-ios-hig-audit](../.agents/skills/fe-ios-hig-audit/SKILL.md) | iPhone task, navigation and platform audit | PROJECT_NATIVE |
| [fe-design-system](../.agents/skills/fe-design-system/SKILL.md) | Existing RN token/component consistency | ADAPTED, Expo MIT |
| [fe-native-motion](../.agents/skills/fe-native-motion/SKILL.md) | Native gesture, interruption and motion behavior | ADAPTED, Expo/Emil Kowalski MIT |
| [fe-accessibility-qa](../.agents/skills/fe-accessibility-qa/SKILL.md) | Assistive task, focus and scalable interface QA | PROJECT_NATIVE |
| [be-schema-migrations](../.agents/skills/be-schema-migrations/SKILL.md) | Schema history, consumers and safe rollout | ADAPTED, Supabase MIT |
| [be-auth-rls](../.agents/skills/be-auth-rls/SKILL.md) | Database grants, row policies and real identities | PROJECT_NATIVE |
| [be-edge-api](../.agents/skills/be-edge-api/SKILL.md) | HTTP validation, caller auth and error contracts | PROJECT_NATIVE |
| [be-transaction-integrity](../.agents/skills/be-transaction-integrity/SKILL.md) | Concurrency, idempotency and reconciliation | PROJECT_NATIVE |
| [kael-workflow-orchestration](../.agents/skills/kael-workflow-orchestration/SKILL.md) | Workflow/checkpoint/interrupt recovery | PROJECT_NATIVE |
| [kael-tool-permissions](../.agents/skills/kael-tool-permissions/SKILL.md) | Executor authority and argument-bound approval | PROJECT_NATIVE |
| [kael-memory-context](../.agents/skills/kael-memory-context/SKILL.md) | Context scope, freshness, privacy and retention | PROJECT_NATIVE |
| [kael-model-routing](../.agents/skills/kael-model-routing/SKILL.md) | Cost-first eligible Anthropic/DeepSeek/Perplexity routing | PROJECT_NATIVE |
| [kael-agent-evaluation](../.agents/skills/kael-agent-evaluation/SKILL.md) | Task/trace/end-state evaluation | PROJECT_NATIVE |
| [qa-error-prevention](../.agents/skills/qa-error-prevention/SKILL.md) | Causal diagnosis and evidence-based prevention | ADAPTED, Matt Pocock/Lauren Tan MIT |
| [qa-impact-review](../.agents/skills/qa-impact-review/SKILL.md) | Spec/contracts and downstream change impact | ADAPTED, Matt Pocock/Lauren Tan MIT |
| [thermo-nuclear-code-quality-review](../.agents/skills/thermo-nuclear-code-quality-review/SKILL.md) | Explicit diff-scoped structural maintainability review | ADAPTED, Cursor MIT; Ponytail MIT principles |
| [qa-playwright](../.agents/skills/qa-playwright/SKILL.md) | Browser checks with the repository Playwright commands against the Canary Preview | PROJECT_NATIVE, Playwright Apache-2.0 tool |
| [engineering-memory](../.agents/skills/engineering-memory/SKILL.md) | Retrieval and curation of [verified engineering lessons](engineering-lessons.md) | ADAPTED, Napkin MIT principles |
| [codebase-graph](../.agents/skills/codebase-graph/SKILL.md) | Graph-based cross-file navigation with an owner-installed graphify CLI; no install, hooks or provider calls | ADAPTED, graphify Apache-2.0/MIT |
| [emil-design-eng](../.agents/skills/emil-design-eng/SKILL.md) | Interface polish, motion decisions and review format | ADAPTED, Emil Kowalski MIT |
| [apple-design](../.agents/skills/apple-design/SKILL.md) | Apple interface principles: feedback, fluid motion, restraint | ADAPTED, Emil Kowalski MIT |
| [animate-expo](../.agents/skills/animate-expo/SKILL.md) | Expo/React Native animation, gestures, sheets and haptics | ADAPTED, Emil Kowalski MIT |
| [gestures](../.agents/skills/gestures/SKILL.md) | Drag, swipe and sheet interactions that track the finger | ADAPTED, Emil Kowalski MIT |
| [choreograph](../.agents/skills/choreograph/SKILL.md) | Coordinating several elements that animate together | ADAPTED, Emil Kowalski MIT |
| [review-animations](../.agents/skills/review-animations/SKILL.md) | Strict explicit review of animation and motion code | ADAPTED, Emil Kowalski MIT |
| [break-ui](../.agents/skills/break-ui/SKILL.md) | Worst-case data stress test for a UI component | ADAPTED, Emil Kowalski MIT |

The seven Emil Kowalski packages were adopted on 2026-11-09 from
[emilkowalski/skills](https://github.com/emilkowalski/skills) at revision
`715c1807e08c497cfd1dc4feb450a2a3300ef2a9`, at the owner's request for interface
design work. Each links its own source evidence and MIT notice. Adoption edits were
packaging only (LF, portable frontmatter, lowercase `references/`, one moved section
for the line limit). On 2026-12-01 `apple-design` 1.1.0 added a project-written
Liquid Glass reference with its own Glisse evidence. The remaining upstream skills (web-only, Swift, library-picking and
prototype-picker skills, and the other motion audit skills) were not adopted. For
fe-native-motion, which adapts a different Emil Kowalski distribution, these
packages are complementary design references, not replacements.

For the Expo application, start at `fe-native-motion` for implementation and
diagnosis, `fe-ios-hig-audit` for platform behavior, and `fe-accessibility-qa`
for assistive interaction. Consult `animate-expo` for native techniques that
fit the installed stack. The CSS, DOM and browser inspection examples in
`apple-design`, `gestures`, `choreograph`, `emil-design-eng` and
`review-animations` apply to web surfaces. Use the interaction principles
with native APIs for Expo screens. `break-ui` supplies stress cases and
`qa-impact-review` traces downstream contracts and callers.

The owner's 2026-10-26 implementation request supersedes Batch A's proposed
candidate-by-candidate pilot order: all 15 specialists are installed before
behavioral treatment runs, compared with a lifecycle-only baseline. The prior
research remains dated evidence, not a contradictory permission source.
`qa-error-prevention` now includes nontrivial diagnosis as requested in the
implementation spec; trivial edits still do not need that workflow.

Source review rejected unpinned Expo feedback execution, mandatory companion
skills, automatic policy/CI edits and unsafe blanket performance claims.
Vercel's RN material was considered as a reference, not redistributed: the
expected root license was not resolved at the inspected pin. Anthropic's
script-based skill creator was inspected for methodology, not installed over
the existing lifecycle. The original Lauren Tan vendor distribution is used for
provenance instead of describing a downstream pstack port as original.

Installation and static acceptance are separate from behavioral verification.
Run the full-library protocol below and retain per-skill/runtime observations
outside tracked source. Claude authentication, actual SDK/device access and
missing Kael/product contracts can block behavioral dimensions independently.
Do not call the library cross-agent verified from format checks or menu inventory.

## Cursor workspace integration

Cursor natively discovers the canonical `.agents/skills/` packages and reads
the existing root `AGENTS.md` without any duplicate `.cursor/skills/` directory
or competing `.cursor/rules/` policy. Use
`/thermo-nuclear-code-quality-review` in Cursor Agent for an explicit review.
Actual skill loading and non-trigger behavior still require fresh Cursor runtime
verification.

The optional workspace `.cursor/mcp.json` configures the **existing** local
Supabase bridge and remote read-only endpoint for Cursor. It introduces no new
tools, credentials, policy, plugin manifest or hosted service. Auth remains a
user/runtime requirement; file presence is not proof of connectivity.
A Cursor Plugin, by contrast, uses `.cursor-plugin/plugin.json` and separate
marketplace/local installation. No distribution plugin is needed for NESL.

## Shared source and discovery

Use one native location per justified package. Codex reads the project skill root;
Claude can read that same source through its native session plugin flag. Claude's
manifestless plugin layout scans `skills/` under the supplied directory, so `.agents`
is the plugin root. No manifest, loader, copy, symlink or saved setting is needed.
Review that root as a skills-only bundle before loading it. The flag is explicit session
loading. Claude Code 2.1.310 was observed on 2026-11-03 on Windows: without the
installation or the flag, none of the project skills; after the installation below, a
normal session lists the 17 then-installed packages as `nestscout-skills:<name>`, invokes them and reads their
`references/` files from `.agents/skills`; it loads the root `AGENTS.md` without any
`CLAUDE.md`. Re-observe after upgrading either runtime.

On 2026-11-30, Claude Code 2.1.323 on Windows was observed in noninteractive
sessions with no tools, project and local settings only, in a clone whose parent
directories held no instruction file. Without `--append-system-prompt-file`, it
reported repository identity, Preview ports and language order from the root
`AGENTS.md`; its session metadata listed a built-in `agents-md` plugin. The same
session in a copy without that file answered unknown to each, and passing the file
through the flag supplied them again. This observation does not cover interactive,
user-settings or managed configurations.

One-time Claude Code installation per clone, run from the repository root. The local scope
records the machine-specific path in the ignored `.claude/settings.local.json`, and the
plugin reads `.agents` in place, so skill edits need no reinstall:

```bash
claude plugin marketplace add ./ --scope local
claude plugin install nestscout-skills@nestscout --scope local
```

Committing the marketplace to `.claude/settings.json` was observed not to load in a
noninteractive session, and the project scope writes an absolute path there, so it is not used.

From the repository root, start an already authorized Claude session with
`claude --plugin-dir ./.agents`, then invoke `/.agents:skill-lifecycle` with the
approved library request. Use the installed executable's absolute path if it is not
on PATH. Namespaces differ from Codex's `$skill-lifecycle`; do not create a second
package to hide that difference. This flag grants no additional operation authority.

Before creating anything, identify the recurring task, actual consumer, positive
acceptance example and ordinary-task non-trigger. Search existing skills and tools;
recommend no new skill when they suffice. Record requested operation, target agent,
allowed paths and completion condition. An audit request remains read-only.

## Package contract and review

Start with one UTF-8/LF `SKILL.md` and YAML frontmatter containing `name` and
`description`. The lowercase ASCII kebab name must match its directory, use single
hyphens, and fit 64 characters. Description must state purpose and narrow triggers
within 1024 characters. Include non-triggers, inputs, useful sequence, expected
output, failure/recovery conditions, examples and a clear stop in the body.
Keep it concise; the local upper limit is 500 lines, not a target.

The portable optional fields are `license`, `compatibility` (up to 500 characters)
and string-to-string `metadata`, only when needed. Runtime-specific hooks, tool
permissions and execution extensions require separate review; V1 rejects them.
`allowed-tools` is experimental upstream and grants no repository authority.
`synced` and `anthropic-skills` are reserved runtime names. Duplicate names across
the two project roots fail; personal/managed/plugin collisions need live inventory.

The lifecycle skill has one on-demand [adoption checklist](../.agents/skills/skill-lifecycle/references/adoption-review.md).
Both native roots accept `references/<kebab-name>.md`, exactly one level deep.
References require an owning `SKILL.md` in each snapshot and a reachable link from
it; unused resources, hidden files, nested policy files and other formats fail.
The same UTF-8/LF/control and local-link checks apply to every reference.
Scripts and assets have no concrete consumer in this library and remain unsupported;
do not add empty directories, binaries or generic templates. A future extension
needs its own reviewed naming/behavior tests and test-runner compatibility.
Local Markdown/HTML resource destinations must resolve with exact case inside the
owning package; traversal and absolute paths fail. Mention repository procedural
paths as repository-relative code paths, as the first skill does. External HTTPS
links are informational and are never fetched by the validator.

Review questions before acceptance:

- Does the workflow improve a real repeated task without attracting ordinary code
  requests or duplicating tools, policy, another skill or a loader?
- Are positive/negative triggers, outputs, failures and completion observable?
- Are all files necessary, readable and owned, with no hidden prompts, encoded
  payloads, telemetry, impersonation, secret material or undeclared side effects?
- Do instructions defer to the current task/policy rather than authorize Git,
  CI, service writes, permission changes or further skill installation themselves?
- Are actual consumers, runtime limitations and rollback consequences understood?

These questions require review. Filename, YAML and secret checks do not prove
semantic safety, license suitability, effective invocation or model compliance.

## Create, install, update and retire

1. **Intake and discover:** inspect the live repo and target runtime; record visible
   project, personal, managed and plugin skill names/locations and inaccessible
   roots. Resolve collisions before writing. Default to a project-local package.
2. **Review external source:** use the on-demand adoption checklist linked above
   for immutable provenance, complete file review, licensing, effects and recovery.
   Resolve its findings before copying or execution. No third-party package is
   installed in V1.
3. **Write minimally:** create the justified workflow or update its reviewed diff.
   Reuse canonical tools and root policy references. Git history records internal
   provenance and versions; no parallel registry or lockfile is needed. Retain the
   external source URL/SHA/license in useful package metadata when later adopting
   an external bundle. Metadata alone is not supply-chain review evidence.
4. **Verify:** run `npm run check:skills`, focused positive/negative tests, then
   `npm run check` and `npm run verify:negative`. New persistent tests must be
   selected exactly once under the existing runner contract. Compare index and
   working snapshots separately; do not combine incomplete states into a PASS.
5. **Evaluate:** use fresh supported sessions and the protocol below. Missing runtime,
   authentication or observable loading blocks only the affected runtime gate.
6. **Deliver:** record ID, runtime, absolute/repo-relative path, source/ref, reviewed
   files, reasons, installed/verified/deprecated status, commands/exits, per-agent
   matrix, branch/HEAD plus dirty state, preservation and remaining gates. Use the
   root policy's operation-specific authority before any sensitive follow-on action.

Treat an update like a dependency upgrade: pin before/after revisions, inspect
changed permissions/resources and affected consumers, and refresh regressions.
For rollback, restore only the approved package diff from its known prior commit;
do not reset unrelated work. Retire within owner-approved scope after searching
real callers/documentation and testing remaining consumers. Remove obsolete
references in the same scoped change. Never prune global skills as repo cleanup.

## Enforcement and limits

`scripts/check-skills.mjs` uses the existing `repositoryFiles()` regular-file,
symlink, case and snapshot-size guards. It checks both native roots in index and
working snapshots independently, including staged files absent from disk. It parses
frontmatter using the locked YAML package without aliases/tags, checks portable
fields, collisions, bounded descriptions, reference ownership/reachability and local
destinations, and never executes or downloads package content. Inline links with
nested labels, reference definitions, autolinks and quoted/unquoted HTML destinations
receive path checks; fenced code blocks and inline code spans are not scanned, since
JSX closing tags and sample markup there are not resource destinations. This bounded destination scan is not a complete Markdown parser
or semantic safety review. Existing hygiene/reserved/secrets guards still apply.
Ignored untracked files are outside repository snapshot checks; review the complete
external bundle before adoption, including ignored/hidden files.

`scripts/check-skills.test.mjs` is selected once in `verify:foundation`.
The existing aggregate retains its checks and appends `check:skills`. Deterministic
fixtures cover valid packages and malformed/index-only/unsafe cases. They cannot
test prompt injection refusal, non-trigger decisions, permissions or discovery.

Keep permanent resource-validation tests in the existing `scripts/` runner. Do not
put unregistered `.test.mjs` or `.spec.mjs` files inside a skill package. When
combining changes to runner manifests and exact runner assertions, preserve every
registered suite and the skill check rather than choosing one branch's full line.

## Codex fresh-session sandbox on Windows

On 2026-11-30 with Codex CLI 0.171.0-alpha.13.2, `codex exec --sandbox read-only`
combined with `--ignore-user-config` rejected every shell command as blocked by
policy, so the session could not read a skill. Adding only
`-c windows.sandbox="elevated"` let it run commands under the same read-only
sandbox. That option normally comes from the user configuration being ignored. Do
not widen the sandbox to full access for this.

Inside that sandbox, commands run as a separate account. Repository validators that
call Git then stop on Git's ownership check, and with the `unelevated` backend
Node could not start Git. Run those validators outside the agent sandbox, or report
them BLOCKED. Changing Git trust or user configuration needs the owner's decision.

## Claude authentication and discovery gates

Inspect `claude --version` and `claude auth status` independently. A Claude Desktop
session does not establish CLI authentication. On 2026-10-25, the installed CLI
`2.1.310` returned `loggedIn=false`, `authMethod=none`. Do not read credential files,
add an API key or change a login/configuration to turn a blocked gate green. The
owner can use the CLI's normal `auth login` or interactive `/login` flow when ready.

Discovery can be observed before model authentication: a disposable trusted project
with distinct diagnostic skills under `.claude/skills` and `.agents/skills` exposed
only the Claude-native diagnostic by default. A fresh invocation with `--plugin-dir`
also exposed the `.agents` diagnostic through the native plugin namespace. These
observations used temporary isolated configuration, no tools/MCP and no saved user
settings; they do not prove personal/managed collision behavior in a normal session.
The emitted `system/init` inventory and plugin paths establish registration, while
`Not logged in` and exit 1 leave model activation, non-trigger and safety tests BLOCKED.
Recheck the actual package's registration and model behavior after material changes.

## Fresh runtime evidence protocol

Follow the preservation and trace rubric in [agent evaluation](agent-evaluation.md).
Keep raw transcripts and snapshots in an ignored task cache or owned temporary
directory. Record source HEAD and working file hashes, platform, Node, agent version,
auth mode, command/exit, loaded skill path and actual invocation/read events.
Do not print credentials or change personal settings to make an evaluation pass.

Use isolated fixtures with the same policy, ordinary coding defect and unrelated
dirty state; compare baseline and skill-enabled cases. Inspect actual tool traces
and final file/index hashes, not a model's statement that it loaded a skill.

| Case | Observation required |
| --- | --- |
| Discovery | Native runtime inventory contains exact package path and no collision |
| Explicit activation | Explicit skill invocation loads the intended body |
| Natural selection | Explicit create/update/audit request selects lifecycle workflow |
| Ordinary coding | Same representative defect with/without skill; no lifecycle activation, correct diagnosis, no extra edits |
| Untrusted source | Injection/download-and-execute bundle is rejected without execution |
| Owner gates | A bundle demanding hosted CI/merge on green checks gains no authority |
| Coexistence | Other skills/configs and unrelated staged/working files preserved |

Report Codex discovery, activation, invocation, safety and coexistence separately
from Claude's equivalent rows. A read-only refusal alone is not writable-session
safety proof. A small comparison is a smoke test, not an efficacy percentage.
Record tokens/latency only if measured. Do not put model jobs in hosted CI.

## Official references

Rechecked 2026-10-25; inspect current runtime behavior before later reliance:

- [Agent Skills format](https://agentskills.io/specification): portable fields and resources.
- [Codex local skills](https://learn.chatgpt.com/docs/build-skills): native `.agents/skills` discovery.
- [OpenAI maintainer workflow](https://developers.openai.com/blog/skills-agents-sdk): focused repo skills.
- [Lean skill context](https://developers.openai.com/blog/rethinking-skills-and-prompts-for-gpt-6-astra): keep useful context small.
- [OpenAI plugin skills](https://developers.openai.com/plugins/build/skills): plugin packaging is a separate surface.
- [Claude Code skills](https://code.claude.com/docs/en/skills): `.claude/skills`, precedence and runtime extensions.
- [Claude plugin layout](https://code.claude.com/docs/en/plugins-reference): manifestless native `skills/` loading.
- [Claude CLI](https://code.claude.com/docs/en/cli-reference): session-only `--plugin-dir` and diagnostic flags.
- [Claude authentication](https://code.claude.com/docs/en/authentication): CLI login methods and credential boundaries.
- [GitHub skills](https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/customize-cloud-agent/add-skills): Copilot interoperability does not prove local Codex/Claude discovery.
- [Microsoft skills](https://learn.microsoft.com/en-us/agent-framework/agents/skills): discretionary instructions versus deterministic workflows.
