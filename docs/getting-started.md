# Getting started

[Docs](README.md) › Getting started

neon-auto-suspend counts the database calls your app is running. When the last one ends,
it asks the Neon API to suspend the compute, instead of leaving it idle and billed until
scale-to-zero turns it off five minutes later.

## 1. Install

```sh
npm install neon-auto-suspend
```

Node.js 22 or later, or any runtime with `fetch`, `setTimeout` and `AbortSignal`. To try
a commit that isn't on npm yet, install it from GitHub, pinned to the commit:

```sh
npm install github:MiranDaniel/neon-auto-suspend#<commit-sha>
```

## 2. Provide credentials

| Variable | What it is | Where to find it |
| --- | --- | --- |
| `NEON_API_KEY` | A Neon API key | Neon Console: account or organization settings, API keys |
| `NEON_PROJECT_ID` | The project that owns the compute, e.g. `lucky-art-123456` | Project settings |
| `DATABASE_URL` | Your Neon connection string | Already set in most apps; the compute's endpoint ID is read from its host |

All three can also be passed as options; see [configuration](reference/configuration.md).
Keep the API key in server-side secrets: a personal key can manage every project you can
access.

## 3. Track your queries

Create one tracker per process, at module scope, and route your database client through
it. With the Neon serverless driver:

```ts
import { neon } from "@neondatabase/serverless";
import { autoSuspend } from "neon-auto-suspend";
import { trackNeon } from "neon-auto-suspend/neon";

export const db = autoSuspend();
export const sql = trackNeon(neon(process.env.DATABASE_URL!), db);

const users = await sql`SELECT id, name FROM users`;
// The query has finished and nothing else is running, so the compute is suspended now.
```

Using an ORM or a pool? See [Drizzle](integrations/drizzle.md),
[Prisma](integrations/prisma.md) or [node-postgres](integrations/node-postgres.md). For
anything else, wrap the call yourself:

```ts
const rows = await db.wrap(() => someClient.query("SELECT 1"));
```

## 4. Keep serverless functions alive until the suspend is sent

The suspend request goes out after your query finishes. On hosts that freeze a function
once it has responded, hand `db.settled()` to the platform:

```ts
waitUntil(db.settled());     // Vercel, Cloudflare Workers (ctx.waitUntil)
after(() => db.settled());   // Next.js
await db.settled();          // AWS Lambda, scripts
```

[Serverless platforms](guides/serverless-platforms.md) has a full example for each host.

## 5. Check that it works

Turn on `debug` and run a query:

```ts
const db = autoSuspend({ debug: true });
```

```
[neon-auto-suspend] watching ep-cool-darkness-123456 (project lucky-art-123456), suspend delay 0 ms
[neon-auto-suspend] suspend scheduled in 0 ms
[neon-auto-suspend] suspending ep-cool-darkness-123456
[neon-auto-suspend] ep-cool-darkness-123456 suspended (… ms, 1 attempt)
```

Once the suspend succeeds, the Neon Console shows the compute as idle.

## Next steps

- Decide how long to wait before suspending: [cold starts](guides/cold-starts.md).
- Check your deployment shape is supported: [sharing a compute](guides/sharing-a-compute.md).
- Before shipping: [production](guides/production.md).
