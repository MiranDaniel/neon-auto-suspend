# Serverless platforms and frameworks

[Docs](../README.md) › Guides › Serverless platforms

Every setup follows the same three rules:

1. **Create one tracker per process** (or per isolate) and reuse it.
2. **Route queries through a tracked client** ([integrations](../README.md#integrations)),
   or track whole requests with `begin()` or `wrap()`.
3. **On hosts that freeze a function after it responds, keep it alive** until
   `db.settled()` resolves, so the suspend request is actually sent.

The examples assume `NEON_API_KEY`, `NEON_PROJECT_ID` and a Neon `DATABASE_URL` are set,
and use this shared module:

```ts
// db.ts
import { neon } from "@neondatabase/serverless";
import { autoSuspend } from "neon-auto-suspend";
import { trackNeon } from "neon-auto-suspend/neon";

export const db = autoSuspend({ enabled: process.env.NODE_ENV === "production" });
export const sql = trackNeon(neon(process.env.DATABASE_URL!), db);
```

## Express

Track whole requests, so a request that runs several queries counts as one unit:

```ts
import express from "express";
import { db, sql } from "./db";

const app = express();

app.use(async (_req, res, next) => {
  const release = await db.begin();
  res.on("close", release); // fires for finished and aborted responses alike
  next();
});

app.get("/users", async (_req, res) => {
  res.json(await sql`SELECT id, name FROM users`);
});

app.listen(3000);
```

Running several processes (PM2 cluster mode, several containers)? Each one only sees its
own requests; see [sharing a compute](sharing-a-compute.md).

## Hono

```ts
import { Hono } from "hono";
import { db, sql } from "./db";

const app = new Hono();
app.use("*", (_c, next) => db.wrap(next));
app.get("/users", async (c) => c.json(await sql`SELECT id, name FROM users`));

export default app;
```

On Cloudflare Workers, also hand `db.settled()` to `waitUntil`; see below.

## Next.js (App Router)

```ts
// app/api/users/route.ts
import { after } from "next/server";
import { db, sql } from "@/db";

export async function GET() {
  const users = await sql`SELECT id, name FROM users`;
  after(() => db.settled()); // keep the function alive until the suspend is sent
  return Response.json(users);
}
```

The same `after(() => db.settled())` works in Server Components and Server Actions.

## Vercel Functions

```ts
import { waitUntil } from "@vercel/functions";
import { db, sql } from "./db";

export async function GET() {
  const rows = await sql`SELECT now()`;
  waitUntil(db.settled());
  return Response.json(rows);
}
```

## Cloudflare Workers

Secrets live on `env`, not `process.env`, so create the tracker on the first request and
pass `env` to it:

```ts
import { neon } from "@neondatabase/serverless";
import { autoSuspend, type AutoSuspend } from "neon-auto-suspend";
import { trackNeon } from "neon-auto-suspend/neon";

let db: AutoSuspend | undefined;

export default {
  async fetch(request, env, ctx) {
    db ??= autoSuspend({ env }); // reads the NEON_API_KEY, NEON_PROJECT_ID and DATABASE_URL bindings
    const sql = trackNeon(neon(env.DATABASE_URL), db);

    const rows = await sql`SELECT now()`;
    ctx.waitUntil(db.settled());
    return Response.json(rows);
  },
} satisfies ExportedHandler<Env>;
```

```sh
npx wrangler secret put NEON_API_KEY
npx wrangler secret put NEON_PROJECT_ID
npx wrangler secret put DATABASE_URL
```

Each isolate counts only its own requests. Under load, Cloudflare runs many isolates, so
this setup suits low-traffic Workers.

## AWS Lambda

Lambda freezes the sandbox as soon as the handler returns, so await the suspend first.
That adds one Neon API round trip to the invocation.

```ts
import { db, sql } from "./db";

export const handler = async () => {
  const rows = await sql`SELECT now()`;
  await db.settled();
  return { statusCode: 200, body: JSON.stringify(rows) };
};
```

## Cron jobs and scripts

Group the job's queries so the compute stays up for the whole run, then wait for the
suspend before the process exits:

```ts
import { db, sql } from "./db";

await db.wrap(async () => {
  await sql`DELETE FROM sessions WHERE expires_at < now()`;
  await sql`REFRESH MATERIALIZED VIEW daily_stats`;
});

await db.settled();
```
