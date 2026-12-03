# API reference

[Docs](../README.md) › Reference › API

```ts
import { autoSuspend, parseEndpointId, NeonSuspendError } from "neon-auto-suspend";
import type { AutoSuspend, AutoSuspendOptions, SuspendInfo, RetryOptions, Env } from "neon-auto-suspend";

import { trackNeon } from "neon-auto-suspend/neon";
import { trackPool } from "neon-auto-suspend/pg";
import { autoSuspendExtension } from "neon-auto-suspend/prisma";
```

The package is ESM-only and ships its own TypeScript types with source maps.

---

## `autoSuspend(options?)`

```ts
function autoSuspend(options?: AutoSuspendOptions): AutoSuspend;
```

Creates a tracker for one compute. Create it **once per process**, at module scope, and
reuse it everywhere: it can only count the calls it sees. All options are described in
[configuration.md](configuration.md).

Throws a `TypeError` right away if the configuration is incomplete or invalid.

---

## `AutoSuspend`

### `wrap(fn)`

```ts
wrap<T>(fn: () => T): Promise<Awaited<T>>;
```

Runs `fn` as a tracked call and returns its result. When `fn` settles and no other tracked
call is running, a suspend is scheduled after `delayMs`.

- If `fn` throws or rejects, the error is passed on unchanged, and the suspend is still
  scheduled.
- If a suspend request is in flight when `wrap` is called, `fn` waits for it to finish
  first, so your query never hits a compute that's shutting down.
- `fn` may be sync or async. Lazy thenables, such as Drizzle query builders or the
  `@neondatabase/serverless` tagged template, run inside the tracked window because
  `wrap` awaits them.

```ts
const [user] = await db.wrap(() => sql`SELECT * FROM users WHERE id = ${id}`);
```

### `wrapFn(fn)`

```ts
wrapFn<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => Promise<Awaited<R>>;
```

Returns a function that calls `fn` through `wrap` every time. Use it for your own helpers.
For heavily overloaded functions, such as `pool.query`, prefer `wrap` so you keep their
overload types.

```ts
const getUser = db.wrapFn((id: string) => sql`SELECT * FROM users WHERE id = ${id}`);
await getUser("42");
```

### `begin()`

```ts
begin(): Promise<() => void>;
```

Starts a tracked call manually and resolves to a `release` function that ends it. Use it
when the start and the end of the work are in different places, as in HTTP middleware.
Like `wrap`, it waits for an in-flight suspend before resolving. `release` is idempotent.

```ts
app.use(async (req, res, next) => {
  const release = await db.begin();
  res.on("close", release);
  next();
});
```

> [!IMPORTANT]
> Every `begin()` needs a `release()`. A call that's never released keeps the compute
> awake until scale-to-zero takes over.

### `suspend()`

```ts
suspend(): Promise<void>;
```

Sends the suspend request **now**, whether or not calls are running. Running queries
lose their connections. Retries per `retry`, waits (up to `timeoutMs`) for the suspend
operation to finish, calls `onSuspend` on success, and rejects with a
[`NeonSuspendError`](#neonsuspenderror) on failure, including when the operation fails. `onError` is not called for
manual suspends.

With `enabled: false` it resolves at once without calling the API.

### `cancel()`

```ts
cancel(): boolean;
```

Cancels a suspend that is scheduled (waiting out `delayMs`) but not yet sent. Returns
`true` if there was one. It has no effect on a request already in flight. The next tracked
call to finish will schedule a new one.

### `settled()`

```ts
settled(): Promise<void>;
```

Resolves when the scheduled suspend, if any, has been sent and answered, skipped by
`shouldSuspend`, or has failed and been reported to `onError`. **Never rejects.** Resolves
at once if nothing is pending.

On platforms that freeze or kill your function after the response, pass it to the
platform's keep-alive hook:

```ts
ctx.waitUntil(db.settled());   // Cloudflare Workers
waitUntil(db.settled());       // @vercel/functions
after(() => db.settled());     // Next.js
await db.settled();            // AWS Lambda, CLI scripts
```

### `inFlight`

```ts
readonly inFlight: number;
```

How many tracked calls are running right now. Handy for health checks and debugging.

---

## `parseEndpointId(connectionString)`

```ts
function parseEndpointId(connectionString: string): string | undefined;
```

Extracts the compute endpoint ID from a Neon connection string. Returns `undefined` for
non-Neon hosts or unparseable input.

```ts
parseEndpointId("postgresql://u:p@ep-cool-darkness-123456-pooler.us-east-2.aws.neon.tech/db");
// → "ep-cool-darkness-123456"

parseEndpointId("postgres://localhost:5432/dev");
// → undefined
```

---

## Driver helpers

Each helper takes a tracker and routes a database client through it. None of them imports
the driver, so they add no dependencies.

### `trackNeon(sql, db)`

```ts
import { trackNeon } from "neon-auto-suspend/neon";
function trackNeon<T extends NeonLike>(sql: T, db: AutoSuspend): T;
```

Returns a `neon()` client from `@neondatabase/serverless` whose queries are tracked:
each query counts from when it runs until it returns, and `sql.transaction()` counts as
one call. Queries stay lazy and can still be passed to `transaction()`. Passing a client
that is already tracked by the same tracker returns it unchanged. See
[Neon serverless driver](../integrations/neon-serverless.md).

### `trackPool(pool, db)`

```ts
import { trackPool } from "neon-auto-suspend/pg";
function trackPool<T extends PoolLike>(pool: T, db: AutoSuspend): T;
```

Tracks a `pg.Pool` or a `Pool` from `@neondatabase/serverless`, in place, and returns
the same object. `pool.query()` counts while it runs, and a client from `pool.connect()`
counts until `client.release()`. Callback-style calls and cursors or streams pass through
untracked. Throws a `TypeError` for a standalone `Client`. See
[node-postgres](../integrations/node-postgres.md).

### `autoSuspendExtension(db)`

```ts
import { autoSuspendExtension } from "neon-auto-suspend/prisma";
function autoSuspendExtension(db: AutoSuspend): AutoSuspendPrismaExtension;
```

A Prisma Client extension for `prisma.$extends()` that runs every operation inside
`db.wrap()`. See [Prisma](../integrations/prisma.md).

---

## `NeonSuspendError`

```ts
class NeonSuspendError extends Error {
  readonly name: string;               // "NeonSuspendError"
  readonly status: number | undefined; // HTTP status, unset for network errors and timeouts
  readonly body: string | undefined;   // response body from the Neon API
  readonly attempts: number;           // API attempts made; 0 when shouldSuspend threw
  readonly retryable: boolean;         // network/timeout/408/423/429/5xx; false when shouldSuspend threw
  readonly cause?: unknown;            // the underlying fetch error, or what shouldSuspend threw
}
```

```ts
try {
  await db.suspend();
} catch (error) {
  if (error instanceof NeonSuspendError && error.status === 401) {
    console.error("NEON_API_KEY is invalid or revoked");
  }
}
```

---

## Types

```ts
interface SuspendInfo {
  endpointId: string;  // the compute that was suspended
  durationMs: number;  // wall time of the API call, retries included
  attempts: number;    // API attempts it took
}

interface RetryOptions {
  attempts?: number;   // default 3
  minDelayMs?: number; // default 250
  maxDelayMs?: number; // default 4000
}

type Env = object;     // process.env, a Workers env, or any object of strings
```
