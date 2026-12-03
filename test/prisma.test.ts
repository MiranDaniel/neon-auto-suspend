import { test } from "node:test";
import assert from "node:assert/strict";
import { autoSuspendExtension } from "../src/prisma.ts";
import { setup, sleep } from "./helpers.ts";

test("the extension has Prisma's shape", () => {
  const { db } = setup();
  const extension = autoSuspendExtension(db);
  assert.equal(extension.name, "neon-auto-suspend");
  assert.equal(typeof extension.query.$allOperations, "function");
});

test("each operation is tracked, with args and result passed through", async () => {
  const { db, calls } = setup();
  const { query } = autoSuspendExtension(db);
  const seen: { args: unknown; inFlight: number }[] = [];
  const result = await query.$allOperations({
    args: { where: { id: 1 } },
    query: async (args) => {
      seen.push({ args, inFlight: db.inFlight });
      await sleep(1);
      return { id: 1, name: "Ada" };
    },
  });
  assert.deepEqual(result, { id: 1, name: "Ada" });
  assert.deepEqual(seen, [{ args: { where: { id: 1 } }, inFlight: 1 }]);
  await db.settled();
  assert.equal(calls.length, 1);
});

test("a throwing operation ends tracking and rethrows", async () => {
  const { db, calls } = setup();
  const { query } = autoSuspendExtension(db);
  await assert.rejects(
    query.$allOperations({
      args: {},
      query: async () => {
        throw new Error("Unique constraint failed on the fields: (`email`)");
      },
    }),
    /Unique constraint/,
  );
  assert.equal(db.inFlight, 0);
  await db.settled();
  assert.equal(calls.length, 1);
});

test("db.wrap around a multi-step transaction keeps it as one tracked call", async () => {
  const { db, calls } = setup({ delayMs: 0 });
  const { query } = autoSuspendExtension(db);
  const op = (n: number) => query.$allOperations({ args: { n }, query: async (args) => args });
  await db.wrap(async () => {
    await op(1);
    await sleep(5); // a gap between two statements of an interactive transaction
    assert.equal(calls.length, 0, "must not suspend inside the transaction");
    await op(2);
  });
  await db.settled();
  assert.equal(calls.length, 1);
});
