// neon-auto-suspend with Drizzle over the Neon HTTP driver.
import { neon } from "@neondatabase/serverless";
import { count, desc, sql as raw } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import { pgTable, serial, text } from "drizzle-orm/pg-core";
import { autoSuspend } from "neon-auto-suspend";
import { trackNeon } from "neon-auto-suspend/neon";

const notes = pgTable("notes", {
  id: serial("id").primaryKey(),
  body: text("body").notNull(),
});

const tracker = autoSuspend({
  debug: true,
  onSuspend: ({ durationMs, attempts }) => console.log(`compute suspended (API call took ${durationMs} ms, ${attempts} attempt(s))`),
});
const db = drizzle({ client: trackNeon(neon(process.env.DATABASE_URL!), tracker) });

await db.execute(raw`CREATE TABLE IF NOT EXISTS notes (id serial PRIMARY KEY, body text NOT NULL)`);
const [, latest, [total]] = await db.batch([
  db.insert(notes).values({ body: "written by examples/drizzle" }),
  db.select().from(notes).orderBy(desc(notes.id)).limit(1),
  db.select({ count: count() }).from(notes),
]);
console.log(`latest note: ${latest[0]?.body}; ${total?.count} note(s) in total`);
await tracker.settled();

console.log("waiting 10 s while the compute is suspended...");
await new Promise((resolve) => setTimeout(resolve, 10_000));

const started = performance.now();
await db.execute(raw`SELECT 1`);
console.log(`first query after the suspend: ${Math.round(performance.now() - started)} ms`);
await tracker.settled();
