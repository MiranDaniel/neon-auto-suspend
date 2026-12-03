# Production guide

[← Back to README](../README.md) · [Configuration](configuration.md) · [API](api.md) · [Recipes](recipes.md) · [How it works](how-it-works.md)

Everything you need to run neon-auto-suspend in production: cold starts, failure
behavior, observability, security and the deployment shapes it supports.

## Contents

- [Cold starts](#cold-starts)
- [Choosing `delayMs`](#choosing-delayms)
- [Failure modes](#failure-modes)
- [Observability](#observability)
- [Security](#security)
- [Deployment topologies](#deployment-topologies)
- [Production checklist](#production-checklist)
- [Compatibility](#compatibility)
- [Versioning and support](#versioning-and-support)

---

## Cold starts

<p align="center">
  <img src="assets/cold-start.svg" alt="The first query after a suspend waits for compute activation; a query inside the delayMs window runs right away" width="860">
</p>

A suspended compute starts again when a client connects. Neon's docs say
[activation generally takes a few hundred milliseconds](https://neon.com/docs/introduction/compute-lifecycle),
and a little longer if the project has been idle for more than 7 days. With
neon-auto-suspend, **the first query after every quiet gap pays that activation once.**
Queries that arrive while the compute is still awake don't.

Ways to keep cold starts out of the way:

| Technique | When to use it |
| --- | --- |
| Raise `delayMs` | Bursty traffic: page loads that fire several API calls, chatty clients. |
| Track whole requests with `begin()` | A request runs several queries, possibly with gaps, and should count as one unit of work. |
| Leave latency-critical services on plain scale-to-zero | User-facing paths with tight latency budgets. Set `enabled: false` there, and use auto-suspend for back-office, batch and preview workloads. |
| Measure before and after | Benchmark the first query after a suspend separately from warm queries, as Neon's [latency benchmarking guide](https://neon.com/docs/guides/benchmarking-latency) recommends. |

## Choosing `delayMs`

`delayMs` is how long the tracker waits after the last call ends before it suspends. A new
call during that window cancels the suspend, so the compute stays awake through a burst.

| Workload | Starting point | Why |
| --- | --- | --- |
| Cron jobs, webhooks, one-off scripts | `0` | One burst, then nothing for a long time. |
| Web apps with bursty page loads | `1000`–`3000` | Covers the API calls a single page view triggers. |
| Chatty APIs, dashboards that poll | `10000`–`30000` | Gaps are short and regular; suspending between them costs more starts than it saves. |
| Steady traffic | Don't use the library | The compute never gets a quiet gap. |

These are starting points. Tune with `onSuspend`: if suspends happen more often than your
traffic has real quiet gaps, raise `delayMs`.

## Failure modes

neon-auto-suspend **fails open**. A suspend that fails never fails your request, and
Neon's own scale-to-zero stays in place as the safety net.

| Situation | What the library does | Effect on your request |
| --- | --- | --- |
| Neon API slow, unreachable or `5xx` | Retries with exponential backoff, then calls `onError`. | None. |
| `423 Locked` (another operation is running on the project) | Retries, honoring backoff. | None. |
| `429 Too Many Requests` | Retries after `Retry-After`, capped at `retry.maxDelayMs`. | None. |
| `401` / `403` (bad or revoked API key) | Calls `onError` right away; retrying won't help. | None. |
| A query arrives while a suspend is in flight | Holds the query until the suspend finishes, then lets it wake the compute. | At most one extra API round trip. |
| Process crashes or is killed before suspending | Nothing is sent. | None; scale-to-zero suspends the compute later. |
| `shouldSuspend` returns `false` | Skips that suspend; the next call that ends schedules another. | None. |
| `shouldSuspend` throws | Skips that suspend and calls `onError`. | None. |
| A `begin()` is never released | The compute is never suspended by the library. | None; scale-to-zero suspends the compute later. |
| Another process uses the same compute | The suspend drops that process's connections. | **Its queries fail.** See [topologies](#deployment-topologies). |

## Observability

Three hooks cover the lifecycle:

- **`onSuspend(info)`** runs after every successful suspend, with `endpointId`, `durationMs` and `attempts`.
- **`onError(error)`** runs when an automatic suspend fails for good, with a typed [`NeonSuspendError`](api.md#neonsuspenderror) (`status`, `body`, `attempts`, `retryable`).
- **`debug`** logs every transition (scheduled, cancelled, sent, retried), to `console.debug` or your logger.

For example, with OpenTelemetry metrics:

```ts
import { metrics } from "@opentelemetry/api";
import { autoSuspend } from "neon-auto-suspend";

const meter = metrics.getMeter("neon-auto-suspend");
const suspends = meter.createCounter("neon.suspend.count");
const failures = meter.createCounter("neon.suspend.failures");
const duration = meter.createHistogram("neon.suspend.duration", { unit: "ms" });

export const db = autoSuspend({
  delayMs: 2_000,
  onSuspend: ({ endpointId, durationMs, attempts }) => {
    suspends.add(1, { endpointId });
    duration.record(durationMs, { endpointId, attempts });
  },
  onError: (error) => failures.add(1, { status: String(error.status ?? "network") }),
});
```

Metrics worth alerting on:

| Signal | What it means |
| --- | --- |
| `neon.suspend.failures` climbing | The API key may be revoked, or the Neon API is degraded. Computes fall back to scale-to-zero. |
| Suspends per minute far above your traffic's quiet gaps | `delayMs` is too low, so you're paying a cold start per request. |
| `db.inFlight` stuck above zero | A `begin()` without a matching `release()`. |

## Security

- **Zero runtime dependencies.** Nothing else enters your supply chain.
- **No telemetry.** The only network calls go to the configured `apiUrl`.
- **The API key is never logged**, `debug: true` included.
- **Least privilege.** Prefer an organization API key limited to the project you need over a
  personal key, which can manage every project you have access to.
- **Releases are built in CI.** The release workflow publishes from GitHub Actions with
  npm provenance, so you can trace each version back to its commit.
- **Vulnerability reports** go through private disclosure. See [SECURITY.md](../SECURITY.md).

## Deployment topologies

<p align="center">
  <img src="assets/topologies.svg" alt="Supported: one process per compute, or one compute per branch. Not supported: many instances sharing one compute." width="860">
</p>

The tracker counts calls **in memory, in one process**. It has no way to see queries from
other processes, so:

- ✅ **One process, one compute.** Workers, cron jobs, internal tools, single-VM apps.
- ✅ **One compute per branch.** Preview deployments, staging, per-developer branches, each with its own tracker.
- ⚠️ **Serverless with low concurrency** works when traffic is low enough that one instance
  handles it. Under load, the platform starts more instances, and you're in the next case.
- ❌ **Many instances, one compute.** Instance A can suspend the compute while instance B is
  mid-query. Coordinating them would need shared state, such as Redis or a database row, which
  is out of scope. Use plain scale-to-zero there.

### Sharing a compute with another client

Sometimes one other client shares the compute and you know when it's busy: a Neon Function
cron, a nightly import, a worker that records its runs. Then
[`shouldSuspend`](configuration.md#shouldsuspend) lets the app check before each suspend
and skip it while the other client is working:

```ts
const db = autoSuspend({
  delayMs: 2_000,
  shouldSuspend: async () => {
    const [{ busy }] = await sql`
      SELECT exists(SELECT 1 FROM cron_runs WHERE finished_at IS NULL) AS busy`;
    return !busy;
  },
});
```

This narrows the window but doesn't close it. If the other client starts between the
hook's answer and the suspend, its connection can still drop, so it should retry its first
query or its whole run. Scale-to-zero stays the safety net either way.

## Production checklist

- [ ] **One tracker per process**, created at module scope and reused.
- [ ] **Only one process talks to each compute**, or each process has its own compute.
- [ ] **Scale-to-zero stays enabled** on the compute as the safety net.
- [ ] **`onError` reports to your error tracker**, not just the console.
- [ ] **`delayMs` is tuned** to your traffic (see [above](#choosing-delayms)).
- [ ] **Serverless hosts keep the function alive** with `waitUntil(db.settled())`, `after()` or `await db.settled()`.
- [ ] **Connection pools have an `error` handler**, so connections dropped by a suspend can't crash the process.
- [ ] **Every `begin()` has a `release()`**, typically on `res.on("close")`.
- [ ] **`enabled` is off** where you don't want it: local development, tests, latency-critical services.
- [ ] **`NEON_API_KEY` lives in server-side secrets**, scoped as narrowly as possible.

## Compatibility

| Runtime | Status |
| --- | --- |
| Node.js 22, 24, 26 | Tested in CI on every push. |
| Bun, Deno, Cloudflare Workers, Vercel Edge | Uses only `fetch`, `setTimeout` and `AbortSignal`. Expected to work; not covered by CI yet. |

| Driver / ORM | Notes |
| --- | --- |
| `@neondatabase/serverless` (HTTP) | Ideal: stateless, nothing to reconnect. |
| `@neondatabase/serverless` (WebSocket `Pool`), `pg`, `postgres` | Add an `error` handler to the pool. |
| Drizzle, Kysely | Wrap query builders; they run inside `wrap`. |
| Prisma | Wrap with a client extension; verify the first query after a suspend. See the [recipe](recipes.md#prisma). |

## Versioning and support

- **Semantic Versioning.** Breaking changes only in a new major version. Until `1.0.0`, minor
  versions may contain breaking changes, and they're called out in the
  [changelog](../CHANGELOG.md).
- **Security fixes** land in the latest published version.
- **Node.js support** follows the Node.js release schedule: active and maintenance LTS lines
  are tested in CI.
