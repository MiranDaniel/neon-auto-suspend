// neon-auto-suspend with the Neon serverless driver over HTTP.
import { neon } from "@neondatabase/serverless";
import { autoSuspend } from "neon-auto-suspend";
import { trackNeon } from "neon-auto-suspend/neon";

const db = autoSuspend({
  debug: true,
  onSuspend: ({ durationMs, attempts }) => console.log(`compute suspended (API call took ${durationMs} ms, ${attempts} attempt(s))`),
});
const sql = trackNeon(neon(process.env.DATABASE_URL!), db);

await sql`CREATE TABLE IF NOT EXISTS notes (id serial PRIMARY KEY, body text NOT NULL)`;
await sql`INSERT INTO notes (body) VALUES (${"written by examples/neon-http"})`;
const [inserted, [total]] = await sql.transaction([
  sql`SELECT body FROM notes ORDER BY id DESC LIMIT 1`,
  sql`SELECT count(*)::int AS count FROM notes`,
]);
console.log(`latest note: ${inserted[0]?.body}; ${total?.count} note(s) in total`);
await db.settled();

console.log("waiting 10 s while the compute is suspended...");
await new Promise((resolve) => setTimeout(resolve, 10_000));

const started = performance.now();
await sql`SELECT 1`;
console.log(`first query after the suspend: ${Math.round(performance.now() - started)} ms`);
await db.settled();
