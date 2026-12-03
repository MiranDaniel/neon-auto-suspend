// neon-auto-suspend with Prisma 7 and the Neon driver adapter.
import { PrismaNeon } from "@prisma/adapter-neon";
import { autoSuspend } from "neon-auto-suspend";
import { autoSuspendExtension } from "neon-auto-suspend/prisma";
import { PrismaClient } from "./generated/prisma/client.ts";

const db = autoSuspend({
  debug: true,
  onSuspend: ({ durationMs, attempts }) => console.log(`compute suspended (API call took ${durationMs} ms, ${attempts} attempt(s))`),
});
const adapter = new PrismaNeon({ connectionString: process.env.DATABASE_URL! });
const prisma = new PrismaClient({ adapter }).$extends(autoSuspendExtension(db));

// Wrap interactive transactions, so the gap between their statements counts as busy.
const total = await db.wrap(() =>
  prisma.$transaction(async (tx) => {
    await tx.note.create({ data: { body: "written by examples/prisma" } });
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    return tx.note.count();
  }),
);
console.log(`transaction committed; ${total} note(s) in total`);
await db.settled();

console.log("waiting 10 s while the compute is suspended...");
await new Promise((resolve) => setTimeout(resolve, 10_000));

const started = performance.now();
await prisma.note.findFirst();
console.log(`first query after the suspend: ${Math.round(performance.now() - started)} ms`);
await db.settled();
await prisma.$disconnect();
