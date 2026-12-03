# Prisma

[Docs](../README.md) › Integrations › Prisma

`autoSuspendExtension()` is a [Prisma Client extension](https://www.prisma.io/docs/orm/prisma-client/client-extensions)
that tracks every Prisma operation. It doesn't import anything from Prisma, so it works
with any driver adapter. The examples use Prisma 7 with `@prisma/adapter-neon`.

## Install

```sh
npm install neon-auto-suspend @prisma/client @prisma/adapter-neon
npm install --save-dev prisma
```

Set up the schema and `prisma.config.ts` as in
[Prisma's Neon guide](https://www.prisma.io/docs/orm/overview/databases/neon), then run
`npx prisma generate`.

## Set up

```ts
import { PrismaNeon } from "@prisma/adapter-neon";
import { autoSuspend } from "neon-auto-suspend";
import { autoSuspendExtension } from "neon-auto-suspend/prisma";
import { PrismaClient } from "./generated/prisma/client";

export const db = autoSuspend();

const adapter = new PrismaNeon({ connectionString: process.env.DATABASE_URL! });
export const prisma = new PrismaClient({ adapter }).$extends(autoSuspendExtension(db));

const users = await prisma.user.findMany();
```

Use the extended client everywhere. Operations on the plain `PrismaClient` aren't tracked.

## What is tracked

| Call | Tracked as |
| --- | --- |
| Model operations (`findMany`, `create`, …) | One call each, while it runs. |
| Raw queries (`$queryRaw`, `$executeRaw`) | One call each. |
| `$transaction([op1, op2])` (batch) | Each operation, run together. |
| `$transaction(async (tx) => …)` (interactive) | Each operation on `tx`. **Wrap it; see below.** |

## Interactive transactions

**Always wrap interactive transactions in `db.wrap()`.** The extension tracks Prisma
operations, but a transaction's `BEGIN` and `COMMIT`, and the gaps between its
statements, are not operations. Unwrapped, a suspend can be sent while the transaction
is starting or between its statements, and the transaction then fails, even when its
statements run back to back. Wrapped, the whole transaction counts as one call:

```ts
await db.wrap(() =>
  prisma.$transaction(async (tx) => {
    const from = await tx.account.update({ where: { id: fromId }, data: { balance: { decrement: amount } } });
    if (from.balance < 0) throw new Error("insufficient funds");
    await tx.account.update({ where: { id: toId }, data: { balance: { increment: amount } } });
  }),
);
```

## Tested with

Prisma 7.10.1 and `@prisma/adapter-neon` 7.10.1, on 2026-12-03, against a Neon database (Postgres 18, AWS us-east-1), by
running the [example](../../examples/prisma): operations ran correctly through `autoSuspendExtension()`, and an interactive
transaction wrapped in `db.wrap()` held off the suspend through a 2-second pause
between its statements. The suspend request
itself is covered by unit tests; this run didn't observe a real suspend.
