# Cold starts

[Docs](../README.md) › Guides › Cold starts

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/cold-start-dark.svg">
    <img src="../assets/cold-start-light.svg" alt="The first query after a suspend waits a few hundred milliseconds for the compute to start; a query while the compute is up runs right away. Below, a delayMs scale from 0 ms to Neon's 5-minute default." width="860">
  </picture>
</p>

## What a suspend costs

A suspended compute starts again when a client connects. Neon's docs say
[activation generally takes a few hundred milliseconds](https://neon.com/docs/introduction/compute-lifecycle),
and a little longer if the project has been idle for more than 7 days. Measured from a
client over HTTP, where a new connection also has to be set up, the first query after a
suspend took 817 ms longer than a query on a running compute:

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/cold-start-measured-dark.svg">
    <img src="../assets/cold-start-measured-light.svg" alt="Measured on Neon: SELECT 1 took a median of 118 ms on a running compute and 935 ms as the first query after a suspend, 817 ms more." width="860">
  </picture>
</p>

With neon-auto-suspend, **the first query after each quiet gap pays that activation
once**. Queries that arrive while the compute is still up don't. The trade is idle
compute time for that one slower query.

## Choosing `delayMs`

`delayMs` is how long the tracker waits after the last call ends before it suspends. A
call that starts during the wait cancels the suspend, so the compute stays up through a
burst.

| Workload | Starting point | Why |
| --- | --- | --- |
| Cron jobs, webhooks, one-off scripts | `0` | One burst, then nothing for a long time. |
| Web apps with bursty page loads | `1000`–`3000` | Covers the API calls a single page view triggers. |
| Chatty APIs, dashboards that poll | `10000`–`30000` | Gaps are short and regular; suspending in each would cost more starts than it saves. |
| Steady traffic | Don't use the library | The compute never has a quiet gap. |

These are starting points. Set `delayMs` close to the usual gap between requests in a
burst, then check with `onSuspend`: if suspends happen far more often than your traffic
has real quiet gaps, raise it.

## Other ways to keep cold starts out of the way

| Technique | When to use it |
| --- | --- |
| Group work with `db.wrap()` or `db.begin()` | A request runs several queries with other async work between them and should count as one unit. |
| Leave latency-critical services on plain scale-to-zero | User-facing paths with tight latency budgets. Set `enabled: false` there and use the library for back-office, batch and preview workloads. |
| Measure before and after | Benchmark the first query after a suspend separately from warm queries, as Neon's [latency benchmarking guide](https://neon.com/docs/guides/benchmarking-latency) recommends. |
