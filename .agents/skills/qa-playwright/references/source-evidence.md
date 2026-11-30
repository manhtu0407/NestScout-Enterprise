# Source evidence: qa-playwright

Reviewed 2026-11-29; provenance re-verified 2026-11-30. Local version 1.0.1; mode **PROJECT_NATIVE** workflow over an
installed third-party tool. No upstream skill text or bundle is copied.

## Upstream identity

- [microsoft/playwright](https://github.com/microsoft/playwright), Apache-2.0.
  Release tag v1.65.1 resolves to `bbd948344ea9a60bf1e6f125c02ca99b2b51593b`,
  which is also the npm `gitHead` of the three installed 1.65.1 packages.
- [microsoft/playwright-cli](https://github.com/microsoft/playwright-cli),
  Apache-2.0. Release tag v0.1.25 resolves to
  `c872a33cec77fa03c28fa7c6d1ad99d15d04ce42`, which is also the npm `gitHead` of
  `@playwright/cli` 0.1.25.
- The default branch head observed during the 2026-11-29 review was
  `dc5f4d5616ab5a28ded12fd7101a4d49bd59a820`. An earlier version of this file
  wrongly recorded it as the v0.1.25 commit. It is two commits after the tag and
  changes only upstream `README.md`, `AGENTS.md` and one workflow. It is not the
  source of the reviewed package and nothing was adopted from it.

Installed: `@playwright/test` 1.65.1 as an exact development dependency, which
locks `playwright` and `playwright-core` at 1.65.1. Their license and notice files
stay in the installed packages. Their registry integrity values match the lockfile
and the packed tarballs that were reviewed, the three packages declare no install
scripts. An `npm audit` comparison is not a code review. On 2026-11-30 the lockfiles
at base `3e9109189d13627fd5c30ee6913bbc978e64fd1b` and at this change reported the
same nine advisory IDs with the same package ranges and install paths, 29 moderate
package entries in total and 20 with development dependencies omitted. The change
adds only the three Playwright lockfile entries, all development entries, and none
is reported. In six runs per unchanged lockfile, the derived `effects` and
`fixAvailable` fields varied, including those of Jest entries, so a difference in
them alone is not an exposure change. The advisories predate this change and remain
open; this change neither fixes nor accepts them.

Reviewed: for both repositories, license identifier, release and tag metadata and
the count of published repository advisories (none on 2026-11-29); the packed npm
tarballs of `@playwright/cli` 0.1.25 and of the three 1.65.1 packages, including the
`@playwright/cli` manifest and entry script; and in the installed
`playwright-core`, the CLI command surface, configuration loading and merging,
session daemon, secret substitution and redaction, browser registry download hosts
and network origin filtering. The repository source trees were not reviewed line by
line.

## Adoption decisions

| Upstream component | Decision | Reason |
| --- | --- | --- |
| `@playwright/test` and its bundled Chromium | Install, pinned | Needed for assertions and repeatable runs |
| Bundled `playwright cli` command | Use through a deny-by-default wrapper | Agent interaction without a second package |
| `@playwright/cli` package | Reject | npm metadata for 0.1.19 to 0.1.25 declares prerelease `playwright` and `playwright-core` (0.1.25: `1.66.0-alpha-2026-11-18`); the packed 0.1.25 entry script spawns `npm view` as an update check unless `CI` or `NO_UPDATE_NOTIFIER` is set |
| Upstream CLI skill and `install --skills` | Reject | Copies skills into agent-specific directories |
| MCP server, browser extension, attach and persistent profiles | Reject | Can reach personal browser state; not needed |
| System Chrome default channel | Override | Sessions use the bundled Chromium |

## Local effects and risk

The browser download writes the host's shared Playwright cache. Guarded sessions
start a detached local daemon and write ignored files under the repository cache
and the user's Playwright daemon directory. The wrapper strips proxy, token and
`PLAYWRIGHT_*` overrides except the browser cache path, forces an isolated profile,
and fails while a personal global CLI configuration exists. The CLI relaxes its own
file-access restriction, so file upload is not an allowed command. The raw CLI
remains installed and is not blocked by the repository; using only the wrapper is a
workflow requirement, not a sandbox.

Secret masking is literal-text matching. In the locked Chromium, request routing did
not intercept redirect hops in a loopback reproduction on 2026-11-30, so
redirect-hop and CLI WebSocket restriction depend on the browser host resolver rule,
which names only the Preview loopback port and the Canary host. The offline smoke
checks the redirect case.

## Update and rollback

An update changes the exact pin, lockfile and browser revision together, re-reads
the command surface and configuration loading, checks the exact `close` replies that
session cleanup depends on against the real command, then reruns guard tests, the offline
smoke and the Canary guest smoke. This package, its scripts, registry entry and
dependency changed across several commits, so reverting only the first one
conflicts. Roll back as described for `engineering-memory`: revert the delivery
commit, or before delivery every non-merge branch commit newest first. Then run
`npm ci --ignore-scripts`. Shared browser caches are not removed automatically.
