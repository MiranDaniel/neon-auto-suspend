// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 MiranDaniel
/**
 * Tracks a node-postgres-compatible pool: `pg.Pool`, or the `Pool` from
 * `@neondatabase/serverless`.
 *
 * @packageDocumentation
 */
import type { AutoSuspend } from "./index.js";

/** The parts of a pool that {@link trackPool} relies on. */
export interface PoolLike {
  query(...args: any[]): any;
  connect(...args: any[]): any;
}

const TRACKER = Symbol("neon-auto-suspend");

/**
 * Tracks a pool's work with `db`. `pool.query()` counts while it runs, and a client from
 * `pool.connect()` counts from checkout until `client.release()`, so a transaction on it
 * is never interrupted by a suspend. Callback-style calls and submittables (cursors,
 * streams) pass through untracked.
 *
 * Patches the pool in place and returns the same object, so `instanceof Pool` checks
 * (Drizzle uses them) keep working.
 *
 * A suspend closes the pool's idle connections, so give the pool an `error` listener:
 * an unhandled `error` event crashes Node.
 *
 * @example
 * import pg from "pg";
 * import { autoSuspend } from "neon-auto-suspend";
 * import { trackPool } from "neon-auto-suspend/pg";
 *
 * const pool = trackPool(new pg.Pool({ connectionString: process.env.DATABASE_URL }), autoSuspend());
 * pool.on("error", (error) => console.warn("idle connection closed:", error.message));
 */
export function trackPool<T extends PoolLike>(pool: T, db: AutoSuspend): T {
  const target: PoolLike & { [TRACKER]?: AutoSuspend } = pool;
  if (target[TRACKER] === db) return pool;
  // pg-pool (pg.Pool and the Neon Pool) exposes totalCount; a standalone Client doesn't.
  // Tracking a Client's queries one by one would let a suspend close its only connection.
  if (!("totalCount" in target)) {
    throw new TypeError(
      "[neon-auto-suspend] trackPool() expects a pool (pg.Pool or the Neon Pool), not a standalone Client; wrap a client's work in db.wrap() instead",
    );
  }

  const query = target.query;
  const connect = target.connect;

  target.query = (...args: any[]) => {
    const first = args[0];
    const untracked =
      typeof args[args.length - 1] === "function" || (typeof first?.submit === "function");
    return untracked ? query.apply(pool, args) : db.wrap(() => query.apply(pool, args));
  };

  target.connect = (...args: any[]) => {
    if (typeof args[0] === "function") return connect.apply(pool, args);
    return (async () => {
      const end = await db.begin();
      let client: { release?: (...args: unknown[]) => unknown } | undefined;
      try {
        client = await connect.apply(pool, args);
      } catch (error) {
        end();
        throw error;
      }
      const release = client?.release;
      if (!client || typeof release !== "function") {
        // A standalone Client, not a pool checkout: nothing to release later.
        end();
        return client;
      }
      client.release = (...releaseArgs: unknown[]) => {
        end();
        return release.apply(client, releaseArgs);
      };
      return client;
    })();
  };

  target[TRACKER] = db;
  return pool;
}
