<p align="center">
  <img src="docs/assets/logo.svg" alt="neon-auto-suspend" width="720">
</p>

<h3 align="center">Your Neon database is eepy. Let it sleep.</h3>

<p align="center">
  Suspends your Neon Postgres compute the moment your last query finishes,<br>
  not five minutes later.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/neon-auto-suspend"><img alt="npm" src="https://img.shields.io/npm/v/neon-auto-suspend?style=flat-square&color=8b93f5&labelColor=1f2235"></a>
  <a href="https://github.com/MiranDaniel/neon-auto-suspend/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/MiranDaniel/neon-auto-suspend/ci.yml?branch=main&style=flat-square&label=CI&labelColor=1f2235"></a>
  <img alt="node 22+" src="https://img.shields.io/badge/node-22%2B-8b93f5?style=flat-square&labelColor=1f2235">
  <img alt="zero dependencies" src="https://img.shields.io/badge/dependencies-0-ffd479?style=flat-square&labelColor=1f2235">
  <img alt="types included" src="https://img.shields.io/badge/types-included-8b93f5?style=flat-square&labelColor=1f2235">
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-AGPL--3.0-f08a9b?style=flat-square&labelColor=1f2235"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#cold-starts">Cold starts</a> ·
  <a href="docs/production.md">Production guide</a> ·
  <a href="docs/configuration.md">Configuration</a> ·
  <a href="docs/api.md">API</a> ·
  <a href="docs/recipes.md">Recipes</a>
</p>

<br>

```ts
import { eepy } from "neon-auto-suspend";

const db = eepy();
const users = await db.wrap(() => sql`SELECT * FROM users`);
// last query done: the compute is already on its way to bed
```

## At a glance

|  |  |
| --- | --- |
| **What it does** | Suspends a Neon compute as soon as your app stops querying it, through Neon's official API. |
| **Footprint** | One module, zero runtime dependencies, about 3.5 kB gzipped. |
| **Integration** | Wrap your queries, or add one middleware. Works with any driver or ORM. |
| **Failure behavior** | Fails open: a failed suspend never fails a request, and Neon's scale-to-zero stays as the safety net. |
| **Reliability** | Race-safe scheduling, retries with backoff, per-attempt timeouts, `Retry-After` support. |
| **Observability** | `onSuspend` and `onError` hooks, typed errors, opt-in debug logging. |
| **Security** | No telemetry, never logs your API key, releases published from CI with npm provenance. |
| **Runtimes** | Node.js 22, 24 and 26 tested in CI. Uses only web-standard APIs. |

## Why

Neon's **scale-to-zero** puts an idle compute to sleep after a timer runs out, five minutes
by default. If your app wakes up, runs a couple of queries and goes quiet again, that's five
minutes of your database lying awake staring at the ceiling, and you pay for every one of
them.

**neon-auto-suspend** is a bedtime routine for your database. It counts the queries you send,
and when the last one finishes it tucks the compute in through Neon's
[suspend endpoint](https://neon.com/docs/reference/api/endpoints/suspend-project-endpoint).
The next query wakes it up the way Neon always does.

<p align="center">
  <img src="docs/assets/timeline.svg" alt="Timeline: with scale-to-zero the compute lies awake for five idle minutes after each burst; with neon-auto-suspend it goes to sleep right after the last query" width="860">
</p>

## Install

```sh
npm install neon-auto-suspend
```

<sub>pnpm, yarn and bun work too.</sub>

To run a commit that isn't on npm yet, install it from GitHub, pinned to the commit. The
`prepare` script builds `dist/` during the install:

```sh
npm install github:MiranDaniel/neon-auto-suspend#<commit-sha>
```

## Quick start

**1. Tell it where your database sleeps.**

```sh
NEON_API_KEY=napi_...              # Neon Console → Account settings → API keys
NEON_PROJECT_ID=lucky-art-123456   # Project settings → General
DATABASE_URL=postgresql://...@ep-cool-darkness-123456.us-east-2.aws.neon.tech/neondb
```

**2. Wrap your queries.**

```ts
import { neon } from "@neondatabase/serverless";
import { autoSuspend } from "neon-auto-suspend";

const sql = neon(process.env.DATABASE_URL!);
const db = autoSuspend(); // the endpoint ID comes from DATABASE_URL

const users = await db.wrap(() => sql`SELECT * FROM users`);
```

**3. That's it.** Once `wrap` resolves and nothing else is running, the compute goes to sleep.

> [!TIP]
> `eepy` and `autoSuspend` are the same function. Pick whichever matches your codebase's vibe.

## How it works

<p align="center">
  <img src="docs/assets/architecture.svg" alt="Architecture: your code calls wrap or begin on the in-process tracker; queries go straight to the Neon compute; the tracker sends one suspend request to the Neon API" width="860">
</p>

It's an in-process library. Your queries go straight from your driver to Neon, untouched.
The tracker only watches when they start and end, and sends a single control-plane request
when everything is quiet.

<p align="center">
  <img src="docs/assets/lifecycle.svg" alt="Lifecycle: Quiet, Busy, Scheduled, Suspending, and back to Quiet; a new call during Scheduled cancels the timer" width="860">
</p>

1. **Count.** Each `wrap()` or `begin()` adds one to a counter, and removes it when its work is done.
2. **Wait.** When the counter hits zero, a timer starts. `delayMs` sets how long.
3. **Tuck in.** When the timer fires, it sends one `POST …/suspend`, with retries and a timeout.
4. **Wake up.** Your next query connects, and Neon starts the compute. Queries that arrive
   mid-suspend wait for it to finish, so they never land on a compute that's shutting down.

The full story is in **[How it works](docs/how-it-works.md)**.

## Cold starts

<p align="center">
  <img src="docs/assets/cold-start.svg" alt="The first query after a suspend pays compute activation, a few hundred milliseconds; delayMs trades fewer cold starts for more idle time" width="860">
</p>

There's no free nap. After a suspend, the next query waits while Neon starts the compute.
That [usually takes a few hundred milliseconds](https://neon.com/docs/introduction/compute-lifecycle),
and a little longer if the project has been idle for over a week. `delayMs` is the dial:

| Workload | `delayMs` to start with |
| --- | --- |
| Cron jobs, webhooks, scripts | `0` |
| Web apps with bursty page loads | `1000`–`3000` |
| Chatty APIs, dashboards that poll | `10000`–`30000` |
| Latency-critical user paths | Leave them on plain scale-to-zero (`enabled: false`) |

The tuning advice and how to measure it are in the **[production guide](docs/production.md#cold-starts)**.

## Built for production

| 🛡️ Reliability | 🔭 Observability | 🔐 Security |
| --- | --- | --- |
| Reference-counted: never suspends mid-query in its process | `onSuspend` with duration and attempts | Zero runtime dependencies |
| Race-safe: queries wait out an in-flight suspend | `onError` with a typed `NeonSuspendError` | No telemetry, one outbound host |
| Retries `5xx`, `408`, `423`, `429` and network errors | `debug` logs every transition | API key never logged |
| Per-attempt timeouts with `AbortSignal` | `inFlight` for health checks | npm provenance on releases |
| Fails open to Neon's scale-to-zero | Works with OpenTelemetry and any metrics client | Private vulnerability reporting |

### Failure modes

| Situation | What happens | Your request |
| --- | --- | --- |
| Neon API down or slow | Retries with backoff, then `onError` | Unaffected |
| API key revoked (`401`/`403`) | `onError` right away | Unaffected |
| Query arrives mid-suspend | Waits for the suspend, then wakes the compute | At most one extra API round trip |
| Process crashes before suspending | Nothing is sent; scale-to-zero suspends later | Unaffected |
| `shouldSuspend` says no, or throws | That suspend is skipped (a throw goes to `onError`); the next call reschedules | Unaffected |
| Another process shares the compute | Its connections drop on suspend | **Fails.** See below |

## Deployment topologies

<p align="center">
  <img src="docs/assets/topologies.svg" alt="Supported: one process per compute, or one compute per branch. Not supported: many instances sharing one compute." width="860">
</p>

> [!WARNING]
> **The tracker only sees queries in its own process.** If several instances (Lambdas,
> containers, a worker plus a web server) share one compute, instance A can suspend it while
> instance B is mid-query. Give each instance its own compute, or keep that service on plain
> scale-to-zero. If you can tell when the other client is busy, `shouldSuspend` can veto a
> suspend while it is; see [sharing a compute](docs/production.md#sharing-a-compute-with-another-client).
> It narrows the window, it doesn't close it.

## Production checklist

- [ ] One tracker per process, created once at module scope
- [ ] Each compute is used by one process, or has its own tracker per branch
- [ ] Scale-to-zero left enabled on the compute as the safety net
- [ ] `onError` wired to your error tracker
- [ ] `delayMs` tuned to your traffic
- [ ] Serverless: `waitUntil(db.settled())`, `after()` or `await db.settled()`
- [ ] Connection pools have an `error` handler
- [ ] `NEON_API_KEY` in server-side secrets, scoped to the project

The full checklist, with explanations, is in the **[production guide](docs/production.md#production-checklist)**.

## Configuration

Everything is optional once the environment variables are set:

```ts
const db = autoSuspend({
  apiKey: process.env.NEON_API_KEY,
  projectId: "lucky-art-123456",
  endpointId: "ep-cool-darkness-123456", // or: connectionString: process.env.DATABASE_URL
  delayMs: 2_000,                        // power nap: stay up 2 s to absorb bursts
  enabled: process.env.NODE_ENV === "production",
  timeoutMs: 10_000,
  retry: { attempts: 3, minDelayMs: 250, maxDelayMs: 4_000 },
  shouldSuspend: async () => !(await cronIsRunning()), // veto while another client is busy
  onSuspend: ({ durationMs }) => metrics.timing("neon.suspend", durationMs),
  onError: (error) => logger.warn(error),
  debug: true,
});
```

| Option | Default | Env fallback | What it does |
| --- | --- | --- | --- |
| `apiKey` | – | `NEON_API_KEY` | Neon API key used to call the suspend endpoint. |
| `projectId` | – | `NEON_PROJECT_ID` | Project that owns the compute. |
| `endpointId` | – | `NEON_ENDPOINT_ID`, then `DATABASE_URL` | Compute to suspend (`ep-…`). |
| `connectionString` | – | – | Read `endpointId` from a Neon connection string. |
| `env` | `process.env` | – | Where fallbacks are read from (e.g. a Workers `env`). |
| `delayMs` | `0` | – | Grace period after the last query before suspending. |
| `enabled` | `true` | – | `false` turns everything into a pass-through. |
| `timeoutMs` | `10000` | – | Timeout for each API attempt. |
| `retry` | `3` attempts, `250`–`4000` ms | – | Backoff for transient failures, or `false`. |
| `apiUrl` | Neon API v2 | – | API base URL, for proxies or mocks. |
| `fetch` | `globalThis.fetch` | – | Custom `fetch`. |
| `shouldSuspend` | – | – | Asked before each scheduled suspend; `false` skips it. |
| `onSuspend` | – | – | Called after each successful suspend. |
| `onError` | `console.warn` | – | Called when an automatic suspend fails for good, or `shouldSuspend` throws. |
| `debug` | `false` | – | Log the bedtime routine to `console.debug` or your own logger. |

The full reference, with resolution order and validation, is in **[docs/configuration.md](docs/configuration.md)**.

## API

| Method | What it does |
| --- | --- |
| `db.wrap(fn)` | Runs `fn` and suspends once nothing tracked is running. Returns `fn`'s result. |
| `db.wrapFn(fn)` | Returns a version of `fn` that is always wrapped. |
| `await db.begin()` | Starts tracking by hand and resolves to `release()`. Made for middleware. |
| `db.suspend()` | Suspends right now. Rejects with `NeonSuspendError` on failure. |
| `db.cancel()` | Cancels a suspend that's scheduled but not yet sent. |
| `db.settled()` | Resolves when the pending suspend is done. Pass it to `waitUntil()`. |
| `db.inFlight` | How many tracked calls are running. |
| `parseEndpointId(url)` | `"postgresql://…@ep-x-pooler.…"` → `"ep-x"` |

The full reference is in **[docs/api.md](docs/api.md)**.

## Recipes

| Stack | Track with | Before the host freezes |
| --- | --- | --- |
| [Express](docs/recipes.md#express) | `db.begin()` middleware | – |
| [Hono](docs/recipes.md#hono) | `app.use((c, next) => db.wrap(next))` | `waitUntil` on Workers |
| [Next.js](docs/recipes.md#nextjs-app-router) | `db.wrap()` | `after(() => db.settled())` |
| [Vercel Functions](docs/recipes.md#vercel-functions) | `db.wrap()` | `waitUntil(db.settled())` |
| [Cloudflare Workers](docs/recipes.md#cloudflare-workers) | `autoSuspend({ env })` + `db.wrap()` | `ctx.waitUntil(db.settled())` |
| [AWS Lambda](docs/recipes.md#aws-lambda) | `db.wrap()` | `await db.settled()` |
| [Prisma](docs/recipes.md#prisma) | `$extends` query hook | – |
| [Drizzle](docs/recipes.md#drizzle) | `db.wrap(() => orm.select()…)` | – |
| [node-postgres](docs/recipes.md#node-postgres-pg) | `db.wrap()` + `pool.on("error")` | – |
| [Cron jobs](docs/recipes.md#cron-jobs-and-scripts) | `db.wrap()` | `await db.settled()` |

## Is your database eepy?

| 😴 Eepy (great fit) | ☕ Wired (skip it) |
| --- | --- |
| Low or bursty traffic with long quiet gaps | Steady traffic: it never gets to sleep anyway |
| One app process per compute | Many instances or services sharing one compute |
| Cron jobs, webhooks, admin panels, staging, previews, side projects | Latency-critical paths that can't absorb a cold start |
| Stateless drivers such as `neon()` over HTTP | Long-lived pools you can't add error handling to |

## FAQ

<details>
<summary><b>Is my database okay?</b></summary>
<br>

It's fine. It's just eepy. Neon starts it again the moment your next query connects.
</details>

<details>
<summary><b>Why not just lower the scale-to-zero timeout?</b></summary>
<br>

Go ahead if that's enough. A timeout is still a guess: set it too high and you pay for idle
minutes, too low and you suspend in the middle of a burst. This library follows what your app
actually does. It suspends when the last query ends, and `delayMs` covers the bursts.
</details>

<details>
<summary><b>Does it replace scale-to-zero?</b></summary>
<br>

No. It runs alongside it. Scale-to-zero stays configured as the safety net for crashes,
unreleased calls and failed suspends.
</details>

<details>
<summary><b>What about the Neon API rate limits?</b></summary>
<br>

It sends at most one request per quiet gap and backs off on `429`. If your app has many
short gaps per minute, raise `delayMs`. That cuts cold starts too.
</details>

<details>
<summary><b>Pooled (<code>-pooler</code>) connection strings? Read replicas?</b></summary>
<br>

Pooled and direct URLs map to the same compute; the `-pooler` suffix is stripped. A read
replica is its own compute, so create one tracker per compute you want managed.
</details>

<details>
<summary><b>How do I turn it off locally or in tests?</b></summary>
<br>

`autoSuspend({ enabled: false })` makes `wrap()` a plain pass-through that needs no credentials.
</details>

## Versioning and support

Follows [Semantic Versioning](https://semver.org). Every change is recorded in the
[changelog](CHANGELOG.md). Security fixes land in the latest version; report vulnerabilities
privately as described in [SECURITY.md](SECURITY.md).

## Contributing

Issues and PRs are welcome. Start with **[CONTRIBUTING.md](CONTRIBUTING.md)**.

## License

[GNU AGPL-3.0](LICENSE) © MiranDaniel

<br>

<p align="center">
  <sub>Made for databases that deserve a nap. 🌙</sub><br>
  <sub>Neon is a trademark of its owner. This is an independent project, not affiliated with or endorsed by Neon.</sub>
</p>
