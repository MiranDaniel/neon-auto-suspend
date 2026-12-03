import { test } from "node:test";
import assert from "node:assert/strict";
import { trackPool } from "../src/pg.ts";
import { setup, sleep } from "./helpers.ts";

type Callback = (err: Error | undefined, client?: FakeClient, done?: () => void) => void;

class FakeClient {
  release!: (...args: unknown[]) => void;
  pool: FakePool;
  constructor(pool: FakePool) {
    this.pool = pool;
  }
  async query(text: string): Promise<{ rows: unknown[] }> {
    this.pool.runs.push({ text, inFlight: this.pool.probe() });
    await sleep(1);
    if (this.pool.failQuery) throw new Error('relation "nope" does not exist');
    return { rows: [{ ok: 1 }] };
  }
}

/** Mimics pg.Pool: `release` is reassigned on every checkout, and `query` uses `this.connect(cb)`. */
class FakePool {
  runs: { text: string; inFlight: number }[] = [];
  connects: number[] = [];
  releases: unknown[][] = [];
  failQuery = false;
  failConnect = false;
  totalCount = 0; // pg-pool exposes this; standalone clients don't
  probe: () => number;
  constructor(probe: () => number) {
    this.probe = probe;
  }

  connect(cb?: Callback): Promise<FakeClient> | undefined {
    this.connects.push(this.probe());
    const checkout = async () => {
      await sleep(1);
      if (this.failConnect) throw new Error("connection refused");
      const client = new FakeClient(this);
      client.release = (...args: unknown[]) => void this.releases.push(args);
      return client;
    };
    if (!cb) return checkout();
    checkout().then(
      (client) => cb(undefined, client, client.release),
      (error: Error) => cb(error),
    );
    return undefined;
  }

  query(text: string | { submit: () => void }, cb?: (err: Error | undefined, result?: unknown) => void): unknown {
    if (typeof text === "object") return text; // a Submittable (cursor, stream) is returned as is
    const result = new Promise((resolve, reject) => {
      this.connect((err, client) => {
        if (err || !client) return reject(err);
        client.query(text).then(
          (rows) => (client.release(), resolve(rows)),
          (error: Error) => (client.release(error), reject(error)),
        );
      });
    });
    if (!cb) return result;
    result.then((rows) => cb(undefined, rows), (error: Error) => cb(error));
    return undefined;
  }
}

function tracked(overrides = {}) {
  const { db, calls } = setup(overrides);
  const pool = new FakePool(() => db.inFlight);
  return { db, calls, pool: trackPool(pool, db) };
}

test("pool.query is tracked", async () => {
  const { db, calls, pool } = tracked();
  assert.deepEqual(await pool.query("SELECT 1"), { rows: [{ ok: 1 }] });
  assert.equal(pool.runs[0].inFlight, 1);
  await db.settled();
  assert.equal(calls.length, 1);
});

test("a rejected pool.query ends tracking", async () => {
  const { db, calls, pool } = tracked();
  pool.failQuery = true;
  await assert.rejects(pool.query("SELECT * FROM nope") as Promise<unknown>, /does not exist/);
  assert.equal(db.inFlight, 0);
  await db.settled();
  assert.equal(calls.length, 1);
});

test("pool.query's internal connect(cb) is not double counted", async () => {
  const { pool } = tracked();
  await pool.query("SELECT 1");
  assert.deepEqual(pool.connects, [1]);
  assert.equal(pool.runs[0].inFlight, 1);
});

test("a checked-out client counts until release", async () => {
  const { db, calls, pool } = tracked();
  const client = (await pool.connect())!;
  assert.equal(db.inFlight, 1);
  await client.query("BEGIN");
  await sleep(5);
  await client.query("COMMIT");
  await sleep(5);
  assert.equal(calls.length, 0, "must not suspend while a client is checked out");
  client.release();
  assert.equal(db.inFlight, 0);
  await db.settled();
  assert.equal(calls.length, 1);
});

test("release twice, or with an error, ends tracking once and forwards the arguments", async () => {
  const { db, pool } = tracked();
  const client = (await pool.connect())!;
  client.release(true);
  client.release();
  assert.equal(db.inFlight, 0);
  assert.deepEqual(pool.releases, [[true], []]);
  await db.settled();
});

test("a rejected connect() ends tracking", async () => {
  const { db, pool } = tracked();
  pool.failConnect = true;
  await assert.rejects(pool.connect()!, /connection refused/);
  assert.equal(db.inFlight, 0);
  await db.settled();
});

test("callback-style query and connect pass through untracked", async () => {
  const { db, calls, pool } = tracked();
  await new Promise<void>((resolve, reject) => pool.query("SELECT 1", (err) => (err ? reject(err) : resolve())));
  await new Promise<void>((resolve) =>
    pool.connect((_err, client) => {
      client!.release();
      resolve();
    }),
  );
  assert.equal(pool.runs[0].inFlight, 0);
  assert.deepEqual(pool.connects, [0, 0]);
  await sleep(5);
  assert.equal(db.inFlight, 0);
  assert.equal(calls.length, 0);
});

test("submittables such as cursors pass through untracked", () => {
  const { db, pool } = tracked();
  const cursor = { submit() {} };
  assert.equal(pool.query(cursor), cursor);
  assert.equal(db.inFlight, 0);
});

test("a standalone client is rejected and left unpatched", () => {
  const { db } = setup();
  const query = async () => ({ rows: [] });
  const client = { query, connect: async () => undefined };
  assert.throws(() => trackPool(client, db), /trackPool\(\) expects a pool/);
  assert.equal(client.query, query);
});

test("a checkout without release() ends tracking right away", async () => {
  const { db, calls } = setup();
  const pool = trackPool({ totalCount: 0, query: async () => ({ rows: [] }), connect: async () => undefined }, db);
  assert.equal(await pool.connect(), undefined);
  assert.equal(db.inFlight, 0);
  await db.settled();
  assert.equal(calls.length, 1);
});

test("the same pool object is returned, so instanceof still works", () => {
  const { db } = setup();
  const pool = new FakePool(() => db.inFlight);
  const result = trackPool(pool, db);
  assert.equal(result, pool);
  assert.ok(result instanceof FakePool);
});

test("wrapping twice with the same tracker doesn't double count", async () => {
  const { db } = setup();
  const pool = trackPool(trackPool(new FakePool(() => db.inFlight), db), db);
  await pool.query("SELECT 1");
  assert.equal(pool.runs[0].inFlight, 1);
  const client = (await pool.connect())!;
  assert.equal(db.inFlight, 1);
  client.release();
  await db.settled();
});
