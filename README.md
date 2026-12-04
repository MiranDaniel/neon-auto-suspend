<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg">
    <img src="docs/assets/logo-light.svg" alt="neon-auto-suspend" width="470">
  </picture>
</p>

<p align="center">
  Suspend a Neon compute the moment your last query finishes,<br>
  instead of waiting five minutes for scale-to-zero.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/neon-auto-suspend"><img alt="npm" src="https://img.shields.io/npm/v/neon-auto-suspend?color=4f46e5"></a>
  <a href="https://github.com/MiranDaniel/neon-auto-suspend/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/MiranDaniel/neon-auto-suspend/ci.yml?branch=main&label=CI"></a>
  <img alt="Node.js 22+" src="https://img.shields.io/badge/node-22%2B-4f46e5">
  <img alt="TypeScript types included" src="https://img.shields.io/badge/types-included-4f46e5">
  <img alt="No runtime dependencies" src="https://img.shields.io/badge/dependencies-0-4f46e5">
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-4f46e5"></a>
</p>

<p align="center">
  <a href="docs/getting-started.md">Getting started</a> ·
  <a href="#works-with">Integrations</a> ·
  <a href="docs/reference/api.md">API</a> ·
  <a href="docs/guides/production.md">Production</a> ·
  <a href="docs/README.md">All docs</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/terminal-dark.svg">
    <img src="docs/assets/terminal-light.svg" alt="Terminal output of a real run of examples/neon-http against Neon: the queries run, a suspend is scheduled after the last one, the compute is suspended, and the first query after the suspend wakes it again in 2292 ms." width="860">
  </picture>
</p>

<p align="center"><sub>A real run of <a href="examples/neon-http">examples/neon-http</a> on Neon. The first query after a suspend varies from run to run; the median over 10 samples was 927 ms (<a href="docs/measurements.md">measurements</a>).</sub></p>

Neon's scale-to-zero suspends an idle compute after five minutes by default, and those
minutes are billed. neon-auto-suspend counts the database calls your app is running.
When the last one ends, it asks the Neon API to suspend the compute right away. The next
query wakes it up again, as usual.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/savings-dark.svg">
    <img src="docs/assets/savings-light.svg" alt="Compute time billed for one burst of queries, measured on Neon: 5 min 12 s with scale-to-zero alone, 1.4 s with neon-auto-suspend, 223 times less. Projected over a burst every 30 minutes for 30 days: 125 hours against 0.6 hours." width="860">
  </picture>
</p>

<p align="center"><sub>Measured on Neon on 2026-12-04 with <a href="examples/measure">examples/measure</a>. The method, the raw numbers and what a suspend costs the next query are in <a href="docs/measurements.md">measurements</a>.</sub></p>

**Why it holds up:** zero runtime dependencies, tested on Node 22, 24 and 26, typed, and it fails open:
a suspend that fails is retried and reported, and never fails your request.

## Install

```sh
npm install neon-auto-suspend
```

To run a commit that isn't on npm yet, install it from GitHub, pinned to the commit:

```sh
npm install github:MiranDaniel/neon-auto-suspend#<commit-sha>
```

## Quick start

```ts
import { neon } from "@neondatabase/serverless";
import { autoSuspend } from "neon-auto-suspend";
import { trackNeon } from "neon-auto-suspend/neon";

// Reads NEON_API_KEY, NEON_PROJECT_ID and DATABASE_URL from the environment.
const db = autoSuspend();
const sql = trackNeon(neon(process.env.DATABASE_URL!), db);

const users = await sql`SELECT id, name FROM users`;
// No other query is running, so the compute is being suspended now.
```

On serverless hosts, keep the function alive until the suspend is sent, for example with
`waitUntil(db.settled())`. [Getting started](docs/getting-started.md) covers credentials
and how to check that it works.

## Works with

| Driver | Setup | Guide |
| --- | --- | --- |
| Neon serverless driver | `trackNeon(neon(url), db)` | [neon-serverless](docs/integrations/neon-serverless.md) |
| Drizzle | `drizzle({ client: trackNeon(neon(url), db) })` | [drizzle](docs/integrations/drizzle.md) |
| Prisma | `prisma.$extends(autoSuspendExtension(db))`; wrap interactive transactions in `db.wrap()` | [prisma](docs/integrations/prisma.md) |
| node-postgres, Neon `Pool` | `trackPool(new pg.Pool(config), db)` | [node-postgres](docs/integrations/node-postgres.md) |
| Anything else | `await db.wrap(() => client.query(...))` | [API](docs/reference/api.md#wrapfn) |

Runnable examples for each driver are in [`examples/`](examples).

## Where it pays off

The savings depend on how your traffic is spread out. Taking the measured numbers above,
this is a month of bursts at a steady interval:

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/traffic-dark.svg">
    <img src="docs/assets/traffic-light.svg" alt="A model from the measured run. With scale-to-zero alone, bursts closer than about five minutes keep the compute on all month (720 hours); at one burst every two hours it is 31 hours. With neon-auto-suspend it ranges from 16.8 hours to 0.14 hours." width="860">
  </picture>
</p>

With scale-to-zero alone, bursts closer together than Neon's idle timeout keep the
compute on all month. neon-auto-suspend turns it off after every burst. The price is a
cold start on the next query, measured here:

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/cold-start-measured-dark.svg">
    <img src="docs/assets/cold-start-measured-light.svg" alt="Measured on Neon: SELECT 1 took a median of 114 ms on a running compute and 927 ms as the first query after a suspend, 813 ms more." width="860">
  </picture>
</p>

So it pays off when a request can take about a second of extra latency after a quiet gap
(0.8 s in the measurement above, up to 2 s at times).
If yours can't, raise `delayMs` so that short gaps don't suspend; see
[cold starts](docs/guides/cold-starts.md).

## Is it right for you?

**A good fit:**

- Workloads with real quiet gaps: internal tools, cron jobs, webhooks, preview and
  staging branches, low-traffic APIs.
- One process talks to each compute, or each process has its own compute.

**Not a fit:**

- Many instances sharing one compute. One instance's suspend drops another instance's
  queries. Keep those on scale-to-zero, or see
  [sharing a compute](docs/guides/sharing-a-compute.md).
- Steady traffic or tight latency budgets. The first query after each suspend waits for
  the compute to start: about a second, up to 2 s at times; see
  [cold starts](docs/guides/cold-starts.md).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/topologies-dark.svg">
    <img src="docs/assets/topologies-light.svg" alt="Supported: one process per compute, or one compute per branch. Not supported: many instances sharing one compute." width="860">
  </picture>
</p>

Scale-to-zero stays on as the safety net: if a suspend fails or the process crashes, the
compute still turns off on Neon's timer.

## How it works

neon-auto-suspend wraps your database client and counts the calls in flight. When the
count drops to zero, it asks the Neon API to suspend the compute.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture-dark.svg">
    <img src="docs/assets/architecture-light.svg" alt="Inside your app process, your code runs queries against the Neon compute through a tracked client; the tracker sends POST suspend to the Neon API when the last call ends." width="860">
  </picture>
</p>

A call that starts before the suspend is sent cancels it. The tracker moves through
four states, and the optional `shouldSuspend` hook gets the last word:

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/lifecycle-dark.svg">
    <img src="docs/assets/lifecycle-light.svg" alt="Lifecycle: Quiet, Busy, Scheduled, Suspending, with the shouldSuspend check before Suspending." width="860">
  </picture>
</p>

A call that starts while the suspend is on the wire waits until the compute has stopped,
so it never lands on a compute that's shutting down:

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/race-dark.svg">
    <img src="docs/assets/race-light.svg" alt="Query A runs. The tracker sends POST suspend. Query B starts and waits while the tracker polls the suspend operation until it has finished, then B goes ahead and wakes the compute." width="860">
  </picture>
</p>

Retries, failure handling and the rest are in [how it works](docs/how-it-works.md).

## Documentation

| Page | What's in it |
| --- | --- |
| [Getting started](docs/getting-started.md) | Install, credentials, a first tracked query, serverless hosts. |
| [Integrations](docs/README.md#integrations) | Neon serverless driver, Drizzle, Prisma, node-postgres. |
| [Cold starts](docs/guides/cold-starts.md) | What a suspend costs the next query, and choosing `delayMs`. |
| [Serverless platforms](docs/guides/serverless-platforms.md) | Express, Hono, Next.js, Vercel, Cloudflare Workers, AWS Lambda, cron jobs. |
| [Sharing a compute](docs/guides/sharing-a-compute.md) | Supported deployment shapes, and `shouldSuspend`. |
| [Production](docs/guides/production.md) | Failure modes, monitoring, security, checklist. |
| [Configuration](docs/reference/configuration.md) | Every option and environment variable. |
| [API](docs/reference/api.md) | The tracker, driver helpers, errors and types. |
| [How it works](docs/how-it-works.md) | The state machine, the race it guards against, retries. |
| [Measurements](docs/measurements.md) | How the savings chart was measured, and how to rerun it. |

## Contributing

Issues and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). Report
security issues privately, as described in [SECURITY.md](SECURITY.md).

## License

[GNU AGPL-3.0](LICENSE) © MiranDaniel

<sub>Neon is a trademark of its owner. This is an independent project, not affiliated
with or endorsed by Neon.</sub>
