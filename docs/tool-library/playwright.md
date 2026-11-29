# Playwright

Tier B project-local browser automation for the web Preview, shared by Claude Code
and Codex. Triggers: web UI behavior, browser reproduction, repeatable browser E2E,
screenshot evidence. It does not cover native iOS, TestFlight or device behavior.

## Provenance and selection

[microsoft/playwright](https://github.com/microsoft/playwright), Apache-2.0. The
exact pin is `@playwright/test` in `package.json` and its lockfile; the bundled
Chromium revision comes from the locked `playwright-core`.

The agent browser interface is the `playwright cli` command already bundled in
`playwright-core`. The separate `@playwright/cli` package is not installed: the
releases reviewed on 2026-11-29 depended on a prerelease `playwright-core` and added
a background update check. No global Playwright, MCP server, browser extension or
upstream skill bundle is installed. Do not run upstream `install --skills`.

## Bootstrap and discovery

```sh
npm ci --ignore-scripts
npm run playwright:install
npm run playwright:version
npm run tools:doctor -- --tool playwright
node node_modules/playwright-core/cli.js cli --help
```

`playwright:install` downloads only the bundled Chromium and its helpers into the
Playwright browser cache of the host. The download uses the network and disk, and
the cache is shared by every checkout on the host. The child process receives a
minimal environment plus `PLAYWRIGHT_BROWSERS_PATH`, so download-host and proxy
overrides are not inherited. Hosted CI does not install a browser.

## Offline smoke

`npm run playwright:smoke` serves a synthetic loopback page, proves a fixture host
is reachable without the guard and blocked with it, checks the request guard, drives
a click with a real assertion and writes a screenshot. It contacts no NestScout
service.

## Guarded agent sessions

Agents drive the application only through the repository wrapper. The raw CLI
defaults to the installed system Chrome, merges personal and environment
configuration, and offers attach, persistent profile, storage and script commands.

Start the existing Canary Preview first on a free port of 8086 or above
(`npm run preview:canary -- <port>`), then:

```sh
npm run playwright:session -- claude <task> guest open <port>
npm run playwright:session -- claude <task> guest snapshot
npm run playwright:session -- claude <task> guest click <ref>
npm run playwright:session -- claude <task> guest screenshot --filename=entry.png
npm run playwright:session -- claude <task> guest close
```

The first argument is `claude` or `codex`; the role is `guest`, `customer`,
`worker` or `operator`. Each combination is a separate isolated browser session.
Allowed commands are listed in `interactionRules` in
[playwright-session.mjs](../../scripts/playwright-session.mjs); every other command
and option is rejected.

`open` fails unless the served bundle declares the `hosted-canary` target and the
approved Canary origin, with no Production reference. Port 8085 and ports below 8086
are rejected. The browser resolves only `localhost` and the Canary host, and uses no
proxy. HTTP requests are additionally limited to the Preview and Canary origins.
`open` also fails while a personal `~/.playwright/cli.config.json` exists; report
that conflict instead of editing the file.

### Synthetic sign-in

Entering a password is governed first by the runtime safety rules of the agent that
would type it. The Preview is served from localhost, but the credentials travel to
the hosted Canary backend. An agent whose rules prohibit typing passwords for a
hosted backend must stop before this step, report it as NOT RUN and leave sign-in to
a human. Masking and task authority do not change such a rule.

Where sign-in is permitted, create and provision a run with the existing
[synthetic account lifecycle](../release-governance.md), open the session with that
run, and fill fields by secret name:

```sh
npm run playwright:session -- claude <task> customer open <port> --run=<run-id>
npm run playwright:session -- claude <task> customer fill <ref> NS_EMAIL
npm run playwright:session -- claude <task> customer fill <ref> NS_PASSWORD
```

The CLI substitutes the value inside the browser process and masks it as a secret
placeholder in its responses. The value is held in the ignored session directory
until `close`. Masking is literal-text matching and is not proof against every
encoding, so keep screenshots and snapshots private. `close` does not delete the
accounts: run the lifecycle `cleanup` for the run and verify it.

## Canary end-to-end smoke

```sh
npm run playwright:e2e:canary -- guest
npm run playwright:e2e:canary -- authenticated
```

The smoke owns its Preview on port 8095, or on a port given as the second argument.
Both modes verify the served backend, load the application, navigate through the UI
to email sign-in, confirm that an in-page request to Production is blocked, check
that application traffic stayed on the Preview and Canary origins, write
screenshots and stop the Preview.

`guest` creates no account and enters no credential. `authenticated` additionally
creates and provisions a synthetic run, signs in as its customer through the real
UI, checks the signed-in account screen, then deletes the run and verifies that it
is absent, including after a failure. It mutates only its own synthetic rows, so it
is for a person, or an agent permitted to enter those credentials. If cleanup is
reported as failed, run the named `test:accounts:canary` cleanup.

Neither mode is part of `npm run check` or hosted CI.

## Evidence kinds

| Evidence | Proves | Does not prove |
| --- | --- | --- |
| `playwright:smoke` | Pinned browser launches and the guard blocks | Application behavior |
| `playwright:e2e:canary` | Only the scripted web flow of the mode that ran | Unscripted flows, the other mode, native behavior |
| Guarded agent session | What that agent observed and did | Another agent's acceptance |
| Direct Codex Preview acceptance | Codex's own independent web check | Founder review |
| Native iOS or TestFlight run | Native behavior on that build | Not provided by Playwright |

Browser results never replace one another, and a direct API call never replaces a
required UI step.

## Diagnostics, cleanup and limits

Missing browser: run `playwright:install`. Version mismatch: reinstall from the
lockfile. Blocked backend verification: confirm the Preview is the Canary Preview
from this checkout. A stale session directory means `close` did not finish: run
`close` again.

Sessions, secrets and evidence live under the ignored `.cache/playwright/`. Close
sessions you opened; do not kill browsers or servers owned by other tasks. WebSocket
blocking in CLI sessions relies on the host resolver rule, not on request routing,
and traffic to the two allowed hosts is not filtered by path.
