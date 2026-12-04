// Measures how long a Neon compute stays up, and so is billed, for one burst of
// queries: once with scale-to-zero alone, then RUNS times with neon-auto-suspend.
// The time comes from Neon itself: the endpoint's suspended_at minus its started_at.
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { autoSuspend, parseEndpointId } from "neon-auto-suspend";
import { trackNeon } from "neon-auto-suspend/neon";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Set ${name}; see .env.example.`);
    process.exit(1);
  }
  return value;
}

const apiKey = required("NEON_API_KEY");
const projectId = required("NEON_PROJECT_ID");
const databaseUrl = required("DATABASE_URL");
const runs = Number(process.env.RUNS ?? 5);
const endpointId = parseEndpointId(databaseUrl);
if (!endpointId) {
  console.error("DATABASE_URL has no Neon endpoint host (ep-...).");
  process.exit(1);
}
if (!Number.isInteger(runs) || runs < 1) {
  console.error(`RUNS must be a whole number of 1 or more, got ${process.env.RUNS}.`);
  process.exit(1);
}

const endpointUrl = `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}/endpoints/${encodeURIComponent(endpointId)}`;
const headers = { Authorization: `Bearer ${apiKey}`, Accept: "application/json" };

interface Endpoint {
  current_state: string;
  started_at?: string;
  suspended_at?: string;
  suspend_timeout_seconds: number;
  region_id: string;
  autoscaling_limit_min_cu: number;
  autoscaling_limit_max_cu: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function getEndpoint(): Promise<Endpoint> {
  const res = await fetch(endpointUrl, { headers });
  if (!res.ok) throw new Error(`GET endpoint: HTTP ${res.status}`);
  return ((await res.json()) as { endpoint: Endpoint }).endpoint;
}

// Waits until the compute is suspended with a suspended_at later than `after`
// (a server timestamp, so local clock skew doesn't matter).
async function suspendedAfter(after: string | undefined, limitMs: number): Promise<Endpoint> {
  const deadline = Date.now() + limitMs;
  for (;;) {
    const ep = await getEndpoint();
    const fresh = ep.suspended_at && (!after || Date.parse(ep.suspended_at) > Date.parse(after));
    if (ep.current_state === "idle" && fresh) return ep;
    if (Date.now() > deadline) throw new Error(`the compute didn't suspend within ${limitMs / 60_000} min`);
    await sleep(5_000);
  }
}

// Starts each run from a suspended compute, so started_at belongs to this run.
async function ensureSuspended(): Promise<Endpoint> {
  const ep = await getEndpoint();
  if (ep.current_state === "idle") return ep;
  const res = await fetch(`${endpointUrl}/suspend`, { method: "POST", headers });
  if (!res.ok) throw new Error(`POST suspend: HTTP ${res.status}`);
  return suspendedAfter(ep.suspended_at, 120_000);
}

type Sql = NeonQueryFunction<false, false>;

// The burst: what one request of a small app might do.
// `woke` runs once the compute is up, after the first query.
async function burst(sql: Sql, woke: () => void): Promise<number> {
  const started = performance.now();
  await sql`CREATE TABLE IF NOT EXISTS notes (id serial PRIMARY KEY, body text NOT NULL)`;
  woke();
  await sql`INSERT INTO notes (body) VALUES (${"written by examples/measure"})`;
  await sql.transaction([sql`SELECT body FROM notes ORDER BY id DESC LIMIT 1`, sql`SELECT count(*)::int FROM notes`]);
  return Math.round(performance.now() - started);
}

interface Run {
  upSeconds: number;
  burstMs: number;
}

// Neon reports started_at only while the compute is up and suspended_at only once it
// is suspended, so started_at is read during the burst, without waiting on it.
async function measure(label: string, run: (woke: () => void) => Promise<number>, limitMs: number): Promise<Run> {
  const before = await ensureSuspended();
  let reading: Promise<Endpoint> | undefined;
  const burstMs = await run(() => {
    reading = getEndpoint();
  });
  const during = await reading!;
  const after = await suspendedAfter(before.suspended_at, limitMs);
  const start = during.started_at;
  if (!start || (before.suspended_at && Date.parse(start) < Date.parse(before.suspended_at))) {
    throw new Error(`${label}: the endpoint didn't report a start for this run`);
  }
  const upSeconds = (Date.parse(after.suspended_at!) - Date.parse(start)) / 1000;
  console.log(`${label.padEnd(22)} compute up ${format(upSeconds).padStart(10)}   burst took ${burstMs} ms`);
  return { upSeconds, burstMs };
}

function format(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
}

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

const first = await getEndpoint();
if (first.suspend_timeout_seconds === -1) {
  console.error("Scale-to-zero is disabled on this compute, so the baseline would never finish. Enable it first.");
  process.exit(1);
}

console.log("Baseline: scale-to-zero alone. This waits for Neon to suspend the compute (about 5 minutes).");
const baseline = await measure("scale-to-zero", (woke) => burst(neon(databaseUrl), woke), 15 * 60_000);

console.log(`With neon-auto-suspend, ${runs} run(s):`);
const tracked: Run[] = [];
for (let i = 1; i <= runs; i++) {
  const db = autoSuspend({ apiKey, projectId, endpointId });
  const sql = trackNeon(neon(databaseUrl), db);
  tracked.push(
    await measure(
      `neon-auto-suspend #${i}`,
      async (woke) => {
        const ms = await burst(sql, woke);
        await db.settled();
        return ms;
      },
      2 * 60_000,
    ),
  );
}

// Neon reports whole seconds, so a run of 1.4 s shows as 1 s or 2 s; the mean evens that out.
const average = Math.round(mean(tracked.map((r) => r.upSeconds)) * 10) / 10;
console.log(`Average with neon-auto-suspend: ${format(average)}, ${Math.round(baseline.upSeconds / average)}x less compute time.`);
console.log(
  "RESULT " +
    JSON.stringify({
      date: new Date().toISOString().slice(0, 10),
      region: first.region_id,
      cu: [first.autoscaling_limit_min_cu, first.autoscaling_limit_max_cu],
      suspendTimeoutSeconds: first.suspend_timeout_seconds,
      burst: "CREATE TABLE IF NOT EXISTS, INSERT, 2-statement transaction",
      baseline,
      tracked,
      meanSeconds: average,
    }),
);
