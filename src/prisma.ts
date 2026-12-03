// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 MiranDaniel
/**
 * A Prisma Client extension that tracks every Prisma operation.
 *
 * @packageDocumentation
 */
import type { AutoSuspend } from "./index.js";

/** The extension object for `prisma.$extends()`. */
export interface AutoSuspendPrismaExtension {
  name: "neon-auto-suspend";
  query: {
    $allOperations(params: { args: any; query: (args: any) => Promise<any> }): Promise<any>;
  };
}

/**
 * Returns a Prisma Client extension that runs every operation inside `db.wrap()`.
 * Needs no import from `@prisma/client`, so it works with any driver adapter.
 *
 * Each operation counts on its own. A transaction's `BEGIN`, `COMMIT` and the gaps between
 * its statements are not operations, so always wrap interactive transactions:
 * `db.wrap(() => prisma.$transaction(async (tx) => { … }))`.
 *
 * @example
 * import { PrismaClient } from "./generated/prisma/client";
 * import { PrismaNeon } from "@prisma/adapter-neon";
 * import { autoSuspend } from "neon-auto-suspend";
 * import { autoSuspendExtension } from "neon-auto-suspend/prisma";
 *
 * const db = autoSuspend();
 * const adapter = new PrismaNeon({ connectionString: process.env.DATABASE_URL! });
 * export const prisma = new PrismaClient({ adapter }).$extends(autoSuspendExtension(db));
 */
export function autoSuspendExtension(db: AutoSuspend): AutoSuspendPrismaExtension {
  return {
    name: "neon-auto-suspend",
    query: {
      $allOperations: ({ args, query }) => db.wrap(() => query(args)),
    },
  };
}
