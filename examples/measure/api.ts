// Shared by index.ts and latency.ts: settings from the environment and the few Neon API
// calls the measurements need.
import { parseEndpointId } from "neon-auto-suspend";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Set ${name}; see .env.example.`);
    process.exit(1);
  }
  return value;
}

export const apiKey = required("NEON_API_KEY");
export const projectId = required("NEON_PROJECT_ID");
export const databaseUrl = required("DATABASE_URL");
const parsed = parseEndpointId(databaseUrl);
if (!parsed) {
  console.error("DATABASE_URL has no Neon endpoint host (ep-...).");
  process.exit(1);
}
export const endpointId: string = parsed;

const endpointUrl = `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}/endpoints/${encodeURIComponent(endpointId)}`;
const headers = { Authorization: `Bearer ${apiKey}`, Accept: "application/json" };

export interface Endpoint {
  current_state: string;
  started_at?: string;
  suspended_at?: string;
  suspend_timeout_seconds: number;
  region_id: string;
  autoscaling_limit_min_cu: number;
  autoscaling_limit_max_cu: number;
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function getEndpoint(): Promise<Endpoint> {
  const res = await fetch(endpointUrl, { headers });
  if (!res.ok) throw new Error(`GET endpoint: HTTP ${res.status}`);
  return ((await res.json()) as { endpoint: Endpoint }).endpoint;
}

// Waits until the compute is suspended with a suspended_at later than `after`
// (a server timestamp, so local clock skew doesn't matter).
export async function suspendedAfter(after: string | undefined, limitMs: number): Promise<Endpoint> {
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
export async function ensureSuspended(): Promise<Endpoint> {
  const ep = await getEndpoint();
  if (ep.current_state === "idle") return ep;
  const res = await fetch(`${endpointUrl}/suspend`, { method: "POST", headers });
  if (!res.ok) throw new Error(`POST suspend: HTTP ${res.status}`);
  return suspendedAfter(ep.suspended_at, 120_000);
}
