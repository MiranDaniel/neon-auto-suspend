// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 MiranDaniel
/**
 * neon-auto-suspend: suspend a Neon compute the moment your last query finishes,
 * instead of waiting out scale-to-zero's idle timer.
 *
 * @packageDocumentation
 */

/** Retry policy for the suspend API call. */
export interface RetryOptions {
  /** Total attempts, including the first one. Default `3`. */
  attempts?: number;
  /** Delay before the first retry; doubles on every further retry. Default `250`. */
  minDelayMs?: number;
  /** Ceiling for any single retry delay, including a server's `Retry-After`. Default `4000`. */
  maxDelayMs?: number;
}

/** Passed to {@link AutoSuspendOptions.onSuspend} after a successful suspend. */
export interface SuspendInfo {
  /** The compute that was suspended. */
  endpointId: string;
  /** Wall-clock time of the API call, retries included. */
  durationMs: number;
  /** How many API attempts it took. */
  attempts: number;
}

/**
 * Where fallback settings are read from, such as `process.env` or a Cloudflare Workers `env`.
 * Only string values are used; other bindings (KV, R2, …) are ignored.
 */
export type Env = object;

export interface AutoSuspendOptions {
  /** Neon API key. Falls back to `NEON_API_KEY`. */
  apiKey?: string;
  /** Neon project ID, e.g. `"lucky-art-123456"`. Falls back to `NEON_PROJECT_ID`. */
  projectId?: string;
  /**
   * Compute endpoint ID (starts with `ep-`). Falls back, in order, to the endpoint in
   * {@link connectionString}, `NEON_ENDPOINT_ID`, and the endpoint in `DATABASE_URL`.
   */
  endpointId?: string;
  /** A Neon connection string to read the endpoint ID from. Pooled (`-pooler`) hosts work too. */
  connectionString?: string;
  /** Where to read fallback variables from. Default `process.env` when it exists, else `{}`. */
  env?: Env;
  /** How long to wait after the last call ends before suspending. Default `0`. */
  delayMs?: number;
  /** Set to `false` to turn the library into a pass-through that never calls the API. Default `true`. */
  enabled?: boolean;
  /** Timeout for a single API attempt. Default `10000`. */
  timeoutMs?: number;
  /** Retry policy for failed suspends, or `false` to try once. */
  retry?: RetryOptions | false;
  /** Neon API base URL. Default `https://console.neon.tech/api/v2`. */
  apiUrl?: string;
  /** `fetch` implementation. Default `globalThis.fetch`. */
  fetch?: typeof fetch;
  /**
   * Asked just before a scheduled suspend is sent. Return `false` to skip this one, for
   * example while another client is using the same compute; the next tracked call that ends
   * schedules a new suspend. Calls that start while it runs wait for it, so keep it fast.
   * If it throws, the suspend is skipped and the error goes to {@link onError}.
   * Manual {@link AutoSuspend.suspend} calls don't ask.
   */
  shouldSuspend?: () => boolean | Promise<boolean>;
  /** Called after every successful suspend. */
  onSuspend?: (info: SuspendInfo) => void;
  /**
   * Called when an automatic suspend fails for good, or when {@link shouldSuspend} throws.
   * Default: `console.warn`. Never thrown into your calls.
   */
  onError?: (error: NeonSuspendError) => void;
  /** `true` logs lifecycle events with `console.debug`; a function receives them instead. */
  debug?: boolean | ((message: string) => void);
}

export interface AutoSuspend {
  /**
   * Runs `fn` and schedules a suspend once no tracked call is still running.
   * If a suspend is on the wire when you call it, `fn` waits until it finishes.
   */
  wrap<T>(fn: () => T): Promise<Awaited<T>>;
  /** Returns a version of `fn` whose every call goes through {@link wrap}. */
  wrapFn<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => Promise<Awaited<R>>;
  /**
   * Marks the start of a tracked call and resolves to a `release` function that marks its end.
   * For middleware and other code where the start and end live in different places.
   * Calling `release` more than once is harmless.
   */
  begin(): Promise<() => void>;
  /** Suspends now, ignoring running calls. Rejects with a {@link NeonSuspendError} on failure. */
  suspend(): Promise<void>;
  /** Cancels a scheduled suspend that has not been sent yet. Returns whether one was cancelled. */
  cancel(): boolean;
  /**
   * Resolves once the scheduled or running suspend has finished. Never rejects.
   * On serverless hosts, hand it to `waitUntil()` so the function isn't frozen first.
   */
  settled(): Promise<void>;
  /** Number of tracked calls running right now. */
  readonly inFlight: number;
}

/**
 * Why a suspend failed. `status` is unset for network errors and timeouts.
 * When {@link AutoSuspendOptions.shouldSuspend} throws, `attempts` is `0` and `cause` holds what it threw.
 */
export class NeonSuspendError extends Error {
  /** HTTP status from the Neon API, if it answered. */
  readonly status: number | undefined;
  /** Response body from the Neon API, if it answered. */
  readonly body: string | undefined;
  /** How many API attempts were made before giving up; `0` if none was made. */
  readonly attempts: number;
  /** Whether the API failure was transient (network, timeout, 408, 423, 429 or 5xx). */
  readonly retryable: boolean;

  constructor(
    message: string,
    details: { status?: number; body?: string; attempts: number; cause?: unknown; retryable?: boolean },
  ) {
    super(message, { cause: details.cause });
    this.name = "NeonSuspendError";
    this.status = details.status;
    this.body = details.body;
    this.attempts = details.attempts;
    this.retryable =
      details.retryable ??
      (details.status === undefined ||
        details.status === 408 ||
        details.status === 423 ||
        details.status === 429 ||
        details.status >= 500);
  }
}

const DEFAULT_API_URL = "https://console.neon.tech/api/v2";
// Neon operation statuses: scheduling, running, cancelling are still in progress.
const DONE = new Set(["finished", "skipped"]);
const FAILED = new Set(["failed", "error", "cancelled"]);
const TAG = "[neon-auto-suspend]";

/**
 * Reads the compute endpoint ID out of a Neon connection string.
 *
 * @example
 * parseEndpointId("postgresql://u:p@ep-cool-darkness-123456-pooler.us-east-2.aws.neon.tech/db");
 * // → "ep-cool-darkness-123456"
 */
export function parseEndpointId(connectionString: string): string | undefined {
  let host: string;
  try {
    host = new URL(connectionString).hostname;
  } catch {
    return undefined;
  }
  const label = host.split(".")[0]?.replace(/-pooler$/, "");
  return label && /^ep-[a-z0-9-]+$/.test(label) ? label : undefined;
}

/**
 * Creates a tracker that suspends your Neon compute as soon as the last tracked call ends.
 *
 * @example
 * import { neon } from "@neondatabase/serverless";
 * import { autoSuspend } from "neon-auto-suspend";
 *
 * const sql = neon(process.env.DATABASE_URL!);
 * const db = autoSuspend(); // reads NEON_API_KEY, NEON_PROJECT_ID and DATABASE_URL
 *
 * const users = await db.wrap(() => sql`SELECT * FROM users`);
 */
export function autoSuspend(options: AutoSuspendOptions = {}): AutoSuspend {
  const envSource: Env = options.env ?? (globalThis as { process?: { env?: Env } }).process?.env ?? {};
  const fromEnv = (key: string): string | undefined => {
    const value = (envSource as Record<string, unknown>)[key];
    return typeof value === "string" && value !== "" ? value : undefined;
  };
  const enabled = options.enabled ?? true;
  const delayMs = options.delayMs ?? 0;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const retry = options.retry === false ? { attempts: 1 } : (options.retry ?? {});
  const maxAttempts = retry.attempts ?? 3;
  const minDelayMs = retry.minDelayMs ?? 250;
  const maxDelayMs = retry.maxDelayMs ?? 4_000;
  const doFetch = options.fetch ?? globalThis.fetch;
  const shouldSuspend = options.shouldSuspend;
  const onSuspend = options.onSuspend;
  const onError = options.onError ?? ((error) => console.warn(`${TAG} suspend failed: ${error.message}`));
  const log =
    typeof options.debug === "function"
      ? options.debug
      : options.debug
        ? (message: string) => console.debug(`${TAG} ${message}`)
        : undefined;

  assertNumber("delayMs", delayMs, 0);
  assertNumber("timeoutMs", timeoutMs, 1);
  assertNumber("retry.minDelayMs", minDelayMs, 0);
  assertNumber("retry.maxDelayMs", maxDelayMs, 0);
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new TypeError(`${TAG} retry.attempts must be an integer ≥ 1, got ${maxAttempts}`);
  }
  if (shouldSuspend !== undefined && typeof shouldSuspend !== "function") {
    throw new TypeError(`${TAG} shouldSuspend must be a function, got ${typeof shouldSuspend}`);
  }

  let endpointId = options.endpointId;
  if (!endpointId && options.connectionString !== undefined) {
    endpointId = parseEndpointId(options.connectionString);
    if (!endpointId) {
      throw new TypeError(`${TAG} connectionString has no Neon endpoint host (expected ep-…)`);
    }
  }
  if (!endpointId) {
    const databaseUrl = fromEnv("DATABASE_URL");
    endpointId = fromEnv("NEON_ENDPOINT_ID") ?? (databaseUrl && parseEndpointId(databaseUrl));
  }
  const apiKey = options.apiKey || fromEnv("NEON_API_KEY");
  const projectId = options.projectId || fromEnv("NEON_PROJECT_ID");

  if (enabled) {
    if (!apiKey) throw missing("apiKey", "NEON_API_KEY");
    if (!projectId) throw missing("projectId", "NEON_PROJECT_ID");
    if (!endpointId) throw missing("endpointId", "NEON_ENDPOINT_ID or a Neon DATABASE_URL");
    if (typeof doFetch !== "function") throw new TypeError(`${TAG} no fetch available; pass options.fetch`);
  }

  const projectUrl =
    `${(options.apiUrl ?? DEFAULT_API_URL).replace(/\/+$/, "")}` + `/projects/${encodeURIComponent(projectId ?? "")}`;
  const url = `${projectUrl}/endpoints/${encodeURIComponent(endpointId ?? "")}/suspend`;
  const headers = { Authorization: `Bearer ${apiKey}`, Accept: "application/json" };

  let running = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Settles when the next scheduled suspend finishes; survives the timer being re-armed.
  let pending: { promise: Promise<void>; resolve: () => void } | undefined;
  // The suspend on the wire, or the shouldSuspend hook being asked. begin() waits for it. Never rejects.
  let inflight: Promise<void> | undefined;
  // Settles when the scheduled suspend that is firing right now finishes or is skipped.
  let firing: Promise<void> | undefined;

  log?.(
    enabled
      ? `watching ${endpointId} (project ${projectId}), suspend delay ${delayMs} ms`
      : "disabled: calls pass straight through",
  );

  async function callApi(): Promise<SuspendInfo> {
    const started = Date.now();
    for (let attempt = 1; ; attempt++) {
      let error: NeonSuspendError | undefined;
      let retryAfterMs: number | undefined;
      let accepted: string | undefined;
      try {
        const res = await doFetch(url, { method: "POST", headers, signal: AbortSignal.timeout(timeoutMs) });
        const body = await res.text().catch(() => "");
        if (res.ok) {
          accepted = body;
        } else {
          const detail = body ? `: ${body.slice(0, 500)}` : "";
          error = new NeonSuspendError(`Neon API responded ${res.status} ${res.statusText}`.trim() + detail, {
            status: res.status,
            body,
            attempts: attempt,
          });
          retryAfterMs = parseRetryAfter(res.headers.get("retry-after"));
        }
      } catch (cause) {
        const reason = cause instanceof Error ? cause.message : String(cause);
        error = new NeonSuspendError(`Neon API request failed: ${reason}`, { attempts: attempt, cause });
      }
      if (accepted !== undefined) {
        await waitForOperations(accepted, attempt);
        return { endpointId: endpointId!, durationMs: Date.now() - started, attempts: attempt };
      }
      if (!error || !error.retryable || attempt >= maxAttempts) throw error;
      const wait = Math.min(maxDelayMs, retryAfterMs ?? minDelayMs * 2 ** (attempt - 1));
      log?.(`attempt ${attempt} failed (${error.message}); retrying in ${wait} ms`);
      await sleep(wait);
    }
  }

  // The suspend endpoint answers before the compute has stopped: it returns the operations it
  // started. Poll those until they finish, so calls held back by the in-flight suspend don't
  // reach a compute that is still shutting down. Gives up quietly after `timeoutMs`.
  async function waitForOperations(body: string, attempts: number): Promise<void> {
    let operations: { id?: unknown; status?: unknown }[] = [];
    try {
      const parsed = JSON.parse(body) as { operations?: unknown };
      if (Array.isArray(parsed.operations)) operations = parsed.operations;
    } catch {
      return;
    }
    const deadline = Date.now() + timeoutMs;
    for (const operation of operations) {
      let status = operation.status;
      const id = typeof operation.id === "string" ? operation.id : undefined;
      for (let pause = 100; id && !DONE.has(String(status)); pause = Math.min(pause * 2, 1_000)) {
        if (FAILED.has(String(status))) {
          throw new NeonSuspendError(`suspend operation ${id} ended as ${status}`, { attempts, retryable: false });
        }
        const left = deadline - Date.now();
        if (left <= 0) {
          log?.(`suspend operation ${id} still ${status} after ${timeoutMs} ms; not waiting any longer`);
          return;
        }
        await sleep(Math.min(pause, left));
        try {
          const res = await doFetch(`${projectUrl}/operations/${encodeURIComponent(id)}`, {
            method: "GET",
            headers,
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!res.ok) throw new Error(`Neon API responded ${res.status}`);
          status = ((await res.json()) as { operation?: { status?: unknown } }).operation?.status;
        } catch (cause) {
          const reason = cause instanceof Error ? cause.message : String(cause);
          log?.(`couldn't check suspend operation ${id} (${reason}); not waiting any longer`);
          return;
        }
      }
    }
  }

  function suspend(): Promise<void> {
    if (!enabled) return Promise.resolve();
    log?.(`suspending ${endpointId}`);
    const request = callApi().then((info) => {
      log?.(`${endpointId} suspended (${info.durationMs} ms, ${info.attempts} ${info.attempts === 1 ? "attempt" : "attempts"})`);
      safely(() => onSuspend?.(info));
    });
    const tracked: Promise<void> = request
      .catch(() => {})
      .finally(() => {
        if (inflight === tracked) inflight = undefined;
      });
    inflight = tracked;
    return request;
  }

  // Asks shouldSuspend. While it runs it counts as in flight, so begin() waits for it.
  async function approved(hook: () => boolean | Promise<boolean>): Promise<boolean> {
    // Count the hook as in flight before it runs, so a call that starts inside it waits like
    // any other instead of rescheduling the suspend on every tick.
    let open!: () => void;
    const tracked = new Promise<void>((resolve) => (open = resolve));
    inflight = tracked;
    const answer = (async () => hook())();
    answer.then(noop, noop).finally(() => {
      if (inflight === tracked) inflight = undefined;
      open();
    });
    try {
      if (await answer) return true;
      log?.("shouldSuspend returned false; skipping this suspend");
      return false;
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      log?.(`shouldSuspend threw (${reason}); skipping this suspend`);
      const error = new NeonSuspendError(`shouldSuspend threw: ${reason}`, { attempts: 0, cause, retryable: false });
      safely(() => onError(error));
      return false;
    }
  }

  async function fire(): Promise<void> {
    timer = undefined;
    const done = pending;
    pending = undefined;
    const current = done?.promise;
    firing = current;
    try {
      if (shouldSuspend) {
        if (!(await approved(shouldSuspend))) return;
        // Checked in the same tick as the API call below, so nothing can start in between.
        if (running > 0 || timer) {
          log?.("a call started while shouldSuspend ran; skipping this suspend");
          return;
        }
      }
      await suspend().catch((error: NeonSuspendError) => safely(() => onError(error)));
    } finally {
      if (firing === current) firing = undefined;
      done?.resolve();
    }
  }

  function schedule(): void {
    if (!pending) {
      let resolve!: () => void;
      const promise = new Promise<void>((r) => (resolve = r));
      pending = { promise, resolve };
    }
    log?.(`suspend scheduled in ${delayMs} ms`);
    timer = setTimeout(fire, delayMs);
  }

  function clearTimer(): void {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
  }

  async function begin(): Promise<() => void> {
    if (!enabled) return () => {};
    running++;
    if (timer) {
      clearTimer();
      log?.("a call started; suspend postponed until calls end");
    }
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      running--;
      if (running === 0) schedule();
    };
    if (inflight) {
      log?.("waiting for the in-flight suspend");
      await inflight;
    }
    return release;
  }

  async function wrap<T>(fn: () => T): Promise<Awaited<T>> {
    const release = await begin();
    try {
      return await fn();
    } finally {
      release();
    }
  }

  function cancel(): boolean {
    if (!timer) return false;
    clearTimer();
    pending?.resolve();
    pending = undefined;
    log?.("scheduled suspend cancelled");
    return true;
  }

  async function settled(): Promise<void> {
    await Promise.all([pending?.promise, firing, inflight]);
  }

  return {
    wrap,
    wrapFn: (fn) => (...args) => wrap(() => fn(...args)),
    begin,
    suspend,
    cancel,
    settled,
    get inFlight() {
      return running;
    },
  };
}

function missing(option: string, source: string): TypeError {
  return new TypeError(`${TAG} missing ${option}: pass options.${option} or set ${source}`);
}

function assertNumber(name: string, value: number, min: number): void {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min) {
    throw new TypeError(`${TAG} ${name} must be a finite number ≥ ${min}, got ${value}`);
  }
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

function safely(callback: () => void): void {
  try {
    callback();
  } catch (error) {
    console.error(`${TAG} a callback threw:`, error);
  }
}

function noop(): void {}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
