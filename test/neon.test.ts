import { test } from "node:test";
import assert from "node:assert/strict";
import { trackNeon } from "../src/neon.ts";
import { setup, sleep } from "./helpers.ts";

type Executor = (data: unknown, opts?: unknown) => Promise<unknown>;

/** Mimics @neondatabase/serverless 1.x: lazy queries that run `this.execute(...)` when awaited. */
class FakeQuery {
  execute: Executor;
  queryData: unknown;
  opts: unknown;
  constructor(execute: Executor, queryData: unknown, opts?: unknown) {
    this.execute = execute;
    this.queryData = queryData;
    this.opts = opts;
  }
  then<A = unknown, B = never>(
    resolve?: ((value: unknown) => A | PromiseLike<A>) | null,
    reject?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    return this.execute(this.queryData, this.opts).then(resolve, reject);
  }
}

/** A fake `neon()` client. `probe` is read whenever the "database" runs something. */
function fakeNeon(probe: () => number, options: { fail?: boolean } = {}) {
  const runs: { data: unknown; inFlight: number }[] = [];
  const run: Executor = async (data) => {
    runs.push({ data, inFlight: probe() });
    await sleep(1);
    if (options.fail) throw new Error("syntax error at or near SELEC");
    return [{ ok: 1 }];
  };
  const sql = Object.assign((strings: TemplateStringsArray, ...params: unknown[]) => new FakeQuery(run, { strings, params }), {
    query: (text: string, params?: unknown[], opts?: unknown) => new FakeQuery(run, { text, params }, opts),
    unsafe: (raw: string) => ({ raw }),
    transaction: async (queries: FakeQuery[] | ((s: unknown) => FakeQuery[]), _opts?: unknown) => {
      const list = typeof queries === "function" ? queries(sql) : queries;
      if (!list.every((q) => q instanceof FakeQuery)) throw new Error("transaction() expects query objects");
      return run(list.map((q) => q.queryData));
    },
  });
  return { sql, runs };
}

test("tagged template queries are tracked", async () => {
  const { db, calls } = setup();
  const { sql, runs } = fakeNeon(() => db.inFlight);
  const tracked = trackNeon(sql, db);
  assert.deepEqual(await tracked`SELECT ${1}`, [{ ok: 1 }]);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].inFlight, 1);
  await db.settled();
  assert.equal(calls.length, 1);
});

test("query() works unbound, the way Drizzle calls it", async () => {
  const { db, calls } = setup();
  const { sql, runs } = fakeNeon(() => db.inFlight);
  const query = trackNeon(sql, db).query;
  assert.deepEqual(await query("SELECT 1", []), [{ ok: 1 }]);
  assert.equal(runs[0].inFlight, 1);
  await db.settled();
  assert.equal(calls.length, 1);
});

test("transaction() with an array is tracked once and accepts tracked queries", async () => {
  const { db, calls } = setup();
  const { sql, runs } = fakeNeon(() => db.inFlight);
  const tracked = trackNeon(sql, db);
  await tracked.transaction([tracked`SELECT 1`, tracked.query("SELECT $1", [2])]);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].inFlight, 1);
  assert.equal((runs[0].data as unknown[]).length, 2);
  await db.settled();
  assert.equal(calls.length, 1);
});

test("transaction() with a callback is tracked", async () => {
  const { db, calls } = setup();
  const { sql, runs } = fakeNeon(() => db.inFlight);
  const tracked = trackNeon(sql, db);
  await tracked.transaction((s: unknown) => [(s as typeof sql)`SELECT 1`]);
  assert.equal(runs[0].inFlight, 1);
  await db.settled();
  assert.equal(calls.length, 1);
});

test("queries that are never awaited are not counted", async () => {
  const { db, calls } = setup();
  const { sql, runs } = fakeNeon(() => db.inFlight);
  const tracked = trackNeon(sql, db);
  tracked`SELECT 1`;
  tracked.query("SELECT 2");
  await sleep(5);
  assert.equal(db.inFlight, 0);
  assert.equal(runs.length, 0);
  assert.equal(calls.length, 0);
});

test("a failing query ends tracking and reaches the caller", async () => {
  const { db, calls } = setup();
  const { sql } = fakeNeon(() => db.inFlight, { fail: true });
  const tracked = trackNeon(sql, db);
  await assert.rejects(async () => await tracked`SELEC 1`, /syntax error/);
  assert.equal(db.inFlight, 0);
  await db.settled();
  assert.equal(calls.length, 1);
});

test("wrapping twice with the same tracker doesn't double count", async () => {
  const { db } = setup();
  const { sql, runs } = fakeNeon(() => db.inFlight);
  const once = trackNeon(sql, db);
  const twice = trackNeon(once, db);
  assert.equal(twice, once);
  await twice`SELECT 1`;
  assert.equal(runs[0].inFlight, 1);
  await db.settled();
});

test("a pre-1.0 neon() client without query() is rejected", () => {
  const { db } = setup();
  const legacy = Object.assign((_strings: TemplateStringsArray) => Promise.resolve([]), {
    transaction: async () => [],
  });
  assert.throws(() => trackNeon(legacy as never, db), /@neondatabase\/serverless 1\.0 or later/);
});

test("a query object without execute() fails loudly instead of going untracked", () => {
  const { db } = setup();
  const plain = Promise.resolve([]); // like 0.10.x: a thenable with no execute()
  const sql = Object.assign((_strings: TemplateStringsArray) => plain, {
    query: (_text: string) => plain,
    unsafe: (raw: string) => raw,
    transaction: async () => [],
  });
  const tracked = trackNeon(sql, db);
  assert.throws(() => tracked`SELECT 1`, /@neondatabase\/serverless 1\.0 or later/);
  assert.throws(() => tracked.query("SELECT 1"), /@neondatabase\/serverless 1\.0 or later/);
});

test("unsafe() passes through", () => {
  const { db } = setup();
  const { sql } = fakeNeon(() => db.inFlight);
  assert.deepEqual(trackNeon(sql, db).unsafe("now()"), { raw: "now()" });
});

test("the result keeps the client's type", () => {
  const { db } = setup();
  const { sql } = fakeNeon(() => db.inFlight);
  const tracked: typeof sql = trackNeon(sql, db);
  assert.equal(typeof tracked.query, "function");
});
