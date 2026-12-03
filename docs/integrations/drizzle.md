# Drizzle

[Docs](../README.md) › Integrations › Drizzle

[Drizzle](https://orm.drizzle.team) talks to Neon through one of three drivers. Each takes
a tracked client, so every query Drizzle runs is tracked. In the snippets below, the
tracker is called `tracker`, because Drizzle code usually calls its instance `db`.

## `neon-http`

Stateless HTTP queries, the usual choice for serverless functions:

```ts
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { autoSuspend } from "neon-auto-suspend";
import { trackNeon } from "neon-auto-suspend/neon";
import { users } from "./schema";

export const tracker = autoSuspend();
export const db = drizzle({ client: trackNeon(neon(process.env.DATABASE_URL!), tracker) });

const rows = await db.select().from(users);
```

`db.batch([...])` runs as one HTTP transaction and counts as one tracked call.

## `node-postgres`

```ts
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { autoSuspend } from "neon-auto-suspend";
import { trackPool } from "neon-auto-suspend/pg";

export const tracker = autoSuspend();
const pool = trackPool(new pg.Pool({ connectionString: process.env.DATABASE_URL }), tracker);
pool.on("error", (error) => console.warn("idle connection closed:", error.message));

export const db = drizzle({ client: pool });
```

## `neon-serverless` (WebSocket)

```ts
import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { autoSuspend } from "neon-auto-suspend";
import { trackPool } from "neon-auto-suspend/pg";

export const tracker = autoSuspend();
const pool = trackPool(new Pool({ connectionString: process.env.DATABASE_URL }), tracker);
pool.on("error", (error) => console.warn("idle connection closed:", error.message));

export const db = drizzle({ client: pool });
```

With both pool drivers, `db.transaction(async (tx) => …)` checks a client out of the
pool, so the whole transaction counts as one tracked call.

## Keeping several queries together

Each query counts on its own. To keep the compute awake across a multi-step operation
that also does other async work, wrap it in `tracker.wrap(async () => { … })`, or raise
`delayMs`. See [the Neon driver guide](neon-serverless.md#keeping-several-queries-together).

## Tested with

`drizzle-orm` 0.45.4 (`neon-http`) and `@neondatabase/serverless` 1.2.2, on 2026-12-03, against a Neon database (Postgres 18, AWS us-east-1), by
running the [example](../../examples/drizzle): queries and `db.batch()` ran correctly through a client from `trackNeon()`. The suspend request
itself is covered by unit tests; this run didn't observe a real suspend.
