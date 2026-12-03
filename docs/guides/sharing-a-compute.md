# Sharing a compute

[Docs](../README.md) › Guides › Sharing a compute

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/topologies-dark.svg">
    <img src="../assets/topologies-light.svg" alt="Supported: one process per compute, or one compute per branch. Not supported: many instances sharing one compute." width="860">
  </picture>
</p>

The tracker counts calls **in memory, in one process**. It can't see queries from other
processes, so what matters is who else uses the compute.

## Supported

- **One process, one compute.** Workers, cron jobs, internal tools, single-VM apps.
- **One compute per branch.** Preview deployments, staging, per-developer branches, each
  with its own tracker.
- **Serverless with low concurrency.** Works while one instance handles the traffic.
  Under load the platform starts more instances, and you are in the next case.

## Not supported: many instances, one compute

Instance A can suspend the compute while instance B is mid-query, and B's query fails.
Coordinating instances would need shared state, such as Redis or a database row, which
this library doesn't do. Keep such services on plain scale-to-zero, or give each instance
its own compute.

## When one other client shares the compute

Sometimes there is one other client and you can tell when it's busy: a Neon Function
cron, a nightly import, a worker that records its runs.
[`shouldSuspend`](../reference/configuration.md#shouldsuspend) lets your app check
before each suspend and skip it while the other client is working:

```ts
import { neon } from "@neondatabase/serverless";
import { autoSuspend } from "neon-auto-suspend";

// A plain, untracked client for the check.
const untracked = neon(process.env.DATABASE_URL!);

const db = autoSuspend({
  delayMs: 2_000,
  shouldSuspend: async () => {
    const [{ busy }] = await untracked`
      SELECT exists(SELECT 1 FROM cron_runs WHERE finished_at IS NULL) AS busy`;
    return !busy;
  },
});
```

The check must use an untracked client. A tracked client, `wrap()` or `begin()` inside
the hook waits for the hook itself, so the hook never finishes and every later query
waits forever.

This narrows the window but doesn't close it. If the other client starts between the
hook's answer and the suspend, its connection can still drop, so it should retry its
first query, or its whole run. Scale-to-zero stays the safety net either way.

## Other things that share a compute

A `psql` session, a migration or a BI tool connected to the same compute is dropped by a
suspend too. Point those at another branch.
