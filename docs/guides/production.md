# Production

[Docs](../README.md) › Guides › Production

What to know before you ship: how failures behave, what to monitor, security, and a
checklist.

## Failure modes

neon-auto-suspend **fails open**. A suspend that fails never fails your request, and
Neon's own scale-to-zero stays in place as the safety net.

| Situation | What the library does | Effect on your request |
| --- | --- | --- |
| Neon API slow, unreachable or `5xx` | Retries with exponential backoff, then calls `onError`. | None. |
| `423 Locked` (another operation is running on the project) | Retries with backoff. | None. |
| `429 Too Many Requests` | Retries after `Retry-After`, capped at `retry.maxDelayMs`. | None. |
| `401` / `403` (bad or revoked API key) | Calls `onError` right away; retrying won't help. | None. |
| A query arrives while a suspend is in flight | Holds the query until the compute has stopped (up to `timeoutMs`), then lets it wake the compute. | Waits for the suspend to finish. |
| The suspend operation fails on Neon's side | Calls `onError`. | None. |
| Process crashes or is killed before suspending | Nothing is sent. | None; scale-to-zero suspends the compute later. |
| `shouldSuspend` returns `false` | Skips that suspend; the next call that ends schedules another. | None. |
| `shouldSuspend` throws | Skips that suspend and calls `onError`. | None. |
| A `begin()` or a pool client is never released | The library never suspends the compute. | None; scale-to-zero suspends it later. |
| Another process uses the same compute | The suspend drops that process's connections. | **Its queries fail.** See [sharing a compute](sharing-a-compute.md). |

## Observability

Three hooks cover the lifecycle:

- **`onSuspend(info)`** runs after every successful suspend, with `endpointId`,
  `durationMs` and `attempts`.
- **`onError(error)`** runs when an automatic suspend fails for good, or `shouldSuspend`
  throws, with a typed [`NeonSuspendError`](../reference/api.md#neonsuspenderror).
- **`debug`** logs every transition (scheduled, cancelled, sent, retried) to
  `console.debug` or your own logger.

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

Signals worth alerting on:

| Signal | What it means |
| --- | --- |
| `neon.suspend.failures` climbing | The API key may be revoked, or the Neon API is degraded. Computes fall back to scale-to-zero. |
| Suspends per minute far above your traffic's quiet gaps | `delayMs` is too low, so requests keep paying a [cold start](cold-starts.md). |
| `db.inFlight` stuck above zero | A `begin()` without a matching `release()`, or a pool client that is never released. |

## Security

- **No runtime dependencies.** Nothing else enters your supply chain.
- **No telemetry.** The only network calls go to the configured `apiUrl`.
- **The API key is never logged**, with `debug: true` included.
- **Least privilege.** Prefer an organization API key limited to the project you need over
  a personal key, which can manage every project you have access to.
- **Releases from CI.** The release workflow publishes from GitHub Actions with npm
  provenance, so a version it published can be traced back to its commit.
- **Vulnerability reports** go through private disclosure; see
  [SECURITY.md](../../SECURITY.md).

## Checklist

- [ ] **One tracker per process**, created at module scope and reused.
- [ ] **Only one process talks to each compute**, or each has its own compute
      ([sharing a compute](sharing-a-compute.md)).
- [ ] **Scale-to-zero stays enabled** on the compute as the safety net.
- [ ] **`onError` reports to your error tracker**, not just the console.
- [ ] **`delayMs` is tuned** to your traffic ([cold starts](cold-starts.md)).
- [ ] **Serverless hosts keep the function alive** with `waitUntil(db.settled())`,
      `after()` or `await db.settled()` ([serverless platforms](serverless-platforms.md)).
- [ ] **Connection pools have an `error` listener**, so connections closed by a suspend
      can't crash the process.
- [ ] **Every `begin()` and every pool checkout is released**, typically in `finally` or
      on `res.on("close")`.
- [ ] **`enabled` is off** where you don't want it: local development, tests,
      latency-critical services.
- [ ] **`NEON_API_KEY` lives in server-side secrets**, scoped as narrowly as possible.

## Compatibility

| Runtime | Status |
| --- | --- |
| Node.js 22, 24, 26 | Tested in CI on every push. |
| Bun, Deno, Cloudflare Workers, Vercel Edge | Uses only `fetch`, `setTimeout` and `AbortSignal`. Expected to work; not covered by CI. |

| Driver | Helper | Guide |
| --- | --- | --- |
| `@neondatabase/serverless` `neon()` | `trackNeon()` | [Neon serverless driver](../integrations/neon-serverless.md) |
| `@neondatabase/serverless` `Pool`, `pg` | `trackPool()` | [node-postgres](../integrations/node-postgres.md) |
| Drizzle | `trackNeon()` or `trackPool()` | [Drizzle](../integrations/drizzle.md) |
| Prisma | `autoSuspendExtension()` | [Prisma](../integrations/prisma.md) |

## Versioning and support

- **Semantic Versioning.** Until `1.0.0`, minor versions may contain breaking changes;
  they are called out in the [changelog](../../CHANGELOG.md).
- **Security fixes** land in the latest published version.
- **Node.js support** follows the Node.js release schedule: active and maintenance LTS
  lines are tested in CI.
