# node-postgres and the Neon `Pool`

[Docs](../README.md) › Integrations › node-postgres

`trackPool()` tracks a [`pg`](https://node-postgres.com) pool, or the WebSocket `Pool`
from `@neondatabase/serverless`, which has the same API.

## Install

```sh
npm install neon-auto-suspend pg
```

## Set up

```ts
import pg from "pg";
import { autoSuspend } from "neon-auto-suspend";
import { trackPool } from "neon-auto-suspend/pg";

export const db = autoSuspend();
export const pool = trackPool(new pg.Pool({ connectionString: process.env.DATABASE_URL }), db);

// A suspend closes idle connections. Without this listener, the pool's `error` event
// crashes Node.
pool.on("error", (error) => console.warn("idle connection closed:", error.message));

const { rows } = await pool.query("SELECT now()");
```

For the Neon WebSocket driver, swap the import; the rest is the same:

```ts
import { Pool } from "@neondatabase/serverless";

export const pool = trackPool(new Pool({ connectionString: process.env.DATABASE_URL }), db);
```

`trackPool()` patches the pool in place and returns the same object, so
`instanceof Pool` checks keep working.

## What is tracked

| Call | Tracked as |
| --- | --- |
| `await pool.query(text, values)` | One call, while the query runs. |
| `const client = await pool.connect()` … `client.release()` | One call, from checkout to release. |
| `pool.query(text, callback)`, `pool.connect(callback)` | Not tracked. |
| `pool.query(cursor)`, `pool.query(stream)` | Not tracked. |

Calling `release()` twice, or `release(error)` to destroy the connection, is passed to
the pool unchanged and ends tracking once.

## Transactions

A checked-out client counts until it is released, so a transaction on it can't be
interrupted by a suspend, however long the gaps between its statements:

```ts
const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query("UPDATE accounts SET balance = balance - $1 WHERE id = $2", [amount, from]);
  await client.query("UPDATE accounts SET balance = balance + $1 WHERE id = $2", [amount, to]);
  await client.query("COMMIT");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
}
```

Always release the client. One that is never released keeps the tracker busy, so the
library never suspends the compute.

`trackPool()` only accepts pools, and throws a `TypeError` for a standalone
`new pg.Client()`: tracking a client's queries one by one would let a suspend close its
only connection between them. Wrap a standalone client's work in `db.wrap()`, or call
`db.begin()` before `client.connect()` and the returned `release` after `client.end()`.

## Cursors and streams

`pg-cursor` and `pg-query-stream` objects aren't promises, so `trackPool()` leaves them
alone. Track them by hand:

```ts
const release = await db.begin();
const stream = client.query(new QueryStream("SELECT * FROM events"));
stream.on("close", release);
```

## Drizzle

Drizzle's `node-postgres` and `neon-serverless` drivers take the tracked pool; see
[Drizzle](drizzle.md).

## Tested with

`pg` 8.23.1, on 2026-12-03, against a Neon database (Postgres 18, AWS us-east-1), by
running the [example](../../examples/node-postgres): queries ran correctly through `trackPool()`, and a checked-out client held off the
suspend through a 2-second pause inside its transaction. The suspend request
itself is covered by unit tests; this run didn't observe a real suspend.
