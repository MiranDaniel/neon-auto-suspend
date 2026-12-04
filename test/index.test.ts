import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { autoSuspend, parseEndpointId, NeonSuspendError, type SuspendInfo } from "../src/index.ts";
import { setup, sleep } from "./helpers.ts";

describe("scheduling", () => {
  test("suspends once after a call, with the right request", async () => {
    const { db, calls } = setup();
    assert.equal(await db.wrap(() => 42), 42);
    await db.settled();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://console.neon.tech/api/v2/projects/proj/endpoints/ep-x/suspend");
    assert.equal(calls[0].init.method, "POST");
    assert.deepEqual(calls[0].init.headers, { Authorization: "Bearer key", Accept: "application/json" });
    assert.ok(calls[0].init.signal instanceof AbortSignal);
  });

  test("concurrent calls suspend once, after the last one ends", async () => {
    const { db, calls } = setup();
    const a = db.wrap(() => sleep(10));
    const b = db.wrap(() => sleep(40));
    await a;
    await sleep(5);
    assert.equal(calls.length, 0, "must not suspend while b is still running");
    assert.equal(db.inFlight, 1);
    await b;
    await db.settled();
    assert.equal(calls.length, 1);
    assert.equal(db.inFlight, 0);
  });

  test("back-to-back awaited calls coalesce into one suspend", async () => {
    const { db, calls } = setup();
    await db.wrap(() => 1);
    await db.wrap(() => 2);
    await db.settled();
    assert.equal(calls.length, 1);
  });

  test("delayMs postpones the suspend", async () => {
    const { db, calls } = setup({ delayMs: 50 });
    await db.wrap(() => 1);
    await sleep(10);
    assert.equal(calls.length, 0);
    await db.settled();
    assert.equal(calls.length, 1);
  });

  test("a call that starts during an in-flight suspend waits for it", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const order: string[] = [];
    const { db } = setup({}, async () => {
      order.push("suspend:start");
      await gate;
      order.push("suspend:end");
      return new Response("{}");
    });
    await db.wrap(() => order.push("first"));
    await sleep(5); // let the timer fire and the suspend start
    const second = db.wrap(() => order.push("second"));
    await sleep(5);
    release();
    await second;
    assert.deepEqual(order.slice(0, 4), ["first", "suspend:start", "suspend:end", "second"]);
    await db.settled();
  });

  test("a throwing call still suspends and rethrows", async () => {
    const { db, calls } = setup();
    await assert.rejects(
      db.wrap(() => {
        throw new Error("boom");
      }),
      /boom/,
    );
    await db.settled();
    assert.equal(calls.length, 1);
  });

  test("begin() returns an idempotent release", async () => {
    const { db, calls } = setup();
    const release = await db.begin();
    assert.equal(db.inFlight, 1);
    release();
    release();
    assert.equal(db.inFlight, 0);
    await db.settled();
    assert.equal(calls.length, 1);
  });

  test("cancel() drops a scheduled suspend and settles", async () => {
    const { db, calls } = setup({ delayMs: 30 });
    await db.wrap(() => 1);
    assert.equal(db.cancel(), true);
    assert.equal(db.cancel(), false);
    await db.settled();
    await sleep(40);
    assert.equal(calls.length, 0);
  });

  test("wrapFn forwards arguments and results", async () => {
    const { db, calls } = setup();
    const add = db.wrapFn((a: number, b: number) => Promise.resolve(a + b));
    assert.equal(await add(2, 3), 5);
    await db.settled();
    assert.equal(calls.length, 1);
  });
});

describe("waiting for the suspend operation", () => {
  const running = () =>
    new Response(JSON.stringify({ operations: [{ id: "op-1", action: "suspend_compute", status: "running" }] }));
  const operation = (status: string) => new Response(JSON.stringify({ operation: { id: "op-1", status } }));

  test("calls wait until the suspend operation has finished", async () => {
    const order: string[] = [];
    let polls = 0;
    const { db, calls } = setup({}, ({ url }) => {
      if (url.endsWith("/suspend")) return running();
      polls++;
      if (polls < 2) return operation("running");
      order.push("operation finished");
      return operation("finished");
    });
    await db.wrap(() => 1);
    await sleep(5); // the POST has answered; the operation is still running
    await db.wrap(() => order.push("second call"));
    assert.deepEqual(order.slice(0, 2), ["operation finished", "second call"]);
    assert.match(calls[1].url, /\/projects\/proj\/operations\/op-1$/);
    assert.equal(calls[1].init.method, "GET");
    await db.settled();
  });

  test("a suspend operation that fails is reported to onError", async () => {
    const errors: NeonSuspendError[] = [];
    const { db } = setup({ onError: (e) => errors.push(e) }, ({ url }) =>
      url.endsWith("/suspend") ? running() : operation("failed"),
    );
    await db.wrap(() => 1);
    await db.settled();
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /suspend operation op-1 ended as failed/);
    assert.equal(errors[0].retryable, false);
  });

  test("stops waiting after timeoutMs and lets calls through", async () => {
    const suspended: SuspendInfo[] = [];
    const { db } = setup({ timeoutMs: 60, onSuspend: (i) => suspended.push(i) }, ({ url }) =>
      url.endsWith("/suspend") ? running() : operation("running"),
    );
    const started = Date.now();
    await db.wrap(() => 1);
    await db.settled();
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 50 && elapsed < 1000, `waited ${elapsed} ms`);
    assert.equal(suspended.length, 1);
  });
});

describe("failures and retries", () => {
  const status = (code: number, text = "") => () => new Response(text, { status: code });

  test("retries a 423 and reports the attempts", async () => {
    const infos: SuspendInfo[] = [];
    const { db, calls } = setup({ onSuspend: (i) => infos.push(i) }, (_c, n) =>
      n === 1 ? new Response("busy", { status: 423 }) : new Response("{}"),
    );
    await db.wrap(() => 1);
    await db.settled();
    assert.equal(calls.length, 2);
    assert.equal(infos.length, 1);
    assert.equal(infos[0].attempts, 2);
    assert.equal(infos[0].endpointId, "ep-x");
  });

  test("does not retry a 401", async () => {
    const errors: NeonSuspendError[] = [];
    const { db, calls } = setup({ onError: (e) => errors.push(e) }, status(401, "bad key"));
    assert.equal(await db.wrap(() => "ok"), "ok");
    await db.settled();
    assert.equal(calls.length, 1);
    assert.equal(errors[0].status, 401);
    assert.equal(errors[0].body, "bad key");
    assert.equal(errors[0].retryable, false);
  });

  test("gives up after retry.attempts", async () => {
    const errors: NeonSuspendError[] = [];
    const { db, calls } = setup({ onError: (e) => errors.push(e) }, status(503));
    await db.wrap(() => 1);
    await db.settled();
    assert.equal(calls.length, 3);
    assert.equal(errors[0].attempts, 3);
  });

  test("retry: false tries once", async () => {
    const { db, calls } = setup({ retry: false, onError: () => {} }, status(503));
    await db.wrap(() => 1);
    await db.settled();
    assert.equal(calls.length, 1);
  });

  test("honors Retry-After, capped at maxDelayMs", async () => {
    const started = Date.now();
    const { db, calls } = setup({ retry: { minDelayMs: 1, maxDelayMs: 60 } }, (_c, n) =>
      n === 1 ? new Response("", { status: 429, headers: { "Retry-After": "10" } }) : new Response("{}"),
    );
    await db.suspend();
    assert.equal(calls.length, 2);
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 55 && elapsed < 1000, `waited ${elapsed} ms`);
  });

  test("times out a hanging request", async () => {
    // AbortSignal.timeout() uses an unref'd timer; keep the loop alive like a real socket would.
    const keepAlive = setInterval(() => {}, 1_000);
    try {
      const { db } = setup({ timeoutMs: 20, retry: false }, ({ init }) => {
        return new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
      });
      const error = await db.suspend().then(
        () => assert.fail("should reject"),
        (e: unknown) => e,
      );
      assert.ok(error instanceof NeonSuspendError);
      assert.equal(error.status, undefined);
      assert.equal(error.retryable, true);
    } finally {
      clearInterval(keepAlive);
    }
  });

  test("suspend() rejects with NeonSuspendError", async () => {
    const { db } = setup({ retry: false }, status(500, "oops"));
    await assert.rejects(db.suspend(), (e: unknown) => e instanceof NeonSuspendError && /500.*oops/.test(e.message));
  });

  test("a throwing callback does not break tracking", async () => {
    const original = console.error;
    console.error = () => {};
    try {
      const { db, calls } = setup({
        onSuspend: () => {
          throw new Error("callback bug");
        },
      });
      await db.wrap(() => 1);
      await db.settled();
      await db.wrap(() => 2);
      await db.settled();
      assert.equal(calls.length, 2);
    } finally {
      console.error = original;
    }
  });
});

describe("shouldSuspend", () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  }

  test("false skips the suspend quietly and settles", async () => {
    const errors: unknown[] = [];
    const lines: string[] = [];
    let asked = 0;
    const { db, calls } = setup({
      shouldSuspend: () => {
        asked++;
        return false;
      },
      onError: (e) => errors.push(e),
      debug: (m) => lines.push(m),
    });
    await db.wrap(() => 1);
    await db.settled();
    assert.equal(asked, 1);
    assert.equal(calls.length, 0);
    assert.equal(errors.length, 0);
    assert.ok(lines.some((l) => l.includes("shouldSuspend returned false")));
  });

  test("the next call that ends schedules a new suspend", async () => {
    const answers = [false, true];
    const { db, calls } = setup({ shouldSuspend: async () => answers.shift()! });
    await db.wrap(() => 1);
    await db.settled();
    assert.equal(calls.length, 0);
    await db.wrap(() => 2);
    await db.settled();
    assert.equal(calls.length, 1);
  });

  test("a throwing hook skips the suspend and goes to onError", async () => {
    const hooks = [
      () => {
        throw new Error("lookup failed");
      },
      () => Promise.reject(new Error("lookup failed")),
    ];
    for (const hook of hooks) {
      const errors: NeonSuspendError[] = [];
      const { db, calls } = setup({ shouldSuspend: hook, onError: (e) => errors.push(e) });
      await db.wrap(() => 1);
      await db.settled();
      assert.equal(calls.length, 0);
      assert.equal(errors.length, 1);
      assert.ok(errors[0] instanceof NeonSuspendError);
      assert.match(errors[0].message, /shouldSuspend threw: lookup failed/);
      assert.equal(errors[0].attempts, 0);
      assert.equal(errors[0].retryable, false);
      assert.equal((errors[0].cause as Error).message, "lookup failed");
    }
  });

  test("a call that starts while the hook runs waits for it, and that suspend is skipped", async () => {
    const first = deferred<boolean>();
    let asked = 0;
    const order: string[] = [];
    const { db, calls } = setup({ shouldSuspend: () => (++asked === 1 ? first.promise : true) }, () => {
      order.push(`suspend with ${db.inFlight} running`);
      return new Response("{}");
    });
    await db.wrap(() => order.push("first"));
    await sleep(5); // the timer fires and the hook is asked
    assert.equal(asked, 1);
    let started = false;
    const second = db.wrap(() => {
      started = true;
      order.push("second");
    });
    await sleep(5);
    assert.equal(started, false, "must wait for the hook");
    first.resolve(true);
    await second;
    await db.settled();
    assert.deepEqual(order, ["first", "second", "suspend with 0 running"]);
    assert.equal(calls.length, 1);
    assert.equal(asked, 2);
  });

  test("settled() waits for the hook and the suspend after it", async () => {
    const answer = deferred<boolean>();
    const { db, calls } = setup({ shouldSuspend: () => answer.promise });
    await db.wrap(() => 1);
    await sleep(5);
    let done = false;
    const settled = db.settled().then(() => (done = true));
    await sleep(5);
    assert.equal(done, false);
    answer.resolve(true);
    await settled;
    assert.equal(calls.length, 1);
  });

  test("a tracked call made inside the hook waits instead of re-asking it forever", async () => {
    let asked = 0;
    let misbehave = true;
    const { db, calls } = setup({
      shouldSuspend: () => {
        asked++;
        if (!misbehave) return false;
        return db.wrap(() => 1).then(() => true); // misuse: a tracked call inside the hook
      },
    });
    try {
      await db.wrap(() => 1);
      await sleep(50);
      assert.equal(asked, 1, "the hook must not be asked again on every tick");
      assert.equal(calls.length, 0);
    } finally {
      misbehave = false; // ends the loop if there is one, so the test process can exit
    }
  });

  test("a manual suspend() ignores the hook", async () => {
    let asked = 0;
    const { db, calls } = setup({
      shouldSuspend: () => {
        asked++;
        return false;
      },
    });
    await db.suspend();
    assert.equal(asked, 0);
    assert.equal(calls.length, 1);
  });
});

describe("configuration", () => {
  const url = "postgresql://user:pw@ep-cool-darkness-123456-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require";

  test("parseEndpointId handles direct, pooled and foreign hosts", () => {
    assert.equal(parseEndpointId(url), "ep-cool-darkness-123456");
    assert.equal(parseEndpointId(url.replace("-pooler", "")), "ep-cool-darkness-123456");
    assert.equal(parseEndpointId("postgres://u:p@ep-a-1.c-2.eu-central-1.aws.neon.tech/db"), "ep-a-1");
    assert.equal(parseEndpointId("postgres://u:p@localhost:5432/db"), undefined);
    assert.equal(parseEndpointId("not a url"), undefined);
  });

  test("reads everything from env, including DATABASE_URL", async () => {
    const { db, calls } = setup({
      apiKey: undefined,
      projectId: undefined,
      endpointId: undefined,
      env: { NEON_API_KEY: "envkey", NEON_PROJECT_ID: "envproj", DATABASE_URL: url },
    });
    await db.wrap(() => 1);
    await db.settled();
    assert.match(calls[0].url, /\/projects\/envproj\/endpoints\/ep-cool-darkness-123456\/suspend$/);
    assert.deepEqual(calls[0].init.headers, { Authorization: "Bearer envkey", Accept: "application/json" });
  });

  test("explicit options beat env", async () => {
    const { db, calls } = setup({
      endpointId: undefined,
      connectionString: url,
      env: { NEON_ENDPOINT_ID: "ep-from-env" },
    });
    await db.wrap(() => 1);
    await db.settled();
    assert.match(calls[0].url, /ep-cool-darkness-123456/);
  });

  test("ignores non-string and empty env values", async () => {
    const { db, calls } = setup({
      apiKey: undefined,
      projectId: undefined,
      endpointId: undefined,
      env: { NEON_API_KEY: "k", NEON_PROJECT_ID: "p", NEON_ENDPOINT_ID: "", DATABASE_URL: url, KV: { get() {} } },
    });
    await db.wrap(() => 1);
    await db.settled();
    assert.match(calls[0].url, /\/projects\/p\/endpoints\/ep-cool-darkness-123456\/suspend$/);
  });

  test("missing config throws a helpful TypeError", () => {
    assert.throws(() => autoSuspend({ env: {} }), /missing apiKey.*NEON_API_KEY/);
    assert.throws(() => autoSuspend({ env: { NEON_API_KEY: "k" } }), /missing projectId.*NEON_PROJECT_ID/);
    assert.throws(
      () => autoSuspend({ env: { NEON_API_KEY: "k", NEON_PROJECT_ID: "p" } }),
      /missing endpointId/,
    );
    assert.throws(() => autoSuspend({ env: {}, connectionString: "postgres://localhost/db" }), /no Neon endpoint/);
  });

  test("rejects invalid numbers", () => {
    assert.throws(() => setup({ delayMs: -1 }), /delayMs/);
    assert.throws(() => setup({ timeoutMs: 0 }), /timeoutMs/);
    assert.throws(() => setup({ retry: { attempts: 0 } }), /retry.attempts/);
  });

  test("rejects a shouldSuspend that isn't a function", () => {
    assert.throws(() => setup({ shouldSuspend: true as never }), /shouldSuspend must be a function/);
  });

  test("enabled: false needs no config and never calls the API", async () => {
    let fetched = false;
    const db = autoSuspend({
      enabled: false,
      env: {},
      fetch: (async () => {
        fetched = true;
        return new Response("{}");
      }) as unknown as typeof fetch,
    });
    assert.equal(await db.wrap(() => "passthrough"), "passthrough");
    await db.suspend();
    await db.settled();
    assert.equal(fetched, false);
  });

  test("debug receives lifecycle messages", async () => {
    const lines: string[] = [];
    const { db } = setup({ debug: (m) => lines.push(m) });
    await db.wrap(() => 1);
    await db.settled();
    assert.ok(lines.includes("watching ep-x (project proj), suspend delay 0 ms"));
    assert.ok(lines.includes("suspend scheduled in 0 ms"));
    assert.ok(lines.includes("suspending ep-x"));
    assert.ok(lines.some((l) => /^ep-x suspended \(\d+ ms, 1 attempt\)$/.test(l)));
  });

  test("debug says when a new call postpones a scheduled suspend", async () => {
    const lines: string[] = [];
    const { db } = setup({ debug: (m) => lines.push(m), delayMs: 50 });
    await db.wrap(() => 1);
    await db.wrap(() => 2);
    await db.settled();
    assert.deepEqual(
      lines.filter((l) => l.startsWith("suspend scheduled") || l.includes("postponed") || l.includes("cancelled")),
      ["suspend scheduled in 50 ms", "a call started; suspend postponed until calls end", "suspend scheduled in 50 ms"],
    );
  });

  test("default onError message is plain", async () => {
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (message: string) => warnings.push(message);
    try {
      const { db } = setup({ retry: false }, () => new Response("bad key", { status: 401 }));
      await db.wrap(() => 1);
      await db.settled();
    } finally {
      console.warn = original;
    }
    assert.equal(warnings.length, 1);
    assert.ok(
      warnings[0].startsWith("[neon-auto-suspend] suspend failed: Neon API responded 401"),
      warnings[0],
    );
  });
});
