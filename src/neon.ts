// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 MiranDaniel
/**
 * Tracks every query of a `neon()` client from `@neondatabase/serverless`.
 *
 * @packageDocumentation
 */
import type { AutoSuspend } from "./index.js";

/** The parts of a `neon()` client that {@link trackNeon} relies on. */
export interface NeonLike {
  (strings: TemplateStringsArray, ...params: any[]): PromiseLike<unknown>;
  query(text: string, params?: any[], opts?: any): PromiseLike<unknown>;
  unsafe(raw: string): unknown;
  transaction(queries: any, opts?: any): Promise<unknown>;
}

const TRACKER = Symbol("neon-auto-suspend");

/**
 * Returns a version of a `neon()` client whose queries are tracked by `db`: each query
 * counts from the moment it runs until it finishes, and `sql.transaction()` counts as one
 * call. Queries stay lazy and composable, so they can still be passed to `transaction()`.
 * Also works as Drizzle's `neon-http` client.
 *
 * @example
 * import { neon } from "@neondatabase/serverless";
 * import { autoSuspend } from "neon-auto-suspend";
 * import { trackNeon } from "neon-auto-suspend/neon";
 *
 * const sql = trackNeon(neon(process.env.DATABASE_URL!), autoSuspend());
 * const rows = await sql`SELECT now()`;
 */
export function trackNeon<T extends NeonLike>(sql: T, db: AutoSuspend): T {
  if ((sql as { [TRACKER]?: AutoSuspend })[TRACKER] === db) return sql;
  // Drivers before 1.0 have no `query()` and return plain thenables that can't be tracked.
  if (typeof (sql as Partial<NeonLike>).query !== "function") throw unsupported();

  // The driver's query objects run `this.execute(queryData, opts)` when awaited.
  const track = <Q>(query: Q): Q => {
    const target = query as { execute?: (...args: unknown[]) => Promise<unknown> };
    const execute = target.execute;
    if (typeof execute !== "function") throw unsupported();
    target.execute = (...args) => db.wrap(() => execute.apply(query, args));
    return query;
  };

  const client: NeonLike = sql;
  const tracked = (strings: TemplateStringsArray, ...params: unknown[]) => track(client(strings, ...params));
  return Object.assign(tracked, sql, {
    query: (...args: [text: string, params?: any[], opts?: any]) => track(client.query(...args)),
    unsafe: (raw: string) => client.unsafe(raw),
    transaction: (...args: [queries: any, opts?: any]) => db.wrap(() => client.transaction(...args)),
    [TRACKER]: db,
  }) as unknown as T;
}

function unsupported(): TypeError {
  return new TypeError(
    "[neon-auto-suspend] trackNeon() needs @neondatabase/serverless 1.0 or later; with older drivers, wrap queries in db.wrap()",
  );
}
