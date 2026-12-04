# Example: measure the savings

Measures how long your compute stays up, and so is billed, for one burst of queries.
It does this once with Neon's scale-to-zero alone, then several times with
neon-auto-suspend. The numbers come from Neon itself: the endpoint's `suspended_at`
minus its `started_at`. The README's chart was made with this example; see
[measurements](../../docs/measurements.md).

```sh
# once, from the repository root
npm install

# here
npm install
cp .env.example .env   # fill in DATABASE_URL, NEON_API_KEY and NEON_PROJECT_ID
npm start              # RUNS=10 npm start for more runs
```

The baseline waits for scale-to-zero, so a run takes about 6 minutes. It suspends the
compute several times; point it at a database nobody else is using, such as a dev
branch. The last line is the result as JSON.

`npm run latency` measures the other side: how long `SELECT 1` takes on a running
compute, against the first query after the compute has been suspended for 30 s (10 of
each; `SAMPLES=20` and `GAP_MS=60000` to change them). It takes about 7 minutes.
