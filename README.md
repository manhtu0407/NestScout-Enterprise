<!-- markdownlint-disable MD033 -->
<h1 align="center">
  <img src="apps/mobile/assets/horizon/app-icon.png" width="160" alt="NestScout"><br>
  NestScout
</h1>

<p align="center">
  <img src="apps/mobile/assets/horizon/kael-expression-idle.png" width="72" alt="Kael — idle">
  <img src="apps/mobile/assets/horizon/kael-expression-thinking.png" width="72" alt="Kael — thinking">
  <img src="apps/mobile/assets/horizon/kael-expression-focus.png" width="72" alt="Kael — focus">
  <img src="apps/mobile/assets/horizon/kael-expression-alert.png" width="72" alt="Kael — alert">
  <img src="apps/mobile/assets/horizon/kael-expression-calm.png" width="72" alt="Kael — calm">
  <img src="apps/mobile/assets/horizon/kael-expression-happy.png" width="72" alt="Kael — happy">
  <img src="apps/mobile/assets/horizon/kael-expression-heart.png" width="72" alt="Kael — heart">
</p>

<p align="center">
  <img src="apps/mobile/assets/horizon/kael-state-greeting.png" width="96" alt="Kael — greeting">
  <img src="apps/mobile/assets/horizon/kael-state-research.png" width="96" alt="Kael — researching">
  <img src="apps/mobile/assets/horizon/kael-state-working.png" width="96" alt="Kael — working">
  <img src="apps/mobile/assets/horizon/kael-state-confirm.png" width="96" alt="Kael — needs confirmation">
  <img src="apps/mobile/assets/horizon/kael-state-complete.png" width="96" alt="Kael — complete">
  <img src="apps/mobile/assets/horizon/kael-state-failure.png" width="96" alt="Kael — unsuccessful">
</p>
<!-- markdownlint-enable MD033 -->

**Clearer choices for the services that make home feel right.**

Home services designed around clarity, trust and informed decisions.

---

## Care at home starts with clarity

The hard part is not always finding a service category. It is knowing what to ask for, who may be able to help, and what a quote actually includes.

**NestScout is an AI-assisted home-services product designed for apartment residents in Ho Chi Minh City, Vietnam.** It brings Customers, Workers and Kael into one understandable journey: describe the need, explore suitable help, and agree on clear terms before work begins.

## One experience, three roles

| Customer | Worker | Kael |
| --- | --- | --- |
| Describe a home-service need in everyday language, understand the options, and stay in control of decisions. | Receive clearer requests, set out the proposed scope, and keep service updates and completed work understandable. | Help clarify what is needed, surface relevant service context, and make uncertainty visible while people decide. |

Kael is NestScout’s Service Operator: an assistant for understanding and coordinating a service request. People remain responsible for decisions, and service terms should be clear to both sides.

## Services for everyday home needs

- **Home cleaning**
- **Electrical repair**
- **Plumbing repair**
- **Air-conditioning**
- **Sofa, mattress, curtain and carpet care**
- **Minor repair and installation**

## Built around the essentials

Expo · React Native · TypeScript · Supabase · PostgreSQL · Rust

## Run NestScout

Web preview on the Canary backend. You need Node.js 24 and the Canary publishable key from the repository owner.

```powershell
npm ci --ignore-scripts
$env:NESTSCOUT_CANARY_URL = "https://enrnsldktcgccgsqewqv.supabase.co"
$env:NESTSCOUT_CANARY_PUBLISHABLE_KEY = "<publishable key>"
npm start
```

The app opens at `http://localhost:8086` (another port: `npm start -- 8087`). On macOS or Linux, use `export NAME=value`.

**With an AI tool** (Claude Code, Codex), ask: "Run NestScout as described in README.md."

More: [Canary setup](docs/release-governance.md), [developer guide](docs/development-guide.md), [local backend](docs/mobile-application.md#configuration).

## Explore NestScout

### Product

- [Product vision and knowledge hub](ROOM.md)
- [Service workflow](docs/service-workflow.md)

### Technology

- [Technical architecture](ARCHITECTURE.md)
- [Mobile application](docs/mobile-application.md)
- [Kael intelligence](docs/kael-intelligence.md)
- [Supabase development](docs/supabase-development.md)
- [Developer guide](docs/development-guide.md)

### Project

- [Contributing](CONTRIBUTING.md)
- [Security](SECURITY.md)
