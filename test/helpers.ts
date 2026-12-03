import { autoSuspend, type AutoSuspend, type AutoSuspendOptions } from "../src/index.ts";

export type Call = { url: string; init: RequestInit };
export type Responder = (call: Call, n: number) => Response | Promise<Response>;

export const ok: Responder = () => new Response("{}", { status: 200 });
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A tracker with a fake `fetch`. Never touches the real API or the real environment. */
export function setup(
  overrides: Partial<AutoSuspendOptions> = {},
  respond: Responder = ok,
): { db: AutoSuspend; calls: Call[] } {
  const calls: Call[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const call = { url, init };
    calls.push(call);
    return respond(call, calls.length);
  }) as unknown as typeof globalThis.fetch;
  const db = autoSuspend({
    apiKey: "key",
    projectId: "proj",
    endpointId: "ep-x",
    env: {},
    fetch,
    retry: { minDelayMs: 1, maxDelayMs: 5 },
    ...overrides,
  });
  return { db, calls };
}
