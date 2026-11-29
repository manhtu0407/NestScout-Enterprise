# Source evidence: qa-playwright

Reviewed 2026-11-29. Local version 1.0.0; mode **PROJECT_NATIVE** workflow over an
installed third-party tool. No upstream skill text or bundle is copied.

## Upstream identity

- [microsoft/playwright](https://github.com/microsoft/playwright), release v1.65.1,
  commit `bbd948344ea9a60bf1e6f125c02ca99b2b51593b`, Apache-2.0.
- [microsoft/playwright-cli](https://github.com/microsoft/playwright-cli), v0.1.25,
  commit `dc5f4d5616ab5a28ded12fd7101a4d49bd59a820`, Apache-2.0.

Installed: `@playwright/test` 1.65.1 as an exact development dependency, which
locks `playwright` and `playwright-core` at 1.65.1. Their license and notice files
stay in the installed packages. The registry integrity values matched the lockfile,
the three packages declared no install scripts, and the repository's npm audit
counts did not change with the install. An audit count is not a code review.

Reviewed: both repositories' README, license and published advisories; the packed
release packages; and in the installed `playwright-core`, the CLI command surface,
configuration loading and merging, session daemon, secret substitution and
redaction, browser registry download hosts and network origin filtering.

## Adoption decisions

| Upstream component | Decision | Reason |
| --- | --- | --- |
| `@playwright/test` and its bundled Chromium | Install, pinned | Needed for assertions and repeatable runs |
| Bundled `playwright cli` command | Use through a deny-by-default wrapper | Agent interaction without a second package |
| `@playwright/cli` package | Reject | Reviewed releases 0.1.19 to 0.1.25 depend on a prerelease `playwright-core` and add a background update check |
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

Secret masking is literal-text matching. WebSocket restriction in CLI sessions
depends on the browser host resolver rule.

## Update and rollback

An update changes the exact pin, lockfile and browser revision together, re-reads
the command surface and configuration loading, then reruns guard tests, the offline
smoke and the Canary guest smoke. To roll back, revert the commit that added this
package, its scripts, registry entry and dependency, then run
`npm ci --ignore-scripts`. Shared browser caches are not removed automatically.
