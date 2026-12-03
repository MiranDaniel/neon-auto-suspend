# How it works

[← Back to README](../README.md) · [Configuration](configuration.md) · [API](api.md) · [Recipes](recipes.md) · [Production](production.md)

neon-auto-suspend is a reference counter with a timer and a single HTTP call. There's no
polling, no background loop, no connection to your database, and no lullaby required.

<p align="center">
  <img src="assets/architecture.svg" alt="Architecture: the in-process tracker sends one suspend request to the Neon API; queries go straight to the compute" width="860">
</p>

## The state machine

<p align="center">
  <img src="assets/lifecycle.svg" alt="Lifecycle: Quiet, Busy, Scheduled, Suspending" width="860">
</p>

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Quiet
    Quiet --> Busy: wrap() / begin()
    Busy --> Busy: more calls start or end
    Busy --> Scheduled: last call ends
    Scheduled --> Busy: a call starts (timer cancelled)
    Scheduled --> Quiet: cancel()
    Scheduled --> Suspending: delayMs elapses
    Suspending --> Quiet: API answers, or retries run out (onError)
```

1. **Quiet.** Nothing is tracked. The compute is suspended, or is about to be.
2. **Busy.** At least one `wrap()` or `begin()` is running. `inFlight` counts them.
3. **Scheduled.** The last call just ended and a `setTimeout(delayMs)` is armed. Any new
   call cancels it.
4. **Suspending.** `POST /projects/{project_id}/endpoints/{endpoint_id}/suspend` is on
   the wire, with retries if needed.

Even with `delayMs: 0` the suspend goes through a timer, not a synchronous call. Code
like `await db.wrap(a); await db.wrap(b);` starts `b` in a microtask, before the timer
fires, so two sequential queries share one suspend instead of fighting over the compute.

## The race it guards against

What if a request arrives *while* the suspend request is in flight? The new query could
connect to the compute just before it shuts down and lose its connection. So `wrap()` and
`begin()` wait for the in-flight suspend to finish before running your code:

```mermaid
sequenceDiagram
    participant App
    participant Lib as neon-auto-suspend
    participant API as Neon API
    participant PG as Compute

    App->>Lib: wrap(query A)
    Lib->>PG: query A
    PG-->>Lib: rows
    Lib-->>App: rows
    Note over Lib: last call ended → timer
    Lib->>API: POST …/suspend
    App->>Lib: wrap(query B)
    Note over Lib: suspend in flight → B waits
    API-->>Lib: 200 OK
    Lib->>PG: query B (wakes the compute)
    PG-->>Lib: rows
    Lib-->>App: rows
```

The extra wait is at most one Neon API round trip, and only for a call that lands in
exactly that window.

## Asking before suspending

With [`shouldSuspend`](configuration.md#shouldsuspend) set, a scheduled suspend asks the
hook first. While the hook runs, it counts as in flight: calls that start then wait for it,
just as they would for a suspend on the wire. When it answers `true`, the suspend goes out
only if no call is running and no new suspend was scheduled meanwhile; that check and the
API call happen in the same tick, so nothing can slip in between them. When it answers
`false` or throws, nothing is sent, and the next call that ends schedules a new suspend.

## Failures and retries

A failed suspend should never fail your request, so:

- **Automatic suspends** retry transient errors and then report to `onError`. Your
  `wrap()` promise resolves with your result either way.
- **Manual `suspend()`** retries the same way, then rejects.

| Outcome | Retried? |
| --- | --- |
| Network error, DNS failure | ✅ |
| Timeout (`timeoutMs`) | ✅ |
| `408` Request Timeout | ✅ |
| `423` Locked (another operation is running on the project) | ✅ |
| `429` Too Many Requests (honors `Retry-After`) | ✅ |
| `5xx` | ✅ |
| `400`, `401`, `403`, `404`, … | ❌ fails immediately |

Delays grow as `minDelayMs × 2^(attempt − 1)`, capped at `maxDelayMs`.

## What it doesn't do

- **No cross-process coordination.** Counting happens in memory, one process at a time.
  Two processes sharing a compute can suspend each other's queries. Coordinating them
  would need shared state (Redis, a database row), which is out of scope.
- **No connection management.** It doesn't open, close or warm connections. Waking up is
  Neon's normal behavior when your next query connects.
- **No guarantee the compute was idle.** If something outside your app (a migration, a
  `psql` session, another service) uses the same compute, a suspend drops it too.
- **No change to your Neon settings.** Scale-to-zero stays configured as it was and
  remains the safety net if a suspend fails or a call is never released.
