# Recipes

[← Back to README](../README.md) · [Configuration](configuration.md) · [API](api.md) · [How it works](how-it-works.md) · [Production](production.md)

Bedtime stories for common stacks, ready to copy and paste. 📖 Every recipe follows the same three rules:

1. **Create one tracker per process** at module scope, and reuse it.
2. **Track every query** with `wrap()`, or every request with `begin()`.
3. **On serverless hosts, keep the function alive** until `settled()` resolves.

Every example assumes `NEON_API_KEY`, `NEON_PROJECT_ID` and a Neon `DATABASE_URL` are set.

- [Express](#express)
- [Hono](#hono)
- [Next.js (App Router)](#nextjs-app-router)
- [Vercel Functions](#vercel-functions)
- [Cloudflare Workers](#cloudflare-workers)
- [AWS Lambda](#aws-lambda)
- [Prisma](#prisma)
- [Drizzle](#drizzle)
- [node-postgres (`pg`)](#node-postgres-pg)
- [Cron jobs and scripts](#cron-jobs-and-scripts)

---

## Express

Track whole requests, so a request that runs several queries counts as one unit.

```ts
import express from "express";
import { neon } from "@neondatabase/serverless";
import { autoSuspend } from "neon-auto-suspend";

const sql = neon(process.env.DATABASE_URL!);
const db = autoSuspend({ delayMs: 1_000 });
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

> Running several processes (PM2 cluster, multiple containers)? Each one tracks only its
> own requests. Read the [multi-instance warning](../README.md#read-this-before-shipping).

## Hono

```ts
import { Hono } from "hono";
import { neon } from "@neondatabase/serverless";
import { autoSuspend } from "neon-auto-suspend";

const sql = neon(process.env.DATABASE_URL!);
const db = autoSuspend({ delayMs: 1_000 });
const app = new Hono();

app.use("*", (c, next) => db.wrap(next));

app.get("/users", async (c) => c.json(await sql`SELECT id, name FROM users`));

export default app;
```

On Cloudflare Workers, see [below](#cloudflare-workers) for `waitUntil`.

## Next.js (App Router)

```ts
// lib/db.ts
import { neon } from "@neondatabase/serverless";
import { autoSuspend } from "neon-auto-suspend";

export const sql = neon(process.env.DATABASE_URL!);
export const db = autoSuspend({ enabled: process.env.NODE_ENV === "production" });
```

```ts
// app/api/users/route.ts
import { after } from "next/server";
import { db, sql } from "@/lib/db";

export async function GET() {
  const users = await db.wrap(() => sql`SELECT id, name FROM users`);
  after(() => db.settled()); // keep the function alive until the suspend is sent
  return Response.json(users);
}
```

The same `db.wrap(...)` + `after(...)` pattern works in Server Components and Server Actions.

## Vercel Functions

```ts
import { waitUntil } from "@vercel/functions";
import { neon } from "@neondatabase/serverless";
import { autoSuspend } from "neon-auto-suspend";

const sql = neon(process.env.DATABASE_URL!);
const db = autoSuspend();

export async function GET() {
  const rows = await db.wrap(() => sql`SELECT now()`);
  waitUntil(db.settled());
  return Response.json(rows);
}
```

## Cloudflare Workers

Secrets live on `env`, not `process.env`, so create the tracker on the first request and
pass `env` through:

```ts
import { neon } from "@neondatabase/serverless";
import { autoSuspend, type AutoSuspend } from "neon-auto-suspend";

let db: AutoSuspend | undefined;

export default {
  async fetch(request, env, ctx) {
    db ??= autoSuspend({ env }); // reads NEON_API_KEY, NEON_PROJECT_ID, DATABASE_URL bindings
    const sql = neon(env.DATABASE_URL);

    const rows = await db.wrap(() => sql`SELECT now()`);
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

> Each isolate counts only its own requests. Under load, Cloudflare runs many isolates,
> so this recipe suits low-traffic Workers.

## AWS Lambda

Lambda freezes the sandbox as soon as the handler returns, so await the suspend first.
This adds one API round trip to the invocation.

```ts
import { neon } from "@neondatabase/serverless";
import { autoSuspend } from "neon-auto-suspend";

const sql = neon(process.env.DATABASE_URL!);
const db = autoSuspend();

export const handler = async () => {
  const rows = await db.wrap(() => sql`SELECT now()`);
  await db.settled();
  return { statusCode: 200, body: JSON.stringify(rows) };
};
```

## Prisma

Route every Prisma operation through the tracker with a client extension:

```ts
import { PrismaClient } from "@prisma/client";
import { autoSuspend } from "neon-auto-suspend";

const db = autoSuspend({ delayMs: 1_000 });

export const prisma = new PrismaClient().$extends({
  query: {
    $allOperations({ args, query }) {
      return db.wrap(() => query(args));
    },
  },
});
```

> [!NOTE]
> Prisma keeps a connection pool. After a suspend, those connections are dead, and how
> fast Prisma notices depends on your engine and driver adapter. Test the first query
> after a suspend in your setup before relying on it.

## Drizzle

With the HTTP driver every query is stateless, which pairs well with suspending:

```ts
import { drizzle } from "drizzle-orm/neon-http";
import { autoSuspend } from "neon-auto-suspend";
import { users } from "./schema";

const orm = drizzle(process.env.DATABASE_URL!);
const db = autoSuspend();

const rows = await db.wrap(() => orm.select().from(users));
```

Drizzle query builders are lazy thenables, and `wrap` awaits them, so the query runs inside
the tracked window.

## node-postgres (`pg`)

A suspend closes every connection in the pool. `pg` removes the broken idle clients, but
emits an `error` event for each one, and an unhandled `error` event crashes Node.

```ts
import pg from "pg";
import { autoSuspend } from "neon-auto-suspend";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
pool.on("error", (error) => console.debug("idle client dropped after suspend:", error.message));

const db = autoSuspend({ delayMs: 2_000 });

const { rows } = await db.wrap(() => pool.query("SELECT now()"));
```

## Cron jobs and scripts

```ts
import { neon } from "@neondatabase/serverless";
import { autoSuspend } from "neon-auto-suspend";

const sql = neon(process.env.DATABASE_URL!);
const db = autoSuspend({ debug: true });

await db.wrap(async () => {
  await sql`DELETE FROM sessions WHERE expires_at < now()`;
  await sql`REFRESH MATERIALIZED VIEW daily_stats`;
});

await db.settled(); // the compute is suspended before the process exits
```
