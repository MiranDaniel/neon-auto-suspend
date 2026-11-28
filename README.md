<p align="center">
  <img src="docs/assets/logo.svg" alt="neon-auto-suspend" width="720">
</p>

<p align="center">
  <b>Your Neon database is eepy. Let it sleep. 😴</b><br>
  Suspends your compute the moment your last query finishes, not five minutes later.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/neon-auto-suspend"><img alt="npm" src="https://img.shields.io/npm/v/neon-auto-suspend?style=flat-square&color=ff2bd6&labelColor=1b1730"></a>
  <a href="https://github.com/MiranDaniel/neon-auto-suspend/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/MiranDaniel/neon-auto-suspend/ci.yml?branch=main&style=flat-square&label=CI&labelColor=1b1730"></a>
  <img alt="dependencies" src="https://img.shields.io/badge/dependencies-0-00e5ff?style=flat-square&labelColor=1b1730">
  <img alt="types" src="https://img.shields.io/npm/types/neon-auto-suspend?style=flat-square&color=00e5ff&labelColor=1b1730">
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/npm/l/neon-auto-suspend?style=flat-square&color=ffd166&labelColor=1b1730"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/configuration.md">Configuration</a> ·
  <a href="docs/api.md">API</a> ·
  <a href="docs/recipes.md">Recipes</a> ·
  <a href="docs/how-it-works.md">How it works</a>
</p>

---

Neon's **scale-to-zero** suspends an idle compute after a timer runs out (five minutes by
default). If your app wakes up, runs a couple of queries and goes quiet again (a cron job,
a webhook, an internal tool, a side project), that idle tail can be most of the time
your compute is up. That's your database lying awake staring at the ceiling, and you're
paying for it.

**neon-auto-suspend** is a bedtime routine for your database. It watches the queries you
send, and when the last one finishes it tucks the compute in through Neon's
[suspend endpoint](https://neon.com/docs/reference/api/endpoints/suspend-project-endpoint)
right away. The next query wakes it up the way Neon always does (a little groggy, for a
few hundred milliseconds).

<p align="center">
  <img src="docs/assets/timeline.svg" alt="Timeline comparing scale-to-zero, which stays active for five idle minutes, with neon-auto-suspend, which suspends right after the last query" width="860">
</p>

## Highlights

- 💤 **Falls asleep in milliseconds.** Suspends as soon as nothing is running, or after a `delayMs` power nap you choose.
- 🧮 **Never naps on the job.** Reference-counted: it won't suspend while another tracked query in the same process is still running.
- 🛡️ **No rude awakenings.** A query that arrives while a suspend is in flight waits for it, then wakes the compute normally.
- ⏰ **Hits snooze, not panic.** Retries transient failures with exponential backoff and honors `Retry-After`.
- 🛏️ **Sleeps in any bed.** Wraps any async function: `@neondatabase/serverless`, Drizzle, Prisma, `pg`, Kysely.
- 🌍 **Edge-ready.** Uses only `fetch`, `setTimeout` and `AbortSignal`, with no Node built-ins.
- 🪶 **Lighter than a pillow.** Zero dependencies, about 3.5 kB gzipped before your bundler minifies it.
- 🔧 **Configurable.** Pass options in code or set environment variables. Even the endpoint ID can come from `DATABASE_URL`.

## Install

```sh
npm install neon-auto-suspend
# pnpm add neon-auto-suspend · yarn add neon-auto-suspend · bun add neon-auto-suspend
```

## Quick start

Set three environment variables:

```sh
NEON_API_KEY=napi_…          # Neon Console → Account settings → API keys
NEON_PROJECT_ID=lucky-art-123456
DATABASE_URL=postgresql://…@ep-cool-darkness-123456.us-east-2.aws.neon.tech/neondb
```

Then wrap your queries:

```ts
import { neon } from "@neondatabase/serverless";
import { autoSuspend } from "neon-auto-suspend";

const sql = neon(process.env.DATABASE_URL!);
const db = autoSuspend(); // endpoint ID comes from DATABASE_URL

const users = await db.wrap(() => sql`SELECT * FROM users`);
// ← 💤 eepy time: the compute is suspended as soon as this resolves and nothing else is running
```

That's the whole integration. Prefer explicit config? See below.

> [!TIP]
> Feeling silly? `eepy` is an alias for `autoSuspend`:
>
> ```ts
> import { eepy } from "neon-auto-suspend";
> const db = eepy();
> ```

## Configuration

Every option is optional when the matching environment variable is set.

```ts
const db = autoSuspend({
  apiKey: process.env.NEON_API_KEY,
  projectId: "lucky-art-123456",
  endpointId: "ep-cool-darkness-123456", // or: connectionString: process.env.DATABASE_URL
  delayMs: 2_000,                        // stay up 2 s after the last query to absorb bursts
  enabled: process.env.NODE_ENV === "production",
  timeoutMs: 10_000,
  retry: { attempts: 3, minDelayMs: 250, maxDelayMs: 4_000 },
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
| `env` | `process.env` | – | Where fallbacks are read from (pass Workers' `env`). |
| `delayMs` | `0` | – | Grace period after the last query before suspending. |
| `enabled` | `true` | – | `false` turns every method into a pass-through. |
| `timeoutMs` | `10000` | – | Timeout for each API attempt. |
| `retry` | `{ attempts: 3, minDelayMs: 250, maxDelayMs: 4000 }` | – | Backoff for transient failures, or `false`. |
| `apiUrl` | `https://console.neon.tech/api/v2` | – | Neon API base URL. |
| `fetch` | `globalThis.fetch` | – | Custom `fetch`, for proxies or tests. |
| `onSuspend` | – | – | Called after each successful suspend. |
| `onError` | `console.warn` | – | Called when an automatic suspend fails for good. |
| `debug` | `false` | – | `true` logs to `console.debug`; or pass a logger function. |

Full reference with resolution order and validation rules: **[docs/configuration.md](docs/configuration.md)**.

## API at a glance

| | |
| --- | --- |
| `db.wrap(fn)` | Run `fn`; suspend once nothing tracked is running. Returns `fn`'s result. |
| `db.wrapFn(fn)` | Return a version of `fn` that is always wrapped. |
| `await db.begin()` | Start tracking manually; resolves to a `release()` function. Built for middleware. |
| `db.suspend()` | Suspend now. Rejects with `NeonSuspendError` on failure. |
| `db.cancel()` | Drop a scheduled suspend that hasn't been sent. |
| `db.settled()` | Resolves when the pending suspend is done. Feed it to `waitUntil()`. |
| `db.inFlight` | Number of tracked calls running now. |
| `parseEndpointId(url)` | `"postgresql://…@ep-x-pooler.…"` → `"ep-x"`. |

Full reference: **[docs/api.md](docs/api.md)**.

## Recipes

Copy-paste setups for **[Express](docs/recipes.md#express)** ·
**[Hono](docs/recipes.md#hono)** · **[Next.js](docs/recipes.md#nextjs-app-router)** ·
**[Vercel Functions](docs/recipes.md#vercel-functions)** ·
**[Cloudflare Workers](docs/recipes.md#cloudflare-workers)** ·
**[AWS Lambda](docs/recipes.md#aws-lambda)** · **[Prisma](docs/recipes.md#prisma)** ·
**[Drizzle](docs/recipes.md#drizzle)** · **[node-postgres](docs/recipes.md#node-postgres-pg)** ·
**[cron scripts](docs/recipes.md#cron-jobs-and-scripts)**.

## Is your database eepy?

| 😴 Eepy (great fit) | ☕ Wired (skip it) |
| --- | --- |
| Low or bursty traffic with long quiet gaps | Steady traffic: the compute never gets to sleep anyway |
| One app process talking to the compute at a time | Many instances or services sharing one compute (see below) |
| Cron jobs, webhooks, admin panels, staging, previews, side projects | Latency-critical paths that can't absorb a cold start |
| Stateless drivers such as `neon()` over HTTP | Long-lived connection pools you can't add error handling to |

### Bedtime rules (read before shipping)

> [!WARNING]
> **The library only knows about queries in its own process.** If two instances (two
> Lambdas, two containers, a worker plus a web server) share one compute, instance A can
> suspend the compute while instance B's query is still running, and B's connection
> drops. Give each instance its own compute, or don't use this library there.

- **Every wake-up is a cold start.** After a suspend, the next query waits for the compute
  to start (usually a few hundred milliseconds). Use `delayMs` to stay warm through a burst.
- **Pools get their connections cut.** With `pg.Pool` or similar, attach
  `pool.on("error", …)`. Otherwise the dropped idle clients will crash Node.
  Stateless HTTP drivers (`neon()`) don't have this problem.
- **The Neon API has rate limits.** You get at most one suspend per idle gap, which is fine for
  quiet apps. If traffic picks up, raise `delayMs`.
- **Serverless hosts freeze after responding.** Pass `db.settled()` to `waitUntil()` /
  `after()`, or the suspend request may never leave. See the [recipes](docs/recipes.md).
- **Keep `NEON_API_KEY` on the server.** A personal API key can manage every project you
  have access to.

## FAQ

<details>
<summary><b>Is my database okay?</b></summary>

It's fine. It's just eepy. Neon starts it again the moment your next query connects.
</details>

<details>
<summary><b>Why not just lower the scale-to-zero timeout?</b></summary>

Do it if it's enough for you. A timeout is still a guess, though: set it too high and you pay for idle
minutes, set it too low and you suspend in the middle of a burst. neon-auto-suspend follows your app's
real activity instead: it suspends when the last query ends, and `delayMs` covers the bursts.
</details>

<details>
<summary><b>What happens to a query that arrives mid-suspend?</b></summary>

`wrap()` and `begin()` wait for the in-flight suspend request to finish before running your
code, so the query never lands on a compute that's shutting down. It then connects, and
Neon starts the compute as usual.
</details>

<details>
<summary><b>Does it work with pooled (<code>-pooler</code>) connection strings?</b></summary>

Yes. `parseEndpointId` strips the `-pooler` suffix, so pooled and direct URLs both map to the same compute.
</details>

<details>
<summary><b>Read replicas? Multiple branches?</b></summary>

Each compute is its own endpoint. Create one `autoSuspend()` per compute you want managed.
</details>

<details>
<summary><b>How do I turn it off locally or in tests?</b></summary>

`autoSuspend({ enabled: false })` makes `wrap()` a plain pass-through and needs no credentials.
</details>

## Contributing

Issues and PRs are welcome. See **[CONTRIBUTING.md](CONTRIBUTING.md)**. Please report security
issues privately, as described in **[SECURITY.md](SECURITY.md)**.

## License

[GNU AGPL-3.0](LICENSE) © MiranDaniel

<p align="center"><sub>Made for databases that deserve a nap. 🌙</sub></p>

<sub>Neon is a trademark of its owner. This is an independent open-source project, not affiliated
with or endorsed by Neon.</sub>
