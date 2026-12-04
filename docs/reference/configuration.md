# Configuration

[Docs](../README.md) › Reference › Configuration

`autoSuspend(options?)` takes one optional object. Anything you leave out comes from
environment variables, so in most apps the whole setup is:

```ts
const db = autoSuspend();
```

## Contents

- [Connection](#connection): `apiKey`, `projectId`, `endpointId`, `connectionString`, `env`
- [Behavior](#behavior): `delayMs`, `enabled`, `shouldSuspend`
- [Network](#network): `timeoutMs`, `retry`, `apiUrl`, `fetch`
- [Observability](#observability): `onSuspend`, `onError`, `debug`
- [Environment variables](#environment-variables)
- [Validation](#validation)
- [Presets](#presets)

---

## Connection

### `apiKey`

|  |  |
| --- | --- |
| Type | `string` |
| Env fallback | `NEON_API_KEY` |
| Required | when `enabled` |

The Neon API key sent as `Authorization: Bearer …`. Create one in the Neon Console under
**Account settings → API keys** (personal) or under your organization's settings.

> [!CAUTION]
> A personal API key can manage every project you have access to. Keep it in server-side
> secrets and never ship it to a browser.

### `projectId`

|  |  |
| --- | --- |
| Type | `string` |
| Env fallback | `NEON_PROJECT_ID` |
| Required | when `enabled` |

The project that owns the compute, e.g. `lucky-art-123456`. You'll find it under
**Project settings → General**, or in the Console URL.

### `endpointId`

|  |  |
| --- | --- |
| Type | `string` (starts with `ep-`) |
| Env fallback | `NEON_ENDPOINT_ID`, then the host in `DATABASE_URL` |
| Required | when `enabled` |

The compute endpoint to suspend. It's the first part of your connection string's host:

```
postgresql://alex:•••@ep-cool-darkness-123456-pooler.us-east-2.aws.neon.tech/neondb
                      └──────── endpointId ───────┘
```

**Resolution order**, first match wins:

1. `options.endpointId`
2. the endpoint in `options.connectionString` (throws if it isn't a Neon host)
3. `NEON_ENDPOINT_ID`
4. the endpoint in `DATABASE_URL` (ignored if it isn't a Neon host)

### `connectionString`

|  |  |
| --- | --- |
| Type | `string` |
| Default | – |

A Neon connection string to read `endpointId` from. Pooled (`-pooler`) and direct hosts
both work. Handy when your URL lives in a differently named variable:

```ts
autoSuspend({ connectionString: process.env.POSTGRES_URL });
```

### `env`

|  |  |
| --- | --- |
| Type | `object` |
| Default | `process.env` if it exists, otherwise `{}` |

Where the fallbacks above are read from. Only non-empty string values count, so you can
pass a Cloudflare Workers `env` with KV or R2 bindings in it as-is:

```ts
export default {
  async fetch(request, env, ctx) {
    db ??= autoSuspend({ env });
    // …
  },
};
```

Pass `env: {}` to ignore the environment entirely.

---

## Behavior

### `delayMs`

|  |  |
| --- | --- |
| Type | `number` (≥ 0) |
| Default | `0` |

How long to wait after the last tracked call ends before sending the suspend. A new call
during the wait cancels it.

- `0` suspends right after the last call. Back-to-back calls in the same tick
  (`await a(); await b();`) still share one suspend.
- `500`–`5000` keeps the compute warm through a burst, such as a page that fires several
  API requests, so each one doesn't pay a cold start.

Pick a value close to the gap between requests in a typical burst.

### `enabled`

|  |  |
| --- | --- |
| Type | `boolean` |
| Default | `true` |

`false` turns the tracker into a pass-through: `wrap()` just runs your function,
`suspend()` resolves at once, and no credentials are needed. Good for local development
and tests:

```ts
autoSuspend({ enabled: process.env.NODE_ENV === "production" });
```

### `shouldSuspend`

|  |  |
| --- | --- |
| Type | `() => boolean \| Promise<boolean>` |
| Default | none: every scheduled suspend is sent |

Asked when a scheduled suspend fires, just before the API call. Return `false` to skip
that suspend: nothing is sent and `onError` isn't called. The next tracked call that ends
schedules a new suspend, which asks again.

Use it when something outside this process shares the compute and you can tell whether
it's busy, such as a Neon Function cron that records its runs in a table:

```ts
import { neon } from "@neondatabase/serverless";
import { autoSuspend } from "neon-auto-suspend";

// A plain, untracked client for the check.
const untracked = neon(process.env.DATABASE_URL!);

const db = autoSuspend({
  delayMs: 2_000,
  shouldSuspend: async () => {
    const [{ busy }] = await untracked`
      SELECT exists(SELECT 1 FROM cron_runs WHERE finished_at IS NULL) AS busy`;
    return !busy;
  },
});
```

- **Calls that start while it runs wait for it**, the same way they wait for a suspend on
  the wire, so keep it fast. If one starts anyway, this suspend is skipped and the next is
  scheduled when that call ends.
- **Use an untracked client inside it.** A tracked client, `wrap()` or `begin()` waits
  for the hook itself, so the hook would never finish and every later query would wait
  forever.
- **If it throws or rejects**, the suspend is skipped and `onError` receives a
  `NeonSuspendError` with `attempts: 0` and what was thrown as `cause`.
- **Manual `suspend()` calls don't ask it.**
- **It narrows the race, it doesn't close it.** A client that starts between the hook's
  answer and the suspend can still lose its connection. See
  [sharing a compute](../guides/sharing-a-compute.md#when-one-other-client-shares-the-compute).

---

## Network

### `timeoutMs`

|  |  |
| --- | --- |
| Type | `number` (≥ 1) |
| Default | `10000` |

Timeout for each attempt at the suspend API, enforced with `AbortSignal.timeout`. A timeout
counts as a transient failure and is retried. It also caps how long the tracker waits for
the suspend operation to finish after the API has accepted it.

### `retry`

|  |  |
| --- | --- |
| Type | `{ attempts?, minDelayMs?, maxDelayMs? }` or `false` |
| Default | `{ attempts: 3, minDelayMs: 250, maxDelayMs: 4000 }` |

Exponential backoff for transient failures: network errors, timeouts and HTTP `408`,
`423`, `429` and `5xx`. Other statuses (such as `401` or `404`) fail at once, since retrying
won't fix them.

| Field | Meaning |
| --- | --- |
| `attempts` | Total tries, including the first one. Integer ≥ 1. |
| `minDelayMs` | Wait before the first retry; doubles each time (250 → 500 → 1000…). |
| `maxDelayMs` | Cap on any single wait. A server `Retry-After` is honored up to this cap. |

`retry: false` is the same as `{ attempts: 1 }`.

### `apiUrl`

|  |  |
| --- | --- |
| Type | `string` |
| Default | `https://console.neon.tech/api/v2` |

Base URL of the Neon API. Change it for a proxy or a mock server.

### `fetch`

|  |  |
| --- | --- |
| Type | `typeof fetch` |
| Default | `globalThis.fetch` |

A custom `fetch`, e.g. one with an HTTP proxy agent, or a stub in tests.

---

## Observability

### `onSuspend`

|  |  |
| --- | --- |
| Type | `(info: SuspendInfo) => void` |
| Default | – |

Called after every successful suspend, automatic or manual:

```ts
autoSuspend({
  onSuspend: ({ endpointId, durationMs, attempts }) =>
    metrics.timing("neon.suspend", durationMs, { endpointId, attempts }),
});
```

### `onError`

|  |  |
| --- | --- |
| Type | `(error: NeonSuspendError) => void` |
| Default | logs with `console.warn` |

Called when an **automatic** suspend fails after all retries, or when
[`shouldSuspend`](#shouldsuspend) throws. These errors never reach
your `wrap()` calls, because a failed suspend shouldn't fail a request that already
succeeded. Manual `suspend()` calls reject instead. See
[`NeonSuspendError`](api.md#neonsuspenderror).

```ts
autoSuspend({ onError: (error) => Sentry.captureException(error) });
```

Exceptions thrown inside `onSuspend` or `onError` are caught and logged, and they never
break tracking.

### `debug`

|  |  |
| --- | --- |
| Type | `boolean` or `(message: string) => void` |
| Default | `false` |

Logs lifecycle events: scheduling, suspending, retries, waiting for an in-flight suspend.

```ts
autoSuspend({ debug: true });                          // console.debug("[neon-auto-suspend] …")
autoSuspend({ debug: (m) => logger.debug(m) });         // your logger
```

A typical run, with `delayMs: 2000`:

```
[neon-auto-suspend] watching ep-cool-darkness-123456 (project lucky-art-123456), suspend delay 2000 ms
[neon-auto-suspend] suspend scheduled in 2000 ms
[neon-auto-suspend] suspending ep-cool-darkness-123456
[neon-auto-suspend] attempt 1 failed (Neon API responded 423 Locked); retrying in 250 ms
[neon-auto-suspend] ep-cool-darkness-123456 suspended (… ms, 2 attempts)
```

Other messages: `waiting for the in-flight suspend` when a call starts while a suspend is
on the wire, `a call started; suspend postponed until calls end` when a new call starts
before the delay is up, `scheduled suspend cancelled` after `db.cancel()`, and
`shouldSuspend returned false; skipping this suspend` when the hook says no.

---

## Environment variables

| Variable | Used for |
| --- | --- |
| `NEON_API_KEY` | `apiKey` |
| `NEON_PROJECT_ID` | `projectId` |
| `NEON_ENDPOINT_ID` | `endpointId` |
| `DATABASE_URL` | `endpointId`, if nothing above provided one |

## Validation

`autoSuspend()` checks its options right away and throws a `TypeError` that names the fix,
so mistakes show up at startup rather than at the first suspend:

```
[neon-auto-suspend] missing projectId: pass options.projectId or set NEON_PROJECT_ID
[neon-auto-suspend] delayMs must be a finite number ≥ 0, got -1
[neon-auto-suspend] connectionString has no Neon endpoint host (expected ep-…)
[neon-auto-suspend] shouldSuspend must be a function, got boolean
```

With `enabled: false`, missing credentials are allowed.

## Presets

**Quiet internal tool.** Suspend immediately:

```ts
autoSuspend();
```

**Web app with bursty page loads.** Ride out the burst:

```ts
autoSuspend({ delayMs: 3_000 });
```

**Production only, with metrics:**

```ts
autoSuspend({
  enabled: process.env.VERCEL_ENV === "production",
  delayMs: 1_000,
  onSuspend: ({ durationMs }) => console.log(`neon suspended in ${durationMs} ms`),
  onError: (error) => console.error(error),
});
```
