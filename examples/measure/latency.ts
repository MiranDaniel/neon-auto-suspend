// Measures what a suspend costs the next query: the latency of `SELECT 1` on a running
// compute, against the first query after a suspend, SAMPLES times each.
import { neon } from "@neondatabase/serverless";
import { databaseUrl, ensureSuspended, getEndpoint, sleep } from "./api.ts";

const samples = Number(process.env.SAMPLES ?? 10);
if (!Number.isInteger(samples) || samples < 1) {
  console.error(`SAMPLES must be a whole number of 1 or more, got ${process.env.SAMPLES}.`);
  process.exit(1);
}

// How long the compute stays suspended before each cold query, like a quiet gap in traffic.
const gapMs = Number(process.env.GAP_MS ?? 30_000);
if (!Number.isFinite(gapMs) || gapMs < 0) {
  console.error(`GAP_MS must be 0 or more, got ${process.env.GAP_MS}.`);
  process.exit(1);
}

const sql = neon(databaseUrl);

async function timed(): Promise<number> {
  const started = performance.now();
  await sql`SELECT 1`;
  return Math.round(performance.now() - started);
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
};

// Warm: wake the compute first (not timed), then time queries on the running compute.
await sql`SELECT 1`;
const warmMs: number[] = [];
for (let i = 0; i < samples; i++) warmMs.push(await timed());
console.log(`running compute:          ${warmMs.join(", ")} ms (median ${median(warmMs)} ms)`);

// Cold: suspend the compute, wait until Neon reports it idle, leave it suspended for
// GAP_MS, then time the query that wakes it.
const coldMs: number[] = [];
for (let i = 0; i < samples; i++) {
  await ensureSuspended();
  await sleep(gapMs);
  coldMs.push(await timed());
}
console.log(`first query after suspend: ${coldMs.join(", ")} ms (median ${median(coldMs)} ms, ${gapMs / 1000} s suspended)`);
console.log(`A suspend adds about ${median(coldMs) - median(warmMs)} ms to the next query.`);

const endpoint = await getEndpoint();
console.log(
  "RESULT " +
    JSON.stringify({ date: new Date().toISOString().slice(0, 10), region: endpoint.region_id, gapMs, warmMs, coldMs }),
);
