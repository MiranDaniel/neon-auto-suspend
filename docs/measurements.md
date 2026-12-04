# Measurements

[Docs](README.md) › Measurements

The README's chart comes from a run of [`examples/measure`](../examples/measure) on a fresh
Neon project. This page has the method, the raw numbers and the caveats, so you can check
them or rerun them on your own project.

## Result

Measured on 2026-12-04 in `aws-us-east-1`, with a fixed 1 CU compute and the plan's
default scale-to-zero (`suspend_timeout_seconds: 0`).

| Run | Compute up | Burst took |
| --- | --- | --- |
| Scale-to-zero alone | 312 s (5 min 12 s) | 1836 ms |
| neon-auto-suspend #1 | 2 s | 2205 ms |
| neon-auto-suspend #2 | 1 s | 1096 ms |
| neon-auto-suspend #3 | 1 s | 1015 ms |
| neon-auto-suspend #4 | 2 s | 1579 ms |
| neon-auto-suspend #5 | 1 s | 1059 ms |

With neon-auto-suspend, the compute was up for 1.4 s on average: **223 times less** than
the 312 s with scale-to-zero alone.

## Method

- **One burst.** Every run starts from a suspended compute and runs the same burst:
  `CREATE TABLE IF NOT EXISTS`, an `INSERT`, then a two-statement `sql.transaction()`, with
  `@neondatabase/serverless` over HTTP. The first query wakes the compute.
- **Compute up** is Neon's own record: the endpoint's `suspended_at` minus its `started_at`,
  read from the Neon API. Neon reports `started_at` only while the compute is running, so
  the example reads it during the burst. Neon bills compute for the time it's running,
  multiplied by its size, so this is the time that ends up on the bill.
- **Baseline.** The burst through the plain driver, then waiting for Neon to suspend the
  compute on its own.
- **With neon-auto-suspend.** The same burst through `trackNeon()`, five times. The
  tracker suspends the compute after the last query and waits until the suspend has
  finished.

## Projection

The chart's monthly figures multiply the measured runs by one burst every 30 minutes for
30 days: 1,440 bursts. That's 1,440 × 312 s = **125 h** of compute with scale-to-zero
alone, against 1,440 × 1.4 s = **0.6 h** with neon-auto-suspend. Bursts 30 minutes apart
never overlap, so each one pays the full idle timeout. Busier traffic narrows the gap.
With a burst every few minutes, scale-to-zero would rarely suspend at all, and
neon-auto-suspend would suspend and wake the compute many times.

## What it costs

Each suspend means the next query starts the compute again. The bursts above include that
cold start: about 1 to 2 s for the whole burst.

A separate run measured the cold start on its own with `npm run latency`, on 2026-12-04 in
`aws-us-east-1`. It timed `SELECT 1` over HTTP 10 times on a running compute, then 10 times
as the query that wakes the compute after it had been suspended for 30 s:

| | Samples (ms) | Median |
| --- | --- | --- |
| Running compute | 368, 116, 117, 113, 113, 118, 111, 111, 114, 112 | 114 ms |
| First query after a suspend | 959, 976, 911, 897, 907, 1541, 947, 943, 886, 881 | 927 ms |

A suspend added 813 ms to the next query. The first warm sample (368 ms) includes setting
up the connection. An earlier run without the 30 s gap gave nearly the same result
(118 ms and 935 ms), so how long the compute stays suspended barely matters here.

It varies between projects, though. Three recorded runs of `examples/neon-http`, each on a
fresh project, saw the first query after a suspend take 1107, 1712 and 2292 ms; the
[terminal recording](assets/terminal-dark.svg) is the last of them. Plan for 1 to 2 s at
times.

The suspend call itself took 1.3 to 2.5 s across these runs, because it waits until Neon
reports the compute as stopped. A request waits for it only if it starts while the suspend
is in flight. See [cold starts](guides/cold-starts.md) for choosing `delayMs` when that
matters.

## Caveats

- Neon's timestamps have whole-second resolution, so a single run of 1.4 s reads as 1 s or
  2 s. That's why the result uses the mean rather than the median.
- Scale-to-zero doesn't fire at exactly five minutes. In this run it took 5 min 12 s; in a
  diagnostic run the same day it took 7 min 19 s after the compute's last activity.
- One region, one compute size, one day. The ratio depends on how long your burst takes
  and how your traffic is spread out.

## Reproduce it

Point [`examples/measure`](../examples/measure) at a database nobody else is using, such as
a dev branch:

```sh
cd examples/measure
npm install
cp .env.example .env   # DATABASE_URL, NEON_API_KEY, NEON_PROJECT_ID
npm start              # about 6 minutes; RUNS=10 npm start for more runs
npm run latency        # about 7 minutes: warm query vs first query after a suspend
```

The last line it prints is the result as JSON.
