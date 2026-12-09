# Playwright

Tier B project-local browser automation for the web Preview, shared by Claude Code
and Codex. Triggers: web UI behavior, browser reproduction, repeatable browser E2E,
screenshot evidence. It does not cover native iOS, TestFlight or device behavior.

## Provenance and selection

[microsoft/playwright](https://github.com/microsoft/playwright), Apache-2.0. The
exact pin is `@playwright/test` in `package.json` and its lockfile; the bundled
Chromium revision comes from the locked `playwright-core`.

The agent browser interface is the `playwright cli` command already bundled in
`playwright-core`. The separate `@playwright/cli` package is not installed:
registry metadata for releases 0.1.19 to 0.1.25 declares a prerelease
`playwright-core`, and the packed 0.1.25 entry script adds an update check. No global Playwright, MCP server, browser extension or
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
is reachable without the guard and blocked with it, checks the request guard, proves
that fetch and navigation redirects never reach a second loopback port, drives a
click with a real assertion and writes a screenshot. It contacts no NestScout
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
are rejected. The browser resolves only `localhost` on the Preview port and the
Canary host, and uses no proxy. HTTP requests are additionally limited to the
Preview and Canary origins. Request routing does not see redirect hops, so the
resolver rule is what stops a redirect from reaching another host or loopback port.
On Windows the guarded Chromium uses software rendering to avoid stalled frame
callbacks in the local graphics environment.
`open` also fails while a personal `~/.playwright/cli.config.json` exists; report
that conflict instead of editing the file.

### Synthetic sign-in

Hosted Canary is a dedicated development and testing environment. This repository
authorizes its engineering agents to create, provision, sign in as and clean up
synthetic Canary accounts, and to operate their customer, worker and operator
sessions, through the synthetic account lifecycle in
[release governance](../release-governance.md), which owns Canary and test accounts,
and the guarded wrapper. A replacement journey uses the worker of an additional
synthetic run. Being hosted does not make Canary sign-in
unauthorized.
Production sign-in, Production accounts and Production administration are outside
this authority and need separate authorization. Credentials stay in the secret
store and the ignored run record, never in prompts, source, logs or committed
artifacts, and the environment isolation and browser guards below stay mandatory.

Whether an agent may type a password is a separate, runtime-level question. The
runtime that hosts the agent can restrict it independently of this repository, and
repository authority does not override such a restriction. The Preview is served
from localhost, but the credentials travel to the hosted Canary backend. An agent
whose runtime prohibits this must not work around it: report the step as NOT RUN
with the runtime restriction named, and have a person sign in once with
`open <port> --run=<run-id> --headed`. The agent then continues in that session
with no further credential entry.

Where the runtime permits sign-in, create and provision a run with the existing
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
The smoke polls its Preview for readiness without following redirects and fails on
any redirect, because another process may own the port. Both modes then verify the
served backend, load the application, navigate through the UI
to email sign-in, verify Production identity and rejection offline, confirm that an
in-page request to an unauthorized loopback origin is blocked, check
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
| Direct agent Preview acceptance | That agent's own independent web check | Founder review |
| Native iOS or TestFlight run | Native behavior on that build | Not provided by Playwright |

Browser results never replace one another, and a direct API call never replaces a
required UI step.

## Diagnostics, cleanup and limits

Missing browser: run `playwright:install`. Version mismatch: reinstall from the
lockfile. Blocked backend verification: confirm the Preview is the Canary Preview
from this checkout.

### Recovering a session

A session record under `.cache/playwright/sessions/<session>/` is removed only after
the CLI replies that this session is closed or is not open. A failed, interrupted or
unrecognized `close` keeps the record and exits non-zero; run `close` again for
the same session. When `open` fails and its cleanup cannot be confirmed, the
generated configuration, including any synthetic secrets, is deleted and the rest
of the record is kept. While an `open` is unfinished, and for one minute after an
interrupted one, a `not open` reply does not remove the record because the browser
may still be starting; the error names the time after which to run `close` again.
An `open` whose process died without reporting is held for at most four minutes.

A `not open` reply is what the CLI reports; it also appears when it cannot reach a
session daemon. If `close` keeps failing, or a browser outlives its session, find
the `node` process whose command line contains this worktree's
`playwright-core` `cliDaemon.js` and exactly your session name, stop only that
process, then run `close` again. Never use `kill-all` or stop processes by name:
both end other agents' sessions.

### Limits

Sessions, secrets and evidence live under the ignored `.cache/playwright/`. Close
sessions you opened; do not kill browsers or servers owned by other tasks. WebSocket
and redirect-hop blocking in CLI sessions rely on the host resolver rule, not on
request routing. The rule applies to this Chromium only, does not restrict ports on
the Canary host, and traffic to the allowed destinations is not filtered by path.
These guards constrain the guarded browser; they are not a security sandbox for the
agent, its shell or Node processes.
