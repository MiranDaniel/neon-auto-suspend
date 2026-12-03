# Neon serverless driver

[Docs](../README.md) › Integrations › Neon serverless driver

`trackNeon()` wraps a `neon()` client from
[`@neondatabase/serverless`](https://github.com/neondatabase/serverless) so that every
query it runs is tracked. You keep writing queries exactly as before.

## Install

```sh
npm install neon-auto-suspend @neondatabase/serverless
```

`trackNeon()` needs `@neondatabase/serverless` 1.0 or later, and throws a `TypeError`
with older versions. On an older driver, wrap queries in `db.wrap()` instead.

## Set up

```ts
import { neon } from "@neondatabase/serverless";
import { autoSuspend } from "neon-auto-suspend";
import { trackNeon } from "neon-auto-suspend/neon";

export const db = autoSuspend(); // reads NEON_API_KEY, NEON_PROJECT_ID and DATABASE_URL
export const sql = trackNeon(neon(process.env.DATABASE_URL!), db);

const posts = await sql`SELECT * FROM posts WHERE author_id = ${userId}`;
```

When the last running query finishes, the tracker suspends the compute (after `delayMs`,
if you set one). `trackNeon()` returns a client with the same type as the one you pass in.

## What is tracked

| Call | Tracked as |
| --- | --- |
| ``sql`…` `` | One call, from when the query runs until it returns. |
| `sql.query(text, params)` | One call, the same way. |
| `sql.transaction([...])`, `sql.transaction((tx) => [...])` | One call for the whole transaction. |
| `sql.unsafe(raw)` | Not a query; passed through. |

Queries are lazy: one you build but never await never runs, so it is never counted.

## Transactions

Queries from the tracked client compose exactly like the driver's own:

```ts
const [, rows] = await sql.transaction([
  sql`UPDATE accounts SET balance = balance - ${amount} WHERE id = ${from}`,
  sql`SELECT balance FROM accounts WHERE id = ${from}`,
]);
```

## Keeping several queries together

Each query counts on its own. If your code does other async work between two queries,
such as calling another API, nothing is running during that gap, and with `delayMs: 0`
the compute can be suspended in it. The next query then wakes the compute again and pays
a cold start. Group the work with `db.wrap()`, or raise `delayMs`:

```ts
await db.wrap(async () => {
  const [user] = await sql`SELECT * FROM users WHERE id = ${id}`;
  await sendWelcomeEmail(user); // no query running, but still inside wrap()
  await sql`UPDATE users SET welcomed = true WHERE id = ${id}`;
});
```

## Serverless hosts

On hosts that freeze a function once it has responded, keep it alive until the suspend
is sent, for example with `waitUntil(db.settled())`. See
[serverless platforms](../guides/serverless-platforms.md).

## WebSocket `Pool`

The driver's `Pool` has the node-postgres API. Track it with `trackPool()` from
`neon-auto-suspend/pg`; see [node-postgres](node-postgres.md). For a standalone
`Client`, wrap its work in `db.wrap()`, or call `db.begin()` before `client.connect()` and
the returned `release` after `client.end()`.

## Drizzle

Drizzle's `neon-http` driver accepts the tracked client directly; see
[Drizzle](drizzle.md).

## Tested with

`@neondatabase/serverless` 1.2.2, on 2026-12-03, against a Neon database (Postgres 18, AWS us-east-1), by
running the [example](../../examples/neon-http): queries and `sql.transaction()` ran correctly through `trackNeon()`. The suspend request
itself is covered by unit tests; this run didn't observe a real suspend.
