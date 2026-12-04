# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-04

The first release.

### Added

- `autoSuspend()`: a tracker that counts running database calls and suspends a Neon
  compute through the Neon API once the last one ends.
- `wrap()`, `wrapFn()` and `begin()` for tracking calls, `suspend()` for a manual suspend,
  `cancel()` to drop a scheduled one, `settled()` for `waitUntil()` hosts, and `inFlight`.
- Calls that start while a suspend is in flight wait until the compute has stopped:
  the tracker polls the suspend operation, for up to `timeoutMs`.
- `shouldSuspend` option: asked just before each scheduled suspend; return `false` to skip
  it, for example while another client is using the compute.
- Driver helpers, with no added dependencies:
  - `neon-auto-suspend/neon`: `trackNeon()` for `neon()` from `@neondatabase/serverless`,
    including `transaction()` and Drizzle's `neon-http` driver;
  - `neon-auto-suspend/pg`: `trackPool()` for `pg.Pool` and the `@neondatabase/serverless`
    `Pool`, tracking checked-out clients until release;
  - `neon-auto-suspend/prisma`: `autoSuspendExtension()` for Prisma Client.
- Configuration from options or environment variables (`NEON_API_KEY`, `NEON_PROJECT_ID`,
  `NEON_ENDPOINT_ID`, `DATABASE_URL`), including a custom `env` object for Cloudflare
  Workers.
- `delayMs`, `enabled`, `timeoutMs`, `retry`, `apiUrl`, `fetch`, `onSuspend`, `onError`
  and `debug` options. With `debug` on, the tracker logs each step, including when a new
  call postpones a scheduled suspend.
- Exponential-backoff retries for network errors, timeouts, `408`, `423`, `429` (with
  `Retry-After`) and `5xx`.
- `parseEndpointId()` and `NeonSuspendError`.
- A `prepare` script, so installing from GitHub builds `dist/`.
- Runnable examples for each driver in `examples/`, and `examples/measure`, which measures
  billed compute time and cold-start latency on Neon.

[Unreleased]: https://github.com/MiranDaniel/neon-auto-suspend/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/MiranDaniel/neon-auto-suspend/releases/tag/v1.0.0
