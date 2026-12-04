# How it works

[Docs](README.md) › How it works

neon-auto-suspend is a reference counter with a timer and a call to the Neon API. There's
no background loop and no connection to your database; the only polling is of the suspend
operation, until Neon reports it finished.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/timeline-dark.svg">
    <img src="assets/timeline-light.svg" alt="The same three queries. With Neon's default scale-to-zero, the compute stays idle and billed for five minutes before it turns off. With neon-auto-suspend, it turns off right after the last query." width="860">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-dark.svg">
    <img src="assets/architecture-light.svg" alt="Inside your app process, your code runs queries against the Neon compute through a tracked client; the tracker sends POST suspend to the Neon API when the last call ends." width="860">
  </picture>
</p>

## The state machine

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/lifecycle-dark.svg">
    <img src="assets/lifecycle-light.svg" alt="Lifecycle: Quiet, Busy, Scheduled, Suspending, with the shouldSuspend check before Suspending." width="860">
  </picture>
</p>

1. **Quiet.** Nothing is tracked. The compute is suspended, about to be, or was left up
   because `cancel()` or `shouldSuspend` skipped the suspend.
2. **Busy.** At least one `wrap()` or `begin()` is running. `inFlight` counts them.
3. **Scheduled.** The last call just ended and a `setTimeout(delayMs)` is armed. Any new
   call cancels it.
4. **Suspending.** `POST /projects/{project_id}/endpoints/{endpoint_id}/suspend` is on
   the wire, with retries if needed, followed by polling its operation until the compute
   has stopped.

Even with `delayMs: 0` the suspend goes through a timer, not a synchronous call. Code
like `await db.wrap(a); await db.wrap(b);` starts `b` in a microtask, before the timer
fires, so two sequential queries share one suspend instead of fighting over the compute.

## The race it guards against

What if a request arrives *while* the suspend request is in flight? The new query could
connect to the compute just before it shuts down and lose its connection. So `wrap()` and
`begin()` wait for the in-flight suspend to finish before running your code.

The suspend endpoint answers before the compute has stopped, with the operation it
started. The tracker polls that operation (`GET …/operations/{id}`) until it finishes, so
the waiting call reaches a compute that is fully suspended and wakes it cleanly:

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/race-dark.svg">
    <img src="assets/race-light.svg" alt="Query A runs. The tracker sends POST suspend. Query B starts and waits while the tracker polls the suspend operation until it has finished, then B goes ahead and wakes the compute." width="860">
  </picture>
</p>

The extra wait lasts until the compute has stopped, and only for a call that lands in
exactly that window. That's usually a second or two. If the Neon API hangs, the wait is
bounded by the retries: each of the `retry.attempts` requests can take up to `timeoutMs`,
with a backoff between them, and polling the operation can take up to `timeoutMs` more.
With the defaults (3 attempts, 10 s) that's more than 40 s in the worst case. If the
operation fails, the error goes to `onError`; if polling takes longer than `timeoutMs`,
the tracker stops waiting and lets calls through.

## Asking before suspending

With [`shouldSuspend`](reference/configuration.md#shouldsuspend) set, a scheduled suspend asks the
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
| Network error, DNS failure | Yes |
| Timeout (`timeoutMs`) | Yes |
| `408` Request Timeout | Yes |
| `423` Locked (another operation is running on the project) | Yes |
| `429` Too Many Requests (honors `Retry-After`) | Yes |
| `5xx` | Yes |
| `400`, `401`, `403`, `404`, … | No, fails immediately |

Delays grow as `minDelayMs × 2^(attempt − 1)`, capped at `maxDelayMs`.

## What it doesn't do

- **No cross-process coordination.** Counting happens in memory, one process at a time.
  Two processes sharing a compute can suspend each other's queries. Coordinating them
  would need shared state (Redis, a database row), which is out of scope. If one other
  client shares the compute, `shouldSuspend` lets you check on it yourself; see
  [sharing a compute](guides/sharing-a-compute.md).
- **No connection management.** It doesn't open, close or warm connections. Waking up is
  Neon's normal behavior when your next query connects.
- **No guarantee the compute was idle.** If something outside your app (a migration, a
  `psql` session, another service) uses the same compute, a suspend drops it too.
- **No change to your Neon settings.** Scale-to-zero stays configured as it was and
  remains the safety net if a suspend fails or a call is never released.
