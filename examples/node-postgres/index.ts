// neon-auto-suspend with node-postgres (pg.Pool).
import pg from "pg";
import { autoSuspend } from "neon-auto-suspend";
import { trackPool } from "neon-auto-suspend/pg";

const db = autoSuspend({
  debug: true,
  onSuspend: ({ durationMs, attempts }) => console.log(`compute suspended (API call took ${durationMs} ms, ${attempts} attempt(s))`),
});
const pool = trackPool(new pg.Pool({ connectionString: process.env.DATABASE_URL }), db);
// A suspend closes idle connections; without a listener their `error` event crashes Node.
pool.on("error", (error) => console.log(`idle connection closed: ${error.message}`));

await pool.query("CREATE TABLE IF NOT EXISTS notes (id serial PRIMARY KEY, body text NOT NULL)");

// A checked-out client counts until it is released, so the pause inside this
// transaction can't be interrupted by a suspend.
const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query("INSERT INTO notes (body) VALUES ($1)", ["written by examples/node-postgres"]);
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  const { rows } = await client.query<{ count: number }>("SELECT count(*)::int AS count FROM notes");
  await client.query("COMMIT");
  console.log(`transaction committed; ${rows[0]?.count} note(s) in total`);
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
}
await db.settled();

console.log("waiting 10 s while the compute is suspended...");
await new Promise((resolve) => setTimeout(resolve, 10_000));

const started = performance.now();
await pool.query("SELECT 1");
console.log(`first query after the suspend: ${Math.round(performance.now() - started)} ms`);
await db.settled();
await pool.end();
